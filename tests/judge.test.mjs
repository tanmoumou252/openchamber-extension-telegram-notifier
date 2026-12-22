#!/usr/bin/env node
/**
 * Message-kind judge checks. Run with `npm test`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  JUDGE_TAIL_MAX,
  JUDGE_TIMEOUT_MS,
  chooseEndpoint,
  classify,
  readClientJudgeEndpoint,
  tail,
} from '../build/judge.mjs';

const isHigh = (code) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff;

test('tail returns an empty string for empty or undefined input', () => {
  assert.equal(tail(''), '');
  assert.equal(tail(undefined), '');
  assert.equal(tail('short'), 'short');
  assert.equal(tail('abcdef', 4), 'cdef');
});

test('tail drops an orphaned low surrogate at the cut boundary', () => {
  // 'x' + emoji (2 units) + 'abc': length 6, max 4 cuts between the emoji halves.
  const out = tail('x\uD83D\uDE00abc', 4);
  assert.equal(out, 'abc');
  assert.ok(!isLow(out.charCodeAt(0)));
});

test('tail drops a trailing lone high surrogate', () => {
  const out = tail('abcd\uD83D', 4);
  assert.equal(out, 'bcd');
  assert.ok(!isHigh(out.charCodeAt(out.length - 1)));
});

test('tail drops a trailing lone high surrogate in short text too', () => {
  const out = tail('abc\uD83D', 4);
  assert.equal(out, 'abc');
  assert.ok(!isHigh(out.charCodeAt(out.length - 1)));
});

test('tail keeps the configured default window and the constant is 2000', () => {
  assert.equal(JUDGE_TAIL_MAX, 2000);
  const long = 'a'.repeat(3000) + 'TAIL';
  assert.equal(tail(long).length, 2000);
  assert.ok(tail(long).endsWith('TAIL'));
});

const withHome = async (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-judge-home-'));
  const prevHome = process.env.HOME;
  const prevUser = process.env.USERPROFILE;
  process.env.HOME = dir;
  process.env.USERPROFILE = dir;
  try {
    return await fn(dir);
  } finally {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevUser === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUser;
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

const writeClient = (dir, classification, endpoint) => {
  const oc = path.join(dir, '.config', 'openchamber');
  fs.mkdirSync(oc, { recursive: true });
  if (classification !== undefined) {
    fs.writeFileSync(
      path.join(oc, 'classification.json'),
      typeof classification === 'string' ? classification : JSON.stringify(classification),
    );
  }
  if (endpoint !== undefined) {
    fs.writeFileSync(
      path.join(oc, 'classifier-endpoint.json'),
      typeof endpoint === 'string' ? endpoint : JSON.stringify(endpoint),
    );
  }
};

test('readClientJudgeEndpoint reads a valid client classifier config', async () => {
  await withHome(async (dir) => {
    writeClient(dir, { source: 'custom' }, {
      version: 1,
      endpoint: { url: 'http://127.0.0.1:9/systemone', model: 'm', key: 'k' },
    });
    const found = readClientJudgeEndpoint();
    assert.equal(found?.url, 'http://127.0.0.1:9/systemone');
    assert.equal(found?.model, 'm');
    assert.equal(found?.key, 'k');
  });
});

test('readClientJudgeEndpoint treats source=off as an explicit opt-out', async () => {
  await withHome(async (dir) => {
    writeClient(dir, { source: 'off' }, {
      version: 1,
      endpoint: { url: 'http://127.0.0.1:9/systemone', model: 'm' },
    });
    assert.equal(readClientJudgeEndpoint(), 'disabled');
  });
});

test('readClientJudgeEndpoint rejects malformed or unsupported client config', async () => {
  await withHome(async (dir) => {
    writeClient(dir, '{not json', {
      version: 1,
      endpoint: { url: 'http://127.0.0.1:9', model: 'm' },
    });
    assert.equal(readClientJudgeEndpoint(), null);
  });
  await withHome(async (dir) => {
    writeClient(dir, { source: 'custom' }, {
      version: 2,
      endpoint: { url: 'http://127.0.0.1:9', model: 'm' },
    });
    assert.equal(readClientJudgeEndpoint(), null);
  });
  await withHome(async (dir) => {
    writeClient(dir, { source: 'custom' }, {
      version: 1,
      endpoint: { model: 'm' },
    });
    assert.equal(readClientJudgeEndpoint(), null);
  });
  await withHome(async (dir) => {
    writeClient(dir, { source: 'custom' }, {
      version: 1,
      endpoint: { url: 'http://127.0.0.1:9', model: 'm', format: 'gemini' },
    });
    assert.equal(readClientJudgeEndpoint(), null);
  });
  await withHome(async () => {
    assert.equal(readClientJudgeEndpoint(), null);
  });
});

const panelComplete = {
  format: 'systemone',
  url: 'http://127.0.0.1:7/systemone',
  key: 'pk',
  model: 'pm',
};

test('chooseEndpoint prefers the panel, falls back to the client, honours opt-out', () => {
  const client = { url: 'http://127.0.0.1:9', model: 'cm', key: 'ck' };
  assert.deepEqual(chooseEndpoint(client, panelComplete), {
    source: 'panel',
    url: panelComplete.url,
    model: panelComplete.model,
    key: panelComplete.key,
    format: 'systemone',
  });
  assert.deepEqual(chooseEndpoint(client, { format: 'systemone', url: '', key: '', model: '' }), {
    source: 'client',
    ...client,
  });
  assert.equal(chooseEndpoint('disabled', panelComplete), 'disabled');
  assert.deepEqual(chooseEndpoint(null, panelComplete), {
    source: 'panel',
    url: panelComplete.url,
    model: panelComplete.model,
    key: panelComplete.key,
    format: 'systemone',
  });
  assert.equal(chooseEndpoint(null, { format: 'systemone', url: '', key: '', model: '' }), null);
  assert.equal(chooseEndpoint(null, { format: 'bogus', url: 'http://x', key: 'k', model: 'm' }), null);
  assert.deepEqual(chooseEndpoint(null, { ...panelComplete, format: '' }), {
    source: 'panel',
    url: panelComplete.url,
    model: panelComplete.model,
    key: panelComplete.key,
    format: 'systemone',
  });
});

test('classify strips brackets from an IPv6 loopback hostname', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers: { message_kind: { choice: 'complete' } } }));
  });
  // Environments with IPv6 disabled fail listen with EADDRNOTAVAIL; without an
  // error listener the server emits an unhandled 'error' and the await never
  // settles. Probe first and skip instead of crashing an unrelated CI.
  const listenError = await new Promise((resolve) => {
    server.once('error', resolve);
    server.listen(0, '::1', () => {
      server.removeListener('error', resolve);
      resolve(null);
    });
  });
  if (listenError) {
    t.skip(`IPv6 loopback unavailable: ${listenError.code ?? listenError.message}`);
    return;
  }
  try {
    const choice = await classify({
      endpoint: { url: `http://[::1]:${server.address().port}/systemone`, model: 'm', key: 'k' },
      reply: 'r', title: 't', timeoutMs: 1000,
    });
    assert.equal(choice, 'complete');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('classify refuses a judge API key over plaintext HTTP to a non-loopback host', async () => {
  await assert.rejects(
    () => classify({
      endpoint: { url: 'http://192.0.2.1:9/systemone', model: 'm', key: 'secret' },
      reply: 'r', title: 't', timeoutMs: 100,
    }),
    /plaintext HTTP/,
  );
});

const startJudgeServer = async (handler) => {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { body = null; }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body, raw });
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

test('classify posts the systemone object-shaped payload and parses the keyed answer', async () => {
  const server = await startJudgeServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers: { message_kind: { choice: 'relay', confidence: 0.8 } } }));
  });
  try {
    const choice = await classify({
      endpoint: {
        url: `http://127.0.0.1:${server.port}/systemone`,
        model: 'm1',
        key: 'secret-key',
      },
      reply: 'tail text',
      title: 'Session title',
    });
    assert.equal(choice, 'relay');
    assert.equal(server.requests.length, 1);
    const req = server.requests[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/systemone');
    assert.match(String(req.headers.authorization), /^Bearer secret-key$/);
    assert.match(String(req.headers['content-type']), /application\/json/);
    const body = req.body;
    assert.equal(body.model, 'm1');
    assert.equal(typeof body.state, 'object');
    assert.ok(body.state && !Array.isArray(body.state));
    assert.equal(body.state.reply, 'tail text');
    assert.equal(body.state.title, 'Session title');
    assert.equal(typeof body.questions, 'object');
    assert.ok(body.questions && !Array.isArray(body.questions));
    const q = body.questions.message_kind;
    assert.equal(q.type, 'choice');
    assert.equal(typeof q.instructions, 'string');
    assert.deepEqual(Object.keys(q.criteria).sort(), ['complete', 'question', 'relay']);
    // Bilingual prompt: covers English and Chinese replies, and makes the
    // completed-report-with-optional-follow-up precedence explicit.
    assert.match(q.instructions, /[A-Za-z]{4,}/);
    assert.match(q.instructions, /[\u4e00-\u9fff]{2,}/);
    assert.match(q.criteria.complete + q.instructions, /optional|suggestion|follow-up|后续|建议/);
  } finally {
    await server.close();
  }
});

test('classify posts the decisions array-shaped payload and parses the named answer', async () => {
  const server = await startJudgeServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers: [{ name: 'message_kind', choice: 'complete' }] }));
  });
  try {
    const choice = await classify({
      endpoint: {
        url: `http://127.0.0.1:${server.port}/decisions`,
        model: 'm2',
        key: 'k2',
        format: 'decisions',
      },
      reply: 'tail text',
      title: 'Session title',
    });
    assert.equal(choice, 'complete');
    const body = server.requests[0].body;
    assert.equal(body.model, 'm2');
    assert.ok(Array.isArray(body.input));
    assert.equal(body.input[0].role, 'user');
    assert.ok(Array.isArray(body.input[0].content));
    assert.equal(body.input[0].content[0].type, 'input_text');
    assert.equal(body.input[0].content[0].text, 'tail text');
    assert.equal(body.input[0].content[1].text, 'Session title');
    assert.ok(Array.isArray(body.questions));
    const q = body.questions[0];
    assert.equal(q.name, 'message_kind');
    assert.equal(q.type, 'choice');
    assert.deepEqual(q.choices.map((c) => c.value).sort(), ['complete', 'question', 'relay']);
  } finally {
    await server.close();
  }
});

test('classify omits an empty title from both payload shapes', async () => {
  let decisions = false;
  const server = await startJudgeServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(decisions
      ? { answers: [{ name: 'message_kind', choice: 'complete' }] }
      : { answers: { message_kind: { choice: 'complete' } } }));
  });
  try {
    const endpoint = { url: `http://127.0.0.1:${server.port}/systemone`, model: 'm' };
    await classify({ endpoint, reply: 'tail only', title: '' });
    const systemBody = server.requests[0].body;
    assert.equal(systemBody.state.reply, 'tail only');
    assert.ok(!('title' in systemBody.state));
    decisions = true;
    await classify({ endpoint: { ...endpoint, format: 'decisions' }, reply: 'tail only', title: '' });
    const decisionsBody = server.requests[1].body;
    assert.equal(decisionsBody.input[0].content.length, 1);
    assert.equal(decisionsBody.input[0].content[0].text, 'tail only');
  } finally {
    await server.close();
  }
});

test('classify throws on HTTP errors, bad JSON, missing answers and invalid choices', async () => {
  let mode = 'http500';
  const server = await startJudgeServer((req, res) => {
    if (mode === 'http500') {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
    } else if (mode === 'badjson') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('not json');
    } else if (mode === 'missing') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answers: {} }));
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answers: { message_kind: { choice: 'maybe' } } }));
    }
  });
  const endpoint = { url: `http://127.0.0.1:${server.port}/systemone`, model: 'm' };
  try {
    await assert.rejects(() => classify({ endpoint, reply: 'r', title: 't', timeoutMs: 1000 }));
    mode = 'badjson';
    await assert.rejects(() => classify({ endpoint, reply: 'r', title: 't', timeoutMs: 1000 }));
    mode = 'missing';
    await assert.rejects(() => classify({ endpoint, reply: 'r', title: 't', timeoutMs: 1000 }));
    mode = 'invalid';
    await assert.rejects(() => classify({ endpoint, reply: 'r', title: 't', timeoutMs: 1000 }));
  } finally {
    await server.close();
  }
});

test('classify rejects an oversized judge response instead of buffering it', async () => {
  const server = await startJudgeServer((req, res) => {
    req.on('error', () => {});
    res.on('error', () => {});
    res.writeHead(200, { 'content-type': 'application/json' });
    // A valid prefix followed by far more than the 64 KiB cap.
    res.end('{"answers":{"message_kind":{"choice":"complete"}},"pad":"' + 'x'.repeat(256 * 1024) + '"}');
  });
  try {
    const endpoint = { url: `http://127.0.0.1:${server.port}/systemone`, model: 'm' };
    await assert.rejects(
      () => classify({ endpoint, reply: 'r', title: 't', timeoutMs: 2000 }),
      /too large/,
    );
  } finally {
    await server.close();
  }
});

test('classify times out and rejects', async () => {
  assert.equal(JUDGE_TIMEOUT_MS, 5000);
  const server = await startJudgeServer((req, res) => {
    setTimeout(() => {
      try {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ answers: { message_kind: { choice: 'complete' } } }));
      } catch { /* client already gone */ }
    }, 500);
  });
  try {
    const endpoint = { url: `http://127.0.0.1:${server.port}/systemone`, model: 'm' };
    await assert.rejects(() => classify({ endpoint, reply: 'r', title: 't', timeoutMs: 120 }));
  } finally {
    await server.close();
  }
});

