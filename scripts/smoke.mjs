#!/usr/bin/env node
/**
 * Runtime smoke test for the built service bundle.
 *
 * Starts `service/main.js` exactly the way OpenChamber does (same environment
 * variables), exercises every route, and reads the outgoing text back from the
 * debug log. That makes it a check on the shipped artifact rather than on the
 * TypeScript source.
 *
 *   npm run build
 *   node scripts/smoke.mjs
 *
 * Set TG_SMOKE_PROXY if Telegram is not reachable directly from this machine:
 *   TG_SMOKE_PROXY=http://127.0.0.1:7890 node scripts/smoke.mjs
 *
 * No real message is ever sent: the bot token below is syntactically valid but
 * does not exist, so Telegram answers "Unauthorized". Receiving that answer is
 * itself the proof that the network path works.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = path.join(repo, 'service/main.js');
if (!fs.existsSync(bundle)) {
  console.error('service/main.js is not built. Run: npm run build');
  process.exit(1);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-smoke-'));
// An ephemeral port per run: overlapping smoke runs must never target (or be
// answered by) another run's service.
const freePort = async () => {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
};
const port = await freePort();
const serviceToken = 'smoke-token';
const base = `http://127.0.0.1:${port}`;
const proxy = process.env.TG_SMOKE_PROXY ?? '';
const fakeBotToken = '1235000000:AAFakeTokenUsedOnlyByTheSmokeTest00';
const secretReply = 'SECRET_REPLY_BODY_MUST_NOT_TRAVEL';
const sessionTitle = '通知功能调研';

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ::  ' + detail : ''}`);
};

const call = async (method, route, body, locale) => {
  const res = await fetch(base + route, {
    method,
    headers: {
      authorization: `Bearer ${serviceToken}`,
      'content-type': 'application/json',
      ...(locale ? { 'x-openchamber-locale': locale } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
};

/** The HTTP answer can precede the child's stderr; wait for the debug record. */
const waitForLog = async (needle, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (log.includes(needle)) return true;
    await new Promise((done) => setTimeout(done, 25));
  }
  return false;
};

/** A request in the host's wire format (SESSION_EVENTS_WIRE_VERSION = 1). */
const event = (type, directory, content, parentId = null) => ({
  v: 1,
  requestId: 'req_' + Math.random().toString(36).slice(2),
  event: {
    id: 'evt_' + Math.random().toString(36).slice(2),
    type,
    at: Date.now(),
    session: { id: 'ses_smoke', parentId },
    project: { directory },
    linked: [],
  },
  content: { type, sessionTitle, ...content },
});

const judgeServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    let reply = '';
    try { reply = JSON.parse(raw)?.state?.reply ?? ''; } catch { /* ignore */ }
    const choice = reply.includes('RELAY') ? 'relay' : reply.includes('QUESTION') ? 'question' : 'complete';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers: { message_kind: { choice } } }));
  });
});
await new Promise((resolve) => judgeServer.listen(0, '127.0.0.1', resolve));
const judgePort = judgeServer.address().port;

