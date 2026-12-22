#!/usr/bin/env node
/**
 * Message-shape checks. Run with `npm test`.
 *
 * The whole point of this extension is a specific, deliberately short message.
 * These tests pin that shape: location line, session title, no reply body,
 * truncation, and the `.git` parsing that produces the location without
 * shelling out to git.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { formatMessage, locationLine, readGitContext, shorten, truncate, TELEGRAM_TEXT_MAX } from '../build/format.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-format-'));

/** Minimal fake repo on disk; returns the path a session would report. */
const makeMainRepo = (name = 'demo-repo', branch = 'main') => {
  const repo = path.join(root, name);
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  return path.join(repo, 'sub'); // a directory inside the repo
};

const makeLinkedWorktree = (repoName = 'demo-repo', worktreeName = 'side', branch = 'feature') => {
  const repo = path.join(root, repoName);
  const gitDir = path.join(repo, '.git');
  fs.mkdirSync(path.join(gitDir, 'worktrees', worktreeName), { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(gitDir, 'worktrees', worktreeName, 'HEAD'), `ref: refs/heads/${branch}\n`);
  const worktree = path.join(root, `${repoName}-${worktreeName}`);
  fs.mkdirSync(worktree, { recursive: true });
  fs.writeFileSync(
    path.join(worktree, '.git'),
    `gitdir: ${gitDir.replace(/\\/g, '/')}/worktrees/${worktreeName}\n`,
  );
  return worktree;
};

/** Same shape, but the .git file carries a gitdir relative to the worktree. */
const makeRelativeWorktree = (repoName, worktreeName, branch) => {
  const repo = path.join(root, repoName);
  const gitDir = path.join(repo, '.git');
  fs.mkdirSync(path.join(gitDir, 'worktrees', worktreeName), { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'worktrees', worktreeName, 'HEAD'), `ref: refs/heads/${branch}\n`);
  const worktree = path.join(root, `${repoName}-${worktreeName}`);
  fs.mkdirSync(worktree, { recursive: true });
  fs.writeFileSync(
    path.join(worktree, '.git'),
    `gitdir: ../${repoName}/.git/worktrees/${worktreeName}\n`,
  );
  return worktree;
};

test('a main worktree reports repo and branch, once', () => {
  const dir = makeMainRepo('main-wt', 'dev');
  const context = readGitContext(dir);
  assert.deepEqual(context, { repo: 'main-wt', worktree: 'main-wt', branch: 'dev' });
  // repo === worktree, so the name is not repeated.
  assert.equal(locationLine(context), 'main-wt · dev');
});

test('a linked worktree reports repo · folder · branch', () => {
  const dir = makeLinkedWorktree('linked-repo', 'products', 'products');
  const context = readGitContext(dir);
  assert.equal(context?.repo, 'linked-repo');
  // The worktree slot carries the folder name, which is what tells you which
  // checkout to walk back to; the branch is reported separately.
  assert.equal(context?.worktree, 'linked-repo-products');
  assert.equal(context?.branch, 'products');
  assert.equal(locationLine(context), 'linked-repo · linked-repo-products · products');
});

test('a linked worktree with a relative gitdir still finds its branch', () => {
  const dir = makeRelativeWorktree('rel-repo', 'relslot', 'rel-branch');
  const context = readGitContext(dir);
  assert.equal(context?.repo, 'rel-repo');
  assert.equal(context?.branch, 'rel-branch');
});

test('a submodule checkout keeps its own folder name, not the superproject', () => {
  // The submodule gitdir lives at <super>/.git/modules/<name>; only the
  // verified linked-worktree layout (/.git/worktrees/) may rename the
  // checkout. A submodule or separate git dir keeps the checkout folder name
  // so {repo}/{location} identify the repository as checked out.
  const gitModules = path.join(root, 'super', '.git', 'modules', 'sub');
  const checkout = path.join(root, 'sub-checkout');
  fs.mkdirSync(gitModules, { recursive: true });
  fs.writeFileSync(path.join(gitModules, 'HEAD'), 'ref: refs/heads/main\n');
  fs.mkdirSync(checkout, { recursive: true });
  fs.writeFileSync(path.join(checkout, '.git'), `gitdir: ${gitModules.replace(/\\/g, '/')}\n`);
  const context = readGitContext(checkout);
  assert.equal(context?.repo, 'sub-checkout');
  assert.equal(context?.branch, 'main');
});

test('a detached HEAD degrades to a short sha', () => {
  const repo = path.join(root, 'detached');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), '1234567890abcdef1234567890abcdef12345678\n');
  assert.equal(locationLine(readGitContext(repo)), 'detached · 12345678');
});

