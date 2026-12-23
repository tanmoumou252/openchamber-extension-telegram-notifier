import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';

import { fmt, stringsFor } from '../build/i18n.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));

// Runtime event-sequence tests for the real panel bundle. The panel touches
// only `document` (verified: no window/navigator/localStorage usage in
// panel/main.ts), so a minimal element registry is enough to run the actual
// IIFE bundle in an isolated vm context. The SDK is replaced by a test stub
// at bundle time — no production export exists solely for these tests. The
// direct helper tests in panel-save.test.mjs stay as they are; this file adds
// the behavioral layer the source-regex assertions cannot reach.

const ELEMENT_IDS = [
  'status', 'statusText',
  'token', 'chat', 'proxy', 'tokenToggle', 'eyeIcon', 'tokenHint', 'chatHint', 'proxyHint',
  'uiLang', 'msgLang', 'save', 'saveLabel', 'test', 'testLabel', 'result',
  'tplMode', 'tplHint', 'tplEditors', 'tplVarTable', 'tplVarNote',
  'tplFinished', 'tplFailed', 'tplPermission', 'tplQuestion',
  'judgeEnabled', 'judgeFields', 'judgeFormat', 'judgeUrl', 'judgeKey', 'judgeModel',
  'judgeHint', 'judgeSourceNote', 'judgeKeyToggle', 'judgeEyeIcon',
  'ghLink',
];

class FakeElement {
  constructor(tag, id = '') {
    this.tagName = String(tag).toUpperCase();
    this.id = id;
    this._value = '';
    this.checked = false;
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.placeholder = '';
    this.type = '';
    this.dataset = {};
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.clicks = 0;
    this.style = {};
  }

  // A real <select> ignores a value that matches none of its options (value
  // reads back ''); model that so invalid locale values behave as in a browser.
  get value() { return this._value; }
  set value(next) {
    const str = next == null ? '' : String(next);
    if (this.tagName === 'SELECT' && this.children.length > 0) {
      this._value = this.children.some((child) => String(child.value) === str) ? str : '';
      return;
    }
    this._value = str;
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  dispatch(type, event = {}) {
    for (const handler of this.listeners.get(type) ?? []) handler({ type, target: this, ...event });
  }

  appendChild(child) { this.children.push(child); return child; }

  querySelector(selector) {
    // Bare tag selectors: the resize-handle injection looks up `textarea`.
    if (/^[a-zA-Z]+$/.test(selector)) {
      const tag = selector.toUpperCase();
      return this.children.find((child) => child.tagName === tag) ?? null;
    }
    const match = /^(\w+)\[value="([^"]*)"\]$/.exec(selector);
    if (!match) return null;
    const tag = match[1].toUpperCase();
    return this.children.find((child) => child.tagName === tag && child.value === match[2]) ?? null;
  }

  // The drag handler reads the pre-drag height from here.
  getBoundingClientRect() { return { height: 108, width: 200, top: 0, left: 0 }; }

  insertRow() { const row = new FakeElement('tr'); this.children.push(row); return row; }
  insertCell() { const cell = new FakeElement('td'); this.children.push(cell); return cell; }

  // The repository-link fallback activates a synthetic anchor; model the
  // activation so tests can observe it, and the disposal call so it is safe.
  click() { this.clicks += 1; this.dispatch('click'); }
  remove() { /* disposable synthetic node */ }
}

const makeDocument = () => {
  const elements = new Map();
  const created = [];
  const body = new FakeElement('body');
  const SELECT_IDS = new Set(['uiLang', 'msgLang', 'tplMode', 'judgeFormat']);
  const TEXTAREA_IDS = new Set(['tplFinished', 'tplFailed', 'tplPermission', 'tplQuestion']);
  for (const id of ELEMENT_IDS) {
    const tag = SELECT_IDS.has(id) ? 'select' : TEXTAREA_IDS.has(id) ? 'textarea' : 'div';
    elements.set(id, new FakeElement(tag, id));
  }
  // Static [data-i18n] / [data-i18n-html] labels from panel/index.html;
  // applyLocale rewrites their text from the resolved locale. A few
  // representative keys are enough to observe the re-render.
  const i18nLabels = ['btnSave', 'btnTest', 'hintChat'].map((key) => {
    const el = new FakeElement('span');
    el.dataset.i18n = key;
    return el;
  });
  const i18nHtmlLabels = ['hintToken'].map((key) => {
    const el = new FakeElement('span');
    el.dataset.i18nHtml = key;
    return el;
  });
  // The panel injects a .ta-resize handle into every .ta-wrap; model the four
  // template textareas inside their wrappers so the injection is observable.
  const wraps = [];
  for (const id of ['tplFinished', 'tplFailed', 'tplPermission', 'tplQuestion']) {
    const wrap = new FakeElement('div');
    wrap.appendChild(elements.get(id));
    wraps.push(wrap);
  }
  return {
    elements,
    created,
    i18nLabels,
    i18nHtmlLabels,
    document: {
      documentElement: new FakeElement('html'),
      body,
      getElementById: (id) => elements.get(id) ?? null,
      createElement: (tag) => { const el = new FakeElement(tag); created.push(el); return el; },
      querySelectorAll: (selector) => {
        if (selector === '[data-i18n]') return i18nLabels;
        if (selector === '[data-i18n-html]') return i18nHtmlLabels;
        if (selector === '.ta-wrap') return wraps;
        return [];
      },
    },
  };
};

