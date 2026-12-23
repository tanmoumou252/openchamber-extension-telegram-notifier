#!/usr/bin/env node
/**
 * Service HTTP contract checks. Run with `npm test` (needs a built bundle).
 *
 * A fake host observes every status.set / locale.read the service makes, a
 * fake Telegram answers over TLS with a body split mid-code-point, and the
 * built `service/main.js` is driven over its real routes. These cases pin the
 * cache-retry, stale-publish and multi-byte decoding contracts.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = path.join(repo, 'service/main.js');
if (!fs.existsSync(bundle)) {
  console.error('service/main.js is not built. Run: npm run build');
  process.exit(1);
}

const SERVICE_TOKEN = 'http-test-token';

// The Windows rename fallback must restore the previous
// credentials if the second rename fails. The failure is platform/injection
// bound (requires a second rename to fail after unlink), so pin the compensating
// writes statically; the normal-path write is covered by smoke + PUT cases.
test('the Windows rename fallback restores the previous config on failure', () => {
  const src = fs.readFileSync(path.join(repo, 'service/main.ts'), 'utf8');
  const fallback = src.slice(src.indexOf('if (process.platform === \'win32\''));
  assert.match(fallback, /fs\.readFileSync\(configPath\)/, 'backup the old config before unlink');
  assert.match(fallback, /fs\.writeFileSync\(configPath, backup/, 'restore the backup if the retry rename fails');
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const waitFor = async (condition, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await sleep(50);
  }
  return false;
};

// Bound a raw-socket answer wait so a hung service fails the test with a
// clear error instead of hanging the suite; the timer is cleared on settle.
const withDeadline = (promise, ms, label) => {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: no answer within ${ms}ms`)), ms);
    }),
  ]);
};

const freePort = async () => {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

/**
 * The host's callback endpoint. The SDK posts { method, input } to
 * OPENCHAMBER_HOST_CALLBACK_URL + /service/call and only treats
 * `response.ok && body.result !== undefined` as success, so every answer is
 * wrapped in a result envelope.
 */
const startFakeHost = async ({
  localeDelay = 0,
  failFirstStatusSet = false,
  statusDelay = 0,
  holdLocaleReads = false,
  holdFirstStatusSet = false,
  localeReadLocales,
} = {}) => {
  const state = { statusSets: [], localeReads: 0, methods: [], emits: [] };
  const heldLocaleReads = [];
  let heldStatusSet = null;
  let firstStatusSetSeen = false;
  const flush = (waiters) => {
    while (waiters.length) waiters.shift()();
  };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const respond = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== `Bearer ${SERVICE_TOKEN}`) {
        respond(401, { error: 'unauthorized' });
        return;
      }
      let payload;
      try { payload = JSON.parse(raw); } catch { payload = null; }
      const method = payload?.method;
      state.methods.push(method ?? null);
      if (method === 'panels.emit') {
        state.emits.push(payload?.input);
        respond(200, { result: {} });
        return;
      }
      if (method === 'locale.read') {
        state.localeReads += 1;
        if (holdLocaleReads) {
          // localeReadLocales answers held reads by arrival order, so a test
          // can make an older read resolve with a stale locale after a newer
          // one already answered.
          const held = localeReadLocales?.[state.localeReads - 1] ?? 'en';
          heldLocaleReads.push(() => respond(200, { result: { locale: held } }));
          return;
        }
        setTimeout(() => respond(200, { result: { locale: 'en' } }), localeDelay);
        return;
      }
      if (method === 'status.set') {
        state.statusSets.push(payload?.input?.needsConfiguration ?? null);
        if (failFirstStatusSet && state.statusSets.length === 1) {
          respond(500, { error: 'synthetic host failure' });
          return;
        }
        if (holdFirstStatusSet && !firstStatusSetSeen) {
          firstStatusSetSeen = true;
          heldStatusSet = () => respond(200, { result: {} });
          return;
        }
        if (statusDelay > 0 && state.statusSets.length === 1) {
          // Delay the first status.set response but the call is already recorded.
          setTimeout(() => respond(200, { result: {} }), statusDelay);
          return;
        }
        respond(200, { result: {} });
        return;
      }
      respond(200, { result: {} });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    state,
    port,
    releaseLocaleReads: () => flush(heldLocaleReads),
    releaseLocaleReadAt: (index) => {
      const [release] = heldLocaleReads.splice(index, 1);
      release?.();
    },
    releaseStatusSet: () => {
      if (heldStatusSet) {
        const release = heldStatusSet;
        heldStatusSet = null;
        release();
      }
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

/** Self-signed certificate for the fake Telegram, generated once per run. */
let certCache;
const selfSignedCert = () => {
  if (certCache) return certCache;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-test-cert-'));
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  // openssl from PATH, or an explicit override for machines where it is not
  // on PATH (e.g. TG_TEST_OPENSSL=C:/PortableGit/mingw64/bin/openssl.exe).
  const candidates = process.env.TG_TEST_OPENSSL ? [process.env.TG_TEST_OPENSSL, 'openssl'] : ['openssl'];
  for (const bin of candidates) {
    const run = spawnSync(
      bin,
      [
        'req', '-x509', '-newkey', 'rsa:2048',
        '-keyout', keyPath, '-out', certPath,
        '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1',
      ],
      { encoding: 'utf8', timeout: 60000 },
    );
    if (run.status === 0 && fs.existsSync(keyPath) && fs.existsSync(certPath)) {
      certCache = { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
      return certCache;
    }
  }
  throw new Error('no openssl available to generate the fake Telegram certificate');
};

/** Answers one request with a JSON body split mid-code-point. */
const startFakeTelegram = (spec) => {
  const { status, body: bodyText, abortAfterHeaders = false, killAfterRequest = false } = spec;
  // requests records each POST body as it arrives: the delivery proof for
  // success-path tests, independent of the service's debug log.
  const state = { requestCount: 0, requests: [] };
  const server = https.createServer(selfSignedCert(), (req, res) => {
    state.requestCount += 1;
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { /* non-JSON body */ }
      state.requests.push({ body: raw, json: parsed });
      if (killAfterRequest) {
        // The complete POST arrived, but the response never comes: the socket
        // dies after 'finish' on the client side (ECONNRESET).
        setTimeout(() => res.socket.destroy(), 30);
        return;
      }
      if (abortAfterHeaders) {
        // The POST reached us: answer headers, then die mid-body. The client
        // must treat this as uncertain delivery and never send a second POST.
        res.writeHead(200, {
          'content-type': 'application/json',
          'content-length': 100,
        });
        res.write('{"ok":');
        setTimeout(() => res.destroy(), 50);
        return;
      }
      const body = Buffer.from(bodyText, 'utf8');
      const cut = body.indexOf(Buffer.from('中', 'utf8'));
      const split = cut >= 0 ? cut + 2 : Math.floor(body.length / 2);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
      res.write(body.subarray(0, split));
      setTimeout(() => {
        res.write(body.subarray(split));
        res.end();
      }, 150);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ port, state, close: () => new Promise((done) => server.close(done)) });
    });
  });
};

