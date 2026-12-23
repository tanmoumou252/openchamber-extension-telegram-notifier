import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';

import {
  LOCALES,
  LOCALE_NAMES,
  isRtl,
  resolveLocale,
  stringsFor,
  fmt,
  type Strings,
} from '../src/i18n';
import { shouldReset } from '../src/panel-save';
import {
  controlFor, markEdit, markSaved, revisionAt,
  acceptsServerValue, applyServerValue, isDirty,
  viewGate, beginView, commitView, bumpView,
  type ControlState,
} from '../src/control-state';
import {
  ALL_VARIABLES,
  EVENT_KINDS,
  PLACEHOLDER_KEY,
  defaultTemplate,
  type EventKind,
} from '../src/template';

type ConfigView = {
  configured?: boolean;
  tokenSet?: boolean;
  chatIdSet?: boolean;
  chatId?: string;
  proxy?: string;
  messageLocale?: string;
  uiLocale?: string;
  tplFinished?: string;
  tplFailed?: string;
  tplPermission?: string;
  tplQuestion?: string;
  judgeEnabled?: boolean;
  judgeFormat?: string;
  judgeUrl?: string;
  judgeModel?: string;
  judgeKeySet?: boolean;
  judgeKeyMask?: string;
  judgeSource?: string;
  judgeClientAvailable?: boolean;
  tokenMask?: string;
};

type CallResult = { ok: boolean; error?: string };

// The repository the footer link opens. Mirrors the anchor href in
// panel/index.html (the no-JS fallback); the host bridge needs a string.
const REPO_URL = 'https://github.com/tanmoumou252/openchamber-extension-telegram-notifier';

const host = connectHost();

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error('missing #' + id);
  return el as T;
};

const statusEl = $('status');
const statusText = $('statusText');
const tokenInput = $<HTMLInputElement>('token');
const chatInput = $<HTMLInputElement>('chat');
const proxyInput = $<HTMLInputElement>('proxy');
const tokenToggle = $('tokenToggle');
const eyeIcon = $('eyeIcon');
const tokenHint = $('tokenHint');
const chatHint = $('chatHint');
const proxyHint = $('proxyHint');
const uiLangSelect = $<HTMLSelectElement>('uiLang');
const msgLangSelect = $<HTMLSelectElement>('msgLang');
const saveBtn = $<HTMLButtonElement>('save');
const saveLabel = $('saveLabel');
const testBtn = $<HTMLButtonElement>('test');
const testLabel = $('testLabel');
const resultEl = $('result');
const ghLink = $<HTMLAnchorElement>('ghLink');
const tplModeSelect = $<HTMLSelectElement>('tplMode');
const tplHint = $('tplHint');
const tplEditors = $('tplEditors');
const tplVarTable = $<HTMLTableElement>('tplVarTable');
const tplVarNote = $('tplVarNote');
const tplInputs: Record<EventKind, HTMLTextAreaElement> = {
  finished: $<HTMLTextAreaElement>('tplFinished'),
  failed: $<HTMLTextAreaElement>('tplFailed'),
  permission: $<HTMLTextAreaElement>('tplPermission'),
  question: $<HTMLTextAreaElement>('tplQuestion'),
};
const tplFieldOf = (kind: EventKind): keyof ConfigView =>
  ('tpl' + kind[0].toUpperCase() + kind.slice(1)) as keyof ConfigView;

const judgeEnabledInput = $<HTMLInputElement>('judgeEnabled');
const judgeFields = $('judgeFields');
const judgeFormatSelect = $<HTMLSelectElement>('judgeFormat');
const judgeUrlInput = $<HTMLInputElement>('judgeUrl');
const judgeKeyInput = $<HTMLInputElement>('judgeKey');
const judgeModelInput = $<HTMLInputElement>('judgeModel');
const judgeHint = $('judgeHint');
const judgeSourceNote = $('judgeSourceNote');
const judgeKeyToggle = $('judgeKeyToggle');
const judgeEyeIcon = $('judgeEyeIcon');
// Every controllable field is a ControlState; the only server-acceptance
// decision is acceptsServerValue (revision vs saveRevision). See control-state.ts.
const tplModeCtl = controlFor();
const judgeEnabledCtl = controlFor();
const judgeFormatCtl = controlFor();
const judgeUrlCtl = controlFor();
const judgeModelCtl = controlFor();
const chatCtl = controlFor();
const proxyCtl = controlFor();
const tplCtl: Record<EventKind, ControlState> = {
  finished: controlFor(),
  failed: controlFor(),
  permission: controlFor(),
  question: controlFor(),
};
const uiLangCtl = controlFor();
const msgLangCtl = controlFor();
// View-level freshness gate: drops a stale GET response when a newer view landed.
const gate = viewGate();