const flush = async (turns = 12) => {
  for (let i = 0; i < turns; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const makeHost = () => {
  const requests = [];
  const serviceEventHandlers = [];
  const localeHandlers = [];
  const openUrlCalls = [];
  const toastCalls = [];
  let readyHandler = null;
  return {
    requests,
    openUrlCalls,
    openUrl: (url) => { openUrlCalls.push(url); return Promise.resolve(); },
    toastCalls,
    toast: (request) => { toastCalls.push(request); return Promise.resolve(); },
    serviceRequest: (request) => new Promise((resolve, reject) => requests.push({ ...request, resolve, reject })),
    onServiceEvent: (handler) => serviceEventHandlers.push(handler),
    onLocale: (handler) => localeHandlers.push(handler),
    onReady: (handler) => { readyHandler = handler; },
    fireReady: (context) => readyHandler?.(context ?? { locale: 'en' }),
    fireLocale: (locale) => { for (const handler of localeHandlers) handler(locale); },
    emit: (event) => { for (const handler of serviceEventHandlers) handler(event); },
    resolve: (request, body, status = 200) => request.resolve({ status, body: JSON.stringify(body) }),
  };
};

// The stub stands in for @openchamber/sdk and @openchamber/sdk/ui: the panel
// gets its host from the test, and applyHostReady is a no-op under test.
const sdkStub = {
  name: 'sdk-stub',
  setup(builder) {
    builder.onResolve({ filter: /^@openchamber\/sdk/ }, () => ({ path: 'sdk-stub', namespace: 'stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export const connectHost = () => globalThis.__panelHost;\nexport const applyHostReady = () => {};\n',
      loader: 'js',
    }));
  },
};

let bundleCode;
const getBundle = async () => {
  if (bundleCode) return bundleCode;
  const result = await build({
    entryPoints: [path.join(repo, 'panel/main.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    plugins: [sdkStub],
  });
  bundleCode = result.outputFiles[0].text;
  return bundleCode;
};

const bootPanel = async () => {
  const code = await getBundle();
  const doc = makeDocument();
  const host = makeHost();
  const context = vm.createContext({
    document: doc.document,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    __panelHost: host,
  });
  vm.runInContext(code, context);
  return { host, els: doc.elements, labels: doc.i18nLabels, htmlLabels: doc.i18nHtmlLabels, created: doc.created };
};

const baseView = (overrides) => ({
  configured: false, tokenSet: false, chatIdSet: false, chatId: '', proxy: '',
  messageLocale: '', uiLocale: '',
  tplFinished: '', tplFailed: '', tplPermission: '', tplQuestion: '',
  judgeEnabled: false, judgeFormat: '', judgeUrl: '', judgeModel: '',
  judgeKeySet: false, judgeKeyMask: '', judgeSource: 'none', judgeClientAvailable: false,
  tokenMask: '',
  ...overrides,
});

const loadWith = async (host, els, view) => {
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET' && request.path === '/config');
  assert.ok(get, 'the initial load must request /config');
  host.resolve(get, view);
  await flush();
  return get;
};

test('a stored message language survives an early UI-language edit and reaches the next save', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET');
  assert.ok(get, 'the initial load must request /config');

  // Edit the UI language while the GET is still pending: the message picker
  // has not synced from disk yet, so a single all-or-nothing language guard
  // would hide the disk value — and a later full save would then persist the
  // unsynced empty value and wipe the stored setting.
  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  const languagePut = host.requests.find((request) => request.method === 'PUT');
  assert.ok(languagePut, 'the language edit must persist immediately');
  assert.equal(JSON.parse(languagePut.body).uiLocale, 'de');

  host.resolve(languagePut, baseView());
  host.resolve(get, baseView({ messageLocale: 'ja' }));
  await flush();

  // The message picker took the disk value (its own field was never edited);
  // the UI picker kept the newer user selection.
  assert.equal(els.get('msgLang').value, 'ja', 'the untouched message field must load the stored value');
  assert.equal(els.get('uiLang').value, 'de', 'the edited UI field must keep the newer selection');

  // And the loaded message language is what a later full save persists.
  els.get('save').dispatch('click');
  await flush();
  const puts = host.requests.filter((request) => request.method === 'PUT');
  const fullSave = puts[puts.length - 1];
  assert.ok(fullSave && fullSave !== languagePut, 'the full save must issue its own PUT');
  const payload = JSON.parse(fullSave.body);
  assert.equal(payload.messageLocale, 'ja', 'the stored message language must not be wiped by the early edit');
  assert.equal(payload.uiLocale, 'de');
});

test('a failed language save keeps the picker shielded while the other picker still refreshes', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ messageLocale: 'ja' }));

  // Edit the UI language; the save fails (offline). The visible selection
  // must survive: the pending state clears only on success.
  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'the language edit must persist immediately');
  put.reject(new Error('offline'));
  await flush();
  assert.equal(els.get('uiLang').value, 'de', 'the failed save keeps the visible selection');

  // A broadcast carrying the stale disk value must not roll the failed-save
  // picker back, and must still refresh the untouched message picker.
  host.emit({ topic: 'config-changed', data: baseView({ messageLocale: 'en', uiLocale: '' }) });
  await flush();
  assert.equal(els.get('uiLang').value, 'de', 'the failed-save picker stays shielded from stale server values');
  assert.equal(els.get('msgLang').value, 'en', 'the untouched picker still applies server values');
});

test('saving in default template mode clears all four templates, and broadcasts still refresh unedited boxes', async () => {
  const { host, els } = await bootPanel();
  const view = baseView({
    configured: true, chatId: '42', tokenSet: true, chatIdSet: true, tokenMask: '12***',
    tplFinished: 'F', tplFailed: 'X', tplPermission: 'P', tplQuestion: 'Q',
  });
  await loadWith(host, els, view);
  assert.equal(els.get('tplFinished').value, 'F', 'custom templates load into the boxes');
  assert.equal(els.get('tplMode').value, 'custom');

  // A config-changed broadcast refreshes the unedited chat box.
  host.emit({ topic: 'config-changed', data: { ...view, chatId: '43' } });
  await flush();
  assert.equal(els.get('chat').value, '43', 'an unedited box follows the broadcast');

  els.get('tplMode').value = 'default';
  els.get('tplMode').dispatch('change');
  assert.equal(els.get('tplEditors').hidden, true, 'default mode hides the editors');

  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'saving must PUT');
  const payload = JSON.parse(put.body);
  assert.deepEqual(
    [payload.tplFinished, payload.tplFailed, payload.tplPermission, payload.tplQuestion],
    ['', '', '', ''],
    'default mode must clear all four templates on the wire',
  );
});