const startService = async ({ hostPort, dataDir, homeDir, telegramPort, extraEnv }) => {
  const port = await freePort();
  const stderrLog = [];
  const child = spawn(process.execPath, [bundle], {
    env: {
      ...process.env,
      OPENCHAMBER_SERVICE_PORT: String(port),
      OPENCHAMBER_SERVICE_TOKEN: SERVICE_TOKEN,
      OPENCHAMBER_SERVICE_DATA_DIR: dataDir,
      HOME: homeDir,
      USERPROFILE: homeDir,
      OPENCHAMBER_HOST_CALLBACK_URL: `http://127.0.0.1:${hostPort}`,
      TG_NOTIFIER_TEST_ENDPOINT: '1',
      TG_NOTIFIER_TEST_HOST: '127.0.0.1',
      ...(telegramPort === undefined ? {} : { TG_NOTIFIER_TEST_PORT: String(telegramPort) }),
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
      NODE_OPTIONS: undefined,
      TG_NOTIFIER_DEBUG: '1',
      HTTPS_PROXY: undefined,
      https_proxy: undefined,
      HTTP_PROXY: undefined,
      http_proxy: undefined,
      OPENCHAMBER_LOCALE: undefined,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => stderrLog.push(chunk));
  const ready = await waitFor(async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        headers: { authorization: `Bearer ${SERVICE_TOKEN}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, 15000);
  if (!ready) {
    child.kill();
    throw new Error(`the service did not become ready; stderr tail: ${stderrLog.join('').slice(-1500)}`);
  }
  return { port, child, stderr: () => stderrLog.join('') };
};

const serviceCall = async (port, method, route, body, extraHeaders) => {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { authorization: `Bearer ${SERVICE_TOKEN}`, 'content-type': 'application/json', ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Independent abort deadline beyond the service's own ~10s delivery
    // window: if the service's timeout recovery ever fails to answer, the
    // test fails with an abort error instead of hanging the suite forever.
    signal: AbortSignal.timeout(20000),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
};

/** Boots one service instance with a fake host (and optionally a fake Telegram). */
const withService = async (t, hostOptions, telegramSpec, extraEnv) => {
  const host = await startFakeHost(hostOptions);
  let dataDir;
  let homeDir;
  let telegram;
  let service;
  let closed = false;
  const cleanup = async () => {
    if (closed) return;
    closed = true;
    service?.child.kill();
    await telegram?.close();
    await host.close();
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    if (homeDir) fs.rmSync(homeDir, { recursive: true, force: true });
  };
  t.after(cleanup); // registered before any setup step can throw
  try {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-test-svc-'));
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-test-home-'));
    if (telegramSpec) {
      telegram = await startFakeTelegram(telegramSpec);
    }
    service = await startService({
      hostPort: host.port,
      dataDir,
      homeDir,
      telegramPort: telegram?.port,
      extraEnv,
    });
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { host, port: service.port, stderr: service.stderr, telegramState: telegram?.state, releaseLocaleReads: host.releaseLocaleReads, releaseLocaleReadAt: host.releaseLocaleReadAt, releaseStatusSet: host.releaseStatusSet, homeDir };
};

/** Local HTTP endpoint standing in for the judge service. */
const startFakeJudge = async (handler) => {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { body = null; }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res, body);
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    requests,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(resolve);
    }),
  };
};

const writeClientJudgeConfig = (homeDir, classification, endpoint) => {
  const oc = path.join(homeDir, '.config', 'openchamber');
  fs.mkdirSync(oc, { recursive: true });
  fs.writeFileSync(path.join(oc, 'classification.json'), JSON.stringify(classification));
  fs.writeFileSync(path.join(oc, 'classifier-endpoint.json'), JSON.stringify(endpoint));
};

/** Local TCP proxy that accepts CONNECT requests and never answers them. */
const startHangingProxy = async () => {
  const state = { connections: 0 };
  const sockets = new Set();
  const server = http.createServer();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('connect', (_req, socket) => {
    state.connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    // Hold the tunnel open without answering the CONNECT request.
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    state,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(resolve);
    }),
  };
};

/** Session-event wire format, mirroring scripts/smoke.mjs. */
const finishedEvent = (title, reply) => ({
  v: 1,
  requestId: 'http-test-request',
  event: {
    id: 'http-test-event',
    type: 'turn-finished',
    at: Date.now(),
    session: { id: 'http-test-session', parentId: null },
    project: { directory: path.join(repo, 'tests') },
    linked: [],
  },
  content: { type: 'turn-finished', sessionTitle: title, reply, replyTruncated: false },
});

test('a failed status.set retries automatically with bounded backoff', async (t) => {
  const { host } = await withService(t, { failFirstStatusSet: true });

  // The startup publish is the first status.set; the fake host fails it once.
  const sawFirst = await waitFor(() => host.state.statusSets.length >= 1, 10000);
  assert.ok(sawFirst, 'the startup publish never reached the host');

  // No further event: the retry timer republishes the latest desire.
  const retried = await waitFor(() => host.state.statusSets.length >= 2, 6000);
  assert.ok(retried, `the retry never reached the host (calls: ${host.state.statusSets.length})`);
  assert.equal(host.state.statusSets.length, 2);
});

test('overlapping saves publish only the latest state, in order', async (t) => {
  // Locale reads are held so both saves resume after both writes landed:
  // the exact interleaving where a stale snapshot would publish or broadcast.
  const { host, port, releaseLocaleReads } = await withService(t, { holdLocaleReads: true });

  const asked = await waitFor(() => host.state.localeReads >= 1, 10000);
  assert.ok(asked, 'the service never asked the host for its locale');

  // Save A leaves the config incomplete; save B completes it. Both write
  // before either resumes (their locale reads are held).
  const a = serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '' });
  assert.ok(await waitFor(() => host.state.localeReads >= 2, 5000),
    'save A never reached its locale read');
  const b = serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  assert.ok(await waitFor(() => host.state.localeReads >= 3, 5000),
    'save B never reached its locale read');

  releaseLocaleReads();
  assert.equal((await a).status, 200);
  assert.equal((await b).status, 200);

  const settled = await waitFor(() => host.state.statusSets.length >= 1, 5000);
  assert.ok(settled, 'no status was published');
  await sleep(300);
  assert.deepEqual(host.state.statusSets, [null],
    `stale snapshot published: ${JSON.stringify(host.state.statusSets)}`);

  // Every broadcast carries the latest config, never save A's stale one.
  const emits = host.state.emits.filter((input) => input?.topic === 'config-changed');
  assert.ok(emits.length >= 1, 'no config-changed broadcast');
  for (const input of emits) {
    assert.equal(input.data.chatId, '42', `stale broadcast: ${JSON.stringify(input.data)}`);
  }
});

test('a request body split across chunks keeps multi-byte characters intact', async (t) => {
  const { port } = await withService(t, {});

  const chatId = '12中34';
  const body = Buffer.from(JSON.stringify({ chatId }), 'utf8');
  const cut = body.indexOf(Buffer.from('中', 'utf8'));
  assert.ok(cut >= 0, 'fixture bug: the code point is not in the body');
  const split = cut + 2; // inside the 3-byte sequence

  const sock = net.connect(port, '127.0.0.1');
  sock.setNoDelay(true);
  await new Promise((resolve, reject) => {
    sock.once('connect', resolve);
    sock.once('error', reject);
  });
  // Read the raw HTTP answer: it is the completion signal for the PUT.
  const httpAnswer = new Promise((resolve) => {
    let text = '';
    sock.on('data', (chunk) => { text += chunk.toString(); });
    sock.on('end', () => resolve(text));
  });
  sock.write(
    `PUT /config HTTP/1.1\r\n` +
    `host: 127.0.0.1:${port}\r\n` +
    `authorization: Bearer ${SERVICE_TOKEN}\r\n` +
    `content-type: application/json\r\n` +
    `content-length: ${body.length}\r\n` +
    `connection: close\r\n` +
    `\r\n`,
  );
  sock.write(body.subarray(0, split));
  await sleep(150);
  sock.write(body.subarray(split));
  sock.end();

  const answer = await withDeadline(httpAnswer, 15000, 'chunked PUT answer');
  assert.match(answer, /^HTTP\/1\.1 200\b/, `the PUT was refused: ${answer.slice(0, 200)}`);
  const view = await serviceCall(port, 'GET', '/config');
  assert.ok(!view.json.chatId.includes('\uFFFD'),
    `chatId was mangled: ${JSON.stringify(view.json.chatId)}`);
  assert.equal(view.json.chatId, chatId);
});

test('the Telegram response decoder keeps multi-byte characters intact', async (t) => {
  const { port } = await withService(t, {}, {
    status: 400,
    body: JSON.stringify({ ok: false, description: 'BAD 中 TOKEN' }),
  });

  await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });

  assert.equal(answer.json?.ok, false);
  assert.ok(
    typeof answer.json?.error === 'string' && answer.json.error.includes('BAD 中 TOKEN'),
    `expected the full refused description through the seam, got ${JSON.stringify(answer.json)}`,
  );
  assert.ok(
    !answer.json.error.includes('\uFFFD'),
    `the error text was mangled: ${JSON.stringify(answer.json.error)}`,
  );
});

test('a stale startup locale read must not overwrite a newer header observation', async (t) => {
  // The startup readLocale is held; while it is pending, a request header
  // records a newer locale. When the stale read finally resolves, the shared
  // fallback must keep the newer observation — a header-less request after
  // that must follow it, not the stale read result.
  const { host, port, releaseLocaleReads, stderr } = await withService(t, { holdLocaleReads: true });
  assert.ok(await waitFor(() => host.state.localeReads >= 1, 10000), 'the startup locale read never arrived');

  await serviceCall(port, 'POST', '/test', { text: 'hello' }, { 'x-openchamber-locale': 'ja' });
  releaseLocaleReads();
  // Let the stale read settle (and, if unguarded, overwrite the cache).
  await sleep(300);

  // A header-less request now follows the shared fallback: it must use the
  // newer header observation, never the stale startup read.
  await serviceCall(port, 'POST', '/test', { text: 'again' });
  const log = stderr();
  assert.equal(
    (log.match(/outgoing \(ja\)/g) ?? []).length, 2,
    `the header-less request did not follow the newer observation: ${log.slice(-800)}`,
  );
  assert.ok(!log.includes('outgoing (en)'), `the stale startup read overwrote the cache: ${log.slice(-800)}`);
});

test('an out-of-order locale read cannot overwrite a newer accepted locale', async (t) => {
  // Two reads overlap: the newer one (a request) answers 'ja' first, the older
  // startup read answers 'en' afterwards. An accepted write must count as an
  // observation, otherwise the older read still passes the guard and overwrites.
  const { host, port, stderr, releaseLocaleReadAt } = await withService(
    t, { holdLocaleReads: true, localeReadLocales: ['en', 'ja'] },
  );
  assert.ok(await waitFor(() => host.state.localeReads >= 1, 10000), 'the startup locale read never arrived');

  const second = serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.ok(await waitFor(() => host.state.localeReads >= 2, 5000), 'the request never read the locale');

  releaseLocaleReadAt(1); // the newer read resolves first, with 'ja'
  await second;
  releaseLocaleReadAt(0); // the older startup read resolves after, with 'en'
  await sleep(300);

  await serviceCall(port, 'POST', '/test', { text: 'again' });
  const log = stderr();
  assert.ok(log.includes('outgoing (ja)'), `the newer locale was not cached: ${log.slice(-800)}`);
  assert.ok(!log.includes('outgoing (en)'), `the older read overwrote the cache: ${log.slice(-800)}`);
});

test('a newer locale read replaces an older read that resolved first', async (t) => {
  // Two reads overlap: the older startup read answers 'en' first, the newer
  // request read answers 'ja' afterwards. Query ordering is tracked separately
  // from header observations, so the newer query must still replace the older
  // query's shared fallback instead of being rejected as stale.
  const { host, port, stderr, releaseLocaleReadAt, releaseLocaleReads } = await withService(
    t, { holdLocaleReads: true, localeReadLocales: ['en', 'ja'] },
  );
  assert.ok(await waitFor(() => host.state.localeReads >= 1, 10000), 'the startup locale read never arrived');

  const second = serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.ok(await waitFor(() => host.state.localeReads >= 2, 5000), 'the request never read the locale');

  releaseLocaleReadAt(0); // the older startup read resolves first, with 'en'
  await sleep(300);
  releaseLocaleReads(); // the newer request read resolves after, with 'ja'
  await second;
  await sleep(100);

  await serviceCall(port, 'POST', '/test', { text: 'again' });
  const log = stderr();
  assert.equal(
    (log.match(/outgoing \(ja\)/g) ?? []).length, 2,
    `the newer query result was not cached: ${log.slice(-800)}`,
  );
  assert.ok(!log.includes('outgoing (en)'), `the older query result was not replaced: ${log.slice(-800)}`);
});

test('an oversized custom template is refused at save time, not silently truncated', async (t) => {
  const { TEMPLATE_MAX } = await import('../build/template.mjs');
  const { port } = await withService(t, {});
  const saved = await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    tplFinished: 'x'.repeat(TEMPLATE_MAX + 1),
  });
  assert.equal(saved.status, 400);
  assert.match(saved.json?.error ?? '', /template exceeds/i);
});

test('a refusal reason is inserted literally into the message', async (t) => {
  // String.replace interprets $-patterns in the replacement text; the reason
  // must go through the callback-based fmt so '$&' stays literal.
  const { port } = await withService(t, {}, {
    status: 200,
    body: JSON.stringify({ ok: false, description: 'bad $& description' }),
  });
  await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.equal(answer.json?.ok, false);
  assert.match(answer.json?.error ?? '', /\$& description/);
});

test('each concurrent request keeps its own locale header', async (t) => {
  const { port, stderr } = await withService(t);
  await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });

  // A's headers land first but its body is held back mid-flight, so A's locale
  // can only resolve after B has arrived — the exact interleaving a shared
  // locale cache would corrupt (A would pick up B's language).
  const bodyA = Buffer.from(JSON.stringify({ text: 'first' }), 'utf8');
  const sock = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    sock.once('connect', resolve);
    sock.once('error', reject);
  });
  sock.write(
    `POST /test HTTP/1.1\r\n` +
    `host: 127.0.0.1:${port}\r\n` +
    `authorization: Bearer ${SERVICE_TOKEN}\r\n` +
    `content-type: application/json\r\n` +
    `x-openchamber-locale: en\r\n` +
    `content-length: ${bodyA.length}\r\n` +
    `connection: close\r\n` +
    `\r\n`,
  );
  sock.write(bodyA.subarray(0, 4)); // hold the body: A stays pending on readBody

  // B arrives and completes fully while A is still waiting for its body.
  const b = await fetch(`http://127.0.0.1:${port}/test`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${SERVICE_TOKEN}`,
      'content-type': 'application/json',
      'x-openchamber-locale': 'de',
    },
    body: JSON.stringify({ text: 'second' }),
  });
  await b.text();

  // Now complete A's body: its locale must still be its own header value.
  const aAnswer = new Promise((resolve, reject) => {
    let text = '';
    sock.on('data', (chunk) => { text += chunk.toString(); });
    sock.once('end', () => resolve(text));
    sock.once('error', reject);
  });
  sock.write(bodyA.subarray(4));
  assert.match(await withDeadline(aAnswer, 15000, 'held-back request A'), /^HTTP\/1\.1 200\b/, 'the held-back request A was refused');

  const stderrLog = stderr();
  assert.match(stderrLog, /outgoing \(en\)/);
  assert.match(stderrLog, /outgoing \(de\)/);
  // The German request must not have produced two German messages.
  assert.equal((stderrLog.match(/outgoing \(de\)/g) ?? []).length, 1);
});

