#!/usr/bin/env node
/**
 * Custom template syntax, validation and rendering checks. Run with `npm test`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ALL_VARIABLES,
  EVENT_KINDS,
  EVENT_OF_TYPE,
  PLACEHOLDER_KEY,
  REPLY_MAX,
  TEMPLATE_MAX,
  TEMPLATE_VARIABLES,
  defaultTemplate,
  renderTemplate,
  validateTemplate,
  validateTemplates,
} from '../build/template.mjs';
import { stringsFor } from '../build/i18n.mjs';

const labels = {
  evFinished: stringsFor('en').evFinished,
  evFailed: stringsFor('en').evFailed,
  evPermission: stringsFor('en').evPermission,
  evQuestion: stringsFor('en').evQuestion,
};

for (const kind of EVENT_KINDS) {
  test(`defaultTemplate('${kind}') is valid`, () => {
    const text = defaultTemplate(kind, labels[PLACEHOLDER_KEY[kind]]);
    assert.ok(text.length > 0);
    assert.equal(validateTemplate(kind, text), null);
    assert.ok(text.includes(`<placeholder:${PLACEHOLDER_KEY[kind]}>`));
  });
}

test('the grammar constants expose the expected event map and variable table', () => {
  assert.deepEqual(EVENT_OF_TYPE, {
    'turn-finished': 'finished',
    'turn-failed': 'failed',
    'permission-asked': 'permission',
    'question-asked': 'question',
  });
  assert.equal(ALL_VARIABLES.length, 10);
  assert.equal(REPLY_MAX, 1024);
  assert.equal(TEMPLATE_MAX, 8192);
  assert.deepEqual(TEMPLATE_VARIABLES.finished, ['repo', 'worktree', 'branch', 'location', 'title', 'reply']);
  assert.deepEqual(TEMPLATE_VARIABLES.failed, ['repo', 'worktree', 'branch', 'location', 'title', 'reason']);
  assert.deepEqual(TEMPLATE_VARIABLES.permission, ['repo', 'worktree', 'branch', 'location', 'title', 'action', 'resources']);
  assert.deepEqual(TEMPLATE_VARIABLES.question, ['repo', 'worktree', 'branch', 'location', 'title', 'ask', 'reply']);
});

test('an unknown variable is refused with the allowed list', () => {
  const problem = validateTemplate('finished', 'done {reop}');
  assert.match(problem ?? '', /reop/);
  assert.match(problem ?? '', /allowed:/);
});

test('an unclosed variable is refused', () => {
  const problem = validateTemplate('finished', 'done {repo');
  assert.match(problem ?? '', /unclosed/);
});

test('a placeholder key from another event is refused', () => {
  const problem = validateTemplate('finished', '<placeholder:evFailed> hint </placeholder>');
  assert.match(problem ?? '', /not available/);
});

test('a stray closing tag is refused', () => {
  assert.match(validateTemplate('finished', 'x</placeholder>') ?? '', /stray/);
  assert.match(validateTemplate('finished', 'x</PLACEHOLDER>') ?? '', /stray/);
});

test('an unclosed placeholder is refused', () => {
  assert.match(validateTemplate('finished', '<placeholder:evFinished>x') ?? '', /unclosed <placeholder>/);
});

test('a nested opening tag is refused', () => {
  assert.match(
    validateTemplate('finished', '<placeholder:evFinished><placeholder:evFinished>x</placeholder>') ?? '',
    /nested/,
  );
});

test('malformed placeholder spellings are refused, never sent literally', () => {
  for (const text of [
    '<placeholder:evFinished2>',
    '<placeholder:evFinished',
    '<placeholderx',
    '<PLACEHOLDER:evfinished>',
  ]) {
    const problem = validateTemplate('finished', text);
    assert.ok(problem && /malformed <placeholder>|not available/.test(problem), `expected a problem for ${text}, got ${problem}`);
  }
});

test('uppercase tag names with the exact key are accepted and rendered', () => {
  const tpl = '<PLACEHOLDER:evFinished>hint</PLACEHOLDER> {title}';
  assert.equal(validateTemplate('finished', tpl), null);
  assert.equal(
    renderTemplate('finished', tpl, { title: 'T' }, labels),
    `${labels.evFinished} T`,
  );
});

test('hint text inside an open placeholder is ignored by variable checks', () => {
  const tpl = '<placeholder:evFinished>use {custom} or {unclosed here</placeholder>\n{title}';
  assert.equal(validateTemplate('finished', tpl), null);
  assert.equal(
    renderTemplate('finished', tpl, { title: 'T' }, labels),
    `${labels.evFinished}\nT`,
  );
  // Nested opening tags are still refused inside an open placeholder.
  assert.match(
    validateTemplate('finished', '<placeholder:evFinished>{bad}<placeholder:evFinished>x</placeholder>') ?? '',
    /nested/,
  );
});

test('literal text and non-variable braces pass through unchanged', () => {
  const tpl = '<b>bold</b> CPU {100%} ok';
  assert.equal(validateTemplate('finished', tpl), null);
  assert.equal(renderTemplate('finished', tpl, {}, labels), tpl);
});

test('renderTemplate replaces placeholders by label, ignoring the hint text', () => {
  const tpl = '<placeholder:evFinished>anything here</placeholder>\n{location}\n{title}\n{branch}';
  assert.equal(validateTemplate('finished', tpl), null);
  assert.equal(
    renderTemplate('finished', tpl, { location: 'repo · main', title: 'T' }, labels),
    `${labels.evFinished}\nrepo · main\nT\n`,
  );
});

test('templates over TEMPLATE_MAX are refused', () => {
  const problem = validateTemplate('finished', 'x'.repeat(TEMPLATE_MAX + 1));
  assert.match(problem ?? '', /exceeds 8192/);
});

test('validateTemplates checks all four events and reports which one failed', () => {
  assert.equal(validateTemplates({
    finished: '',
    failed: '',
    permission: '',
    question: '',
  }), null);
  assert.match(
    validateTemplates({ finished: '', failed: 'bad {reop}', permission: '', question: '' }) ?? '',
    /^failed:/,
  );
});

test('defaultTemplate keeps reply opt-in and other events carry their own variables', () => {
  assert.ok(!defaultTemplate('finished', labels.evFinished).includes('{reply}'));
  assert.ok(defaultTemplate('failed', labels.evFailed).includes('{reason}'));
  assert.ok(defaultTemplate('permission', labels.evPermission).includes('{action} ({resources})'));
  assert.ok(defaultTemplate('question', labels.evQuestion).includes('{ask}'));
  assert.ok(!defaultTemplate('question', labels.evQuestion).includes('{reply}'));
});