test('a partial judge edit saves through when a client config is available, and is refused without one', async () => {
  const judgeView = (clientAvailable) => baseView({
    configured: true, chatId: '42', chatIdSet: true,
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeModel: 'm',
    judgeKeySet: true, judgeKeyMask: 'm***k',
    judgeSource: 'panel', judgeClientAvailable: clientAvailable,
  });

  // Client config available: judgeSource is 'panel' (the disk config wins the
  // selection) yet the client config stays available as the fallback, so an
  // incomplete edit must go through instead of being refused locally.
  {
    const { host, els } = await bootPanel();
    await loadWith(host, els, judgeView(true));
    assert.equal(els.get('judgeUrl').value, 'http://127.0.0.1:9/systemone', 'the panel config prefills the fields');

    els.get('judgeUrl').value = '';
    els.get('judgeUrl').dispatch('input');
    els.get('save').dispatch('click');
    await flush();
    const put = host.requests.find((request) => request.method === 'PUT');
    assert.ok(put, 'the incomplete edit must not be blocked while a client config exists');
    assert.equal(JSON.parse(put.body).judgeUrl, '');
  }

  // No client config: nothing to fall back to, the same incomplete edit must
  // be refused locally with the judgeRequired message.
  {
    const { host, els } = await bootPanel();
    await loadWith(host, els, judgeView(false));

    els.get('judgeUrl').value = '';
    els.get('judgeUrl').dispatch('input');
    els.get('save').dispatch('click');
    await flush();
    assert.equal(
      host.requests.find((request) => request.method === 'PUT'),
      undefined,
      'the incomplete edit must be refused without a fallback',
    );
    assert.ok(
      host.toastCalls.some((call) => call.kind === 'error' && call.message === stringsFor('en').judgeRequired),
      JSON.stringify(host.toastCalls),
    );
  }
});

test('a broadcast keeps a draft even when the edit returned to its baseline', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42' }));
  assert.equal(els.get('chat').value, '42');

  // Edit to '43' and back to '42': the value matches the baseline again, but
  // the edit revision moved. Value equality cannot see that; revisions can.
  els.get('chat').value = '43';
  els.get('chat').dispatch('input');
  els.get('chat').value = '42';
  els.get('chat').dispatch('input');

  host.emit({ topic: 'config-changed', data: baseView({ chatId: '99' }) });
  await flush();
  assert.equal(
    els.get('chat').value, '42',
    'a newer edit survives the broadcast even when its value equals the old baseline',
  );
});

test('a stale GET response is dropped when a newer broadcast landed first', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET');
  assert.ok(get, 'the initial load must request /config');

  // A broadcast applies a newer view while the GET is still in flight. The
  // judge set is complete so the later save is not blocked by the judge
  // completeness gate (which is orthogonal to this test).
  host.emit({
    topic: 'config-changed',
    data: baseView({ judgeEnabled: true, judgeUrl: 'broadcast-url', judgeModel: 'm', judgeKeySet: true }),
  });
  await flush();
  assert.equal(els.get('judgeUrl').value, 'broadcast-url', 'the broadcast initializes the field');

  // The older GET response arrives afterwards and must be dropped instead of
  // rolling the freshly applied view back.
  host.resolve(get, baseView({ judgeEnabled: true, judgeUrl: 'stale-url', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(
    els.get('judgeUrl').value, 'broadcast-url',
    'the stale GET must not roll the panel back to its pre-broadcast value',
  );

  // The discarded response still opened the save gate (a view was applied).
  els.get('save').dispatch('click');
  await flush();
  assert.ok(
    host.requests.some((request) => request.method === 'PUT'),
    'the save gate opens once any view was applied',
  );
});

test('an unsaved template-mode selection freezes the template boxes in a broadcast', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({})); // default mode, empty templates
  assert.equal(els.get('tplMode').value, 'default');

  // Unsaved switch to custom: the prefill lands in the empty boxes.
  els.get('tplMode').value = 'custom';
  els.get('tplMode').dispatch('change');
  await flush();
  const prefilled = els.get('tplFinished').value;
  assert.ok(prefilled, 'switching to custom prefills the default template');

  // A broadcast carrying new disk templates must not touch the frozen boxes,
  // while the untouched chat box keeps refreshing.
  host.emit({
    topic: 'config-changed',
    data: baseView({ tplFinished: 'NEW', chatId: '77' }),
  });
  await flush();
  assert.equal(
    els.get('tplFinished').value, prefilled,
    'the unsaved mode selection freezes the template boxes',
  );
  assert.equal(els.get('chat').value, '77', 'the untouched chat box still refreshes');
});

test('a template-mode selection made before the initial load keeps its prefill', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET');
  assert.ok(get, 'the initial load must request /config');

  // The user switches to custom while the first GET is still pending.
  els.get('tplMode').value = 'custom';
  els.get('tplMode').dispatch('change');
  const prefilled = els.get('tplFinished').value;
  assert.ok(prefilled, 'switching to custom prefills the default template');

  // The GET carries the stored default mode with empty templates; the
  // unsaved mode selection must keep the prefill instead of clearing it.
  host.resolve(get, baseView({}));
  await flush();
  assert.equal(els.get('tplMode').value, 'custom', 'the unsaved mode selection is kept');
  assert.equal(
    els.get('tplFinished').value, prefilled,
    'the stored empty templates must not clear the prefill',
  );
});

