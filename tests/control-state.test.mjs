import test from 'node:test';
import assert from 'node:assert/strict';
import {
  controlFor, markEdit, markSaved, revisionAt,
  phaseOf, isDirty, acceptsServerValue, applyServerValue,
  viewGate, beginView, commitView, bumpView,
} from '../build/control-state.mjs';

test('a fresh control is synced and accepts server values', () => {
  const c = controlFor();
  assert.equal(phaseOf(c), 'synced');
  assert.ok(acceptsServerValue(c));
  assert.equal(applyServerValue(c, 'old', 'new'), 'new');
});

test('a user edit makes the control dirty and shields it from server values', () => {
  const c = controlFor();
  applyServerValue(c, '', 'server1');
  markEdit(c);
  assert.equal(phaseOf(c), 'dirty');
  assert.ok(isDirty(c));
  assert.ok(!acceptsServerValue(c));
  assert.equal(applyServerValue(c, 'draft', 'server2'), 'draft', 'dirty control keeps its draft');
});

test('an edit that returns to the baseline value stays dirty (value equality cannot see it)', () => {
  const c = controlFor();
  applyServerValue(c, '', 'base');
  markEdit(c);
  markEdit(c);
  assert.ok(isDirty(c), 'revision moved even though the value returned to baseline');
  assert.equal(applyServerValue(c, 'base', 'server'), 'base', 'keeps current, not the server value');
});

test('markSaved pins overwrite permission to the captured revision', () => {
  const c = controlFor();
  markEdit(c);
  const at = revisionAt(c);
  markSaved(c, at);
  assert.equal(phaseOf(c), 'synced');
  assert.ok(acceptsServerValue(c));
  assert.equal(applyServerValue(c, 'draft', 'server'), 'server');
});

test('an edit during an in-flight save keeps the control dirty after the pin', () => {
  const c = controlFor();
  markEdit(c);
  const at = revisionAt(c);
  markEdit(c);
  markSaved(c, at);
  assert.equal(phaseOf(c), 'dirty', 'newer edit (2 > pinned 1) stays protected');
  assert.equal(applyServerValue(c, 'newer-draft', 'server'), 'newer-draft');
});

test('an older save completion cannot lower a newer pin', () => {
  const c = controlFor();
  markEdit(c);
  const first = revisionAt(c);
  markEdit(c);
  const second = revisionAt(c);
  markSaved(c, second);
  markSaved(c, first);
  assert.equal(phaseOf(c), 'synced', 'the newer pin is retained');
  assert.ok(acceptsServerValue(c));
});

test('a failed save leaves the control dirty when an edit preceded it', () => {
  const c = controlFor();
  applyServerValue(c, '', 'synced-value');
  markEdit(c);
  assert.ok(isDirty(c), 'failed save with a preceding edit leaves the control dirty (shield)');
  assert.equal(applyServerValue(c, 'draft', 'stale-server'), 'draft');
});

test('two controls are independent', () => {
  const a = controlFor();
  const b = controlFor();
  markEdit(a);
  assert.ok(isDirty(a));
  assert.ok(!isDirty(b), 'editing a does not dirty b');
  assert.ok(acceptsServerValue(b));
});

test('ViewGate commits a fresh view and rejects a stale one', () => {
  const g = viewGate();
  const first = beginView(g);
  assert.ok(commitView(g, first), 'a fresh view commits');
  const inFlight = beginView(g);
  bumpView(g);
  assert.ok(!commitView(g, inFlight), 'the in-flight GET is now stale and rejected');
  assert.ok(!commitView(g, inFlight), 'rejection is stable (no partial apply)');
  const fresh = beginView(g);
  assert.ok(commitView(g, fresh), 'a post-bump view commits');
});