test('a non-repository directory yields no location line', () => {
  // Hermetic: readGitContext walks up to 12 ancestor levels, so an unrelated
  // .git above the temp root could leak in on some machines. The walk stops at
  // a controlled boundary one level above the probe directory.
  const sandbox = path.join(root, 'git-sandbox');
  const plain = path.join(sandbox, 'not-a-repo');
  fs.mkdirSync(plain, { recursive: true });
  assert.equal(readGitContext(plain, sandbox), null);
  assert.equal(readGitContext(null), null);
  assert.equal(locationLine(null), '');
});

const requestFor = (type, directory, content) => ({
  event: { type, project: { directory }, linked: [] },
  content: { type, sessionTitle: 'Refactor parser', ...content },
});

test('turn-finished is exactly three lines: what, where, which session', () => {
  const dir = makeMainRepo('fin-repo', 'dev');
  const text = formatMessage(requestFor('turn-finished', dir, {}), 'en');
  assert.equal(text, '✅ Task finished\nfin-repo · dev\n📄 Refactor parser');
});

test('the reply body is never included', () => {
  const dir = makeMainRepo('body-repo', 'dev');
  // A non-empty content.reply is the real carrier; a `parts` fixture would
  // exercise nothing (the formatter never reads it) and pass vacuously.
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'A very long agent reply' }),
    'en',
  );
  assert.ok(!text.includes('A very long agent reply'));
  assert.equal(text.split('\n').length, 3);
});

test('a missing title falls back instead of leaving a blank line', () => {
  const dir = makeMainRepo('title-repo', 'dev');
  const text = formatMessage(requestFor('turn-finished', dir, { sessionTitle: '' }), 'en');
  assert.ok(text.includes('📄 (untitled session)'));
});

test('a non-git directory still reports the event and the session', (t) => {
  // readGitContext walks to the filesystem root (no fixed depth cap), so
  // hermeticity depends on no ancestor of the temp root being a repository.
  // Probe once and skip on the pathological machine instead of pretending
  // depth isolates the walk.
  let dir = root;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      t.skip('a repository ancestor exists above the temp root');
      return;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const plain = path.join(root, 'loose');
  fs.mkdirSync(plain, { recursive: true });
  const text = formatMessage(requestFor('turn-finished', plain, {}), 'en');
  assert.equal(text, '✅ Task finished\n📄 Refactor parser');
});

test('turn-failed carries the title plus one flattened line of reason', () => {
  const dir = makeMainRepo('fail-repo', 'dev');
  const text = formatMessage(
    requestFor('turn-failed', dir, { error: { message: 'boom\n\n  twice' } }),
    'en',
  );
  assert.equal(text, '❌ Task failed\nfail-repo · dev\n📄 Refactor parser\n⚠️ boom twice');
});

test('permission-asked names the action and its resources', () => {
  const dir = makeMainRepo('perm-repo', 'dev');
  const text = formatMessage(
    requestFor('permission-asked', dir, { action: 'edit', resources: ['src/a.ts', 'src/b.ts'] }),
    'en',
  );
  assert.equal(text, '🔐 Permission needed\nperm-repo · dev\n📄 Refactor parser\nedit (src/a.ts, src/b.ts)');
});

test('question-asked carries the question title', () => {
  const dir = makeMainRepo('ask-repo', 'dev');
  const text = formatMessage(requestFor('question-asked', dir, { ask: { title: 'Which branch?' } }), 'en');
  assert.equal(text, '❓ Question waiting\nask-repo · dev\n📄 Refactor parser\nWhich branch?');
});