let savedJudgeKeySet = false;
let savedJudgeKeyMask = '';
let judgeSource: 'client' | 'panel' | 'none' | 'off' = 'none';
// Whether a usable client judge config exists as a fallback. Tracked
// separately from judgeSource: a complete panel config wins the selection
// ('panel') while the client config stays available for incomplete edits.
let judgeClientAvailable = false;
let judgeKeyRevealed = false;

const renderJudgeSource = (): void => {
  const source = judgeSource;
  judgeSourceNote.textContent = source === 'client' || source === 'off'
    ? strings.judgeSourceClient
    : source === 'panel'
      ? strings.judgeSourcePanel
      : strings.judgeSourceNone;
  const enabled = judgeEnabledInput.checked;
  judgeFields.hidden = !enabled;
  judgeFormatSelect.disabled = !enabled || source === 'off';
  judgeUrlInput.disabled = !enabled || source === 'off';
  judgeKeyInput.disabled = !enabled || source === 'off';
  judgeModelInput.disabled = !enabled || source === 'off';
};

judgeEnabledInput.addEventListener('change', () => {
  markEdit(judgeEnabledCtl);
  renderJudgeSource();
});
for (const [el, ctl] of [
  [judgeFormatSelect, judgeFormatCtl],
  [judgeUrlInput, judgeUrlCtl],
  [judgeModelInput, judgeModelCtl],
] as const) {
  el.addEventListener('input', () => markEdit(ctl));
  el.addEventListener('change', () => markEdit(ctl));
}
chatInput.addEventListener('input', () => markEdit(chatCtl));
proxyInput.addEventListener('input', () => markEdit(proxyCtl));
for (const kind of EVENT_KINDS) {
  tplInputs[kind].addEventListener('input', () => markEdit(tplCtl[kind]));
}

const setTplMode = (custom: boolean, prefill: boolean): void => {
  tplModeSelect.value = custom ? 'custom' : 'default';
  tplEditors.hidden = !custom;
  if (custom && prefill) {
    for (const kind of EVENT_KINDS) {
      if (!tplInputs[kind].value) {
        tplInputs[kind].value = defaultTemplate(kind, strings[PLACEHOLDER_KEY[kind]]);
      }
    }
  }
};

tplModeSelect.addEventListener('change', () => {
  markEdit(tplModeCtl);
  setTplMode(tplModeSelect.value === 'custom', true);
});

const EYE_OPEN =
  '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
const EYE_OFF =
  '<path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 8 10 8a13.2 13.2 0 0 1-1.67 2.68M6.6 6.6A13.2 13.2 0 0 0 2 12s3.5 7 10 7a9.1 9.1 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><line x1="2" y1="2" x2="22" y2="22"/>';

let tokenRevealed = false;
let hostLocale = '';
let strings: Strings = stringsFor('en');

/** '' means "follow OpenChamber". */
let uiLocale = '';
let savedMessageLocale = '';
// Language pickers are ControlStates (uiLangCtl/msgLangCtl, declared above)
// like every other field. A pending edit of one picker (revision >
// saveRevision) shields it from stale server values while the other keeps
// accepting them; a failed save leaves the picker dirty until a later success.
let savedTokenSet = false;
let savedTokenMask = '';

let saving = false;
let testing = false;
// A full save before the first successful load would submit the form's
// uninitialized state (wiping stored templates and judge settings with
// whatever the empty fields happen to show). The refused save doubles as the
// retry entry for a failed first load.
let configLoaded = false;

/** Live status of the configuration; wording is re-rendered on language change. */
let lastStatus: { state: 'off' | 'ok' | 'warn' | 'error'; chatId: string } = {
  state: 'off',
  chatId: '',
};