test('an unsaved template edit keeps the server mode from hiding the editors', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({
    configured: true, chatId: '42',
    tplFinished: 'F', tplFailed: 'X', tplPermission: 'P', tplQuestion: 'Q',
  }));
  assert.equal(els.get('tplMode').value, 'custom');

  // Unsaved edit in one template box; the mode control itself is untouched.
  els.get('tplFinished').value = 'EDIT';
  els.get('tplFinished').dispatch('input');

  // A broadcast carrying the stored default mode (empty templates) must not
  // flip the mode to default and hide the editor that holds the draft.
  host.emit({ topic: 'config-changed', data: baseView({ configured: true, chatId: '43' }) });
  await flush();
  assert.equal(els.get('tplMode').value, 'custom', 'the template draft keeps the current mode');
  assert.equal(els.get('tplEditors').hidden, false, 'the draft editor stays visible');
  assert.equal(els.get('tplFinished').value, 'EDIT', 'the draft survives the broadcast');

  // A full save reconciles the draft; afterwards a server mode update applies.
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.filter((request) => request.method === 'PUT').at(-1);
  assert.ok(put, 'the save must PUT');
  host.resolve(put, baseView({ configured: true, chatId: '43', tplFinished: 'EDIT' }));
  await flush();

  host.emit({ topic: 'config-changed', data: baseView({ configured: true, chatId: '45' }) });
  await flush();
  assert.equal(els.get('tplMode').value, 'default', 'with no draft the server mode applies');
  assert.equal(els.get('tplEditors').hidden, true, 'default mode hides the editors');
});

test('the repository link opens through the host and follows the locale tooltip', async () => {
  const { host, els } = await bootPanel();
  const link = els.get('ghLink');
  assert.equal(link.title, stringsFor('en').linkRepo, 'the tooltip starts in English');
  assert.equal(link.getAttribute('aria-label'), stringsFor('en').linkRepo);

  host.fireLocale('zh-CN');
  assert.equal(link.title, stringsFor('zh-CN').linkRepo, 'the tooltip follows the locale');

  link.dispatch('click', { preventDefault: () => {} });
  assert.deepEqual(
    host.openUrlCalls,
    ['https://github.com/tanmoumou252/openchamber-extension-telegram-notifier'],
    'the click must open the repository through the host bridge',
  );
});

test('the repository link falls back to native navigation when the host open rejects', async () => {
  const { host, els, created } = await bootPanel();
  host.openUrl = () => Promise.reject(new Error('host cannot open'));
  const link = els.get('ghLink');
  let prevented = false;
  link.dispatch('click', { preventDefault: () => { prevented = true; } });
  await flush();
  assert.ok(prevented, 'the click is intercepted while the host request is in flight');
  const fallback = created.find((el) => el.tagName === 'A' && el.clicks > 0);
  assert.ok(fallback, 'a native anchor was activated as fallback');
  assert.equal(fallback.href, 'https://github.com/tanmoumou252/openchamber-extension-telegram-notifier');
});

test('the repository link navigates natively when the host bridge lacks openUrl', async () => {
  const { host, els, created } = await bootPanel();
  delete host.openUrl;
  const link = els.get('ghLink');
  let prevented = false;
  link.dispatch('click', { preventDefault: () => { prevented = true; } });
  await flush();
  assert.equal(prevented, false, 'the default navigation is left intact');
  assert.equal(
    created.find((el) => el.tagName === 'A' && el.clicks > 0),
    undefined,
    'no synthetic fallback is needed when the anchor can navigate itself',
  );
});

test('the hand-drawn capsule is the single resize handle and drags the template height', async () => {
  const { created, els } = await bootPanel();
  const handles = created.filter((el) => el.className === 'ta-resize');
  assert.equal(handles.length, 4, 'one capsule handle per template textarea');
  const handle = handles[0];
  const area = els.get('tplFinished');
  handle.dispatch('pointerdown', { clientY: 100, pointerId: 1, preventDefault: () => {} });
  handle.dispatch('pointermove', { clientY: 168, pointerId: 1 });
  assert.equal(area.style.height, '176px', 'drag grows the textarea from the 108px baseline');
  handle.dispatch('pointerup', { pointerId: 1 });
  handle.dispatch('pointermove', { clientY: 300, pointerId: 1 });
  assert.equal(area.style.height, '176px', 'no resize after release');
  handle.dispatch('pointerdown', { clientY: 500, pointerId: 2, preventDefault: () => {} });
  handle.dispatch('pointermove', { clientY: 100, pointerId: 2 });
  assert.equal(area.style.height, '108px', 'the template height floor holds');
});

test('the resize drag tracks a single pointerId and ignores other pointers', async () => {
  const { created, els } = await bootPanel();
  const handle = created.find((el) => el.className === 'ta-resize');
  const area = els.get('tplFinished');
  const ev = (type, pointerId, clientY) => handle.dispatch(type, { pointerId, clientY, preventDefault: () => {} });
  ev('pointerdown', 1, 100);
  ev('pointerdown', 2, 200); // second start is ignored while pointer 1 drags
  ev('pointermove', 2, 260); // events from another pointer change nothing
  assert.equal(area.style.height, undefined, 'other pointer events change nothing');
  ev('pointermove', 1, 168);
  assert.equal(area.style.height, '176px', 'the owning pointer drags');
  ev('pointerup', 2, 0); // ending another pointer keeps the drag alive
  ev('pointermove', 1, 200);
  assert.equal(area.style.height, '208px', 'the drag survives another pointer ending');
  ev('pointerup', 1, 0); // the owning pointer ends the drag
  ev('pointermove', 1, 400);
  assert.equal(area.style.height, '208px', 'no drag after release');
});

test('a stale save toast resolving after a newer inline error cannot clobber it', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  let resolveSaveToast = null;
  host.toast = (req) => (req.message === stringsFor('en').resSaved
    ? new Promise((resolve) => { resolveSaveToast = resolve; })
    : Promise.reject(new Error('host refused')));
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  host.resolve(put, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.ok(resolveSaveToast, 'the save toast must be in flight');
  // The Test failure's toast is refused, so its fallback lands inline while
  // the save toast is still pending.
  els.get('test').dispatch('click');
  await flush();
  const testReq = host.requests.filter((request) => request.method === 'POST' && request.path === '/test').at(-1);
  host.resolve(testReq, { ok: false, error: 'boom' });
  await flush();
  assert.ok(els.get('result').textContent.includes('boom'), 'the newer failure is inline');
  resolveSaveToast();
  await flush();
  assert.ok(
    els.get('result').textContent.includes('boom'),
    'the stale toast resolution must not clear the newer inline error',
  );
});