test('a clear issued while a warning is in flight is still published', async (t) => {
  // The startup warning's status.set response is held until the test says so,
  // so the PUT below always lands inside the in-flight window.
  const { host, port, releaseStatusSet } = await withService(t, { holdFirstStatusSet: true });

  const started = await waitFor(() => host.state.statusSets.length >= 1, 10000);
  assert.ok(started, 'the startup warning never reached the host');

  const saved = await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  assert.equal(saved.status, 200);

  releaseStatusSet();
  const settled = await waitFor(() => host.state.statusSets.length >= 2, 5000);
  assert.ok(settled, 'the clear was suppressed by the in-flight warning');
  assert.equal(host.state.statusSets.at(-1), null, 'the last publication must clear the card');
});

test('a response that dies after the headers is reported uncertain, not retried', async (t) => {
  const { port, telegramState } = await withService(t, {}, {
    abortAfterHeaders: true,
  });

  await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });

  assert.equal(answer.json?.ok, false);
  assert.match(answer.json?.error ?? '', /may have been delivered/i);
  assert.equal(
    telegramState.requestCount, 1,
    `the uncertain POST was retried (${telegramState.requestCount} requests)`,
  );
});

test('a request that dies after the POST was sent is not retried', async (t) => {
  const { port, telegramState } = await withService(t, {}, { killAfterRequest: true });
  await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.equal(answer.json?.ok, false);
  assert.match(answer.json?.error ?? '', /may have been delivered/i);
  assert.equal(telegramState.requestCount, 1,
    `the POST was retried (${telegramState.requestCount} requests)`);
});