const effectiveUiLocale = (): string => uiLocale || hostLocale;

const fillLangSelect = (select: HTMLSelectElement): void => {
  select.textContent = '';
  const follow = document.createElement('option');
  follow.value = '';
  select.appendChild(follow);
  for (const tag of LOCALES) {
    const option = document.createElement('option');
    option.value = tag;
    option.textContent = LOCALE_NAMES[tag];
    select.appendChild(option);
  }
};

fillLangSelect(uiLangSelect);
fillLangSelect(msgLangSelect);

const renderStatus = (): void => {
  const { state, chatId } = lastStatus;
  if (state === 'ok') statusText.textContent = fmt(strings.statusConfigured, { chatId });
  else if (state === 'warn' && (savedTokenSet || chatId)) statusText.textContent = strings.statusIncomplete;
  else if (state === 'warn') statusText.textContent = strings.statusUnconfigured;
  else if (state === 'error') statusText.textContent = strings.statusReadFailed;
  else statusText.textContent = strings.statusConnecting;
};

const setStatus = (state: 'off' | 'ok' | 'warn' | 'error', chatId = ''): void => {
  lastStatus = { state, chatId };
  statusEl.dataset.state = state;
  renderStatus();
};

const VAR_KEY_OF: Record<string, keyof Strings> = {
  repo: 'varRepo', worktree: 'varWorktree', branch: 'varBranch', location: 'varLocation',
  title: 'varTitle', reply: 'varReply', reason: 'varReason', action: 'varAction',
  resources: 'varResources', ask: 'varAsk',
};

const renderVarTable = (): void => {
  tplVarNote.textContent = strings.tplVarNote;
  tplVarTable.textContent = '';
  for (const name of ALL_VARIABLES) {
    const row = tplVarTable.insertRow();
    const code = document.createElement('code');
    code.textContent = '{' + name + '}';
    row.insertCell().appendChild(code);
    row.insertCell().textContent = strings[VAR_KEY_OF[name]];
  }
  for (const kind of EVENT_KINDS) {
    const key = PLACEHOLDER_KEY[kind];
    const row = tplVarTable.insertRow();
    const code = document.createElement('code');
    code.textContent = '<placeholder:' + key + '>';
    row.insertCell().appendChild(code);
    row.insertCell().textContent = strings[key];
  }
};

const applyLocale = (): void => {
  const locale = resolveLocale(effectiveUiLocale());
  strings = stringsFor(locale);

  const root = document.documentElement;
  root.lang = locale;
  root.dir = isRtl(locale) ? 'rtl' : 'ltr';

  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = el.dataset.i18n as keyof Strings;
    el.textContent = strings[key] ?? '';
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n-html]')) {
    const key = el.dataset.i18nHtml as keyof Strings;
    el.innerHTML = strings[key] ?? '';
  }

  for (const select of [uiLangSelect, msgLangSelect]) {
    const follow = select.querySelector('option[value=""]');
    if (follow) follow.textContent = strings.langFollowHost;
  }

  tokenInput.placeholder = savedTokenSet && savedTokenMask ? savedTokenMask : strings.phToken;
  chatInput.placeholder = strings.phChat;
  proxyInput.placeholder = strings.phProxy;
  tokenHint.innerHTML = savedTokenSet ? strings.hintTokenSaved : strings.hintToken;
  chatHint.textContent = strings.hintChat;
  proxyHint.textContent = strings.hintProxy;
  saveLabel.textContent = saving ? strings.btnSaveBusy : strings.btnSave;
  testLabel.textContent = testing ? strings.btnTestBusy : strings.btnTest;
  tokenToggle.setAttribute('aria-label', tokenRevealed ? strings.tokenHide : strings.tokenShow);
  ghLink.title = strings.linkRepo;
  ghLink.setAttribute('aria-label', strings.linkRepo);

  tplHint.textContent = strings.hintTemplate;
  renderVarTable();
  judgeHint.textContent = strings.hintJudge;
  judgeKeyInput.placeholder = savedJudgeKeySet && savedJudgeKeyMask ? savedJudgeKeyMask : '';
  judgeKeyToggle.setAttribute('aria-label', judgeKeyRevealed ? strings.tokenHide : strings.tokenShow);
  renderJudgeSource();

  renderStatus();
};