test('a stale save toast rejecting after a newer toast success cannot overwrite it', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  let rejectSaveToast = null;
  host.toast = (req) => (req.message === stringsFor('en').resSaved
    ? new Promise((_resolve, reject) => { rejectSaveToast = reject; })
    : Promise.resolve());
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  host.resolve(put, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.ok(rejectSaveToast, 'the save toast must be in flight');
  els.get('test').dispatch('click');
  await flush();
  const testReq = host.requests.filter((request) => request.method === 'POST' && request.path === '/test').at(-1);
  host.resolve(testReq, { ok: true });
  await flush();
  assert.equal(els.get('result').textContent, '', 'the newer toast success cleared the inline region');
  rejectSaveToast(new Error('host refused'));
  await flush();
  assert.equal(
    els.get('result').textContent,
    '',
    'the stale toast rejection must not write the older success line',
  );
});

test('overlapping pending toasts: the older settling first cannot suppress the newer fallback', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  const pending = [];
  host.toast = (req) => new Promise((resolve, reject) => { pending.push({ req, resolve, reject }); });
  els.get('save').dispatch('click');
  await flush();
  host.resolve(host.requests.find((request) => request.method === 'PUT'), baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  els.get('test').dispatch('click');
  await flush();
  host.resolve(host.requests.filter((request) => request.method === 'POST' && request.path === '/test').at(-1), { ok: true });
  await flush();
  assert.equal(pending.length, 2, 'both toasts are pending before either settles');
  pending[0].resolve(); // the older save toast settles first
  await flush();
  assert.equal(
    els.get('result').textContent,
    '',
    'the older completion applies nothing while a newer toast is in flight',
  );
  pending[1].reject(new Error('host refused')); // the newer toast fails delivery
  await flush();
  assert.equal(
    els.get('result').textContent,
    stringsFor('en').resSent,
    'the newest toast inline fallback survives the older completion',
  );
});

test('a rejected host toast keeps the inline success line', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  let calls = 0;
  host.toast = () => { calls += 1; return Promise.reject(new Error('host refused')); };
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  host.resolve(put, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(calls, 1, 'the host toast was attempted once');
  assert.equal(
    els.get('result').textContent,
    stringsFor('en').resSaved,
    'the inline success line survives a rejected toast (and no unhandled rejection escaped)',
  );
});

test('a missing host toast API keeps the inline success line', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  delete host.toast;
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  host.resolve(put, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(
    els.get('result').textContent,
    stringsFor('en').resSaved,
    'the inline success line survives a missing toast API',
  );
});

test('a successful test send reports through the host toast, not the inline region', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('test').dispatch('click');
  await flush();
  const req = host.requests.find((request) => request.method === 'POST' && request.path === '/test');
  assert.ok(req, 'the test button must POST /test');
  host.resolve(req, { ok: true });
  await flush();
  assert.equal(host.toastCalls.length, 1, 'exactly one toast per successful send');
  assert.equal(host.toastCalls[0].kind, 'success');
  assert.equal(host.toastCalls[0].message, stringsFor('en').resSent);
  assert.equal(els.get('result').textContent, '', 'the inline region is cleared after a successful send');
});

test('a failed test send reports through the host toast', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('test').dispatch('click');
  await flush();
  const req = host.requests.find((request) => request.method === 'POST' && request.path === '/test');
  host.resolve(req, { ok: false, error: 'boom' });
  await flush();
  assert.ok(
    host.toastCalls.some((call) => call.kind === 'error' && call.message.includes('boom')),
    JSON.stringify(host.toastCalls),
  );
  assert.equal(els.get('result').textContent, '', 'a healthy host keeps the inline region empty');
});

test('a successful save reports through the host toast, not the inline region', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  host.resolve(put, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  // Field-level: the request object is created inside the vm realm, so
  // deepStrictEqual would compare cross-realm prototypes and fail on content
  // that is in fact identical.
  assert.equal(host.toastCalls.length, 1, 'exactly one toast per successful save');
  assert.equal(host.toastCalls[0].kind, 'success');
  assert.equal(host.toastCalls[0].message, stringsFor('en').resSaved);
  assert.equal(els.get('result').textContent, '', 'the inline region is cleared after a successful save');
});

test('a failed save reports through the host toast', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  put.reject(new Error('offline'));
  await flush();
  assert.ok(
    host.toastCalls.some((call) => call.kind === 'error' && call.message.includes('offline')),
    JSON.stringify(host.toastCalls),
  );
  assert.equal(els.get('result').textContent, '', 'a healthy host keeps the inline region empty');
});

test('a successful full save clears the language failed shield', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({}));

  // A failed UI-language save shields the picker from stale server values.
  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  const langPut = host.requests.find((request) => request.method === 'PUT');
  assert.ok(langPut, 'the language edit must persist immediately');
  langPut.reject(new Error('offline'));
  await flush();
  assert.equal(els.get('uiLang').value, 'de', 'the failed save keeps the selection');

  // A full save succeeds; it carried the language fields, so the shield
  // clears for the revisions it included.
  els.get('save').dispatch('click');
  await flush();
  const puts = host.requests.filter((request) => request.method === 'PUT');
  const fullPut = puts[puts.length - 1];
  assert.ok(fullPut && fullPut !== langPut, 'the full save must issue its own PUT');
  host.resolve(fullPut, baseView({ uiLocale: 'de' }));
  await flush();

  // Another client changed the disk language: with the shield cleared the
  // picker follows the broadcast again.
  host.emit({ topic: 'config-changed', data: baseView({ uiLocale: 'fr' }) });
  await flush();
  assert.equal(
    els.get('uiLang').value,
    'fr',
    'the reconciled shield lets the picker follow the disk again',
  );
});

test('a dirty control survives load, save and broadcast while a sibling still refreshes', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', proxy: 'p1' }));
  // User edits chat only.
  els.get('chat').value = 'draft';
  els.get('chat').dispatch('input');
  // A broadcast refreshes proxy (synced) but must not touch the dirty chat.
  host.emit({ topic: 'config-changed', data: baseView({ chatId: '43', proxy: 'p2' }) });
  await flush();
  assert.equal(els.get('chat').value, 'draft', 'dirty chat keeps its draft');
  assert.equal(els.get('proxy').value, 'p2', 'synced proxy follows the server');
});