test('an invalid custom template is refused at save time', async (t) => {
  const { port } = await withService(t, {});
  const bad = await serviceCall(port, 'PUT', '/config', { tplFinished: 'done {reop}' });
  assert.equal(bad.status, 400);
  assert.match(bad.json?.error ?? '', /reop/);
  const ok = await serviceCall(port, 'PUT', '/config', { tplFinished: '<placeholder:evFinished></placeholder> done: {title}' });
  assert.equal(ok.status, 200);
  const view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.tplFinished, '<placeholder:evFinished></placeholder> done: {title}');
});

test('a custom template replaces the built-in message for its event', async (t) => {
  const { port, stderr } = await withService(t, {});
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    tplFinished: '<placeholder:evFinished></placeholder> done: {title} reply: {reply}',
  });
  await serviceCall(port, 'POST', '/session-events', finishedEvent('T', 'R'));
  const rendered = await waitFor(() => stderr().includes('done: T reply: R'), 5000);
  assert.ok(rendered, `the custom template was not rendered: ${stderr().slice(-800)}`);
});

const judgeReplyHandler = (req, res, body) => {
  const reply = body?.state?.reply ?? '';
  const choice = reply.includes('RELAY') ? 'relay' : reply.includes('QUESTION') ? 'question' : 'complete';
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ answers: { message_kind: { choice } } }));
};