const child = spawn(process.execPath, [bundle], {
  env: {
    ...process.env,
    OPENCHAMBER_SERVICE_PORT: String(port),
    OPENCHAMBER_SERVICE_TOKEN: serviceToken,
    OPENCHAMBER_SERVICE_DATA_DIR: dataDir,
    HOME: dataDir,
    USERPROFILE: dataDir,
    OPENCHAMBER_LOCALE: 'en',
    TG_NOTIFIER_DEBUG: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

// Decode each stream as one UTF-8 sequence: emoji and CJK in the debug log
// can straddle chunk boundaries and turn into U+FFFD when decoded per chunk.
const stderrDecoder = new StringDecoder('utf8');
const stdoutDecoder = new StringDecoder('utf8');
let log = '';
child.stderr.on('data', (chunk) => { log += stderrDecoder.write(chunk); });
child.stdout.on('data', (chunk) => { log += stdoutDecoder.write(chunk); });

const waitReady = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (childExit) return false;
    try {
      const res = await fetch(base + '/health', {
        headers: { authorization: `Bearer ${serviceToken}` },
      });
      if (res.ok) return true;
    } catch { /* not listening yet */ }
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
};

const preview = () => JSON.stringify(log.split('\n').slice(0, 6).join(' | '));

try {
  const ready = await waitReady();
  check('starts and answers /health', ready);
  if (!ready) {
    throw new Error(
      childExit
        ? `the service exited before becoming ready (code=${childExit.code} signal=${childExit.signal})`
        : 'the service never became ready',
    );
  }

  const unauth = await fetch(base + '/health');
  check('rejects a request without the bearer token', unauth.status === 401, 'HTTP ' + unauth.status);

  const fresh = await call('GET', '/config');
  check('GET /config on a fresh install',
    fresh.status === 200 && fresh.json.configured === false, JSON.stringify(fresh.json));
  check('a fresh config exposes no token',
    fresh.json.tokenMask === '' && !('botToken' in fresh.json));

  const saved = await call('PUT', '/config', {
    botToken: fakeBotToken,
    chatId: '1306000000',
    proxy,
    messageLocale: '',
    uiLocale: 'zh-CN',
  });
  check('PUT /config reports configured', saved.json.configured === true);
  check('PUT /config returns a mask instead of the token',
    saved.json.tokenMask === `${fakeBotToken.slice(0, 4)}…${fakeBotToken.slice(-2)}`
      && !('botToken' in saved.json),
    'mask=' + saved.json.tokenMask);

  const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  check('the service persists the credential it was given', onDisk.botToken === fakeBotToken);
  check('uiLocale round-trips', onDisk.uiLocale === 'zh-CN');

  await call('PUT', '/config', { botToken: '', chatId: '999' });
  const afterEdit = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  check('an empty token keeps the stored one', afterEdit.botToken === fakeBotToken);
  check('chatId updates independently', afterEdit.chatId === '999');

  check('an unknown route is 404', (await call('POST', '/nope')).status === 404);
  check('a non-event body is refused',
    (await call('POST', '/session-events', { hello: 'world' })).status === 400);

  // The location line comes from reading .git, so build a real repository.
  const repoDir = path.join(dataDir, 'repo');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, '.git', 'HEAD'), 'ref: refs/heads/dev\n');

  log = '';
  const delivered = await call('POST', '/session-events',
    event('turn-finished', repoDir, { reply: secretReply, replyTruncated: false }), 'zh-CN');
  await waitForLog('outgoing (zh-CN)');
  check('the host language picks the message language', log.includes('outgoing (zh-CN)'));
  check('a finished turn is three lean lines',
    /✅ 任务完成\nrepo · dev\n📄 通知功能调研/.test(log.replace(/\\n/g, '\n')), preview());
  check('the agent reply body never leaves the service', !log.includes(secretReply));
  check('a delivered event gets a structured answer',
    delivered.json && typeof delivered.json.ok === 'boolean', JSON.stringify(delivered.json));

  log = '';
  await call('POST', '/session-events',
    event('turn-failed', repoDir, { error: { type: 'x', message: 'boom\n  again' } }), 'ja');
  await waitForLog('outgoing (ja)');
  check('a different host language switches the message',
    log.includes('outgoing (ja)') && /❌ タスク失敗/.test(log.replace(/\\n/g, '\n')), preview());

  // An explicit message language must beat the host language.
  await call('PUT', '/config', { messageLocale: 'de' });
  log = '';
  await call('POST', '/session-events',
    event('permission-asked', repoDir, { action: 'edit', resources: ['a.ts'], message: null }), 'ja');
  await waitForLog('outgoing (de)');
  check('an explicit message language overrides the host language',
    log.includes('outgoing (de)') && /🔐 Zustimmung nötig/.test(log.replace(/\\n/g, '\n')), preview());

  // `turn-started` is a real event type this extension does not report. It must
  // be accepted with ok rather than answered as an error, or the host would
  // count failures and start dropping events.
  // Confirm the previous debug record landed before opening a clean window,
  // so a late stderr chunk cannot leak into the silence assertion.
  await waitForLog('outgoing (de)');
  await waitForLog('---');
  log = '';
  const idle = await call('POST', '/session-events', event('turn-started', repoDir, { sessionTitle }), 'en');
  check('an event with nothing to report sends nothing', log.trim() === '');
  check('...and is still answered ok', idle.json && idle.json.ok === true, JSON.stringify(idle.json));

  // Sub-agent sessions report internal status: their turn outcomes fold into
  // the main session's turn, so they must not push a second notification. The
  // answer arrives only after the handler decides, so an empty log here proves
  // no send was attempted.
  log = '';
  const sub = await call('POST', '/session-events',
    event('turn-finished', repoDir, { reply: secretReply, replyTruncated: false }, 'ses_main'), 'en');
  check('a sub-agent turn outcome pushes nothing',
    log.trim() === '' && sub.json && sub.json.ok === true,
    `log="${log.trim()}" answer=${JSON.stringify(sub.json)}`);

  // Custom templates: the built-in layout is replaced, and the reply variable
  // is an explicit opt-in — the default-path assertion above still holds.
  await call('PUT', '/config', { messageLocale: '', tplFinished: '<placeholder:evFinished></placeholder> smoke: {title} reply: {reply}' });
  log = '';
  await call('POST', '/session-events',
    event('turn-finished', repoDir, { reply: secretReply, replyTruncated: false }), 'en');
  await waitForLog('outgoing (en)');
  check('a custom template replaces the built-in layout',
    log.includes('smoke: 通知功能调研'), preview());
  check('the reply variable is an explicit opt-in', log.includes(secretReply));

  // Message kind judge: relay sends the neutral status update, complete sends
  // the finished layout, question reclassifies to the question template with {reply}.
  await call('PUT', '/config', {
    judgeEnabled: true,
    judgeFormat: 'systemone',
    judgeUrl: `http://127.0.0.1:${judgePort}/systemone`,
    judgeKey: 'smoke-key',
    judgeModel: 'smoke-model',
    tplFinished: '<placeholder:evFinished></placeholder> smoke: {title}',
    tplQuestion: '<placeholder:evQuestion></placeholder> q: {reply}',
  });
  log = '';
  await call('POST', '/session-events',
    event('turn-finished', repoDir, { reply: 'RELAY to subagent', replyTruncated: false }), 'en');
  await waitForLog('outgoing');
  check('a relay judgement sends the neutral status update',
    log.includes('📣 Status update') && !log.includes('RELAY to subagent'), preview());

  log = '';
  await call('POST', '/session-events',
    event('turn-finished', repoDir, { reply: 'COMPLETE all done', replyTruncated: false }), 'en');
  await waitForLog('outgoing (en)');
  check('a complete judgement sends the finished layout', log.includes('smoke: 通知功能调研'), preview());

  log = '';
  await call('POST', '/session-events',
    event('turn-finished', repoDir, { reply: 'QUESTION which branch?', replyTruncated: false }), 'en');
  await waitForLog('outgoing (en)');
  check('a question judgement reclassifies to the question template',
    log.includes('q: QUESTION which branch?'), preview());

  const testRoute = await call('POST', '/test');
  check('/test returns a structured answer', testRoute.json && 'ok' in testRoute.json,
    JSON.stringify(testRoute.json));
  // The smoke token is fake: a reachable Telegram must answer Unauthorized.
  // Requiring it in every mode keeps an unreachable Telegram from passing on
  // the strength of earlier notification logs alone.
  check('Telegram itself answers the smoke token with Unauthorized',
    /Unauthorized/i.test(JSON.stringify(testRoute.json)),
    JSON.stringify(testRoute.json).slice(0, 200));
  if (!proxy) {
    console.log('note: no TG_SMOKE_PROXY set, so the proxy tunnel was not exercised.');
  }
} catch (error) {
  check('smoke run threw', false, error instanceof Error ? error.message : String(error));
} finally {
  child.kill();
  judgeServer.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

const failed = results.filter((entry) => !entry.pass);
console.log(`\nSMOKE: ${failed.length === 0 ? 'ALL_PASS' : failed.length + ' FAILURE(S)'}`);
for (const entry of failed) console.log('  - ' + entry.name + ' :: ' + entry.detail);
process.exit(failed.length === 0 ? 0 : 1);