test('the message language is independent of the locale used elsewhere', () => {
  const dir = makeMainRepo('i18n-repo', 'dev');
  const zh = formatMessage(requestFor('turn-finished', dir, {}), 'zh-CN');
  assert.equal(zh, '✅ 任务完成\ni18n-repo · dev\n📄 Refactor parser');
  const ja = formatMessage(requestFor('turn-finished', dir, {}), 'ja');
  assert.ok(ja.startsWith('✅ タスク完了'));
});

test('unknown or mismatched events produce nothing to send', () => {
  const dir = makeMainRepo('none-repo', 'dev');
  assert.equal(formatMessage(requestFor('session-created', dir, {}), 'en'), null);
  // An event whose content disagrees with its type must not be guessed at.
  assert.equal(
    formatMessage({ event: { type: 'turn-finished', project: { directory: dir }, linked: [] }, content: { type: 'turn-failed' } }, 'en'),
    null,
  );
  assert.equal(formatMessage({ event: { type: 'turn-finished', project: { directory: dir }, linked: [] } }, 'en'), null);
});

test('long content is capped at Telegram limit', () => {
  assert.equal(truncate('x'.repeat(TELEGRAM_TEXT_MAX)).length, TELEGRAM_TEXT_MAX);
  const capped = truncate('x'.repeat(TELEGRAM_TEXT_MAX + 500));
  assert.equal(capped.length, TELEGRAM_TEXT_MAX);
  assert.ok(capped.endsWith('…'));
});

test('shorten collapses whitespace and caps the line', () => {
  assert.equal(shorten('  a \n b  '), 'a b');
  assert.equal(shorten('y'.repeat(200)).length, 160);
  assert.ok(shorten('y'.repeat(200)).endsWith('…'));
});

test('truncate, shorten and clip never split a surrogate pair before the ellipsis', () => {
  // One emoji (2 UTF-16 units) placed so max-1 cuts right between its halves.
  const withEmoji = 'a'.repeat(159) + '\uD83D\uDE00' + 'z'.repeat(10);
  const short = shorten(withEmoji, 161);
  assert.ok(short.endsWith('…'));
  assert.ok(!short.slice(0, -1).includes('\uD83D') || short.slice(0, -1).includes('\uDE00'),
    'shorten left a lone high surrogate');

  const long = 'a'.repeat(TELEGRAM_TEXT_MAX - 2) + '\uD83D\uDE00' + 'z'.repeat(10);
  const capped = truncate(long);
  assert.ok(capped.endsWith('…'));
  const body = capped.slice(0, -1);
  assert.ok(!/[^\uDC00-\uDFFF]\uD83D$/.test(body) || !body.endsWith('\uD83D'),
    'truncate left a lone high surrogate');

  const dir = makeMainRepo('clip-surrogate', 'dev');
  // Tail-kept clip (REPLY_MAX=1024) drops the first (len - 1023) chars. With
  // 1022 leading a's, a 2-unit emoji and 1022 trailing z's (len 2046), the
  // kept window would start exactly on the emoji's LOW surrogate (index 1023)
  // if clipTail did not step past it — the surrogate-boundary case the old
  // 10-z tail never reached (its cut landed mid-'a', emoji fully preserved).
  const reply = 'a'.repeat(1022) + '\uD83D\uDE00' + 'z'.repeat(1022);
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    { finished: '<placeholder:evFinished></placeholder>\n{reply}' },
    { kind: 'finished', reply },
  );
  assert.ok(text, 'oversized reply must render');
  const ell = text.indexOf('…');
  assert.ok(ell >= 0, 'oversized reply must indicate truncation');
  const kept = text.slice(ell + 1);
  assert.ok(kept.endsWith('z'.repeat(1022)), 'tail-kept clip should keep the ending');
  assert.ok(!/^[\uD800-\uDFFF]/.test(kept), 'clip left a lone surrogate after the ellipsis');
});

test('a custom template replaces the built-in layout and clips the reply', () => {
  const dir = makeMainRepo('tpl-repo', 'dev');
  const reply = 'R'.repeat(2000);
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply }),
    'en',
    { finished: '<placeholder:evFinished></placeholder>\ndone: {title} reply: {reply}' },
  );
  assert.ok(text.startsWith('✅ Task finished\ndone: Refactor parser reply: '));
  assert.ok(!text.includes('R'.repeat(1024)), 'reply must be clipped to 1024');
  assert.ok(text.length <= TELEGRAM_TEXT_MAX);
});