test('the judge splits turn-finished into relay, complete and question', async (t) => {
  const judge = await startFakeJudge(judgeReplyHandler);
  t.after(() => judge.close());
  const { port, telegramState } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  const saved = await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    messageLocale: 'en',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nFINISHED {title}',
    tplQuestion: '<placeholder:evQuestion></placeholder>\nQUESTION {reply}',
  });
  assert.equal(saved.status, 200);

  // serviceCall resolves only after the send completed, so the recorded
  // Telegram requests are the delivery proof — no debug-log wait needed.
  const relay = await serviceCall(port, 'POST', '/session-events', finishedEvent('T-relay', 'RELAY now'));
  assert.equal(relay.json?.ok, true);
  assert.equal(telegramState.requests.length, 1, 'relay must send exactly one message');
  assert.match(telegramState.requests[0].body, /📣 Status update/);
  assert.ok(!telegramState.requests[0].body.includes('RELAY now'), 'the relay push must not forward the reply body');

  await serviceCall(port, 'POST', '/session-events', finishedEvent('T-complete', 'COMPLETE now'));
  assert.equal(telegramState.requests.length, 2);
  assert.match(telegramState.requests[1].body, /FINISHED T-complete/);

  await serviceCall(port, 'POST', '/session-events', finishedEvent('T-question', 'QUESTION now'));
  assert.equal(telegramState.requests.length, 3);
  assert.match(telegramState.requests[2].body, /QUESTION QUESTION now/);
});

test('sub-agent turn outcomes are not pushed, while their blocking asks still are', async (t) => {
  const { port, telegramState } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    tplFinished: '<placeholder:evFinished></placeholder>\nMAIN {title}',
  });
  const subEvent = (type, content) => ({
    v: 1,
    requestId: 'http-test-request',
    event: {
      id: 'http-test-event',
      type,
      at: Date.now(),
      session: { id: 'http-test-sub-session', parentId: 'http-test-session' },
      project: { directory: path.join(repo, 'tests') },
      linked: [],
    },
    content,
  });

  // A sub-agent's turn outcomes fold into the main session's turn: answering
  // ok without sending keeps the host from dropping the event.
  const finished = await serviceCall(port, 'POST', '/session-events', subEvent('turn-finished', {
    type: 'turn-finished', sessionTitle: 'Sub', reply: 'done', replyTruncated: false,
  }));
  assert.equal(finished.status, 200);
  assert.equal(finished.json?.ok, true);
  const failed = await serviceCall(port, 'POST', '/session-events', subEvent('turn-failed', {
    type: 'turn-failed', sessionTitle: 'Sub', error: { type: 'x', message: 'boom' },
  }));
  assert.equal(failed.json?.ok, true);
  assert.equal(telegramState.requests.length, 0, 'sub-agent turn outcomes must not be pushed');

  // A blocking ask from a sub-agent session still notifies: the main turn
  // waits on the user, so silence would strand the pipeline.
  const asked = await serviceCall(port, 'POST', '/session-events', subEvent('question-asked', {
    type: 'question-asked', sessionTitle: 'Sub', ask: { kind: 'page', id: 'q1', title: 'which branch?' },
  }));
  assert.equal(asked.json?.ok, true);
  assert.equal(telegramState.requests.length, 1, 'a sub-agent blocking ask must still be pushed');
  assert.match(telegramState.requests[0].body, /which branch\?/);

  // The filter is scoped to sub-agent sessions: the main session still pushes.
  await serviceCall(port, 'POST', '/session-events', finishedEvent('Main', 'COMPLETE now'));
  assert.equal(telegramState.requests.length, 2, 'the main session must still be pushed');
  assert.match(telegramState.requests[1].body, /MAIN Main/);
});

