#!/usr/bin/env node
/**
 * Panel markup contract checks. Run with `npm test`.
 *
 * Every visible field name must be programmatically associated with its
 * control, or screen-reader form navigation announces unlabelled inputs.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = await readFile(path.join(repo, 'panel/index.html'), 'utf8');

for (const id of ['token', 'chat', 'proxy', 'uiLang', 'msgLang', 'tplMode', 'tplFinished', 'tplFailed', 'tplPermission', 'tplQuestion', 'judgeEnabled', 'judgeFormat', 'judgeUrl', 'judgeKey', 'judgeModel']) {
  test(`the ${id} control has a label association`, () => {
    assert.match(html, new RegExp(`<label[^>]*\\bfor="${id}"`, 'i'));
    // The label is only meaningful when the control it names exists; a renamed
    // or deleted control with a leftover label must not pass silently.
    assert.ok(
      new RegExp(`<(?:input|select|textarea)[^>]*\\bid="${id}"`, 'i').test(html),
      `no control with id="${id}" is labelled`,
    );
  });
}

test('the result and status regions announce updates', () => {
  // Match id and role independently so attribute order cannot break the check.
  const region = (id) => {
    const tag = html.match(new RegExp(`<div[^>]*\\bid="${id}"[^>]*>`, 'i'))?.[0];
    assert.ok(tag, `no element with id="${id}"`);
    return tag;
  };
  assert.match(region('result'), /\brole="status"/i);
  assert.match(region('status'), /\brole="status"/i);
});