test('an invalid template falls back to the built-in layout', () => {
  const dir = makeMainRepo('tpl-bad', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, {}),
    'en',
    { finished: 'broken {reop}' },
  );
  assert.match(text ?? '', /^✅ Task finished\n/);
});

test('a template does not override a mismatched content type', () => {
  const dir = makeMainRepo('tpl-mismatch', 'dev');
  const text = formatMessage(
    { event: { type: 'turn-finished', project: { directory: dir }, linked: [] }, content: { type: 'turn-failed' } },
    'en',
    { finished: 'done: {title}' },
  );
  assert.equal(text, null);
});

test('a question override renders the question template with the reply tail', () => {
  const dir = makeMainRepo('q-override', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    { question: '<placeholder:evQuestion></placeholder>\n{title}: {reply}' },
    { kind: 'question', reply: 'tail-reply' },
  );
  assert.equal(text, '❓ Question waiting\nRefactor parser: tail-reply');
});

test('a question override without a question template uses the built-in question layout', () => {
  const dir = makeMainRepo('q-override-builtin', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    {},
    { kind: 'question', reply: 'tail-reply' },
  );
  assert.match(text ?? '', /^❓ Question waiting\n/);
  assert.ok(!text.includes('tail-reply'), 'the built-in question layout must not forward the reply');
});

test('a relay override renders the neutral built-in layout without the reply', () => {
  const dir = makeMainRepo('r-override', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    {},
    { kind: 'relay', reply: 'tail-reply' },
  );
  assert.match(text ?? '', /^📣 Status update\n/);
  assert.ok(!text.includes('tail-reply'), 'the relay layout must not forward the reply');
});

test('a finished custom template does not hijack the relay override', () => {
  const dir = makeMainRepo('r-override-tpl', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    { finished: '<placeholder:evFinished></placeholder>\nFINISHED {title}' },
    { kind: 'relay', reply: 'tail-reply' },
  );
  assert.match(text ?? '', /^📣 Status update\n/);
  assert.ok(!(text ?? '').includes('FINISHED'), 'relay must not use the finished template');
});

test('a question override clips the reply to the 1024-character limit', () => {
  const dir = makeMainRepo('q-clip', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    { question: '<placeholder:evQuestion></placeholder>\n{title}: {reply}' },
    { kind: 'question', reply: 'r'.repeat(2000) },
  );
  assert.ok(text !== null);
  assert.ok(text.includes('…'), 'over-limit reply must indicate truncation');
  assert.ok(text.includes('r'.repeat(1023)));
  assert.ok(!text.includes('r'.repeat(1024)));
});

test('an oversized question override keeps the ending so the final question stays visible', () => {
  const dir = makeMainRepo('q-tail', 'dev');
  const reply = 'A'.repeat(2000) + ' FINAL_QUESTION?';
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    { question: '<placeholder:evQuestion></placeholder>\n{reply}' },
    { kind: 'question', reply },
  );
  assert.ok(text !== null);
  const replyLine = text.split('\n').pop() ?? '';
  assert.ok(replyLine.startsWith('…'), 'a tail-kept clip should start with an ellipsis');
  assert.ok(text.includes('FINAL_QUESTION?'), 'the trailing question must survive clipping');
  assert.ok(!text.includes('A'.repeat(2000)));
  assert.ok(text.length <= TELEGRAM_TEXT_MAX);
});

test('a custom template rendering only whitespace falls back to the built-in layout', () => {
  const dir = makeMainRepo('tpl-blank', 'dev');
  const text = formatMessage(
    requestFor('turn-finished', dir, { reply: 'ignored' }),
    'en',
    { finished: '   \n\t  ' },
  );
  assert.match(text ?? '', /^✅ Task finished\n/);
});

test('native question-asked has no reply variable', () => {
  const dir = makeMainRepo('q-native', 'dev');
  const text = formatMessage(
    requestFor('question-asked', dir, { ask: { title: 'Which?' } }),
    'en',
    { question: '<placeholder:evQuestion></placeholder>\n{ask}{reply}' },
  );
  assert.equal(text, '❓ Question waiting\nWhich?');
});

test('cleanup', () => {
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(fs.existsSync(root), false);
});