test('a stale GET is dropped wholesale while a later broadcast wins', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET');
  host.emit({ topic: 'config-changed', data: baseView({ chatId: 'broadcast', judgeEnabled: true, judgeUrl: 'b-url', judgeModel: 'm', judgeKeySet: true }) });
  await flush();
  host.resolve(get, baseView({ chatId: 'stale-get', judgeEnabled: true, judgeUrl: 's-url', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(els.get('chat').value, 'broadcast', 'the stale GET must not roll the panel back');
  assert.equal(els.get('judgeUrl').value, 'b-url');
});

test('an edit-return-to-baseline during an in-flight load keeps the draft', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET');
  // Edit chat to 'tmp' then back to the pre-load baseline '' while the GET is in flight.
  // Value equality would see current '' === baseline '' and overwrite with the server's
  // '42'; the revision rule sees two markEdits (dirty) and keeps ''.
  els.get('chat').value = 'tmp';
  els.get('chat').dispatch('input');
  els.get('chat').value = '';
  els.get('chat').dispatch('input');
  host.resolve(get, baseView({ chatId: '42' }));
  await flush();
  assert.equal(els.get('chat').value, '', 'revision-based refill preserves the draft at the baseline value');
});

test('an edit-return-to-baseline during an in-flight save keeps the draft in the ack', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('save').dispatch('click'); // captures chatTyped='42' and the chatCtl revision
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  // DURING the in-flight PUT, edit chat to 'tmp' then back to '42' (value returns to the
  // request snapshot, but the revision moved past it).
  els.get('chat').value = 'tmp';
  els.get('chat').dispatch('input');
  els.get('chat').value = '42';
  els.get('chat').dispatch('input');
  // Ack offers a different value; value equality (current '42' === snapshot '42') would
  // overwrite with the ack, the revision rule keeps the user's current '42'.
  host.resolve(put, baseView({ chatId: '43', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(els.get('chat').value, '42', 'the save-ack refill preserves the draft edited during the request');
});

test('field-level language shielding keeps the saved pick and applies the rest of a stale GET', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  const get = host.requests.find((request) => request.method === 'GET');
  // Edit the MESSAGE language while the initial GET is in flight; the save succeeds.
  els.get('msgLang').value = 'ko';
  els.get('msgLang').dispatch('change');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  host.resolve(put, baseView());
  // The stale GET (captured before the save) carries an older messageLocale AND a fresh
  // chatId. Field-level shielding must keep the saved 'ko' (not roll it back) WHILE still
  // applying the GET's chatId — proving the GET was not dropped wholesale (a view-level
  // gate bump would drop it) and that acceptsServerValue alone is not enough (the picker
  // is synced after markSaved, so it would roll 'ko' back).
  host.resolve(get, baseView({ messageLocale: 'en', chatId: '42' }));
  await flush();
  assert.equal(els.get('msgLang').value, 'ko', 'the saved language must not be rolled back by a stale GET');
  assert.equal(els.get('chat').value, '42', "the stale GET's other fields must still apply (not dropped wholesale)");
});

test('a partial broadcast leaves the fields it does not carry untouched', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({
    configured: true, chatId: '42', chatIdSet: true, proxy: 'p1',
    uiLocale: 'de', messageLocale: 'ja',
    tplFinished: 'F', tplFailed: 'X', tplPermission: 'P', tplQuestion: 'Q',
    judgeEnabled: true, judgeFormat: 'systemone', judgeUrl: 'http://127.0.0.1:9/systemone',
    judgeModel: 'm', judgeKeySet: true, judgeKeyMask: 'm***k',
  }));
  host.emit({ topic: 'config-changed', data: { chatId: '99' } });
  await flush();
  assert.equal(els.get('chat').value, '99', 'a field the broadcast carries is applied');
  assert.equal(els.get('proxy').value, 'p1', 'a field the broadcast does not carry is untouched');
  assert.equal(els.get('uiLang').value, 'de');
  assert.equal(els.get('msgLang').value, 'ja');
  assert.equal(els.get('tplMode').value, 'custom');
  assert.equal(els.get('tplFinished').value, 'F');
  assert.equal(els.get('judgeEnabled').checked, true);
  assert.equal(els.get('judgeUrl').value, 'http://127.0.0.1:9/systemone');
  assert.equal(els.get('judgeModel').value, 'm');
});

test('an empty broadcast leaves the panel untouched', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ configured: true, chatId: '42', proxy: 'p1', uiLocale: 'de', messageLocale: 'ja' }));
  host.emit({ topic: 'config-changed', data: {} });
  await flush();
  assert.equal(els.get('chat').value, '42');
  assert.equal(els.get('proxy').value, 'p1');
  assert.equal(els.get('uiLang').value, 'de');
  assert.equal(els.get('msgLang').value, 'ja');
});

test('a stale save ack does not roll back a broadcast that landed during the save', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'the save must PUT');
  // Another client changes the config while the PUT is in flight.
  host.emit({ topic: 'config-changed', data: baseView({ chatId: 'from-broadcast', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }) });
  await flush();
  assert.equal(els.get('chat').value, 'from-broadcast');
  // The ack (issued before that change) arrives last and must not roll the panel back.
  host.resolve(put, baseView({ chatId: 'from-ack', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(els.get('chat').value, 'from-broadcast', 'the stale ack must not overwrite the newer broadcast');
});

test('a save whose own broadcast lands first still refreshes the template boxes after the ack', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({
    configured: true, chatId: '42',
    tplFinished: 'F', tplFailed: 'X', tplPermission: 'P', tplQuestion: 'Q',
  }));
  assert.equal(els.get('tplMode').value, 'custom');
  els.get('tplMode').value = 'default';
  els.get('tplMode').dispatch('change');
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'the save must PUT');
  // The service broadcasts the new config before its HTTP response arrives.
  host.emit({ topic: 'config-changed', data: baseView({ configured: true, chatId: '42' }) });
  await flush();
  host.resolve(put, baseView({ configured: true, chatId: '42' }));
  await flush();
  assert.equal(els.get('tplFinished').value, '', 'the template boxes must follow the saved default mode');
});