test('refusesCredentialsOverPlaintext pins the credential boundary value domain', async () => {
  // 动态导入：静态命名导入会在缺失导出时触发 ESM 链接期 SyntaxError 并连带整文件
  // 失败；动态导入对缺失导出仅得 undefined，使失败隔离在本用例、并以清晰断言信息呈现。
  const judge = await import('../build/judge.mjs');
  assert.equal(typeof judge.refusesCredentialsOverPlaintext, 'function', 'predicate not exported');
  const refuses = judge.refusesCredentialsOverPlaintext;
  // 非 https + 非环回 + 有凭据 → 拒绝（judge 客户端端点不验协议，
  // ftp:// 等任意 scheme 在此被挡）。
  assert.equal(refuses('http:', '192.0.2.1', true), true);
  assert.equal(refuses('ftp:', '192.0.2.1', true), true);
  assert.equal(refuses('wss:', '192.0.2.1', true), true);
  // https 一律放行。
  assert.equal(refuses('https:', '192.0.2.1', true), false);
  // 环回（含 IPv6 括号、大小写、::1）明文放行——剥括号/小写归一不可丢。
  assert.equal(refuses('http:', '[::1]', true), false);
  assert.equal(refuses('http:', 'LOCALHOST', true), false);
  assert.equal(refuses('http:', '127.0.0.1', true), false);
  // 无凭据一律放行（含远端明文：无凭据即无泄漏面）。
  assert.equal(refuses('http:', '192.0.2.1', false), false);
});