/** Bumped by every inline feedback write. An in-flight toast completion
 *  applies only while no newer feedback has landed, so resolving or
 *  rejecting an older toast cannot clear or replace newer inline feedback
 *  (e.g. a failed Test landing while a save toast is still pending). */
let feedbackEpoch = 0;

const setResult = (kind: 'info' | 'ok' | 'err', text: string): void => {
  resultEl.className = 'result ' + kind;
  resultEl.textContent = text;
  feedbackEpoch += 1;
};

/**
 * Host-rendered toast is the single feedback channel on a healthy host: the
 * host draws it above the webview, so panel layout changes (expanding
 * sections, dropdowns) can never cover it. The inline region is only a
 * safety net for hosts without the toast API or a refused delivery, so a
 * healthy host keeps the area under the buttons empty. A rejected host
 * promise never becomes an unhandled rejection, and a stale completion
 * cannot clobber newer feedback.
 */
const toast = async (kind: 'info' | 'success' | 'error', message: string): Promise<void> => {
  // Bump the epoch at start so un-awaited, overlapping toasts each own a
  // distinct identity: only the newest started toast may apply its
  // completion, and older completions stay inert.
  feedbackEpoch += 1;
  const epochAtStart = feedbackEpoch;
  if (host.toast) {
    try {
      await host.toast({ kind, message });
      if (epochAtStart === feedbackEpoch) setResult('info', '');
      return;
    } catch {
      // Host refused the delivery: keep the inline record below.
    }
  }
  if (epochAtStart === feedbackEpoch) {
    setResult(kind === 'success' ? 'ok' : kind === 'error' ? 'err' : 'info', message);
  }
};

tokenToggle.addEventListener('click', () => {
  tokenRevealed = !tokenRevealed;
  tokenInput.type = tokenRevealed ? 'text' : 'password';
  eyeIcon.innerHTML = tokenRevealed ? EYE_OFF : EYE_OPEN;
  tokenToggle.setAttribute('aria-label', tokenRevealed ? strings.tokenHide : strings.tokenShow);
});

judgeKeyToggle.addEventListener('click', () => {
  judgeKeyRevealed = !judgeKeyRevealed;
  judgeKeyInput.type = judgeKeyRevealed ? 'text' : 'password';
  judgeEyeIcon.innerHTML = judgeKeyRevealed ? EYE_OFF : EYE_OPEN;
  judgeKeyToggle.setAttribute('aria-label', judgeKeyRevealed ? strings.tokenHide : strings.tokenShow);
});