test('a language pick persists only the field it changed', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ messageLocale: 'ja' }));

  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  const uiPut = host.requests.filter((request) => request.method === 'PUT').at(-1);
  assert.ok(uiPut, 'the UI-language pick must persist');
  assert.deepEqual(Object.keys(JSON.parse(uiPut.body)), ['uiLocale']);

  els.get('msgLang').value = 'ko';
  els.get('msgLang').dispatch('change');
  await flush();
  const msgPut = host.requests.filter((request) => request.method === 'PUT').at(-1);
  assert.ok(msgPut && msgPut !== uiPut, 'the message-language pick must issue its own PUT');
  assert.deepEqual(Object.keys(JSON.parse(msgPut.body)), ['messageLocale']);
});

test('the token field is cleared after a save only when it was not retyped during the save', async () => {
  {
    const { host, els } = await bootPanel();
    await loadWith(host, els, baseView({ configured: true, chatId: '42', chatIdSet: true, tokenSet: true, tokenMask: '12***' }));
    els.get('token').value = 'abc';
    els.get('save').dispatch('click');
    await flush();
    const put = host.requests.find((request) => request.method === 'PUT');
    assert.ok(put, 'saving must PUT');
    assert.equal(JSON.parse(put.body).botToken, 'abc');
    host.resolve(put, baseView({ configured: true, chatId: '42', chatIdSet: true, tokenSet: true, tokenMask: 'ab*' }));
    await flush();
    assert.equal(els.get('token').value, '', 'an untouched token field is cleared after the save');
  }
  {
    const { host, els } = await bootPanel();
    await loadWith(host, els, baseView({ configured: true, chatId: '42', chatIdSet: true, tokenSet: true, tokenMask: '12***' }));
    els.get('token').value = 'abc';
    els.get('save').dispatch('click');
    await flush();
    const put = host.requests.find((request) => request.method === 'PUT');
    assert.ok(put, 'saving must PUT');
    // The user retypes the token while the PUT is in flight.
    els.get('token').value = 'xyz';
    host.resolve(put, baseView({ configured: true, chatId: '42', chatIdSet: true, tokenSet: true, tokenMask: 'ab*' }));
    await flush();
    assert.equal(els.get('token').value, 'xyz', 'a token retyped during the save is kept');
  }
});

test('a language edit during a full save keeps the picker', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'the save must PUT');
  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  host.resolve(put, baseView({ chatId: '42', uiLocale: 'en', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  assert.equal(els.get('uiLang').value, 'de', 'the language edit made during the save must survive the ack');
});

test('a failed language save reports the error only while that pick is the latest', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({}));
  assert.equal(els.get('result').textContent, '', 'no result text before any failure');

  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  const first = host.requests.filter((request) => request.method === 'PUT').at(-1);
  els.get('uiLang').value = 'fr';
  els.get('uiLang').dispatch('change');
  await flush();
  const second = host.requests.filter((request) => request.method === 'PUT').at(-1);
  assert.ok(first && second && first !== second, 'each pick issues its own PUT');

  first.reject(new Error('offline'));
  await flush();
  assert.equal(els.get('result').textContent, '', 'a superseded pick failure must not surface');

  second.reject(new Error('offline'));
  await flush();
  assert.ok(
    host.toastCalls.some((call) => call.kind === 'error' && call.message.includes('offline')),
    'the latest pick failure is surfaced through the toast',
  );
  assert.equal(els.get('result').textContent, '', 'a healthy host keeps the inline region empty');
});

test('overlapping language saves keep the picker shielded until the last settles', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({}));

  els.get('uiLang').value = 'de';
  els.get('uiLang').dispatch('change');
  await flush();
  const first = host.requests.filter((request) => request.method === 'PUT').at(-1);
  els.get('uiLang').value = 'fr';
  els.get('uiLang').dispatch('change');
  await flush();
  const second = host.requests.filter((request) => request.method === 'PUT').at(-1);
  assert.ok(first && second && first !== second, 'each pick issues its own PUT');

  // The first save settles while the second is still in flight: the picker
  // stays dirty (revision 2 > pinned 1), so a broadcast cannot roll it back.
  host.resolve(first, baseView({ uiLocale: 'de' }));
  await flush();
  host.emit({ topic: 'config-changed', data: baseView({ uiLocale: 'en' }) });
  await flush();
  assert.equal(els.get('uiLang').value, 'fr', 'the newer pick survives the earlier save settling');

  // The second save settles: the picker is synced and follows the disk again.
  host.resolve(second, baseView({ uiLocale: 'fr' }));
  await flush();
  host.emit({ topic: 'config-changed', data: baseView({ uiLocale: 'en' }) });
  await flush();
  assert.equal(els.get('uiLang').value, 'en', 'after the last save settles the picker follows the disk again');
});

test('a full save before the first load completes is refused and retries the load', async () => {
  const { host, els } = await bootPanel();
  host.fireReady();
  await flush();
  assert.ok(host.requests.find((request) => request.method === 'GET'), 'the initial load must request /config');

  els.get('save').dispatch('click');
  await flush();
  assert.equal(
    host.requests.some((request) => request.method === 'PUT'),
    false,
    'saving must not PUT before the config finished loading',
  );
  assert.ok(
    host.toastCalls.some((call) => call.kind === 'error' && call.message === fmt(stringsFor('en').errNotLoaded)),
    'the refused save reports the not-loaded error through the toast',
  );
  assert.equal(
    host.requests.filter((request) => request.method === 'GET').length,
    2,
    'the refused save retries the load so a failed load keeps a retry entry',
  );
});