test('a judge failure falls back to the finished notification', async (t) => {
  let mode = 'invalid';
  const judge = await startFakeJudge((req, res) => {
    if (mode === 'invalid') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answers: { message_kind: { choice: 'bogus' } } }));
    } else {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
    }
  });
  t.after(() => judge.close());
  const { port, stderr } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nFINISHED {title}',
  });
  await serviceCall(port, 'POST', '/session-events', finishedEvent('D1', 'x'));
  assert.ok(await waitFor(() => stderr().includes('FINISHED D1'), 5000), stderr().slice(-500));
  mode = 'http500';
  await serviceCall(port, 'POST', '/session-events', finishedEvent('D2', 'y'));
  assert.ok(await waitFor(() => stderr().includes('FINISHED D2'), 5000), stderr().slice(-500));
});

test('an exhausted judge budget still sends within the delivery window', { timeout: 30000 }, async (t) => {
  const judge = await startFakeJudge((req, res) => {
    setTimeout(() => {
      try {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ answers: { message_kind: { choice: 'complete' } } }));
      } catch { /* client gone */ }
    }, 6000);
  });
  t.after(() => judge.close());
  const { port, telegramState, stderr } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nFINISHED {title}',
  });
  const started = Date.now();
  const result = await serviceCall(port, 'POST', '/session-events', finishedEvent('Slow', 'slow reply'));
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 9500, `judge + send exceeded the window: ${elapsed}ms`);
  assert.equal(result.json?.ok, true, `the fallback notification was not delivered: ${JSON.stringify(result.json)}`);
  assert.equal(telegramState.requests.length, 1, 'the fallback notification must be sent exactly once');
  assert.ok(await waitFor(() => stderr().includes('FINISHED Slow'), 5000), stderr().slice(-500));
});

test('a hung proxy cannot push judge + send past the delivery window', { timeout: 30000 }, async (t) => {
  const judge = await startFakeJudge((req, res) => {
    setTimeout(() => {
      try {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ answers: { message_kind: { choice: 'complete' } } }));
      } catch { /* client gone */ }
    }, 6000);
  });
  t.after(() => judge.close());
  const proxy = await startHangingProxy();
  t.after(() => proxy.close());
  const { port } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  const saved = await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    proxy: `http://127.0.0.1:${proxy.port}`,
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nPROXY {title}',
  });
  assert.equal(saved.status, 200);
  const started = Date.now();
  const result = await serviceCall(port, 'POST', '/session-events', finishedEvent('ProxyHang', 'slow reply'));
  const elapsed = Date.now() - started;
  assert.equal(result.status, 200);
  assert.ok(elapsed < 10000, `judge + hung proxy send exceeded the window: ${elapsed}ms`);
});

test('a slow event body skips classification and still delivers within the window', { timeout: 30000 }, async (t) => {
  // A judge that never answers: if classification ran at all it would burn
  // its whole timeout and starve the send. The body is dribbled so ~7.5s of
  // the 10s window elapse before reading finishes, leaving less than the
  // delivery reserve — classification must be skipped and the finished
  // notification must still go out.
  const judge = await startFakeJudge(() => {});
  t.after(() => judge.close());
  const { port, telegramState, stderr } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nSLOW {title}',
  });
  const event = Buffer.from(JSON.stringify(finishedEvent('SlowBody', 'reply')), 'utf8');
  const sock = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    sock.once('connect', resolve);
    sock.once('error', reject);
  });
  const httpAnswer = new Promise((resolve) => {
    let text = '';
    sock.on('data', (chunk) => { text += chunk.toString(); });
    sock.on('end', () => resolve(text));
  });
  sock.write(
    `POST /session-events HTTP/1.1\r\n` +
    `host: 127.0.0.1:${port}\r\n` +
    `authorization: Bearer ${SERVICE_TOKEN}\r\n` +
    `content-type: application/json\r\n` +
    `content-length: ${event.length}\r\n` +
    `connection: close\r\n` +
    `\r\n`,
  );
  sock.write(event.subarray(0, 2));
  await sleep(7500);
  sock.write(event.subarray(2));
  // No sock.end(): content-length already completes the body server-side, and
  // a client FIN across a multi-second body gap races the response. The socket
  // stays open; the server closes it after answering (connection: close).
  const answer = await withDeadline(httpAnswer, 15000, 'slow-body answer');
  assert.match(
    answer,
    /^HTTP\/1\.1 200\b/,
    `the slow event was refused: ${answer.slice(0, 120)}\nstderr: ${stderr().slice(-600)}`,
  );
  assert.equal(judge.requests.length, 0, 'classification must be skipped when the budget is exhausted');
  assert.equal(telegramState.requests.length, 1, 'the finished notification must still be delivered');
});

test('an in-flight judge decision uses the config snapshot from request entry', async (t) => {
  // Judge A holds its answer until the test releases it, so the config change
  // below is guaranteed to land while the classification is still in flight.
  let releaseJudgeA = null;
  const judgeA = await startFakeJudge((req, res) => {
    releaseJudgeA = () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answers: { message_kind: { choice: 'complete' } } }));
    };
  });
  const judgeB = await startFakeJudge((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers: { message_kind: { choice: 'question' } } }));
  });
  t.after(() => judgeA.close());
  t.after(() => judgeB.close());
  const { port, stderr } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judgeA.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nSNAPA {title}',
    tplQuestion: '<placeholder:evQuestion></placeholder>\nSNAPQ {reply}',
  });
  const pending = serviceCall(port, 'POST', '/session-events', finishedEvent('Snap', 'hello'));
  assert.ok(await waitFor(() => judgeA.requests.length >= 1, 5000), 'judge A never called');
  assert.ok(releaseJudgeA, 'judge A received a request but stored no release callback');
  const changed = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: false,
    judgeUrl: `http://127.0.0.1:${judgeB.port}/systemone`,
    tplFinished: '<placeholder:evFinished></placeholder>\nSNAPB {title}',
  });
  assert.equal(changed.status, 200);
  releaseJudgeA?.();
  await pending;
  assert.ok(await waitFor(() => stderr().includes('SNAPA Snap'), 5000), stderr().slice(-600));
  assert.ok(!stderr().includes('SNAPB Snap'));
  assert.equal(judgeB.requests.length, 0);
});