const callService = async (
  method: 'GET' | 'PUT' | 'POST',
  route: string,
  body?: unknown,
): Promise<Record<string, unknown>> => {
  const res = await host.serviceRequest({
    method,
    path: route,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const parsed = JSON.parse(res.body || '{}') as Record<string, unknown>;
  if (res.status >= 400) {
    throw new Error(typeof parsed.error === 'string' ? parsed.error : `HTTP ${res.status}`);
  }
  return parsed;
};

// The most recently applied server view. When a save ack arrives after a newer
// broadcast, the panel re-applies this view instead of the stale ack.
let lastView: ConfigView = {};

const applyView = (
  view: ConfigView,
  languageAtRequest: { ui: number; msg: number } = { ui: revisionAt(uiLangCtl), msg: revisionAt(msgLangCtl) },
): void => {
  lastView = view;
  if (typeof view.tokenSet === 'boolean') savedTokenSet = view.tokenSet;
  if (typeof view.tokenMask === 'string') savedTokenMask = view.tokenMask;

  // Language pickers: a server value is applied to a picker only when the
  // picker has not been edited since this view's request captured its revision
  // and the picker is synced (a failed or in-flight save leaves it dirty). The
  // view-level gate cannot do this: shielding one picker that way would drop the
  // whole view. Each picker is guarded independently.
  if (languageAtRequest.ui === revisionAt(uiLangCtl) && acceptsServerValue(uiLangCtl) && typeof view.uiLocale === 'string') {
    uiLocale = view.uiLocale;
    uiLangSelect.value = uiLocale;
  }
  if (languageAtRequest.msg === revisionAt(msgLangCtl) && acceptsServerValue(msgLangCtl) && typeof view.messageLocale === 'string') {
    savedMessageLocale = view.messageLocale;
    msgLangSelect.value = savedMessageLocale;
  }

  // A view may be partial: a field the payload does not carry is no opinion and
  // leaves its control untouched. Template mode follows the disk state; a user
  // selection made after the corresponding save must not be overwritten by a
  // stale ack or broadcast.
  const tplFields = [view.tplFinished, view.tplFailed, view.tplPermission, view.tplQuestion];
  if (tplFields.some((value) => typeof value === 'string')) {
    const viewTplMode = tplFields.some((value) => typeof value === 'string' && value !== '') ? 'custom' : 'default';
    // An unsaved edit in any template box keeps the current mode (and the
    // draft editor visible) until that draft is saved or discarded; with no
    // draft the server mode still applies, guarded by the mode control's own
    // revision.
    const tplDraft = EVENT_KINDS.some((kind) => isDirty(tplCtl[kind]));
    if (!tplDraft && applyServerValue(tplModeCtl, tplModeSelect.value, viewTplMode) !== tplModeSelect.value) {
      setTplMode(viewTplMode === 'custom', false);
    }
  }

  if (typeof view.judgeEnabled === 'boolean') {
    judgeEnabledInput.checked = applyServerValue(judgeEnabledCtl, String(judgeEnabledInput.checked), String(view.judgeEnabled)) === 'true';
  }
  if (typeof view.judgeFormat === 'string') {
    const nextFormat = view.judgeFormat === 'decisions' ? 'decisions' : 'systemone';
    judgeFormatSelect.value = applyServerValue(judgeFormatCtl, judgeFormatSelect.value, nextFormat);
  }
  if (typeof view.judgeUrl === 'string') {
    judgeUrlInput.value = applyServerValue(judgeUrlCtl, judgeUrlInput.value, view.judgeUrl);
  }
  if (typeof view.judgeModel === 'string') {
    judgeModelInput.value = applyServerValue(judgeModelCtl, judgeModelInput.value, view.judgeModel);
  }
  if (typeof view.judgeKeySet === 'boolean') savedJudgeKeySet = view.judgeKeySet;
  if (typeof view.judgeKeyMask === 'string') savedJudgeKeyMask = view.judgeKeyMask;
  if (typeof view.judgeSource === 'string') {
    judgeSource = view.judgeSource === 'client' || view.judgeSource === 'panel' || view.judgeSource === 'off'
      ? view.judgeSource
      : 'none';
  }
  if (typeof view.judgeClientAvailable === 'boolean') judgeClientAvailable = view.judgeClientAvailable;
  renderJudgeSource();

  if (typeof view.configured === 'boolean') {
    const chatId = typeof view.chatId === 'string' ? view.chatId : lastStatus.chatId;
    if (view.configured) setStatus('ok', chatId);
    else setStatus('warn', chatId);
  }

  applyLocale();
};

const loadConfig = async (): Promise<void> => {
  try {
    // Capture the view sequence and the language revisions before the request.
    // The ViewGate drops a wholly-stale GET. The language revisions give
    // field-level staleness for the two pickers: a language save landing during
    // this GET must not be overwritten by the GET's older locale value, and a
    // view-level gate bump cannot do that without dropping the GET's other,
    // still-fresh fields. Per-control draft protection (acceptsServerValue)
    // handles the text boxes; no value baseline is needed.
    const languageAtRequest = { ui: revisionAt(uiLangCtl), msg: revisionAt(msgLangCtl) };
    const viewSeqAtRequest = beginView(gate);
    const view = (await callService('GET', '/config')) as ConfigView;
    if (!commitView(gate, viewSeqAtRequest)) {
      // A newer view was applied while this GET was in flight: drop the stale
      // response. The newer view already initialized the panel, so the save
      // gate opens without applying stale fields over fresh ones.
      configLoaded = true;
      return;
    }
    applyView(view, languageAtRequest);
    if (typeof view.chatId === 'string') chatInput.value = applyServerValue(chatCtl, chatInput.value, view.chatId);
    if (typeof view.proxy === 'string') proxyInput.value = applyServerValue(proxyCtl, proxyInput.value, view.proxy);
    if (acceptsServerValue(tplModeCtl)) {
      for (const kind of EVENT_KINDS) {
        const box = tplInputs[kind];
        const value = view[tplFieldOf(kind)];
        if (typeof value === 'string') box.value = applyServerValue(tplCtl[kind], box.value, value);
      }
    }
    configLoaded = true;
  } catch (error) {
    setStatus('error');
    void toast('error', fmt(strings.resFailed, { error: error instanceof Error ? error.message : String(error) }));
  }
};

/** Language picks persist on their own, so the panel switches instantly. */
const persistLanguages = async (changed: 'ui' | 'msg'): Promise<void> => {
  uiLocale = uiLangSelect.value;
  savedMessageLocale = msgLangSelect.value;
  const ctl = changed === 'ui' ? uiLangCtl : msgLangCtl;
  markEdit(ctl);
  const at = revisionAt(ctl);
  applyLocale();
  try {
    // Send only the field this trigger changed: the service merges the other
    // from disk, so a pick made before the first config load cannot clear the
    // stored setting with an empty, not-yet-loaded value.
    await callService('PUT', '/config', changed === 'ui' ? { uiLocale } : { messageLocale: savedMessageLocale });
    // No gate bump here: the just-saved language is shielded at field level by
    // applyView's languageAtRequest capture, not by view-level invalidation.
    // Bumping the gate would drop a whole in-flight GET and lose its other fields.
    markSaved(ctl, at);
  } catch (error) {
    // The picker stays dirty (revision > saveRevision) so a stale broadcast
    // cannot roll it back while the user can retry. Surface the error only
    // while this pick is still the latest.
    if (at === revisionAt(ctl)) {
      void toast('error', fmt(strings.resFailed, { error: error instanceof Error ? error.message : String(error) }));
    }
  }
};

uiLangSelect.addEventListener('change', () => void persistLanguages('ui'));
msgLangSelect.addEventListener('change', () => void persistLanguages('msg'));

const save = async (): Promise<void> => {
  if (saving) return;
  if (!configLoaded) {
    // Retry the load instead of submitting an uninitialized form; this click
    // is the retry entry when the first load failed.
    void loadConfig();
    void toast('error', fmt(strings.errNotLoaded));
    return;
  }
  saving = true;
  saveBtn.disabled = true;
  saveLabel.textContent = strings.btnSaveBusy;
  try {
    const chatTyped = chatInput.value;
    const proxyTyped = proxyInput.value;
    const tplTyped: Record<EventKind, string> = {
      finished: tplInputs.finished.value,
      failed: tplInputs.failed.value,
      permission: tplInputs.permission.value,
      question: tplInputs.question.value,
    };
    const judgeUrlTyped = judgeUrlInput.value;
    const judgeModelTyped = judgeModelInput.value;
    const judgeKeyTyped = judgeKeyInput.value.trim();
    const judgeFormatTyped = judgeFormatSelect.value;
    if (judgeEnabledInput.checked && judgeSource !== 'off' && !judgeClientAvailable) {
      // Without a usable client config there is nothing to fall back to, so
      // the panel must supply the complete set. With one available an
      // incomplete panel field set is allowed even when the disk selection is
      // 'panel': the service keeps classifying with the client config (the
      // documented fallback), so a partial edit must not block saving the
      // rest of the form.
      if (!judgeUrlTyped.trim() || !judgeModelTyped.trim() || !(judgeKeyTyped.length > 0 || savedJudgeKeySet)) {
        void toast('error', strings.judgeRequired);
        return;
      }
    }
    const customMode = tplModeSelect.value === 'custom';
    const payload: Record<string, string | boolean> = {
      chatId: chatTyped.trim(),
      proxy: proxyTyped.trim(), // not a secret: empty clears it
      uiLocale,
      messageLocale: savedMessageLocale,
      // Default mode clears all four: the disk falls back to built-in formats.
      tplFinished: customMode ? tplTyped.finished : '',
      tplFailed: customMode ? tplTyped.failed : '',
      tplPermission: customMode ? tplTyped.permission : '',
      tplQuestion: customMode ? tplTyped.question : '',
      judgeEnabled: judgeEnabledInput.checked,
      judgeFormat: judgeFormatTyped,
      judgeUrl: judgeUrlTyped.trim(),
      judgeModel: judgeModelTyped.trim(),
      ...(judgeKeyTyped ? { judgeKey: judgeKeyTyped } : {}),
    };
    const token = tokenInput.value.trim();
    if (token) payload.botToken = token; // empty keeps the stored one
    // Capture every guarded control's revision at request time. On success,
    // markSaved pins overwrite permission to each captured revision; an edit
    // made while the PUT is in flight leaves that control dirty. The two
    // language pickers join the sweep: the full save persists both locale
    // fields, so success clears each picker's dirty shield unless a newer edit
    // superseded it. languageAtRequest gives the two pickers a field-level
    // staleness guard for the ack: a language edit during the PUT keeps that
    // picker's revision above the capture, so the ack's locale value cannot
    // roll it back.
    const languageAtRequest = { ui: revisionAt(uiLangCtl), msg: revisionAt(msgLangCtl) };
    const saveCtls = [
      tplModeCtl, judgeEnabledCtl, judgeFormatCtl, judgeUrlCtl, judgeModelCtl,
      chatCtl, proxyCtl,
      tplCtl.finished, tplCtl.failed, tplCtl.permission, tplCtl.question,
      uiLangCtl, msgLangCtl,
    ];
    const revisionsAtRequest = saveCtls.map(revisionAt);
    const viewSeqAtRequest = beginView(gate);
    const view = (await callService('PUT', '/config', payload)) as ConfigView;
    saveCtls.forEach((ctl, index) => markSaved(ctl, revisionsAtRequest[index]));
    // The ack describes the config as of this save. If a broadcast landed while
    // the PUT was in flight, that view is newer: re-apply it instead of the
    // stale ack so the ack cannot roll the panel back.
    const applied = commitView(gate, viewSeqAtRequest) ? view : lastView;
    applyView(applied, languageAtRequest);
    // Only reset a box the user has not edited since the request snapshot;
    // edits made while the PUT was in flight keep their draft (applyServerValue).
    if (typeof applied.chatId === 'string') chatInput.value = applyServerValue(chatCtl, chatInput.value, applied.chatId);
    if (typeof applied.proxy === 'string') proxyInput.value = applyServerValue(proxyCtl, proxyInput.value, applied.proxy);
    if (acceptsServerValue(tplModeCtl)) {
      for (const kind of EVENT_KINDS) {
        const box = tplInputs[kind];
        const value = applied[tplFieldOf(kind)];
        if (typeof value === 'string') box.value = applyServerValue(tplCtl[kind], box.value, value);
      }
    }
    if (judgeKeyTyped && shouldReset(judgeKeyInput.value.trim(), judgeKeyTyped)) judgeKeyInput.value = '';
    if (shouldReset(tokenInput.value.trim(), token)) tokenInput.value = '';
    // Success feedback lives in a host toast, un-awaited so `saving` resets
    // as soon as the service operation finishes; the helper handles host
    // rejection and the inline safety net internally.
    void toast('success', strings.resSaved);
  } catch (error) {
    void toast('error', fmt(strings.resFailed, { error: error instanceof Error ? error.message : String(error) }));
  } finally {
    saving = false;
    saveBtn.disabled = false;
    saveLabel.textContent = strings.btnSave;
  }
};

const test = async (): Promise<void> => {
  if (testing) return;
  testing = true;
  testBtn.disabled = true;
  testLabel.textContent = strings.btnTestBusy;
  try {
    const r = (await callService('POST', '/test')) as CallResult;
    if (r.ok) {
      // Same treatment as a successful save: un-awaited success feedback;
      // the helper handles host rejection and the inline fallback.
      void toast('success', strings.resSent);
    } else {
      void toast('error', fmt(strings.resFailed, { error: r.error ?? strings.unknownError }));
    }
  } catch (error) {
    void toast('error', fmt(strings.resFailed, { error: error instanceof Error ? error.message : String(error) }));
  } finally {
    testing = false;
    testBtn.disabled = false;
    testLabel.textContent = strings.btnTest;
  }
};

saveBtn.addEventListener('click', () => void save());
testBtn.addEventListener('click', () => void test());
// The panel lives inside the host webview: route the repository link through
// the host so the click lands in the user's browser. Without a host bridge
// the anchor navigates by default.
ghLink.addEventListener('click', (event) => {
  // No host bridge: leave the default alone so the anchor navigates natively.
  if (!host.openUrl) return;
  event.preventDefault();
  host.openUrl(REPO_URL).catch(() => {
    // The host could not open it: activate a native anchor so the click still
    // leads somewhere instead of dying with the rejected request.
    const fallback = document.createElement('a');
    fallback.href = REPO_URL;
    fallback.target = '_blank';
    fallback.rel = 'noopener noreferrer';
    document.body.appendChild(fallback);
    fallback.click();
    fallback.remove();
  });
});

// The native resize grip cannot be hidden outside Blink (and Blink renders it
// differently across versions), so native resizing is off and the hand-drawn
// capsule becomes the single, real resize handle on every engine: it is
// injected into each template wrapper and drags the textarea height.
const MIN_TEMPLATE_HEIGHT = 108;
for (const wrap of Array.from(document.querySelectorAll<HTMLElement>('.ta-wrap'))) {
  const area = wrap.querySelector('textarea');
  if (!area) continue;
  const handle = document.createElement('span');
  handle.className = 'ta-resize';
  wrap.appendChild(handle);
  // One drag at a time, pinned to a pointerId: extra starts and events from
  // other pointers are ignored, and only the owning pointer's end clears it.
  let activePointerId: number | null = null;
  let startY = 0;
  let startHeight = 0;
  handle.addEventListener('pointerdown', (event) => {
    if (activePointerId !== null) return;
    activePointerId = event.pointerId;
    startY = event.clientY;
    startHeight = area.getBoundingClientRect().height;
    handle.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (activePointerId !== event.pointerId) return;
    const height = Math.max(MIN_TEMPLATE_HEIGHT, startHeight + (event.clientY - startY));
    area.style.height = `${height}px`;
  });
  const stopDragging = (event: PointerEvent): void => {
    if (activePointerId !== event.pointerId) return;
    activePointerId = null;
    handle.releasePointerCapture?.(event.pointerId);
  };
  handle.addEventListener('pointerup', stopDragging);
  handle.addEventListener('pointercancel', stopDragging);
}
for (const input of [tokenInput, chatInput, proxyInput]) {
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void save();
  });
}