test('the judge switch toggles the judge fields and the completeness check blocks an incomplete save', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ configured: true, chatId: '42', chatIdSet: true, judgeEnabled: false, judgeSource: 'none' }));
  assert.equal(els.get('judgeFields').hidden, true, 'judge fields are hidden while the switch is off');

  els.get('judgeEnabled').checked = true;
  els.get('judgeEnabled').dispatch('change');
  assert.equal(els.get('judgeFields').hidden, false, 'turning the judge switch on reveals the judge fields');

  els.get('judgeUrl').value = 'http://127.0.0.1:9/systemone';
  els.get('judgeUrl').dispatch('input');
  els.get('save').dispatch('click');
  await flush();
  assert.equal(
    host.requests.some((request) => request.method === 'PUT'),
    false,
    'an incomplete judge config without a client fallback is refused',
  );
  assert.ok(
    host.toastCalls.some((call) => call.kind === 'error' && call.message === stringsFor('en').judgeRequired),
    JSON.stringify(host.toastCalls),
  );
});

test('a dirty judge control survives a broadcast while an untouched sibling refreshes', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({
    configured: true, chatId: '42', chatIdSet: true,
    judgeEnabled: true, judgeFormat: 'systemone',
    judgeUrl: 'http://127.0.0.1:9/systemone', judgeModel: 'm',
    judgeKeySet: true, judgeKeyMask: 'm***k', judgeSource: 'panel',
  }));
  els.get('judgeUrl').value = 'http://127.0.0.1:9/edited';
  els.get('judgeUrl').dispatch('input');

  host.emit({
    topic: 'config-changed',
    data: baseView({
      configured: true, chatId: '42', chatIdSet: true,
      judgeEnabled: true, judgeFormat: 'systemone',
      judgeUrl: 'http://127.0.0.1:9/from-server', judgeModel: 'm2',
      judgeKeySet: true, judgeKeyMask: 'm***k', judgeSource: 'panel',
    }),
  });
  await flush();
  assert.equal(els.get('judgeUrl').value, 'http://127.0.0.1:9/edited', 'the edited judge URL keeps its draft');
  assert.equal(els.get('judgeModel').value, 'm2', 'the untouched judge model follows the broadcast');
});

test('switching template mode to custom prefills the default templates and back to default hides the editors', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({}));
  assert.equal(els.get('tplMode').value, 'default');
  assert.equal(els.get('tplEditors').hidden, true, 'default mode hides the editors');

  els.get('tplMode').value = 'custom';
  els.get('tplMode').dispatch('change');
  assert.equal(els.get('tplEditors').hidden, false, 'custom mode shows the editors');
  assert.ok(els.get('tplFinished').value.includes('{title}'), 'the custom mode prefills the default finished template');

  els.get('tplMode').value = 'default';
  els.get('tplMode').dispatch('change');
  assert.equal(els.get('tplEditors').hidden, true, 'switching back to default hides the editors again');
});

test('a successful save re-syncs an edited control so a later broadcast refreshes it', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({ chatId: '42', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  els.get('chat').value = '43';
  els.get('chat').dispatch('input');
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'saving must PUT');
  assert.equal(JSON.parse(put.body).chatId, '43');
  host.resolve(put, baseView({ chatId: '43', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }));
  await flush();
  host.emit({ topic: 'config-changed', data: baseView({ chatId: '44', judgeEnabled: true, judgeUrl: 'u', judgeModel: 'm', judgeKeySet: true }) });
  await flush();
  assert.equal(els.get('chat').value, '44', 'the saved control accepts server values again');
});

test('an unsaved template-mode change during a save keeps the template boxes', async () => {
  const { host, els } = await bootPanel();
  await loadWith(host, els, baseView({
    configured: true, chatId: '42',
    tplFinished: 'F', tplFailed: 'X', tplPermission: 'P', tplQuestion: 'Q',
  }));
  els.get('save').dispatch('click');
  await flush();
  const put = host.requests.find((request) => request.method === 'PUT');
  assert.ok(put, 'saving must PUT');
  // The user switches the template mode while the save is in flight.
  els.get('tplMode').value = 'default';
  els.get('tplMode').dispatch('change');
  host.resolve(put, baseView({ configured: true, chatId: '42' }));
  await flush();
  assert.equal(els.get('tplFinished').value, 'F', 'the unsaved mode change keeps the template boxes');
});

test('static labels follow the resolved locale and host.onLocale re-renders while following the host', async () => {
  const { host, els, labels, htmlLabels } = await bootPanel();
  const labelOf = (key) => labels.find((el) => el.dataset.i18n === key);
  assert.equal(labelOf('btnSave').textContent, stringsFor('en').btnSave, 'labels start in English');
  assert.equal(htmlLabels[0].innerHTML, stringsFor('en').hintToken, 'html labels start in English');

  host.fireReady({ locale: 'de' });
  await flush();
  assert.equal(labelOf('btnSave').textContent, stringsFor('de').btnSave, 'the host locale applies to the labels');

  host.fireLocale('fr');
  assert.equal(labelOf('btnSave').textContent, stringsFor('fr').btnSave, 'onLocale re-renders the labels');

  // Pick an explicit UI language: the host locale must no longer drive the labels.
  els.get('uiLang').value = 'ja';
  els.get('uiLang').dispatch('change');
  assert.equal(labelOf('btnSave').textContent, stringsFor('ja').btnSave, 'an explicit UI language drives the labels');
  host.fireLocale('de');
  assert.equal(labelOf('btnSave').textContent, stringsFor('ja').btnSave, 'the host locale is ignored once a UI language is set');
});

test('an invalid locale value falls back to English labels and does not select an unknown option', async () => {
  const { host, els, labels } = await bootPanel();
  await loadWith(host, els, baseView({ uiLocale: 'xx-invalid', messageLocale: 'zz-bogus' }));
  assert.equal(els.get('uiLang').value, '', 'an unknown locale does not select a non-existent option');
  assert.equal(els.get('msgLang').value, '', 'the message picker rejects an unknown option too');
  const saveLabel = labels.find((el) => el.dataset.i18n === 'btnSave');
  assert.equal(saveLabel.textContent, stringsFor('en').btnSave, 'labels fall back to English');
});