test('the service refuses an incomplete judge config and does not write it', async (t) => {
  const { port } = await withService(t, {});
  const bad = await serviceCall(port, 'PUT', '/config', { judgeEnabled: true, judgeFormat: 'systemone' });
  assert.equal(bad.status, 400);
  const view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeEnabled, false);
  const badFormat = await serviceCall(port, 'PUT', '/config', { judgeFormat: 'bogus' });
  assert.equal(badFormat.status, 400);
  const badUrl = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone', judgeUrl: 'ftp://x', judgeKey: 'k', judgeModel: 'm',
  });
  assert.equal(badUrl.status, 400);
  const ok = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone', judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  assert.equal(ok.status, 200);
  const emptyFormat = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: '', judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  assert.equal(emptyFormat.status, 200);
});

test('the judge key is masked and an empty value keeps the stored one', async (t) => {
  const { port } = await withService(t, {});
  const saved = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'super-secret-judge-key', judgeModel: 'm',
  });
  assert.equal(saved.status, 200);
  const view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeKeySet, true);
  assert.ok(typeof view.json.judgeKeyMask === 'string' && view.json.judgeKeyMask.length > 0);
  assert.ok(!view.json.judgeKeyMask.includes('super-secret-judge-key'));
  assert.ok(!('judgeKey' in view.json));
  await serviceCall(port, 'PUT', '/config', { judgeKey: '' });
  const after = await serviceCall(port, 'GET', '/config');
  assert.equal(after.json.judgeKeySet, true);
});

test('GET /config reports the derived judgeSource', async (t) => {
  const { port, homeDir } = await withService(t, {});
  let view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'none');
  writeClientJudgeConfig(homeDir, { source: 'custom' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm' },
  });
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'client');
  assert.equal(view.json.judgeUrl, 'http://127.0.0.1:8/systemone');
  assert.equal(view.json.judgeModel, 'cm');
  await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'panel');
  writeClientJudgeConfig(homeDir, { source: 'off' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm' },
  });
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'off');
});

test('the config view reports whether a usable client judge config exists', async (t) => {
  const { port, homeDir } = await withService(t, {});
  let view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeClientAvailable, false);

  writeClientJudgeConfig(homeDir, { source: 'custom' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm' },
  });
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'client');
  assert.equal(view.json.judgeClientAvailable, true);

  // A complete panel config wins the selection, but the client config stays
  // available as the fallback the panel validation must know about.
  await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'panel');
  assert.equal(view.json.judgeClientAvailable, true);

  // source:off is an explicit opt-out, not a fallback source.
  writeClientJudgeConfig(homeDir, { source: 'off' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm' },
  });
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeClientAvailable, false);
});

test('source=off is an opt-out and does not require panel judge fields', async (t) => {
  const { port, homeDir } = await withService(t, {});
  writeClientJudgeConfig(homeDir, { source: 'off' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm' },
  });
  const saved = await serviceCall(port, 'PUT', '/config', { judgeEnabled: true });
  assert.equal(saved.status, 200);
  const view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'off');
});

test('a client source=off opt-out makes zero judge requests and still sends', async (t) => {
  const judge = await startFakeJudge(judgeReplyHandler);
  t.after(() => judge.close());
  const { port, stderr, homeDir } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nOFFDONE {title}',
  });
  writeClientJudgeConfig(homeDir, { source: 'off' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm' },
  });
  await serviceCall(port, 'POST', '/session-events', finishedEvent('Off', 'hello'));
  assert.ok(await waitFor(() => stderr().includes('OFFDONE Off'), 5000), stderr().slice(-500));
  assert.equal(judge.requests.length, 0);
});

test('the panel view echoes client judge config and a complete panel config overrides it', async (t) => {
  const { port, homeDir } = await withService(t, {});
  writeClientJudgeConfig(homeDir, { source: 'custom' }, {
    version: 1,
    endpoint: { url: 'http://127.0.0.1:8/systemone', model: 'cm', key: 'ck' },
  });
  let view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'client');
  assert.equal(view.json.judgeUrl, 'http://127.0.0.1:8/systemone');
  assert.equal(view.json.judgeModel, 'cm');
  assert.ok(typeof view.json.judgeKeyMask === 'string' && view.json.judgeKeyMask.length > 0);
  assert.ok(!('judgeKey' in view.json));
  const saved = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  assert.equal(saved.status, 200);
  view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeSource, 'panel');
});

test('a scheme-less judge URL is saved normalized and used by classification', async (t) => {
  const judge = await startFakeJudge(judgeReplyHandler);
  t.after(() => judge.close());
  const { port, stderr } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  const saved = await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42', messageLocale: 'en',
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: `127.0.0.1:${judge.port}/systemone`,
    judgeKey: 'jk', judgeModel: 'jm',
    tplFinished: '<placeholder:evFinished></placeholder>\nNORM {title}',
  });
  assert.equal(saved.status, 200);
  const view = await serviceCall(port, 'GET', '/config');
  assert.equal(view.json.judgeUrl, `http://127.0.0.1:${judge.port}/systemone`);
  const event = await serviceCall(port, 'POST', '/session-events', finishedEvent('Norm', 'COMPLETE now'));
  assert.equal(event.json?.ok, true);
  assert.equal(judge.requests.length, 1);
  assert.equal(judge.requests[0].url, '/systemone');
  assert.ok(judge.requests[0].body?.state?.reply?.includes('COMPLETE now'));
  assert.ok(await waitFor(() => stderr().includes('NORM Norm'), 5000), stderr().slice(-500));
});

