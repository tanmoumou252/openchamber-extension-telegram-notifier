#!/usr/bin/env node
/**
 * Save-restore contract. Run with `npm test`.
 *
 * The rule is narrow: a box the user has not touched may be refreshed from
 * the server, a box they have edited must keep their text. The panel's
 * behavior is exercised end-to-end in panel-runtime.test.mjs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import * as panelSave from '../build/panel-save.mjs';

const { shouldReset } = panelSave;

test('shouldReset only allows a refresh when the box is untouched', () => {
  assert.equal(shouldReset('100', '100'), true, 'an untouched box refreshes');
  assert.equal(shouldReset('200', '100'), false, 'a box edited mid-request keeps the new text');
  assert.equal(shouldReset('', ''), true);
  assert.equal(shouldReset('x', ''), false);
});