eyeIcon.innerHTML = EYE_OPEN;
judgeEyeIcon.innerHTML = EYE_OPEN;
applyLocale();

host.onReady((ctx) => {
  applyHostReady(ctx, document.documentElement);
  if (typeof ctx.locale === 'string' && ctx.locale && ctx.locale !== hostLocale) {
    hostLocale = ctx.locale;
    if (!uiLocale) applyLocale();
  }
  void loadConfig();
});

host.onLocale?.((locale) => {
  hostLocale = locale;
  if (!uiLocale) applyLocale();
});

host.onServiceEvent((event) => {
  if (event.topic === 'config-changed') {
    const view = (event.data ?? {}) as ConfigView;
    // A broadcast is a newer view: bump the gate so any older in-flight GET is
    // dropped, then refresh each control by its own revision. A field the
    // payload does not carry is no opinion and leaves its control untouched.
    // An unsaved template-mode selection freezes the template boxes until a
    // save reconciles the mode; chat/proxy refresh independently.
    bumpView(gate);
    applyView(view);
    if (typeof view.chatId === 'string') chatInput.value = applyServerValue(chatCtl, chatInput.value, view.chatId);
    if (typeof view.proxy === 'string') proxyInput.value = applyServerValue(proxyCtl, proxyInput.value, view.proxy);
    if (acceptsServerValue(tplModeCtl)) {
      for (const kind of EVENT_KINDS) {
        const box = tplInputs[kind];
        const value = view[tplFieldOf(kind)];
        if (typeof value === 'string') box.value = applyServerValue(tplCtl[kind], box.value, value);
      }
    }
  }
});