test('saving an enabled judge with a key over remote plaintext HTTP is refused', async (t) => {
  const { port } = await withService(t, {});
  const saved = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://192.0.2.1/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  assert.equal(saved.status, 400);
  assert.match(saved.json?.error ?? '', /https/i);

  const loopback = await serviceCall(port, 'PUT', '/config', {
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeKey: 'k', judgeModel: 'm',
  });
  assert.equal(loopback.status, 200);
});

test('a proxy with malformed percent-encoded credentials is refused cleanly', async (t) => {
  const { port } = await withService(t, {});
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    proxy: 'http://bad%ZZ:pass@127.0.0.1:9',
  });
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.equal(answer.json?.ok, false);
  assert.match(answer.json?.error ?? '', /proxy|encode|percent/i);
});

test('a turn-finished event with a maximum-length reply is accepted and delivered', async (t) => {
  const { SESSION_EVENT_REPLY_MAX } = await import('@openchamber/sdk');
  const { port, telegramState } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    tplFinished: '<placeholder:evFinished></placeholder>\n{title}',
  });
  // A reply at the SDK's limit, plus multi-byte characters so UTF-8 bytes
  // exceed the character count by a wide margin.
  const reply = '中'.repeat(SESSION_EVENT_REPLY_MAX);
  const result = await serviceCall(port, 'POST', '/session-events', finishedEvent('Big', reply));
  assert.equal(result.status, 200);
  assert.equal(result.json?.ok, true, `large event was dropped: ${JSON.stringify(result.json)}`);
  // The recorded Telegram request is the delivery proof, not the debug log.
  assert.equal(telegramState.requests.length, 1, 'the large event must be delivered exactly once');
  assert.match(telegramState.requests[0].body, /Big/);
});

test('a non-judge session event also stays inside the delivery window', { timeout: 30000 }, async (t) => {
  const proxy = await startHangingProxy();
  t.after(() => proxy.close());
  const { port } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) });
  await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    proxy: `http://127.0.0.1:${proxy.port}`,
  });
  const started = Date.now();
  const result = await serviceCall(port, 'POST', '/session-events', finishedEvent('NoJudge', 'hello'));
  const elapsed = Date.now() - started;
  assert.equal(result.status, 200);
  assert.ok(elapsed < 10000, `non-judge send exceeded the window: ${elapsed}ms`);
});

test('a plaintext proxy with credentials is refused before connecting', async (t) => {
  const { port } = await withService(t, {});
  const saved = await serviceCall(port, 'PUT', '/config', {
    botToken: '123:abc', chatId: '42',
    proxy: 'http://user:pass@192.0.2.1:8080',
  });
  assert.equal(saved.status, 200);
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.equal(answer.json?.ok, false);
  assert.match(answer.json?.error ?? '', /plaintext HTTP/);
});

test('an empty HTTPS_PROXY does not shadow a valid HTTP_PROXY', async (t) => {
  // A defined-but-empty variable must be skipped, not selected: `??` picks the
  // first *defined* value, so an empty HTTPS_PROXY would silently disable the
  // working HTTP_PROXY and send everything direct instead of through it.
  const { port } = await withService(t, {}, { status: 200, body: JSON.stringify({ ok: true, result: {} }) }, {
    HTTPS_PROXY: '',
    HTTP_PROXY: 'http://127.0.0.1:9',
  });
  await serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  const answer = await serviceCall(port, 'POST', '/test', { text: 'hello' });
  assert.equal(answer.json?.ok, false, `the send went direct instead of through HTTP_PROXY: ${JSON.stringify(answer.json)}`);
  assert.match(answer.json?.error ?? '', /proxy/i);
});

test('the unconfigured event branch republishes from the current disk config', async (t) => {
  const { host, port, releaseLocaleReads } = await withService(t, { holdLocaleReads: true });
  // Startup (#1), the event (#2) and the PUT (#3) each park on a locale read.
  // The PUT writes the config to disk before its own read, so once all three
  // have arrived, releasing lets the event reread a now-configured disk.
  const pending = serviceCall(port, 'POST', '/session-events', finishedEvent('Race', 'hello'));
  assert.ok(await waitFor(() => host.state.localeReads >= 2, 5000), 'the event never read the locale');
  const saved = serviceCall(port, 'PUT', '/config', { botToken: '123:abc', chatId: '42' });
  assert.ok(await waitFor(() => host.state.localeReads >= 3, 5000), 'the PUT never reached its locale read');
  releaseLocaleReads();
  assert.equal((await saved).status, 200);
  const answer = await pending;
  assert.equal(answer.json?.ok, false);
  await sleep(300);
  // The event rereads a configured disk and publishes null, so no warning is published.
  const warnings = host.state.statusSets.filter((s) => s !== null);
  assert.equal(warnings.length, 0, `stale snapshot republished a warning: ${JSON.stringify(host.state.statusSets)}`);
});

test('the unconfigured warning is published in the caller-resolved message locale', async (t) => {
  // 把 messageLocale 写成非 en 并留空凭据，触发未配置 warning。断言发布的文案
  // 为 de 的 needsConfig 串——固化 publishNeedsConfigFromDisk 用调用方传入的
  // locale，而非统一取磁盘或统一取请求 locale。
  // 竞态规避：启动期 messageLocale 为空 → 宿主 locale 'en'，会先发布一条 en
  // warning；故等待「de 串出现」这一确定条件（只有 PUT 路径会发布 de），
  // 而非「任一非 null」，避免 .at(-1) 在 en/de 间竞态。
  const { host, port } = await withService(t, {});
  const { stringsFor } = await import('../build/i18n.mjs');
  const deWarning = stringsFor('de').needsConfig;
  await serviceCall(port, 'PUT', '/config', { botToken: '', chatId: '', messageLocale: 'de' });
  const seen = await waitFor(() => host.state.statusSets.includes(deWarning), 10000);
  assert.ok(seen, `the de warning never published: ${JSON.stringify(host.state.statusSets)}`);
});