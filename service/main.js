"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// service/main.ts
var import_node_fs3 = __toESM(require("node:fs"));
var import_node_http2 = __toESM(require("node:http"));
var import_node_https2 = __toESM(require("node:https"));
var import_node_os2 = __toESM(require("node:os"));
var import_node_path3 = __toESM(require("node:path"));
var import_node_string_decoder = require("node:string_decoder");
var import_node_tls = __toESM(require("node:tls"));

// node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = /* @__PURE__ */ new WeakMap();
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== void 0)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1e3));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;

// node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);

// node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_PATH = "/session-events";
var SESSION_EVENTS_WIRE_VERSION = 1;
var SESSION_EVENT_TIMEOUT_MS = 1e4;
var SESSION_EVENTS_IDLE_MS = 10 * 6e4;
var SESSION_EVENT_REPLY_MAX = 64e3;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);
var isGuestSessionEventType = (value) => EVENT_TYPES.has(value);
var readSessionEventRequest = (body) => {
  let wire;
  try {
    const parsed = JSON.parse(body);
    if (Object(parsed) !== parsed || parsed === null)
      return null;
    wire = parsed;
  } catch {
    return null;
  }
  const { v, requestId, event, content } = wire;
  if (v !== SESSION_EVENTS_WIRE_VERSION)
    return null;
  if (String(requestId) !== requestId || requestId.length === 0)
    return null;
  if (Object(event) !== event || event === void 0)
    return null;
  const { id, type, at, session, project, linked, permission, question } = event;
  if (String(id) !== id || id.length === 0)
    return null;
  if (String(type) !== type || !isGuestSessionEventType(type))
    return null;
  if (!Number.isFinite(at))
    return null;
  if (Object(session) !== session || session === void 0)
    return null;
  const sessionId = session.id;
  if (String(sessionId) !== sessionId || sessionId.length === 0)
    return null;
  const parentId = session.parentId;
  if (parentId !== null && (String(parentId) !== parentId || parentId.length === 0))
    return null;
  if (Object(project) !== project || project === void 0)
    return null;
  const directory = project.directory;
  if (directory !== null && (String(directory) !== directory || directory.length === 0))
    return null;
  if (!Array.isArray(linked))
    return null;
  const request = {
    v: SESSION_EVENTS_WIRE_VERSION,
    requestId,
    event: { id, type, at: Number(at), session: { id: sessionId, parentId }, project: { directory }, linked }
  };
  if (permission !== void 0) {
    if (Object(permission) !== permission)
      return null;
    const permissionRequestId = permission.requestId;
    if (String(permissionRequestId) !== permissionRequestId || permissionRequestId.length === 0)
      return null;
    request.event.permission = { requestId: permissionRequestId };
  }
  if (question !== void 0) {
    if (Object(question) !== question)
      return null;
    const { kind, id: questionId } = question;
    if (kind !== "form" && kind !== "page")
      return null;
    if (String(questionId) !== questionId || questionId.length === 0)
      return null;
    request.event.question = { kind, id: questionId };
  }
  if (content !== void 0) {
    if (Object(content) !== content || content.type !== type)
      return null;
    request.content = content;
  }
  return request;
};

// node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var OPENCHAMBER_LOCALE_HEADER = "x-openchamber-locale";
var OPENCHAMBER_LOCALE_MAX = 32;
var isLanguageTag = (value) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
};
var isOpenChamberLocale = (value) => String(value) === value && value.length <= OPENCHAMBER_LOCALE_MAX && isLanguageTag(value);
var SERVICE_HOST_TIMEOUT_MS = 3e4;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 6e4;
var MENTIONS_IDLE_MS = 10 * 6e4;
var ServiceHostError = class extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
};
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== void 0)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === void 0 ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    readLocale: () => call("locale.read", {}).then(({ locale }) => locale),
    opencodePlugin: {
      getOptions: () => call("opencodePlugin.getOptions", {}),
      setOptions: (options, update) => {
        const input = { options };
        if (update?.unset !== void 0)
          input.unset = update.unset;
        if (update?.replace !== void 0)
          input.replace = update.replace;
        return call("opencodePlugin.setOptions", input);
      }
    },
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark }),
    notify: (input) => call("notifications.send", input),
    providerAccounts: {
      list: () => call("providerAccounts.list", {}).then(({ providers }) => providers),
      activate: (input) => call("providerAccounts.activate", input)
    }
  };
};

// node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 6e4;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "TOO_MANY_NOTIFICATIONS",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);

// node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 6e4;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 6e4;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 6e4;
var TRACKER_PROVIDER_IDLE_MS = 10 * 6e4;
var QUOTA_PROVIDER_IDLE_MS = 10 * 6e4;

// node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);

// src/i18n.ts
var LOCALES = [
  "en",
  "zh-CN",
  "zh-TW",
  "ja",
  "ko",
  "de",
  "es",
  "fr",
  "pt-BR",
  "ru",
  "it",
  "nl",
  "pl",
  "tr",
  "ar",
  "he"
];
var EN = {
  appTitle: "Telegram Notifier",
  appSubtitle: "Push session events to your phone",
  linkRepo: "Update or report an issue",
  statusConnecting: "Connecting to the local service…",
  statusConfigured: "Configured · Chat ID {chatId}",
  statusIncomplete: "Incomplete: both Bot Token and Chat ID are required",
  statusUnconfigured: "Not configured: fill in Bot Token and Chat ID, then save",
  statusReadFailed: "Could not read the configuration",
  lblToken: "Bot Token",
  lblChat: "Chat ID",
  lblProxy: "Proxy URL (optional)",
  lblUiLang: "Panel language",
  lblMsgLang: "Message language",
  langFollowHost: "Follow OpenChamber",
  phToken: "123456:ABC-DEF…",
  phChat: "-1001234567890",
  phProxy: "http://127.0.0.1:7890",
  hintToken: "Copy it from @BotFather after creating a bot.",
  hintTokenSaved: "Token saved. Leave this empty to keep it; type a new one to replace it.",
  hintChat: "The chat that receives notifications. A number; negative for groups and channels.",
  hintProxy: "Needed when Telegram is not directly reachable. HTTP/HTTPS proxies only, e.g. Clash at http://127.0.0.1:7890. Empty falls back to HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy in order; direct only when none is set.",
  btnSave: "Save",
  btnSaveBusy: "Saving…",
  btnTest: "Send test",
  btnTestBusy: "Sending…",
  resSaved: "Saved.",
  resSent: "Sent — check Telegram.",
  resFailed: "Failed: {error}",
  errNotLoaded: "Configuration not loaded yet; reloading now — try saving again in a moment.",
  helpTitle: "How do I get a token and a chat ID?",
  help1: "Search <b>@BotFather</b> in Telegram, send <code>/newbot</code>, follow the prompts and copy the <b>Bot Token</b>.",
  help2: "Send any message to your new bot first — a bot cannot start a chat with someone who never messaged it.",
  help3: "Open <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> and read <code>chat.id</code>: that number is the <b>Chat ID</b>.",
  help4: "Fill both fields above, press Save, then Send test.",
  needsConfig: "Bot Token and Chat ID are required — open the Telegram Notifier panel to set them.",
  notConfigured: "Bot Token / Chat ID are not set yet (fill them in above and save).",
  callFailed: "Calling Telegram failed: {error}",
  directHint: "(Direct connection failing? Set a local proxy above, e.g. http://127.0.0.1:7890)",
  refused: "Telegram refused: {reason}",
  evFinished: "✅ Task finished",
  evFailed: "❌ Task failed",
  evPermission: "🔐 Permission needed",
  evQuestion: "❓ Question waiting",
  evRelay: "📣 Status update",
  sessionFallback: "(untitled session)",
  unknownError: "Unknown error",
  deliveryUncertain: "The notification may have been delivered, but Telegram did not confirm it. It was not sent again to avoid a duplicate.",
  tokenShow: "Show token",
  tokenHide: "Hide token",
  testMessage: "✅ Telegram Notifier test message: the configuration works.",
  lblTemplate: "Message template",
  tplModeDefault: "Default (built-in format)",
  tplModeCustom: "Custom",
  hintTemplate: "Custom templates rewrite the Telegram message for each event. Switching to Custom prefills the boxes from the built-in format: placeholder segments follow the message language, variables in braces can be kept, moved or dropped, and plain text is sent as typed. An empty box falls back to the built-in format. Line breaks are real ones — press Enter; nothing needs escaping because Telegram receives plain text.",
  tplVarTableTitle: "Variables and placeholders",
  tplVarNote: "A placeholder segment is replaced by the localized event label when sending; the text inside it is only a hint. Delete a placeholder and that part disappears from the message. Variables are filled from the event; an empty value simply renders as nothing.",
  varRepo: "Repository folder name",
  varWorktree: "Worktree folder name",
  varBranch: "Branch name; a short sha when detached",
  varLocation: "Repository, worktree and branch on one line; empty parts are omitted",
  varTitle: "Session title",
  varReply: "The agent reply, clipped to 1024 characters",
  varReason: "Failure reason, one line",
  varAction: "The permission action being asked about",
  varResources: "Comma-separated permission resources",
  varAsk: "Question title",
  lblJudge: "Message kind judge (Jev)",
  hintJudge: "Classify each finished-turn reply as relay (send a neutral status update), complete (normal notification) or question (use the question template). Only turn-finished events are judged, using the last 2000 characters of the reply plus the session title. Any failure falls back to the normal finished notification. The fields below are prefilled from the client classifier config when it is available; a complete panel configuration (format, URL, key, model) overrides the client config.",
  lblJudgeFormat: "Judge format",
  lblJudgeUrl: "Judge endpoint URL",
  lblJudgeKey: "Judge API key",
  lblJudgeModel: "Judge model",
  judgeSourceClient: "Using the client classifier config (or it is switched off there).",
  judgeSourcePanel: "Using the panel judge fields below.",
  judgeSourceNone: "No usable judge config yet — fill format, URL, key and model below.",
  judgeRequired: "Judge is enabled but the client config cannot be reused: fill format, URL, key and model."
};
var PARTIALS = {
  en: {},
  "zh-CN": {
    appSubtitle: "把会话事件推送到手机",
    linkRepo: "更新或反馈问题",
    statusConnecting: "正在连接本地服务…",
    statusConfigured: "已配置 · Chat ID {chatId}",
    statusIncomplete: "配置不完整：Bot Token 与 Chat ID 都需要填写",
    statusUnconfigured: "尚未配置：填写 Bot Token 与 Chat ID 后保存",
    statusReadFailed: "读不到配置",
    lblToken: "Bot Token",
    lblChat: "Chat ID",
    lblProxy: "代理地址（可选）",
    lblUiLang: "界面语言",
    lblMsgLang: "推送消息语言",
    langFollowHost: "跟随 OpenChamber",
    hintToken: "在 Telegram 找 @BotFather 创建机器人后获得的令牌。",
    hintTokenSaved: "已保存 Token。留空表示不修改，输入新值可覆盖。",
    hintChat: "接收通知的聊天 ID（一串数字，群或频道为负数）。",
    hintProxy: "Telegram 需要科学上网时填写。仅支持 http/https 代理，如 Clash 的 http://127.0.0.1:7890。留空则依次回退 HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy 环境变量，均未设置才直连。",
    btnSave: "保存",
    btnSaveBusy: "保存中…",
    btnTest: "发送测试消息",
    btnTestBusy: "发送中…",
    resSaved: "已保存。",
    resSent: "已发送，去 Telegram 看看。",
    resFailed: "失败：{error}",
    errNotLoaded: "配置尚未加载，正在重新加载——请稍后再保存。",
    helpTitle: "如何获取 Token 和 Chat ID？",
    help1: "在 Telegram 搜索 <b>@BotFather</b>，发送 <code>/newbot</code>，按提示创建机器人，得到 <b>Bot Token</b>。",
    help2: "先给新机器人随便发一条消息（机器人无法主动私聊没互动过的人）。",
    help3: "浏览器打开 <code>https://api.telegram.org/bot&lt;你的Token&gt;/getUpdates</code>，找到 <code>chat.id</code> 那串数字，即 <b>Chat ID</b>。",
    help4: "填好上面两项点「保存」，再点「发送测试消息」验证。",
    needsConfig: "需要 Bot Token 与 Chat ID：打开 Telegram Notifier 面板填写并保存",
    notConfigured: "还没配置 Bot Token / Chat ID（在上方填写并保存）",
    callFailed: "调用 Telegram 失败：{error}",
    directHint: "（直连不通？在上方「代理地址」填写本地代理，如 http://127.0.0.1:7890）",
    refused: "Telegram 拒绝：{reason}",
    evFinished: "✅ 任务完成",
    evFailed: "❌ 任务失败",
    evPermission: "🔐 需要授权",
    evQuestion: "❓ 待回答",
    evRelay: "📣 状态更新",
    sessionFallback: "（未命名会话）",
    unknownError: "未知错误",
    testMessage: "✅ Telegram Notifier 测试消息：配置成功。",
    lblTemplate: "消息模板",
    tplModeDefault: "默认（内置格式）",
    tplModeCustom: "自定义",
    hintTemplate: "自定义模板会按事件重写 Telegram 消息。切到「自定义」时输入框会按内置格式预填：placeholder 段跟随消息语言，花括号变量可保留、移动或删除，纯文本原样发送。留空的输入框回退内置格式。换行就是真实换行——直接按回车；无需任何转义，Telegram 收到的是纯文本。",
    tplVarTableTitle: "变量与占位符",
    tplVarNote: "占位符段在发送时会被替换为对应语言的事件标签，段内文字只是提示。删掉占位符，消息里就没有这一部分。变量由事件填充，值为空时渲染为空。",
    varRepo: "仓库文件夹名",
    varWorktree: "工作树文件夹名",
    varBranch: "分支名；游离 HEAD 时显示短 sha",
    varLocation: "仓库 · 工作树 · 分支合为一行，空白部分自动省略",
    varTitle: "会话标题",
    varReply: "代理回复，截断到 1024 字符",
    varReason: "失败原因，单行",
    varAction: "请求的授权动作",
    varResources: "逗号分隔的授权资源",
    varAsk: "提问标题",
    lblJudge: "消息类型判断（Jev）",
    hintJudge: "把每个完成回合的回复判为 relay（发送中性状态通知）、complete（正常通知）或 question（改用提问模板）。只判断 turn-finished 事件，输入是回复末尾 2000 字符加会话标题。判断失败一律回退为正常的完成通知。下方字段在客户端分类器配置可用时会以其预填；面板配置完整时（格式、地址、Key、模型）优先于客户端配置。",
    lblJudgeFormat: "判断格式",
    lblJudgeUrl: "判断端点地址",
    lblJudgeKey: "判断 API Key",
    lblJudgeModel: "判断模型",
    judgeSourceClient: "正在使用客户端分类器配置（或已在客户端关闭）。",
    judgeSourcePanel: "正在使用下方面板字段。",
    judgeSourceNone: "尚无可用判断配置——请填写下方的格式、地址、Key 和模型。",
    judgeRequired: "已启用判断，但无法复用客户端配置：请填写格式、地址、Key 和模型。"
  },
  "zh-TW": {
    appSubtitle: "將工作階段事件推播到手機",
    linkRepo: "更新或回報問題",
    statusConnecting: "正在連線至本機服務…",
    statusConfigured: "已設定 · Chat ID {chatId}",
    statusIncomplete: "設定不完整：Bot Token 與 Chat ID 都要填寫",
    statusUnconfigured: "尚未設定：請填寫 Bot Token 與 Chat ID 後儲存",
    statusReadFailed: "讀不到設定",
    lblProxy: "代理網址（選填）",
    lblUiLang: "介面語言",
    lblMsgLang: "推播訊息語言",
    langFollowHost: "跟隨 OpenChamber",
    hintToken: "在 Telegram 找 @BotFather 建立機器人後取得的權杖。",
    hintTokenSaved: "已儲存 Token。留空代表不修改，輸入新值可覆寫。",
    hintChat: "接收通知的聊天 ID（一串數字，群組或頻道為負數）。",
    hintProxy: "需要透過代理才能連上 Telegram 時填寫。僅支援 http/https 代理，例如 Clash 的 http://127.0.0.1:7890。留空則依序回退 HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy 環境變數，均未設定才直連。",
    btnSave: "儲存",
    btnSaveBusy: "儲存中…",
    btnTest: "傳送測試訊息",
    btnTestBusy: "傳送中…",
    resSaved: "已儲存。",
    resSent: "已傳送，請到 Telegram 查看。",
    resFailed: "失敗：{error}",
    errNotLoaded: "設定尚未載入，正在重新載入——請稍後再儲存。",
    helpTitle: "如何取得 Token 與 Chat ID？",
    help1: "在 Telegram 搜尋 <b>@BotFather</b>，傳送 <code>/newbot</code>，依提示建立機器人並取得 <b>Bot Token</b>。",
    help2: "先給新機器人隨意傳一則訊息（機器人無法主動私訊從未與它互動過的人）。",
    help3: "用瀏覽器開啟 <code>https://api.telegram.org/bot&lt;你的Token&gt;/getUpdates</code>，找到 <code>chat.id</code> 那串數字，即 <b>Chat ID</b>。",
    help4: "填好上面兩項後按「儲存」，再按「傳送測試訊息」驗證。",
    needsConfig: "需要 Bot Token 與 Chat ID：請開啟 Telegram Notifier 面板填寫並儲存",
    notConfigured: "尚未設定 Bot Token / Chat ID（請在上方填寫並儲存）",
    callFailed: "呼叫 Telegram 失敗：{error}",
    directHint: "（直連不通？請在上方「代理網址」填寫本機代理，例如 http://127.0.0.1:7890）",
    refused: "Telegram 拒絕：{reason}",
    evFinished: "✅ 工作完成",
    evFailed: "❌ 工作失敗",
    evPermission: "🔐 需要授權",
    evQuestion: "❓ 有待回答的問題",
    evRelay: "📣 狀態更新",
    sessionFallback: "（未命名工作階段）",
    unknownError: "未知錯誤",
    testMessage: "✅ Telegram Notifier 測試訊息：設定成功。",
    lblTemplate: "訊息模板",
    tplModeDefault: "預設（內建格式）",
    tplModeCustom: "自訂",
    hintTemplate: "自訂模板會依事件重寫 Telegram 訊息。切到「自訂」時輸入框會依內建格式預填：placeholder 區塊跟隨訊息語言，大括號變數可保留、移動或刪除，純文字原樣傳送。留空的輸入框回退內建格式。換行就是真實換行——直接按 Enter；不需要任何跳脫，Telegram 收到的是純文字。",
    tplVarTableTitle: "變數與占位符",
    tplVarNote: "占位符區塊在傳送時會被替換為對應語言的事件標籤，區塊內文字只是提示。刪掉占位符，訊息裡就沒有這一部分。變數由事件填入，值為空時算繪為空。",
    varRepo: "儲存庫資料夾名稱",
    varWorktree: "工作樹資料夾名稱",
    varBranch: "分支名稱；游離 HEAD 時顯示短 sha",
    varLocation: "儲存庫、工作樹與分支合成一行，空白部分自動省略",
    varTitle: "工作階段標題",
    varReply: "代理回覆，截斷至 1024 字元",
    varReason: "失敗原因，單行",
    varAction: "請求的授權動作",
    varResources: "逗號分隔的授權資源",
    varAsk: "提問標題",
    lblJudge: "訊息類型判斷（Jev）",
    hintJudge: "把每個完成回合的回覆判為 relay（傳送中性狀態通知）、complete（正常通知）或 question（改用提問模板）。只判斷 turn-finished 事件，輸入是回覆末尾 2000 字元加工作階段標題。判斷失敗一律回退為正常的完成通知。下方欄位在用戶端分類器設定可用時會以其預填；面板設定完整時（格式、網址、Key、模型）優先於用戶端設定。",
    lblJudgeFormat: "判斷格式",
    lblJudgeUrl: "判斷端點網址",
    lblJudgeKey: "判斷 API Key",
    lblJudgeModel: "判斷模型",
    judgeSourceClient: "正在使用用戶端分類器設定（或在用戶端已關閉）。",
    judgeSourcePanel: "正在使用下方面板欄位。",
    judgeSourceNone: "尚無可用判斷設定——請填寫下方的格式、網址、Key 與模型。",
    judgeRequired: "已啟用判斷，但無法重用用戶端設定：請填寫格式、網址、Key 與模型。"
  },
  ja: {
    appSubtitle: "セッションイベントをスマホへ通知",
    linkRepo: "更新または不具合の報告",
    statusConnecting: "ローカルサービスに接続中…",
    statusConfigured: "設定済み · Chat ID {chatId}",
    statusIncomplete: "設定が不完全です：Bot Token と Chat ID の両方が必要です",
    statusUnconfigured: "未設定：Bot Token と Chat ID を入力して保存してください",
    statusReadFailed: "設定を読み込めませんでした",
    lblProxy: "プロキシ URL（任意）",
    lblUiLang: "表示言語",
    lblMsgLang: "通知メッセージの言語",
    langFollowHost: "OpenChamber に従う",
    hintToken: "@BotFather でボットを作成して取得したトークンです。",
    hintTokenSaved: "トークンは保存済みです。空欄のままなら変更せず、新しい値を入力すると置き換わります。",
    hintChat: "通知を受け取るチャット ID（数値。グループやチャンネルは負の値）。",
    hintProxy: "Telegram に直接接続できない場合に入力します。http/https プロキシのみ対応（例: Clash の http://127.0.0.1:7890）。空欄の場合は HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy 環境変数の順に代替し、いずれも未設定なら直接接続します。",
    btnSave: "保存",
    btnSaveBusy: "保存中…",
    btnTest: "テスト送信",
    btnTestBusy: "送信中…",
    resSaved: "保存しました。",
    resSent: "送信しました。Telegram を確認してください。",
    resFailed: "失敗：{error}",
    errNotLoaded: "設定がまだ読み込まれていません。再読み込みしています——少し時間をおいて再度保存してください。",
    helpTitle: "トークンと Chat ID の入手方法",
    help1: "Telegram で <b>@BotFather</b> を検索し、<code>/newbot</code> を送信して案内に従うと <b>Bot Token</b> が取得できます。",
    help2: "まず自分のボットに何か送信してください（やり取りしたことがない相手にはボットから送れません）。",
    help3: "ブラウザで <code>https://api.telegram.org/bot&lt;トークン&gt;/getUpdates</code> を開き、<code>chat.id</code> の数値が <b>Chat ID</b> です。",
    help4: "上の 2 項目を入力して「保存」を押し、「テスト送信」で確認してください。",
    needsConfig: "Bot Token と Chat ID が必要です。Telegram Notifier パネルで設定してください",
    notConfigured: "Bot Token / Chat ID が未設定です（上に入力して保存してください）",
    callFailed: "Telegram の呼び出しに失敗：{error}",
    directHint: "（直接接続できない場合、上の「プロキシ URL」にローカルプロキシを指定してください。例: http://127.0.0.1:7890）",
    refused: "Telegram に拒否されました：{reason}",
    evFinished: "✅ タスク完了",
    evFailed: "❌ タスク失敗",
    evPermission: "🔐 許可が必要です",
    evQuestion: "❓ 回答待ちの質問",
    evRelay: "📣 ステータス更新",
    sessionFallback: "（名称未設定のセッション）",
    unknownError: "不明なエラー",
    testMessage: "✅ Telegram Notifier テストメッセージ：設定は正常です。",
    lblTemplate: "メッセージテンプレート",
    tplModeDefault: "デフォルト（組み込み形式）",
    tplModeCustom: "カスタム",
    hintTemplate: "カスタムテンプレートはイベントごとに Telegram メッセージを書き換えます。「カスタム」に切り替えると、入力欄が組み込み形式で事前に入力されます。placeholder 区間はメッセージの言語に従い、波括弧の変数は残す・移動する・削除できます。プレーンテキストはそのまま送信されます。空の入力欄は組み込み形式に戻ります。改行は実際の改行です——Enter を押してください。Telegram はプレーンテキストを受け取るため、エスケープは不要です。",
    tplVarTableTitle: "変数とプレースホルダー",
    tplVarNote: "プレースホルダー区間は送信時に該当言語のイベントラベルへ置き換えられ、区間内のテキストは単なるヒントです。プレースホルダーを削除すると、その部分はメッセージから消えます。変数はイベントから埋められ、値が空なら何も表示されません。",
    varRepo: "リポジトリのフォルダー名",
    varWorktree: "ワークツリーのフォルダー名",
    varBranch: "ブランチ名。デタッチ時は短い sha",
    varLocation: "リポジトリ・ワークツリー・ブランチを 1 行に。空の部分は省略",
    varTitle: "セッションのタイトル",
    varReply: "エージェントの返信（1024 文字で切り詰め）",
    varReason: "失敗理由（1 行）",
    varAction: "要求されている許可の操作",
    varResources: "カンマ区切りの許可リソース",
    varAsk: "質問のタイトル",
    lblJudge: "メッセージ種別判定（Jev）",
    hintJudge: "完了したターンの返信を relay（中立のステータス通知を送る）、complete（通常の通知）、question（質問テンプレートを使う）に分類します。判定するのは turn-finished イベントのみで、返信の末尾 2000 文字とセッションタイトルを入力にします。判定に失敗した場合は通常の完了通知に戻ります。下の欄はクライアントの分類器設定が利用可能な場合はその値で事前に入力されます。パネルの設定（形式、URL、キー、モデル）が揃っている場合はクライアント設定より優先されます。",
    lblJudgeFormat: "判定フォーマット",
    lblJudgeUrl: "判定エンドポイント URL",
    lblJudgeKey: "判定 API キー",
    lblJudgeModel: "判定モデル",
    judgeSourceClient: "クライアントの分類器設定を使用中（またはクライアント側で無効）です。",
    judgeSourcePanel: "下のパネル欄を使用中です。",
    judgeSourceNone: "利用できる判定設定がありません——下のフォーマット・URL・キー・モデルを入力してください。",
    judgeRequired: "判定は有効ですがクライアント設定を再利用できません：フォーマット・URL・キー・モデルを入力してください。"
  },
  ko: {
    appSubtitle: "세션 이벤트를 휴대폰으로 받기",
    linkRepo: "업데이트 또는 문제 신고",
    statusConnecting: "로컬 서비스에 연결 중…",
    statusConfigured: "설정됨 · Chat ID {chatId}",
    statusIncomplete: "설정 불완전: Bot Token과 Chat ID 모두 필요합니다",
    statusUnconfigured: "미설정: Bot Token과 Chat ID를 입력한 후 저장하세요",
    statusReadFailed: "설정을 불러올 수 없습니다",
    lblProxy: "프록시 주소 (선택)",
    lblUiLang: "인터페이스 언어",
    lblMsgLang: "알림 메시지 언어",
    langFollowHost: "OpenChamber 따르기",
    hintToken: "@BotFather에서 봇을 만든 뒤 얻은 토큰입니다.",
    hintTokenSaved: "토큰이 저장되었습니다. 비워 두면 유지되고, 새 값을 입력하면 대체됩니다.",
    hintChat: "알림을 받을 채팅 ID(숫자. 그룹·채널은 음수).",
    hintProxy: "Telegram에 직접 연결되지 않을 때 입력합니다. http/https 프록시만 지원(예: Clash의 http://127.0.0.1:7890). 비우면 HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy 환경 변수 순으로 대체되며, 모두 설정되지 않은 경우에만 직접 연결합니다.",
    btnSave: "저장",
    btnSaveBusy: "저장 중…",
    btnTest: "테스트 전송",
    btnTestBusy: "전송 중…",
    resSaved: "저장했습니다.",
    resSent: "전송했습니다. Telegram을 확인하세요.",
    resFailed: "실패: {error}",
    errNotLoaded: "설정을 아직 불러오지 않았습니다. 다시 불러오는 중입니다 — 잠시 후 다시 저장하세요.",
    helpTitle: "토큰과 Chat ID는 어떻게 얻나요?",
    help1: "Telegram에서 <b>@BotFather</b>를 검색해 <code>/newbot</code>을 보내고 안내에 따라 <b>Bot Token</b>을 얻으세요.",
    help2: "먼저 새 봇에게 아무 메시지나 보내세요. 상호 작용한 적 없는 사용자에게는 봇이 먼저 말을 걸 수 없습니다.",
    help3: "브라우저에서 <code>https://api.telegram.org/bot&lt;토큰&gt;/getUpdates</code>를 열고 <code>chat.id</code> 숫자가 <b>Chat ID</b>입니다.",
    help4: "위 두 항목을 입력하고 「저장」을 누른 뒤 「테스트 전송」으로 확인하세요.",
    needsConfig: "Bot Token과 Chat ID가 필요합니다. Telegram Notifier 패널에서 설정하세요",
    notConfigured: "Bot Token / Chat ID가 아직 설정되지 않았습니다 (위에서 입력 후 저장)",
    callFailed: "Telegram 호출 실패: {error}",
    directHint: "(직접 연결이 실패하나요? 위의 「프록시 주소」에 로컬 프록시를 입력하세요. 예: http://127.0.0.1:7890)",
    refused: "Telegram이 거부함: {reason}",
    evFinished: "✅ 작업 완료",
    evFailed: "❌ 작업 실패",
    evPermission: "🔐 권한 승인 필요",
    evQuestion: "❓ 답변 대기 중",
    evRelay: "📣 상태 업데이트",
    sessionFallback: "(제목 없는 세션)",
    unknownError: "알 수 없는 오류",
    testMessage: "✅ Telegram Notifier 테스트 메시지: 설정이 정상입니다.",
    lblTemplate: "메시지 템플릿",
    tplModeDefault: "기본(내장 형식)",
    tplModeCustom: "사용자 지정",
    hintTemplate: "사용자 지정 템플릿은 이벤트별로 Telegram 메시지를 다시 씁니다. 「사용자 지정」으로 전환하면 입력 상자가 내장 형식으로 미리 채워집니다. placeholder 구간은 메시지 언어를 따르고, 중괄호 변수는 유지·이동·삭제할 수 있으며, 일반 텍스트는 입력한 그대로 전송됩니다. 비어 있는 입력 상자는 내장 형식으로 되돌아갑니다. 줄바꿈은 실제 줄바꿈입니다——Enter를 누르세요. Telegram은 일반 텍스트를 받으므로 이스케이프가 필요 없습니다.",
    tplVarTableTitle: "변수와 placeholder",
    tplVarNote: "placeholder 구간은 전송 시 해당 언어의 이벤트 레이블로 바뀌며, 구간 안의 텍스트는 안내일 뿐입니다. placeholder를 지우면 메시지에서 그 부분이 사라집니다. 변수는 이벤트에서 채워지며, 값이 비어 있으면 아무것도 표시되지 않습니다.",
    varRepo: "저장소 폴더 이름",
    varWorktree: "워크트리 폴더 이름",
    varBranch: "브랜치 이름. 분리된 HEAD에서는 짧은 sha",
    varLocation: "저장소·워크트리·브랜치를 한 줄로. 빈 부분은 생략",
    varTitle: "세션 제목",
    varReply: "에이전트 응답, 1024자로 잘림",
    varReason: "실패 이유, 한 줄",
    varAction: "요청된 권한 작업",
    varResources: "쉼표로 구분된 권한 리소스",
    varAsk: "질문 제목",
    lblJudge: "메시지 종류 판정(Jev)",
    hintJudge: "완료된 턴의 응답을 relay(중립 상태 알림 전송), complete(일반 알림), question(질문 템플릿 사용)으로 분류합니다. turn-finished 이벤트만 판정하며 응답 끝 2000자와 세션 제목을 입력으로 사용합니다. 판정에 실패하면 일반 완료 알림으로 돌아갑니다. 아래 필드는 클라이언트 분류기 설정을 사용할 수 있으면 그 값으로 미리 채워집니다. 패널 설정(형식, URL, 키, 모델)이 모두 채워지면 클라이언트 설정보다 우선합니다.",
    lblJudgeFormat: "판정 형식",
    lblJudgeUrl: "판정 엔드포인트 URL",
    lblJudgeKey: "판정 API 키",
    lblJudgeModel: "판정 모델",
    judgeSourceClient: "클라이언트 분류기 설정을 사용 중(또는 클라이언트에서 꺼짐)입니다.",
    judgeSourcePanel: "아래 패널 필드를 사용 중입니다.",
    judgeSourceNone: "사용할 판정 설정이 없습니다——아래 형식·URL·키·모델을 입력하세요.",
    judgeRequired: "판정이 켜져 있지만 클라이언트 설정을 재사용할 수 없습니다: 형식·URL·키·모델을 입력하세요."
  },
  de: {
    appSubtitle: "Sitzungsereignisse aufs Handy schicken",
    linkRepo: "Aktualisieren oder Problem melden",
    statusConnecting: "Verbinde mit dem lokalen Dienst…",
    statusConfigured: "Eingerichtet · Chat-ID {chatId}",
    statusIncomplete: "Unvollständig: Bot-Token und Chat-ID werden beide benötigt",
    statusUnconfigured: "Nicht eingerichtet: Bot-Token und Chat-ID ausfüllen und speichern",
    statusReadFailed: "Konfiguration konnte nicht gelesen werden",
    lblProxy: "Proxy-URL (optional)",
    lblUiLang: "Oberflächensprache",
    lblMsgLang: "Sprache der Meldungen",
    langFollowHost: "OpenChamber folgen",
    hintToken: "Den Token bekommst du von @BotFather nach dem Anlegen eines Bots.",
    hintTokenSaved: "Token gespeichert. Leer lassen zum Behalten, neuen Wert eingeben zum Ersetzen.",
    hintChat: "Der Chat, der Meldungen erhält. Eine Zahl; Gruppen und Kanäle haben ein negatives Vorzeichen.",
    hintProxy: "Nötig, wenn Telegram nicht direkt erreichbar ist. Nur HTTP/HTTPS-Proxys, z. B. Clash unter http://127.0.0.1:7890. Leer nutzt der Reihe nach HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; direkte Verbindung nur, wenn keiner gesetzt ist.",
    btnSave: "Speichern",
    btnSaveBusy: "Speichere…",
    btnTest: "Test senden",
    btnTestBusy: "Sende…",
    resSaved: "Gespeichert.",
    resSent: "Gesendet — sieh in Telegram nach.",
    resFailed: "Fehlgeschlagen: {error}",
    errNotLoaded: "Konfiguration noch nicht geladen; neu laden läuft — speichern Sie es gleich noch einmal.",
    helpTitle: "Wie bekomme ich Token und Chat-ID?",
    help1: "Suche in Telegram nach <b>@BotFather</b>, sende <code>/newbot</code> und folge den Hinweisen; dabei erhältst du den <b>Bot-Token</b>.",
    help2: "Sende deinem neuen Bot zuerst irgendeine Nachricht — ein Bot kann keinen Chat mit jemandem beginnen, der ihn nie geschrieben hat.",
    help3: "Öffne <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> und lies <code>chat.id</code>: diese Zahl ist die <b>Chat-ID</b>.",
    help4: "Beide Felder ausfüllen, auf »Speichern« und dann auf »Test senden« drücken.",
    needsConfig: "Bot-Token und Chat-ID fehlen — öffne das Telegram-Notifier-Panel",
    notConfigured: "Bot-Token / Chat-ID noch nicht gesetzt (oben ausfüllen und speichern)",
    callFailed: "Aufruf von Telegram fehlgeschlagen: {error}",
    directHint: "(Keine direkte Verbindung? Trage oben einen lokalen Proxy ein, z. B. http://127.0.0.1:7890)",
    refused: "Telegram hat abgelehnt: {reason}",
    evFinished: "✅ Aufgabe fertig",
    evFailed: "❌ Aufgabe fehlgeschlagen",
    evPermission: "🔐 Zustimmung nötig",
    evQuestion: "❓ Frage wartet",
    evRelay: "📣 Statusmeldung",
    sessionFallback: "(sitz ohne namen)",
    unknownError: "Unbekannter Fehler",
    testMessage: "✅ Telegram-Notifier-Testnachricht: Die Einrichtung funktioniert.",
    lblTemplate: "Nachrichtenvorlage",
    tplModeDefault: "Standard (eingebautes Format)",
    tplModeCustom: "Benutzerdefiniert",
    hintTemplate: "Benutzerdefinierte Vorlagen schreiben die Telegram-Nachricht je Ereignis um. Beim Wechsel auf „Benutzerdefiniert“ werden die Felder im eingebauten Format vorbelegt: Platzhalter-Abschnitte folgen der Nachrichtensprache, Variablen in geschweiften Klammern können behalten, verschoben oder entfernt werden, und reiner Text wird wie eingegeben gesendet. Ein leeres Feld fällt auf das eingebaute Format zurück. Zeilenumbrüche sind echte Umbrüche — drücke Enter; nichts muss escaped werden, weil Telegram reinen Text erhält.",
    tplVarTableTitle: "Variablen und Platzhalter",
    tplVarNote: "Ein Platzhalter-Abschnitt wird beim Senden durch die lokalisierte Ereignisbezeichnung ersetzt; der Text darin ist nur ein Hinweis. Löscht man einen Platzhalter, verschwindet dieser Teil aus der Nachricht. Variablen werden aus dem Ereignis gefüllt; ein leerer Wert ergibt einfach nichts.",
    varRepo: "Ordnername des Repositorys",
    varWorktree: "Ordnername des Worktrees",
    varBranch: "Branch-Name; ein kurzer sha bei abgetrenntem HEAD",
    varLocation: "Repository, Worktree und Branch in einer Zeile; leere Teile entfallen",
    varTitle: "Sitzungstitel",
    varReply: "Die Antwort des Agents, auf 1024 Zeichen gekürzt",
    varReason: "Fehlergrund, eine Zeile",
    varAction: "Die angefragte Berechtigungsaktion",
    varResources: "Kommagetrennte Berechtigungsressourcen",
    varAsk: "Fragentitel",
    lblJudge: "Nachrichtenart-Bewertung (Jev)",
    hintJudge: "Klassifiziert die Antwort eines abgeschlossenen Turns als relay (neutrale Statusmeldung senden), complete (normale Meldung) oder question (Fragen-Vorlage verwenden). Nur turn-finished-Ereignisse werden bewertet, mit den letzten 2000 Zeichen der Antwort und dem Sitzungstitel. Bei einem Fehler wird die normale Fertig-Meldung gesendet. Die Felder unten werden aus der Klassifizierer-Konfiguration des Clients vorbefüllt, wenn sie verfügbar ist; eine vollständige Panel-Konfiguration (Format, URL, Schlüssel, Modell) hat Vorrang vor der Client-Konfiguration.",
    lblJudgeFormat: "Bewertungsformat",
    lblJudgeUrl: "Bewertungs-Endpunkt-URL",
    lblJudgeKey: "Bewertungs-API-Schlüssel",
    lblJudgeModel: "Bewertungsmodell",
    judgeSourceClient: "Die Klassifizierer-Konfiguration des Clients wird verwendet (oder ist dort ausgeschaltet).",
    judgeSourcePanel: "Die Panel-Felder unten werden verwendet.",
    judgeSourceNone: "Noch keine nutzbare Bewertungskonfiguration — Format, URL, Schlüssel und Modell unten ausfüllen.",
    judgeRequired: "Bewertung ist aktiv, aber die Client-Konfiguration kann nicht verwendet werden: Format, URL, Schlüssel und Modell ausfüllen."
  },
  es: {
    appSubtitle: "Envía eventos de la sesión a tu teléfono",
    linkRepo: "Actualizar o reportar un problema",
    statusConnecting: "Conectando con el servicio local…",
    statusConfigured: "Configurado · Chat ID {chatId}",
    statusIncomplete: "Incompleto: se necesitan el Bot Token y el Chat ID",
    statusUnconfigured: "Sin configurar: rellena el Bot Token y el Chat ID y guarda",
    statusReadFailed: "No se pudo leer la configuración",
    lblProxy: "URL del proxy (opcional)",
    lblUiLang: "Idioma de la interfaz",
    lblMsgLang: "Idioma de los mensajes",
    langFollowHost: "Seguir a OpenChamber",
    hintToken: "Cópialo de @BotFather después de crear el bot.",
    hintTokenSaved: "Token guardado. Déjalo vacío para conservarlo; escribe uno nuevo para reemplazarlo.",
    hintChat: "El chat que recibe las notificaciones. Un número; negativo en grupos y canales.",
    hintProxy: "Necesario si Telegram no es accesible directamente. Solo proxies HTTP/HTTPS, p. ej. Clash en http://127.0.0.1:7890. Vacío recurre por orden a HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; conexión directa solo si ninguna está definida.",
    btnSave: "Guardar",
    btnSaveBusy: "Guardando…",
    btnTest: "Enviar prueba",
    btnTestBusy: "Enviando…",
    resSaved: "Guardado.",
    resSent: "Enviado — revisa Telegram.",
    resFailed: "Error: {error}",
    errNotLoaded: "La configuración aún no se ha cargado; se está recargando — vuelve a guardar en un momento.",
    helpTitle: "¿Cómo obtengo el token y el Chat ID?",
    help1: "Busca <b>@BotFather</b> en Telegram, envía <code>/newbot</code> y sigue los pasos para obtener el <b>Bot Token</b>.",
    help2: "Primero envíale cualquier mensaje a tu bot: un bot no puede iniciar un chat con alguien que nunca le escribió.",
    help3: "Abre <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> y lee <code>chat.id</code>: ese número es el <b>Chat ID</b>.",
    help4: "Rellena ambos campos, pulsa «Guardar» y luego «Enviar prueba».",
    needsConfig: "Faltan el Bot Token y el Chat ID: ábrelos en el panel de Telegram Notifier",
    notConfigured: "Aún no hay Bot Token / Chat ID (rellénalos arriba y guarda)",
    callFailed: "Fallo al llamar a Telegram: {error}",
    directHint: "(¿No conecta directo? Indica un proxy local arriba, p. ej. http://127.0.0.1:7890)",
    refused: "Telegram rechazó: {reason}",
    evFinished: "✅ Tarea terminada",
    evFailed: "❌ Tarea fallida",
    evPermission: "🔐 Necesita permiso",
    evQuestion: "❓ Pregunta en espera",
    evRelay: "📣 Actualización de estado",
    sessionFallback: "(sesión sin título)",
    unknownError: "Error desconocido",
    testMessage: "✅ Mensaje de prueba de Telegram Notifier: la configuración funciona.",
    lblTemplate: "Plantilla de mensaje",
    tplModeDefault: "Predeterminado (formato integrado)",
    tplModeCustom: "Personalizado",
    hintTemplate: "Las plantillas personalizadas reescriben el mensaje de Telegram para cada evento. Al cambiar a «Personalizado» los campos se rellenan con el formato integrado: los segmentos de marcador siguen el idioma del mensaje, las variables entre llaves se pueden conservar, mover o quitar, y el texto plano se envía tal cual. Un campo vacío vuelve al formato integrado. Los saltos de línea son reales: pulsa Intro; no hace falta escapar nada porque Telegram recibe texto plano.",
    tplVarTableTitle: "Variables y marcadores",
    tplVarNote: "Un segmento de marcador se sustituye por la etiqueta localizada del evento al enviar; el texto de dentro es solo una pista. Si borras un marcador, esa parte desaparece del mensaje. Las variables se rellenan desde el evento; un valor vacío se muestra como nada.",
    varRepo: "Nombre de la carpeta del repositorio",
    varWorktree: "Nombre de la carpeta del worktree",
    varBranch: "Nombre de rama; un sha corto si está separado",
    varLocation: "Repositorio, worktree y rama en una línea; las partes vacías se omiten",
    varTitle: "Título de la sesión",
    varReply: "La respuesta del agente, recortada a 1024 caracteres",
    varReason: "Motivo del fallo, una línea",
    varAction: "La acción de permiso solicitada",
    varResources: "Recursos de permiso separados por comas",
    varAsk: "Título de la pregunta",
    lblJudge: "Clasificador de tipo de mensaje (Jev)",
    hintJudge: "Clasifica la respuesta de un turno terminado como relay (enviar un aviso de estado neutro), complete (aviso normal) o question (usar la plantilla de pregunta). Solo se juzgan eventos turn-finished, con los últimos 2000 caracteres de la respuesta y el título de la sesión. Cualquier fallo vuelve al aviso normal de finalización. Los campos de abajo se rellenan previamente desde la configuración del clasificador del cliente cuando está disponible; una configuración completa del panel (formato, URL, clave, modelo) tiene prioridad sobre la del cliente.",
    lblJudgeFormat: "Formato del clasificador",
    lblJudgeUrl: "URL del endpoint del clasificador",
    lblJudgeKey: "Clave API del clasificador",
    lblJudgeModel: "Modelo del clasificador",
    judgeSourceClient: "Se usa la configuración del clasificador del cliente (o está desactivado allí).",
    judgeSourcePanel: "Se usan los campos del panel de abajo.",
    judgeSourceNone: "Aún no hay configuración de clasificador utilizable: rellena formato, URL, clave y modelo abajo.",
    judgeRequired: "El clasificador está activado pero no se puede reutilizar la configuración del cliente: rellena formato, URL, clave y modelo."
  },
  fr: {
    appSubtitle: "Envoyez les événements de session sur votre téléphone",
    linkRepo: "Mettre à jour ou signaler un problème",
    statusConnecting: "Connexion au service local…",
    statusConfigured: "Configuré · Chat ID {chatId}",
    statusIncomplete: "Incomplet : le Bot Token et le Chat ID sont tous deux requis",
    statusUnconfigured: "Non configuré : renseignez le Bot Token et le Chat ID, puis enregistrez",
    statusReadFailed: "Impossible de lire la configuration",
    lblProxy: "URL du proxy (facultatif)",
    lblUiLang: "Langue de l’interface",
    lblMsgLang: "Langue des messages",
    langFollowHost: "Suivre OpenChamber",
    hintToken: "Copiez-le depuis @BotFather après avoir créé le bot.",
    hintTokenSaved: "Token enregistré. Laissez vide pour le conserver ; saisissez-en un nouveau pour le remplacer.",
    hintChat: "La conversation qui reçoit les notifications. Un numéro ; négatif pour les groupes et canaux.",
    hintProxy: "Nécessaire si Telegram n’est pas joignable directement. Proxys HTTP/HTTPS uniquement, par ex. Clash sur http://127.0.0.1:7890. Vide renvoie par ordre à HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy ; connexion directe seulement si aucun n’est défini.",
    btnSave: "Enregistrer",
    btnSaveBusy: "Enregistrement…",
    btnTest: "Envoyer un test",
    btnTestBusy: "Envoi…",
    resSaved: "Enregistré.",
    resSent: "Envoyé — vérifiez Telegram.",
    resFailed: "Échec : {error}",
    errNotLoaded: "La configuration n’est pas encore chargée ; rechargement en cours — réessayez d’enregistrer un instant plus tard.",
    helpTitle: "Comment obtenir un token et un Chat ID ?",
    help1: "Cherchez <b>@BotFather</b> dans Telegram, envoyez <code>/newbot</code> et suivez les instructions pour obtenir le <b>Bot Token</b>.",
    help2: "Envoyez d’abord n’importe quel message à votre bot : un bot ne peut pas initier une conversation avec quelqu’un qui ne l’a jamais contacté.",
    help3: "Ouvrez <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> et lisez <code>chat.id</code> : ce numéro est le <b>Chat ID</b>.",
    help4: "Renseignez les deux champs, cliquez sur « Enregistrer », puis sur « Envoyer un test ».",
    needsConfig: "Bot Token et Chat ID requis — ouvrez le panneau Telegram Notifier",
    notConfigured: "Bot Token / Chat ID non définis (remplissez-les ci-dessus et enregistrez)",
    callFailed: "Échec de l’appel à Telegram : {error}",
    directHint: "(Connexion directe impossible ? Indiquez un proxy local ci-dessus, par ex. http://127.0.0.1:7890)",
    refused: "Telegram a refusé : {reason}",
    evFinished: "✅ Tâche terminée",
    evFailed: "❌ Tâche échouée",
    evPermission: "🔐 Autorisation requise",
    evQuestion: "❓ Question en attente",
    evRelay: "📣 Mise à jour du statut",
    sessionFallback: "(session sans titre)",
    unknownError: "Erreur inconnue",
    testMessage: "✅ Message de test Telegram Notifier : la configuration fonctionne.",
    lblTemplate: "Modèle de message",
    tplModeDefault: "Par défaut (format intégré)",
    tplModeCustom: "Personnalisé",
    hintTemplate: "Les modèles personnalisés réécrivent le message Telegram pour chaque événement. Passer en « Personnalisé » préremplit les champs avec le format intégré : les segments de placeholder suivent la langue du message, les variables entre accolades peuvent être conservées, déplacées ou supprimées, et le texte brut est envoyé tel quel. Un champ vide revient au format intégré. Les sauts de ligne sont réels : appuyez sur Entrée ; rien n’a besoin d’être échappé car Telegram reçoit du texte brut.",
    tplVarTableTitle: "Variables et placeholders",
    tplVarNote: "Un segment de placeholder est remplacé par le libellé localisé de l’événement à l’envoi ; le texte à l’intérieur n’est qu’une indication. Supprimez un placeholder et cette partie disparaît du message. Les variables sont remplies depuis l’événement ; une valeur vide ne rend rien.",
    varRepo: "Nom du dossier du dépôt",
    varWorktree: "Nom du dossier du worktree",
    varBranch: "Nom de la branche ; un sha court si détachée",
    varLocation: "Dépôt, worktree et branche sur une ligne ; les parties vides sont omises",
    varTitle: "Titre de la session",
    varReply: "La réponse de l’agent, tronquée à 1024 caractères",
    varReason: "Motif de l’échec, une ligne",
    varAction: "L’action de permission demandée",
    varResources: "Ressources de permission séparées par des virgules",
    varAsk: "Titre de la question",
    lblJudge: "Classificateur de type de message (Jev)",
    hintJudge: "Classe la réponse d’un tour terminé en relay (envoyer une notification d’état neutre), complete (notification normale) ou question (utiliser le modèle de question). Seuls les événements turn-finished sont jugés, avec les 2000 derniers caractères de la réponse et le titre de la session. Toute erreur revient à la notification normale de fin. Les champs ci-dessous sont préremplis à partir de la configuration du classificateur du client lorsqu’elle est disponible ; une configuration complète du panneau (format, URL, clé, modèle) prime sur celle du client.",
    lblJudgeFormat: "Format du classificateur",
    lblJudgeUrl: "URL du point de terminaison du classificateur",
    lblJudgeKey: "Clé API du classificateur",
    lblJudgeModel: "Modèle du classificateur",
    judgeSourceClient: "La configuration du classificateur du client est utilisée (ou elle y est désactivée).",
    judgeSourcePanel: "Les champs du panneau ci-dessous sont utilisés.",
    judgeSourceNone: "Aucune configuration de classificateur utilisable : remplissez le format, l’URL, la clé et le modèle ci-dessous.",
    judgeRequired: "Le classificateur est activé mais la configuration du client ne peut pas être réutilisée : remplissez format, URL, clé et modèle."
  },
  "pt-BR": {
    appSubtitle: "Envie eventos da sessão para o celular",
    linkRepo: "Atualizar ou relatar um problema",
    statusConnecting: "Conectando ao serviço local…",
    statusConfigured: "Configurado · Chat ID {chatId}",
    statusIncomplete: "Incompleto: são necessários o Bot Token e o Chat ID",
    statusUnconfigured: "Não configurado: preencha o Bot Token e o Chat ID e salve",
    statusReadFailed: "Não foi possível ler a configuração",
    lblProxy: "URL do proxy (opcional)",
    lblUiLang: "Idioma da interface",
    lblMsgLang: "Idioma das mensagens",
    langFollowHost: "Seguir o OpenChamber",
    hintToken: "Copie-o do @BotFather depois de criar o bot.",
    hintTokenSaved: "Token salvo. Deixe vazio para mantê-lo; digite um novo para substituí-lo.",
    hintChat: "O chat que recebe as notificações. Um número; negativo em grupos e canais.",
    hintProxy: "Necessário quando o Telegram não é acessível diretamente. Somente proxies HTTP/HTTPS, por exemplo o Clash em http://127.0.0.1:7890. Vazio recorre por ordem a HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; conexão direta só quando nenhum está definido.",
    btnSave: "Salvar",
    btnSaveBusy: "Salvando…",
    btnTest: "Enviar teste",
    btnTestBusy: "Enviando…",
    resSaved: "Salvo.",
    resSent: "Enviado — confira o Telegram.",
    resFailed: "Falha: {error}",
    errNotLoaded: "A configuração ainda não foi carregada; recarregando — tente salvar novamente em instantes.",
    helpTitle: "Como obtenho o token e o Chat ID?",
    help1: "Pesquise <b>@BotFather</b> no Telegram, envie <code>/newbot</code> e siga as instruções para obter o <b>Bot Token</b>.",
    help2: "Envie qualquer mensagem ao seu novo bot primeiro — um bot não pode iniciar conversa com quem nunca falou com ele.",
    help3: "Abra <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> e leia <code>chat.id</code>: esse número é o <b>Chat ID</b>.",
    help4: "Preencha os dois campos, toque em “Salvar” e depois em “Enviar teste”.",
    needsConfig: "Faltam Bot Token e Chat ID: abra o painel do Telegram Notifier",
    notConfigured: "Bot Token / Chat ID ainda não definidos (preencha acima e salve)",
    callFailed: "Falha ao chamar o Telegram: {error}",
    directHint: "(Conexão direta falhando? Defina um proxy local acima, por ex. http://127.0.0.1:7890)",
    refused: "Telegram recusou: {reason}",
    evFinished: "✅ Tarefa concluída",
    evFailed: "❌ Tarefa falhou",
    evPermission: "🔐 Precisa de permissão",
    evQuestion: "❓ Pergunta aguardando",
    evRelay: "📣 Atualização de status",
    sessionFallback: "(sessão sem título)",
    unknownError: "Erro desconhecido",
    testMessage: "✅ Mensagem de teste do Telegram Notifier: a configuração funciona.",
    lblTemplate: "Modelo de mensagem",
    tplModeDefault: "Padrão (formato interno)",
    tplModeCustom: "Personalizado",
    hintTemplate: "Modelos personalizados reescrevem a mensagem do Telegram para cada evento. Ao mudar para «Personalizado», os campos são preenchidos com o formato interno: os segmentos de placeholder seguem o idioma da mensagem, as variáveis entre chaves podem ser mantidas, movidas ou removidas, e o texto simples é enviado como digitado. Um campo vazio volta ao formato interno. As quebras de linha são reais — pressione Enter; nada precisa ser escapado porque o Telegram recebe texto simples.",
    tplVarTableTitle: "Variáveis e placeholders",
    tplVarNote: "Um segmento de placeholder é substituído pelo rótulo localizado do evento no envio; o texto dentro dele é apenas uma dica. Apague um placeholder e essa parte some da mensagem. As variáveis são preenchidas pelo evento; um valor vazio não aparece.",
    varRepo: "Nome da pasta do repositório",
    varWorktree: "Nome da pasta do worktree",
    varBranch: "Nome da branch; um sha curto quando destacada",
    varLocation: "Repositório, worktree e branch em uma linha; partes vazias são omitidas",
    varTitle: "Título da sessão",
    varReply: "A resposta do agente, cortada em 1024 caracteres",
    varReason: "Motivo da falha, uma linha",
    varAction: "A ação de permissão solicitada",
    varResources: "Recursos de permissão separados por vírgula",
    varAsk: "Título da pergunta",
    lblJudge: "Classificador de tipo de mensagem (Jev)",
    hintJudge: "Classifica a resposta de um turno concluído como relay (enviar notificação de status neutra), complete (notificação normal) ou question (usar o modelo de pergunta). Apenas eventos turn-finished são julgados, com os últimos 2000 caracteres da resposta e o título da sessão. Qualquer falha volta à notificação normal de conclusão. Os campos abaixo são pré-preenchidos a partir da configuração do classificador do cliente quando ela está disponível; uma configuração completa do painel (formato, URL, chave, modelo) tem prioridade sobre a do cliente.",
    lblJudgeFormat: "Formato do classificador",
    lblJudgeUrl: "URL do endpoint do classificador",
    lblJudgeKey: "Chave de API do classificador",
    lblJudgeModel: "Modelo do classificador",
    judgeSourceClient: "Usando a configuração do classificador do cliente (ou desativada lá).",
    judgeSourcePanel: "Usando os campos do painel abaixo.",
    judgeSourceNone: "Ainda não há configuração de classificador utilizável — preencha formato, URL, chave e modelo abaixo.",
    judgeRequired: "O classificador está ativado, mas a configuração do cliente não pode ser reutilizada: preencha formato, URL, chave e modelo."
  },
  ru: {
    appSubtitle: "Отправляет события сессии на телефон",
    linkRepo: "Обновить или сообщить о проблеме",
    statusConnecting: "Подключение к локальному сервису…",
    statusConfigured: "Настроено · Chat ID {chatId}",
    statusIncomplete: "Неполно: нужны и Bot Token, и Chat ID",
    statusUnconfigured: "Не настроено: заполните Bot Token и Chat ID и сохраните",
    statusReadFailed: "Не удалось прочитать настройки",
    lblProxy: "Адрес прокси (необязательно)",
    lblUiLang: "Язык интерфейса",
    lblMsgLang: "Язык уведомлений",
    langFollowHost: "Как в OpenChamber",
    hintToken: "Скопируйте его у @BotFather после создания бота.",
    hintTokenSaved: "Токен сохранён. Оставьте пустым, чтобы не менять; введите новый для замены.",
    hintChat: "Чат, куда приходят уведомления. Число; для групп и каналов отрицательное.",
    hintProxy: "Нужен, если Telegram недоступен напрямую. Только HTTP/HTTPS-прокси, например Clash на http://127.0.0.1:7890. Пусто означает запасной вариант по порядку: HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; прямое подключение — только если ни одна не задана.",
    btnSave: "Сохранить",
    btnSaveBusy: "Сохранение…",
    btnTest: "Отправить тест",
    btnTestBusy: "Отправка…",
    resSaved: "Сохранено.",
    resSent: "Отправлено — проверьте Telegram.",
    resFailed: "Ошибка: {error}",
    errNotLoaded: "Конфигурация ещё не загружена; выполняется повторная загрузка — попробуйте сохранить снова чуть позже.",
    helpTitle: "Как получить токен и Chat ID?",
    help1: "Найдите в Telegram <b>@BotFather</b>, отправьте <code>/newbot</code> и следуйте подсказкам, чтобы получить <b>Bot Token</b>.",
    help2: "Сначала отправьте новому боту любое сообщение — бот не может написать первым тому, кто с ним не общался.",
    help3: "Откройте <code>https://api.telegram.org/bot&lt;токен&gt;/getUpdates</code> и найдите <code>chat.id</code>: это число и есть <b>Chat ID</b>.",
    help4: "Заполните оба поля, нажмите «Сохранить», затем «Отправить тест».",
    needsConfig: "Нужны Bot Token и Chat ID — откройте панель Telegram Notifier",
    notConfigured: "Bot Token / Chat ID ещё не заданы (заполните выше и сохраните)",
    callFailed: "Не удалось обратиться к Telegram: {error}",
    directHint: "(Прямое подключение не работает? Укажите локальный прокси выше, например http://127.0.0.1:7890)",
    refused: "Telegram отказал: {reason}",
    evFinished: "✅ Задача выполнена",
    evFailed: "❌ Задача завершилась ошибкой",
    evPermission: "🔐 Требуется разрешение",
    evQuestion: "❓ Ждёт ответа",
    evRelay: "📣 Обновление статуса",
    sessionFallback: "(сессия без названия)",
    unknownError: "Неизвестная ошибка",
    testMessage: "✅ Тестовое сообщение Telegram Notifier: настройки работают.",
    lblTemplate: "Шаблон сообщения",
    tplModeDefault: "По умолчанию (встроенный формат)",
    tplModeCustom: "Свой",
    hintTemplate: "Пользовательские шаблоны переписывают сообщение Telegram для каждого события. При переключении на «Свой» поля предзаполняются встроенным форматом: сегменты-заполнители следуют языку сообщения, переменные в фигурных скобках можно оставить, переместить или удалить, а обычный текст отправляется как введён. Пустое поле возвращается к встроенному формату. Переносы строк настоящие — нажмите Enter; экранировать ничего не нужно, так как Telegram получает простой текст.",
    tplVarTableTitle: "Переменные и заполнители",
    tplVarNote: "Сегмент-заполнитель при отправке заменяется локализованной меткой события; текст внутри него — лишь подсказка. Удалите заполнитель, и эта часть исчезнет из сообщения. Переменные заполняются из события; пустое значение просто ничего не выводит.",
    varRepo: "Имя папки репозитория",
    varWorktree: "Имя папки worktree",
    varBranch: "Имя ветки; короткий sha при отделённом HEAD",
    varLocation: "Репозиторий, worktree и ветка в одной строке; пустые части опускаются",
    varTitle: "Название сессии",
    varReply: "Ответ агента, обрезанный до 1024 символов",
    varReason: "Причина сбоя, одна строка",
    varAction: "Запрошенное действие разрешения",
    varResources: "Ресурсы разрешения через запятую",
    varAsk: "Заголовок вопроса",
    lblJudge: "Классификатор типа сообщения (Jev)",
    hintJudge: "Классифицирует ответ завершённого хода как relay (отправка нейтрального статуса), complete (обычное уведомление) или question (использовать шаблон вопроса). Оцениваются только события turn-finished: последние 2000 символов ответа и заголовок сессии. Любая ошибка возвращает обычное уведомление о завершении. Поля ниже заполняются из конфигурации классификатора клиента, если она доступна; полная конфигурация панели (формат, URL, ключ, модель) имеет приоритет над клиентской.",
    lblJudgeFormat: "Формат классификатора",
    lblJudgeUrl: "URL эндпоинта классификатора",
    lblJudgeKey: "API-ключ классификатора",
    lblJudgeModel: "Модель классификатора",
    judgeSourceClient: "Используется конфигурация классификатора клиента (или она там отключена).",
    judgeSourcePanel: "Используются поля панели ниже.",
    judgeSourceNone: "Пока нет пригодной конфигурации классификатора — заполните формат, URL, ключ и модель ниже.",
    judgeRequired: "Классификатор включён, но конфигурацию клиента использовать нельзя: заполните формат, URL, ключ и модель."
  },
  it: {
    appSubtitle: "Invia gli eventi della sessione al telefono",
    linkRepo: "Aggiorna o segnala un problema",
    statusConnecting: "Connessione al servizio locale…",
    statusConfigured: "Configurato · Chat ID {chatId}",
    statusIncomplete: "Incomplete: servono sia il Bot Token sia il Chat ID",
    statusUnconfigured: "Non configurato: inserisci Bot Token e Chat ID, poi salva",
    statusReadFailed: "Impossibile leggere la configurazione",
    lblProxy: "URL del proxy (facoltativo)",
    lblUiLang: "Lingua dell’interfaccia",
    lblMsgLang: "Lingua dei messaggi",
    langFollowHost: "Segui OpenChamber",
    hintToken: "Copialo da @BotFather dopo aver creato il bot.",
    hintTokenSaved: "Token salvato. Lascialo vuoto per mantenerlo; inseriscine uno nuovo per sostituirlo.",
    hintChat: "La chat che riceve le notifiche. Un numero; negativo per gruppi e canali.",
    hintProxy: "Necessario quando Telegram non è raggiungibile direttamente. Solo proxy HTTP/HTTPS, ad es. Clash su http://127.0.0.1:7890. Vuoto ripiega in ordine su HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; connessione diretta solo se nessuno è impostato.",
    btnSave: "Salva",
    btnSaveBusy: "Salvataggio…",
    btnTest: "Invia prova",
    btnTestBusy: "Invio…",
    resSaved: "Salvato.",
    resSent: "Inviato — controlla Telegram.",
    resFailed: "Fallito: {error}",
    errNotLoaded: "La configurazione non è ancora caricata; ricarico in corso — riprova a salvare tra un istante.",
    helpTitle: "Come ottengo token e Chat ID?",
    help1: "Cerca <b>@BotFather</b> su Telegram, invia <code>/newbot</code> e segui le istruzioni per ottenere il <b>Bot Token</b>.",
    help2: "Invia prima qualsiasi messaggio al tuo bot: un bot non può iniziare una chat con chi non gli ha mai scritto.",
    help3: "Apri <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> e leggi <code>chat.id</code>: quel numero è il <b>Chat ID</b>.",
    help4: "Compila entrambi i campi, premi «Salva» e poi «Invia prova».",
    needsConfig: "Servono Bot Token e Chat ID: apri il pannello Telegram Notifier",
    notConfigured: "Bot Token / Chat ID non ancora impostati (compila sopra e salva)",
    callFailed: "Chiamata a Telegram fallita: {error}",
    directHint: "(Connessione diretta fallita? Inserisci sopra un proxy locale, ad es. http://127.0.0.1:7890)",
    refused: "Telegram ha rifiutato: {reason}",
    evFinished: "✅ Attività completata",
    evFailed: "❌ Attività fallita",
    evPermission: "🔐 Autorizzazione necessaria",
    evQuestion: "❓ Domanda in attesa",
    evRelay: "📣 Aggiornamento stato",
    sessionFallback: "(sessione senza titolo)",
    unknownError: "Errore sconosciuto",
    testMessage: "✅ Messaggio di prova di Telegram Notifier: la configurazione funziona.",
    lblTemplate: "Modello di messaggio",
    tplModeDefault: "Predefinito (formato integrato)",
    tplModeCustom: "Personalizzato",
    hintTemplate: "I modelli personalizzati riscrivono il messaggio Telegram per ogni evento. Passando a «Personalizzato» i campi vengono precompilati con il formato integrato: i segmenti segnaposto seguono la lingua del messaggio, le variabili tra parentesi graffe possono essere mantenute, spostate o rimosse, e il testo semplice viene inviato così com’è. Un campo vuoto torna al formato integrato. Gli a capo sono reali: premi Invio; non serve alcun escape perché Telegram riceve testo semplice.",
    tplVarTableTitle: "Variabili e segnaposto",
    tplVarNote: "Un segmento segnaposto viene sostituito dall’etichetta localizzata dell’evento all’invio; il testo al suo interno è solo un suggerimento. Elimina un segnaposto e quella parte scompare dal messaggio. Le variabili vengono riempite dall’evento; un valore vuoto non mostra nulla.",
    varRepo: "Nome della cartella del repository",
    varWorktree: "Nome della cartella del worktree",
    varBranch: "Nome del branch; uno sha breve se scollegato",
    varLocation: "Repository, worktree e branch su una riga; le parti vuote vengono omesse",
    varTitle: "Titolo della sessione",
    varReply: "La risposta dell’agente, troncata a 1024 caratteri",
    varReason: "Motivo dell’errore, una riga",
    varAction: "L’azione di autorizzazione richiesta",
    varResources: "Risorse di autorizzazione separate da virgole",
    varAsk: "Titolo della domanda",
    lblJudge: "Classificatore del tipo di messaggio (Jev)",
    hintJudge: "Classifica la risposta di un turno completato come relay (invia un avviso di stato neutro), complete (notifica normale) o question (usa il modello di domanda). Vengono giudicati solo gli eventi turn-finished, con gli ultimi 2000 caratteri della risposta e il titolo della sessione. Qualsiasi errore torna alla notifica normale di completamento. I campi sottostanti sono precompilati dalla configurazione del classificatore del client quando è disponibile; una configurazione completa del pannello (formato, URL, chiave, modello) ha la priorità su quella del client.",
    lblJudgeFormat: "Formato del classificatore",
    lblJudgeUrl: "URL dell’endpoint del classificatore",
    lblJudgeKey: "Chiave API del classificatore",
    lblJudgeModel: "Modello del classificatore",
    judgeSourceClient: "Si usa la configurazione del classificatore del client (o è disattivata lì).",
    judgeSourcePanel: "Si usano i campi del pannello sotto.",
    judgeSourceNone: "Nessuna configurazione del classificatore utilizzabile — compila formato, URL, chiave e modello sotto.",
    judgeRequired: "Il classificatore è attivo ma la configurazione del client non può essere riutilizzata: compila formato, URL, chiave e modello."
  },
  nl: {
    appSubtitle: "Stuur sessiegebeurtenissen naar je telefoon",
    linkRepo: "Bijwerken of een probleem melden",
    statusConnecting: "Verbinden met de lokale dienst…",
    statusConfigured: "Ingesteld · Chat-ID {chatId}",
    statusIncomplete: "Onvolledig: zowel Bot Token als Chat-ID zijn nodig",
    statusUnconfigured: "Niet ingesteld: vul Bot Token en Chat-ID in en sla op",
    statusReadFailed: "Kon de instellingen niet lezen",
    lblProxy: "Proxy-URL (optioneel)",
    lblUiLang: "Interfacetaal",
    lblMsgLang: "Taal van de meldingen",
    langFollowHost: "Volg OpenChamber",
    hintToken: "Kopieer deze van @BotFather na het aanmaken van de bot.",
    hintTokenSaved: "Token opgeslagen. Laat leeg om te behouden; voer een nieuwe in om te vervangen.",
    hintChat: "De chat die meldingen ontvangt. Een getal; negatief voor groepen en kanalen.",
    hintProxy: "Nodig als Telegram niet direct bereikbaar is. Alleen HTTP/HTTPS-proxy’s, bijvoorbeeld Clash op http://127.0.0.1:7890. Leeg valt op volgorde terug op HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; directe verbinding alleen als geen ervan is ingesteld.",
    btnSave: "Opslaan",
    btnSaveBusy: "Bezig met opslaan…",
    btnTest: "Test verzenden",
    btnTestBusy: "Bezig met verzenden…",
    resSaved: "Opgeslagen.",
    resSent: "Verzonden — kijk in Telegram.",
    resFailed: "Mislukt: {error}",
    errNotLoaded: "Configuratie nog niet geladen; opnieuw laden — probeer het zo dadelijk nog eens op te slaan.",
    helpTitle: "Hoe krijg ik een token en een Chat-ID?",
    help1: "Zoek in Telegram naar <b>@BotFather</b>, stuur <code>/newbot</code> en volg de instructies voor de <b>Bot Token</b>.",
    help2: "Stuur je nieuwe bot eerst een willekeurig bericht — een bot kan geen gesprek beginnen met iemand die hem nooit schreef.",
    help3: "Open <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> en lees <code>chat.id</code>: dat getal is de <b>Chat-ID</b>.",
    help4: "Vul beide velden in, druk op «Opslaan» en daarna op «Test verzenden».",
    needsConfig: "Bot Token en Chat-ID ontbreken — open het Telegram Notifier-paneel",
    notConfigured: "Bot Token / Chat-ID nog niet ingesteld (hierboven invullen en opslaan)",
    callFailed: "Aanroep van Telegram mislukt: {error}",
    directHint: "(Werkt de directe verbinding niet? Stel hierboven een lokale proxy in, bijvoorbeeld http://127.0.0.1:7890)",
    refused: "Telegram weigerde: {reason}",
    evFinished: "✅ Taak voltooid",
    evFailed: "❌ Taak mislukt",
    evPermission: "🔐 Toestemming nodig",
    evQuestion: "❓ Wacht op antwoord",
    evRelay: "📣 Statusupdate",
    sessionFallback: "(sessie zonder naam)",
    unknownError: "Onbekende fout",
    testMessage: "✅ Testbericht van Telegram Notifier: de instellingen werken.",
    lblTemplate: "Berichtsjabloon",
    tplModeDefault: "Standaard (ingebouwd formaat)",
    tplModeCustom: "Aangepast",
    hintTemplate: "Aangepaste sjablonen herschrijven het Telegram-bericht per gebeurtenis. Bij overschakelen naar «Aangepast» worden de velden voorgevuld met het ingebouwde formaat: placeholdersegmenten volgen de berichttaal, variabelen tussen accolades kunnen worden behouden, verplaatst of verwijderd, en platte tekst wordt verzonden zoals getypt. Een leeg veld valt terug op het ingebouwde formaat. Regeleinden zijn echte regeleinden — druk op Enter; er hoeft niets te worden ge-escaped omdat Telegram platte tekst ontvangt.",
    tplVarTableTitle: "Variabelen en placeholders",
    tplVarNote: "Een placeholdersegment wordt bij verzending vervangen door het gelokaliseerde gebeurtenislabel; de tekst erin is slechts een hint. Verwijder een placeholder en dat deel verdwijnt uit het bericht. Variabelen worden uit de gebeurtenis gevuld; een lege waarde toont gewoon niets.",
    varRepo: "Mapnaam van de repository",
    varWorktree: "Mapnaam van de worktree",
    varBranch: "Branchnaam; een korte sha bij detached",
    varLocation: "Repository, worktree en branch op één regel; lege delen worden weggelaten",
    varTitle: "Sessietitel",
    varReply: "Het antwoord van de agent, afgekapt op 1024 tekens",
    varReason: "Reden van mislukking, één regel",
    varAction: "De gevraagde toestemmingsactie",
    varResources: "Kommagescheiden toestemmingsresources",
    varAsk: "Vraagttitel",
    lblJudge: "Berichttype-classificatie (Jev)",
    hintJudge: "Classificeert het antwoord van een afgeronde beurt als relay (neutrale statusmelding verzenden), complete (normale melding) of question (vraagsjabloon gebruiken). Alleen turn-finished-gebeurtenissen worden beoordeeld, met de laatste 2000 tekens van het antwoord en de sessietitel. Bij een fout valt het terug op de normale voltooiingsmelding. De velden hieronder worden vooraf ingevuld uit de classifierconfiguratie van de client wanneer die beschikbaar is; een volledige paneelconfiguratie (formaat, URL, sleutel, model) gaat voor op de clientconfiguratie.",
    lblJudgeFormat: "Classifierformaat",
    lblJudgeUrl: "Classifier-endpoint-URL",
    lblJudgeKey: "Classifier-API-sleutel",
    lblJudgeModel: "Classifiermodel",
    judgeSourceClient: "De classifierconfiguratie van de client wordt gebruikt (of is daar uitgeschakeld).",
    judgeSourcePanel: "De paneelvelden hieronder worden gebruikt.",
    judgeSourceNone: "Nog geen bruikbare classifierconfiguratie — vul hieronder formaat, URL, sleutel en model in.",
    judgeRequired: "Classificatie is ingeschakeld maar de clientconfiguratie kan niet worden hergebruikt: vul formaat, URL, sleutel en model in."
  },
  pl: {
    appSubtitle: "Wysyła zdarzenia sesji na telefon",
    linkRepo: "Zaktualizuj lub zgłoś problem",
    statusConnecting: "Łączenie z usługą lokalną…",
    statusConfigured: "Skonfigurowano · Chat ID {chatId}",
    statusIncomplete: "Niekompletnie: wymagane są zarówno Bot Token, jak i Chat ID",
    statusUnconfigured: "Brak konfiguracji: podaj Bot Token i Chat ID, a następnie zapisz",
    statusReadFailed: "Nie udało się odczytać konfiguracji",
    lblProxy: "Adres proxy (opcjonalnie)",
    lblUiLang: "Język interfejsu",
    lblMsgLang: "Język powiadomień",
    langFollowHost: "Zgodnie z OpenChamber",
    hintToken: "Skopiuj go od @BotFather po utworzeniu bota.",
    hintTokenSaved: "Token zapisany. Pozostaw puste, aby zachować; wpisz nowy, aby zastąpić.",
    hintChat: "Czat odbierający powiadomienia. Liczba; dla grup i kanałów ujemna.",
    hintProxy: "Wymagane, gdy Telegram jest niedostępny bezpośrednio. Tylko proxy HTTP/HTTPS, np. Clash pod http://127.0.0.1:7890. Puste pole używa po kolei HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; połączenie bezpośrednie tylko gdy żadna nie jest ustawiona.",
    btnSave: "Zapisz",
    btnSaveBusy: "Zapisywanie…",
    btnTest: "Wyślij test",
    btnTestBusy: "Wysyłanie…",
    resSaved: "Zapisano.",
    resSent: "Wysłano — sprawdź Telegram.",
    resFailed: "Błąd: {error}",
    errNotLoaded: "Konfiguracja nie została jeszcze załadowana; ponowne ładowanie w toku — spróbuj zapisać ponownie za chwilę.",
    helpTitle: "Jak zdobyć token i Chat ID?",
    help1: "Znajdź w Telegramie <b>@BotFather</b>, wyślij <code>/newbot</code> i postępuj zgodnie z instrukcjami, aby uzyskać <b>Bot Token</b>.",
    help2: "Najpierw wyślij nowemu botowi dowolną wiadomość — bot nie może rozpocząć rozmowy z kimś, kto nigdy do niego nie pisał.",
    help3: "Otwórz <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> i odczytaj <code>chat.id</code>: ta liczba to <b>Chat ID</b>.",
    help4: "Wypełnij oba pola, naciśnij «Zapisz», a potem «Wyślij test».",
    needsConfig: "Brakuje Bot Token i Chat ID — otwórz panel Telegram Notifier",
    notConfigured: "Bot Token / Chat ID nie zostały jeszcze ustawione (wypełnij powyżej i zapisz)",
    callFailed: "Wywołanie Telegramu nie powiodło się: {error}",
    directHint: "(Połączenie bezpośrednie zawodzi? Ustaw powyżej lokalne proxy, np. http://127.0.0.1:7890)",
    refused: "Telegram odrzucił: {reason}",
    evFinished: "✅ Zadanie zakończone",
    evFailed: "❌ Zadanie nieudane",
    evPermission: "🔐 Potrzebna zgoda",
    evQuestion: "❓ Czekają na odpowiedź",
    evRelay: "📣 Aktualizacja statusu",
    sessionFallback: "(sesja bez tytułu)",
    unknownError: "Nieznany błąd",
    testMessage: "✅ Wiadomość testowa Telegram Notifier: konfiguracja działa.",
    lblTemplate: "Szablon wiadomości",
    tplModeDefault: "Domyślny (wbudowany format)",
    tplModeCustom: "Własny",
    hintTemplate: "Własne szablony przepisują wiadomość Telegram dla każdego zdarzenia. Przełączenie na „Własny” wstępnie wypełnia pola wbudowanym formatem: segmenty symboli zastępczych podążają za językiem wiadomości, zmienne w nawiasach klamrowych można zostawić, przenieść lub usunąć, a zwykły tekst jest wysyłany tak, jak wpisano. Puste pole wraca do wbudowanego formatu. Znaki nowej linii są prawdziwe — naciśnij Enter; niczego nie trzeba escapować, bo Telegram otrzymuje zwykły tekst.",
    tplVarTableTitle: "Zmienne i symbole zastępcze",
    tplVarNote: "Segment symbolu zastępczego jest przy wysyłaniu zastępowany zlokalizowaną etykietą zdarzenia; tekst w środku jest tylko podpowiedzią. Usuń symbol zastępczy, a ta część zniknie z wiadomości. Zmienne są wypełniane ze zdarzenia; pusta wartość po prostu nic nie wyświetla.",
    varRepo: "Nazwa folderu repozytorium",
    varWorktree: "Nazwa folderu worktree",
    varBranch: "Nazwa gałęzi; krótki sha przy odłączonym HEAD",
    varLocation: "Repozytorium, worktree i gałąź w jednej linii; puste części pomijane",
    varTitle: "Tytuł sesji",
    varReply: "Odpowiedź agenta, przycięta do 1024 znaków",
    varReason: "Powód błędu, jedna linia",
    varAction: "Żądana akcja uprawnienia",
    varResources: "Zasoby uprawnienia oddzielone przecinkami",
    varAsk: "Tytuł pytania",
    lblJudge: "Klasyfikator typu wiadomości (Jev)",
    hintJudge: "Klasyfikuje odpowiedź zakończonej tury jako relay (wysyła neutralną aktualizację statusu), complete (zwykłe powiadomienie) lub question (użyj szablonu pytania). Oceniane są tylko zdarzenia turn-finished, na podstawie ostatnich 2000 znaków odpowiedzi i tytułu sesji. Każdy błąd wraca do zwykłego powiadomienia o zakończeniu. Pola poniżej są wstępnie wypełniane z konfiguracji klasyfikatora klienta, gdy jest dostępna; pełna konfiguracja panelu (format, URL, klucz, model) ma pierwszeństwo przed konfiguracją klienta.",
    lblJudgeFormat: "Format klasyfikatora",
    lblJudgeUrl: "Adres URL punktu końcowego klasyfikatora",
    lblJudgeKey: "Klucz API klasyfikatora",
    lblJudgeModel: "Model klasyfikatora",
    judgeSourceClient: "Używana jest konfiguracja klasyfikatora klienta (lub jest tam wyłączona).",
    judgeSourcePanel: "Używane są pola panelu poniżej.",
    judgeSourceNone: "Brak użytecznej konfiguracji klasyfikatora — wypełnij poniżej format, URL, klucz i model.",
    judgeRequired: "Klasyfikator jest włączony, ale nie można użyć konfiguracji klienta: wypełnij format, URL, klucz i model."
  },
  tr: {
    appSubtitle: "Oturum olaylarını telefonunuza gönderin",
    linkRepo: "Güncelle veya sorun bildir",
    statusConnecting: "Yerel servise bağlanılıyor…",
    statusConfigured: "Yapılandırıldı · Chat ID {chatId}",
    statusIncomplete: "Eksik: hem Bot Token hem de Chat ID gerekli",
    statusUnconfigured: "Yapılandırılmamış: Bot Token ve Chat ID alanlarını doldurup kaydedin",
    statusReadFailed: "Yapılandırma okunamadı",
    lblProxy: "Vekil sunucu adresi (isteğe bağlı)",
    lblUiLang: "Arayüz dili",
    lblMsgLang: "Bildirim dili",
    langFollowHost: "OpenChamber’ı izle",
    hintToken: "Botu oluşturduktan sonra @BotFather’dan kopyalayın.",
    hintTokenSaved: "Token kaydedildi. Korumak için boş bırakın; değiştirmek için yeni bir değer girin.",
    hintChat: "Bildirimleri alan sohbet. Bir sayı; gruplar ve kanallar için negatif.",
    hintProxy: "Telegram doğrudan erişilemiyorsa gerekir. Yalnızca HTTP/HTTPS vekil sunucular, örn. Clash için http://127.0.0.1:7890. Boş bırakılırsa sırayla HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy değişkenlerine dönülür; hiçbiri ayarlanmamışsa doğrudan bağlanılır.",
    btnSave: "Kaydet",
    btnSaveBusy: "Kaydediliyor…",
    btnTest: "Test gönder",
    btnTestBusy: "Gönderiliyor…",
    resSaved: "Kaydedildi.",
    resSent: "Gönderildi — Telegram’a bakın.",
    resFailed: "Başarısız: {error}",
    errNotLoaded: "Yapılandırma henüz yüklenmedi; yeniden yükleniyor — az sonra kaydetmeyi yeniden deneyin.",
    helpTitle: "Token ve Chat ID nasıl alınır?",
    help1: "Telegram’da <b>@BotFather</b> arayın, <code>/newbot</code> gönderin ve <b>Bot Token</b>’ı almak için adımları izleyin.",
    help2: "Önce yeni botunuza herhangi bir mesaj gönderin — bot, kendisine hiç yazmamış biriyle sohbet başlatamaz.",
    help3: "<code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> adresini açın ve <code>chat.id</code> değerini okuyun: bu sayı <b>Chat ID</b>’dir.",
    help4: "İki alanı doldurun, «Kaydet» ve ardından «Test gönder» düğmesine basın.",
    needsConfig: "Bot Token ve Chat ID gerekli — Telegram Notifier panelini açın",
    notConfigured: "Bot Token / Chat ID henüz ayarlanmadı (yukarıda doldurup kaydedin)",
    callFailed: "Telegram araması başarısız: {error}",
    directHint: "(Doğrudan bağlantı çalışmıyor mu? Yukarıda yerel bir vekil sunucu girin, örn. http://127.0.0.1:7890)",
    refused: "Telegram reddetti: {reason}",
    evFinished: "✅ Görev tamamlandı",
    evFailed: "❌ Görev başarısız",
    evPermission: "🔐 İzin gerekiyor",
    evQuestion: "❓ Yanıt bekliyor",
    evRelay: "📣 Durum güncellemesi",
    sessionFallback: "(başlıksız oturum)",
    unknownError: "Bilinmeyen hata",
    testMessage: "✅ Telegram Notifier test mesajı: yapılandırma çalışıyor.",
    lblTemplate: "Mesaj şablonu",
    tplModeDefault: "Varsayılan (yerleşik biçim)",
    tplModeCustom: "Özel",
    hintTemplate: "Özel şablonlar Telegram mesajını her olay için yeniden yazar. «Özel» seçeneğine geçildiğinde kutular yerleşik biçimle doldurulur: yer tutucu bölümleri mesaj dilini izler, süslü parantez içindeki değişkenler korunabilir, taşınabilir veya kaldırılabilir ve düz metin yazıldığı gibi gönderilir. Boş kutu yerleşik biçime geri döner. Satır sonları gerçektir — Enter’a basın; Telegram düz metin aldığı için hiçbir şeyin kaçışlanması gerekmez.",
    tplVarTableTitle: "Değişkenler ve yer tutucular",
    tplVarNote: "Bir yer tutucu bölümü gönderim sırasında olayın yerelleştirilmiş etiketiyle değiştirilir; içindeki metin yalnızca bir ipucudur. Bir yer tutucuyu silerseniz o bölüm mesajdan kaybolur. Değişkenler olaydan doldurulur; boş bir değer hiçbir şey göstermez.",
    varRepo: "Depo klasör adı",
    varWorktree: "Worktree klasör adı",
    varBranch: "Dal adı; ayrık HEAD’te kısa sha",
    varLocation: "Depo, worktree ve dal tek satırda; boş kısımlar atlanır",
    varTitle: "Oturum başlığı",
    varReply: "Ajan yanıtı, 1024 karaktere kısaltılır",
    varReason: "Başarısızlık nedeni, tek satır",
    varAction: "İstenen izin eylemi",
    varResources: "Virgülle ayrılmış izin kaynakları",
    varAsk: "Soru başlığı",
    lblJudge: "Mesaj türü yargıcı (Jev)",
    hintJudge: "Tamamlanan bir turun yanıtını relay (nötr durum bildirimi gönder), complete (normal bildirim) veya question (soru şablonunu kullan) olarak sınıflandırır. Yalnızca turn-finished olayları yargılanır; yanıtın son 2000 karakteri ve oturum başlığı kullanılır. Herhangi bir hata normal tamamlanma bildirimine döner. Aşağıdaki alanlar, istemcinin sınıflandırıcı yapılandırması kullanılabilir olduğunda ondan ön doldurulur; tam bir panel yapılandırması (biçim, URL, anahtar, model) istemci yapılandırmasına öncelik verir.",
    lblJudgeFormat: "Yargıç biçimi",
    lblJudgeUrl: "Yargıç uç nokta adresi",
    lblJudgeKey: "Yargıç API anahtarı",
    lblJudgeModel: "Yargıç modeli",
    judgeSourceClient: "İstemci sınıflandırıcı yapılandırması kullanılıyor (veya orada kapalı).",
    judgeSourcePanel: "Aşağıdaki panel alanları kullanılıyor.",
    judgeSourceNone: "Henüz kullanılabilir yargıç yapılandırması yok — aşağıdaki biçim, adres, anahtar ve modeli doldurun.",
    judgeRequired: "Yargıç açık ancak istemci yapılandırması kullanılamıyor: biçim, adres, anahtar ve modeli doldurun."
  },
  ar: {
    appSubtitle: "أرسل أحداث الجلسة إلى هاتفك",
    linkRepo: "التحديث أو الإبلاغ عن مشكلة",
    statusConnecting: "جارٍ الاتصال بالخدمة المحلية…",
    statusConfigured: "تم الإعداد · مُعرّف المحادثة {chatId}",
    statusIncomplete: "غير مكتمل: يلزم كلٌّ من رمز البوت ومُعرّف المحادثة",
    statusUnconfigured: "غير مُعدّ: أدخل رمز البوت ومُعرّف المحادثة ثم احفظ",
    statusReadFailed: "تعذّرت قراءة الإعدادات",
    lblProxy: "عنوان الوسيط (اختياري)",
    lblUiLang: "لغة الواجهة",
    lblMsgLang: "لغة الرسائل",
    langFollowHost: "اتباع OpenChamber",
    hintToken: "انسخه من @BotFather بعد إنشاء البوت.",
    hintTokenSaved: "تم حفظ الرمز. اتركه فارغًا للإبقاء عليه، أو أدخل قيمة جديدة لاستبداله.",
    hintChat: "المحادثة التي تستقبل الإشعارات. رقم؛ ويكون سالبًا للمجموعات والقنوات.",
    hintProxy: "مطلوب عند تعذّر الوصول إلى Telegram مباشرةً. وسطاء HTTP/HTTPS فقط، مثل Clash على http://127.0.0.1:7890. تركه فارغًا يرجع بالتتابع إلى متغيرات HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy؛ يكون الاتصال مباشرًا فقط عند عدم ضبط أيٍّ منها.",
    btnSave: "حفظ",
    btnSaveBusy: "جارٍ الحفظ…",
    btnTest: "إرسال اختبار",
    btnTestBusy: "جارٍ الإرسال…",
    resSaved: "تم الحفظ.",
    resSent: "تم الإرسال — تحقّق من Telegram.",
    resFailed: "فشل: {error}",
    errNotLoaded: "لم يتم تحميل الإعدادات بعد؛ جارٍ إعادة التحميل — حاول الحفظ مرة أخرى بعد قليل.",
    helpTitle: "كيف أحصل على الرمز ومُعرّف المحادثة؟",
    help1: "ابحث في Telegram عن <b>@BotFather</b>، وأرسل <code>/newbot</code>، واتبع التعليمات للحصول على <b>رمز البوت</b>.",
    help2: "أرسل أولًا أي رسالة إلى البوت الجديد — لا يستطيع البوت بدء محادثة مع من لم يراسله قط.",
    help3: "افتح <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> واقرأ <code>chat.id</code>: هذا الرقم هو <b>مُعرّف المحادثة</b>.",
    help4: "املأ الحقلين، ثم اضغط «حفظ»، وبعدها «إرسال اختبار».",
    needsConfig: "يلزم رمز البوت ومُعرّف المحادثة — افتح لوحة Telegram Notifier",
    notConfigured: "لم يُضبط رمز البوت / مُعرّف المحادثة بعد (املأهما بالأعلى واحفظ)",
    callFailed: "فشل الاتصال بـ Telegram: {error}",
    directHint: "(تعذّر الاتصال المباشر؟ اضبط وسيطًا محليًا بالأعلى، مثل http://127.0.0.1:7890)",
    refused: "رفض Telegram: {reason}",
    evFinished: "✅ اكتملت المهمة",
    evFailed: "❌ فشلت المهمة",
    evPermission: "🔐 مطلوب إذن",
    evQuestion: "❓ سؤال بانتظار الرد",
    evRelay: "📣 تحديث الحالة",
    sessionFallback: "(جلسة بلا عنوان)",
    unknownError: "خطأ غير معروف",
    testMessage: "✅ رسالة اختبار من Telegram Notifier: الإعداد يعمل.",
    lblTemplate: "قالب الرسالة",
    tplModeDefault: "الافتراضي (التنسيق المدمج)",
    tplModeCustom: "مخصص",
    hintTemplate: "تعيد القوالب المخصصة كتابة رسالة Telegram لكل حدث. عند التبديل إلى «مخصص» تُملأ الحقول بالتنسيق المدمج: تتبع أجزاء العنصر النائب لغة الرسالة، ويمكن الإبقاء على المتغيرات بين الأقواس المعقوفة أو نقلها أو حذفها، ويُرسل النص العادي كما كُتب. الحقل الفارغ يرجع إلى التنسيق المدمج. فواصل الأسطر حقيقية — اضغط Enter؛ لا حاجة لأي تهريب لأن Telegram يتلقى نصًا عاديًا.",
    tplVarTableTitle: "المتغيرات والعناصر النائبة",
    tplVarNote: "يُستبدل جزء العنصر النائب بتسمية الحدث المترجمة عند الإرسال؛ والنص بداخله مجرد تلميح. احذف العنصر النائب فيختفي ذلك الجزء من الرسالة. تُملأ المتغيرات من الحدث؛ والقيمة الفارغة لا تعرض شيئًا.",
    varRepo: "اسم مجلد المستودع",
    varWorktree: "اسم مجلد شجرة العمل",
    varBranch: "اسم الفرع؛ وsha قصير عند الانفصال",
    varLocation: "المستودع وشجرة العمل والفرع في سطر واحد؛ تُحذف الأجزاء الفارغة",
    varTitle: "عنوان الجلسة",
    varReply: "رد الوكيل، مقتطع إلى 1024 حرفًا",
    varReason: "سبب الفشل، سطر واحد",
    varAction: "إجراء الإذن المطلوب",
    varResources: "موارد الإذن مفصولة بفواصل",
    varAsk: "عنوان السؤال",
    lblJudge: "مصنّف نوع الرسالة (Jev)",
    hintJudge: "يصنّف ردّ الجولة المكتملة إلى relay (إرسال إشعار حالة محايد) أو complete (إشعار عادي) أو question (استخدام قالب السؤال). تُفحص أحداث turn-finished فقط، باستخدام آخر 2000 حرف من الرد وعنوان الجلسة. أي فشل يرجع إلى إشعار الاكتمال العادي. تُملأ الحقول أدناه مسبقًا من إعداد المصنّف لدى العميل عندما يكون متاحًا؛ وتكون تهيئة اللوحة الكاملة (الصيغة، عنوان URL، المفتاح، النموذج) لها الأولوية على تهيئة العميل.",
    lblJudgeFormat: "تنسيق المصنّف",
    lblJudgeUrl: "عنوان نقطة نهاية المصنّف",
    lblJudgeKey: "مفتاح API للمصنّف",
    lblJudgeModel: "نموذج المصنّف",
    judgeSourceClient: "يُستخدم إعداد المصنّف لدى العميل (أو أنه معطّل هناك).",
    judgeSourcePanel: "تُستخدم حقول اللوحة أدناه.",
    judgeSourceNone: "لا يوجد إعداد مصنّف صالح بعد — املأ التنسيق والعنوان والمفتاح والنموذج أدناه.",
    judgeRequired: "المصنّف مفعّل لكن لا يمكن إعادة استخدام إعداد العميل: املأ التنسيق والعنوان والمفتاح والنموذج."
  },
  he: {
    appSubtitle: "שולח אירועי שיחה לטלפון שלך",
    linkRepo: "עדכון או דיווח על תקלה",
    statusConnecting: "מתחבר לשירות המקומי…",
    statusConfigured: "מוגדר · מזהה צ'אט {chatId}",
    statusIncomplete: "לא שלם: נדרשים גם Bot Token וגם Chat ID",
    statusUnconfigured: "לא מוגדר: מלא את Bot Token ואת Chat ID ושמור",
    statusReadFailed: "לא ניתן לקרוא את ההגדרות",
    lblProxy: "כתובת פרוקסי (רשות)",
    lblUiLang: "שפת הממשק",
    lblMsgLang: "שפת ההודעות",
    langFollowHost: "לפי OpenChamber",
    hintToken: "העתק אותו מ־@BotFather לאחר יצירת הבוט.",
    hintTokenSaved: "הטוקן נשמר. השאר ריק לשמירה; הזן ערך חדש להחלפה.",
    hintChat: "הצ'אט שמקבל את ההתראות. מספר; שלילי לקבוצות וערוצים.",
    hintProxy: "נדרש כש־Telegram לא נגיש ישירות. פרוקסי HTTP/HTTPS בלבד, למשל Clash ב־http://127.0.0.1:7890. ריק חוזר לסירוגין למשתני HTTPS_PROXY/https_proxy/HTTP_PROXY/http_proxy; חיבור ישיר רק כשאף אחד מהם אינו מוגדר.",
    btnSave: "שמור",
    btnSaveBusy: "שומר…",
    btnTest: "שלח בדיקה",
    btnTestBusy: "שולח…",
    resSaved: "נשמר.",
    resSent: "נשלח — בדוק ב־Telegram.",
    resFailed: "נכשל: {error}",
    errNotLoaded: "התצורה עדיין לא נטענה; טוען מחדש — נסה לשמור שוב בעוד רגע.",
    helpTitle: "איך משיגים טוקן ו־Chat ID?",
    help1: "חפש ב־Telegram את <b>@BotFather</b>, שלח <code>/newbot</code> ופעל לפי ההוראות כדי לקבל את <b>Bot Token</b>.",
    help2: "שלח קודם כל הודעה כלשהי לבוט החדש — בוט לא יכול לפתוח שיחה עם מי שמעולם לא פנה אליו.",
    help3: "פתח את <code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</code> וקרא את <code>chat.id</code>: המספר הזה הוא ה־<b>Chat ID</b>.",
    help4: "מלא את שני השדות, לחץ על «שמור» ואז על «שלח בדיקה».",
    needsConfig: "חייבים Bot Token ו־Chat ID — פתח את לוח Telegram Notifier",
    notConfigured: "Bot Token / Chat ID עדיין לא הוגדרו (מלא למעלה ושמור)",
    callFailed: "הקריאה ל־Telegram נכשלה: {error}",
    directHint: "(החיבור הישיר נכשל? הגדר פרוקסי מקומי למעלה, למשל http://127.0.0.1:7890)",
    refused: "Telegram סירב: {reason}",
    evFinished: "✅ המשימה הושלמה",
    evFailed: "❌ המשימה נכשלה",
    evPermission: "🔐 נדרשת הרשאה",
    evQuestion: "❓ ממתין למענה",
    evRelay: "📣 עדכון סטטוס",
    sessionFallback: "(שיחה ללא כותרת)",
    unknownError: "שגיאה לא ידועה",
    testMessage: "✅ הודעת בדיקה של Telegram Notifier: ההגדרה עובדת.",
    lblTemplate: "תבנית הודעה",
    tplModeDefault: "ברירת מחדל (תבנית מובנית)",
    tplModeCustom: "מותאם אישית",
    hintTemplate: "תבניות מותאמות אישית כותבות מחדש את הודעת Telegram לכל אירוע. במעבר ל«מותאם אישית» השדות מתמלאים מראש בתבנית המובנית: מקטעי מציין המקום עוקבים אחר שפת ההודעה, אפשר להשאיר, להזיז או למחוק משתנים בסוגריים מסולסלים, וטקסט רגיל נשלח כפי שהוקלד. שדה ריק חוזר לתבנית המובנית. מעברי שורה אמיתיים — לחץ Enter; אין צורך בהימלטות כי Telegram מקבל טקסט רגיל.",
    tplVarTableTitle: "משתנים ומצייני מקום",
    tplVarNote: "מקטע מציין מקום מוחלף בתווית האירוע המתורגמת בעת השליחה; הטקסט שבתוכו הוא רק רמז. מחיקת מציין מקום מסירה את החלק הזה מההודעה. המשתנים מתמלאים מהאירוע; ערך ריק פשוט לא מציג דבר.",
    varRepo: "שם תיקיית המאגר",
    varWorktree: "שם תיקיית ה-worktree",
    varBranch: "שם הענף; sha קצר כשמנותק",
    varLocation: "מאגר, worktree וענף בשורה אחת; חלקים ריקים מושמטים",
    varTitle: "כותרת השיחה",
    varReply: "תשובת הסוכן, חתוכה ל-1024 תווים",
    varReason: "סיבת הכשל, שורה אחת",
    varAction: "פעולת ההרשאה המבוקשת",
    varResources: "משאבי הרשאה מופרדים בפסיקים",
    varAsk: "כותרת השאלה",
    lblJudge: "שופט סוג ההודעה (Jev)",
    hintJudge: "מסווג את תשובת התור שהושלם כ־relay (שליחת התראת מצב ניטרלי), complete (התראה רגילה) או question (להשתמש בתבנית השאלה). רק אירועי turn-finished נשפטים, לפי 2000 התווים האחרונים של התשובה וכותרת השיחה. כל כשל חוזר להתראת הסיום הרגילה. השדות שלמטה מתמלאים מראש מהגדרות המסווג של הלקוח כאשר הן זמינות; תצורת לוח מלאה (פורמט, כתובת URL, מפתח, מודל) מקדימה את תצורת הלקוח.",
    lblJudgeFormat: "תבנית השופט",
    lblJudgeUrl: "כתובת נקודת הקצה של השופט",
    lblJudgeKey: "מפתח API של השופט",
    lblJudgeModel: "מודל השופט",
    judgeSourceClient: "נעשה שימוש בהגדרות המסווג של הלקוח (או שהוא כבוי שם).",
    judgeSourcePanel: "נעשה שימוש בשדות הלוח שלמטה.",
    judgeSourceNone: "אין עדיין הגדרות שופט שמישות — מלא למטה תבנית, כתובת, מפתח ומודל.",
    judgeRequired: "השופט מופעל אך לא ניתן להשתמש בהגדרות הלקוח: מלא תבנית, כתובת, מפתח ומודל."
  }
};
var MERGED = LOCALES.reduce((acc, tag) => {
  acc[tag] = { ...EN, ...PARTIALS[tag] };
  return acc;
}, {});
var LOCALE_SET = new Set(LOCALES);
var LEGACY_BASES = { iw: "he", mo: "ro" };
function resolveLocale(tag) {
  if (typeof tag !== "string") return "en";
  const raw = tag.trim().replace(/_/g, "-");
  if (LOCALE_SET.has(raw)) return raw;
  if (!raw) return "en";
  const base = raw.split("-")[0]?.toLowerCase() ?? "";
  if (base === "zh") {
    const primary = [];
    for (const subtag of raw.toLowerCase().split("-")) {
      if (subtag.length === 1) break;
      primary.push(subtag);
    }
    if (primary.includes("hans")) return "zh-CN";
    return primary.some((s) => s === "hant" || s === "tw" || s === "hk" || s === "mo") ? "zh-TW" : "zh-CN";
  }
  if (base === "pt") return "pt-BR";
  const legacy = Object.prototype.hasOwnProperty.call(LEGACY_BASES, base) ? LEGACY_BASES[base] : void 0;
  if (legacy && LOCALE_SET.has(legacy)) return legacy;
  const candidate = base === "en" ? "en" : LOCALES.find((l) => l.toLowerCase() === base) ?? "en";
  return candidate;
}
function fmt(template, vars = {}) {
  return template.replace(/\{(\w+)\}/g, (whole, key) => Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : whole);
}
function stringsFor(tag) {
  return MERGED[resolveLocale(tag)];
}

// src/format.ts
var import_node_fs = __toESM(require("node:fs"));
var import_node_path = __toESM(require("node:path"));

// src/template.ts
var EVENT_KINDS = ["finished", "failed", "permission", "question"];
var TEMPLATE_MAX = 8192;
var REPLY_MAX = 1024;
var PLACEHOLDER_KEY = {
  finished: "evFinished",
  failed: "evFailed",
  permission: "evPermission",
  question: "evQuestion"
};
var TEMPLATE_VARIABLES = {
  finished: ["repo", "worktree", "branch", "location", "title", "reply"],
  failed: ["repo", "worktree", "branch", "location", "title", "reason"],
  permission: ["repo", "worktree", "branch", "location", "title", "action", "resources"],
  question: ["repo", "worktree", "branch", "location", "title", "ask", "reply"]
};
var EVENT_OF_TYPE = {
  "turn-finished": "finished",
  "turn-failed": "failed",
  "permission-asked": "permission",
  "question-asked": "question"
};
var TOKEN = /<placeholder:([A-Za-z]+)>|<placeholder[^>]*>?|<\/placeholder>|\{([A-Za-z]+)\}|\{[A-Za-z]+|\{/gi;
var validateTemplate = (kind, template) => {
  if (template.length > TEMPLATE_MAX) return `template exceeds ${TEMPLATE_MAX} characters`;
  const allowed = new Set(TEMPLATE_VARIABLES[kind]);
  const key = PLACEHOLDER_KEY[kind];
  let open = null;
  for (const match of template.matchAll(TOKEN)) {
    const text = match[0];
    const placeholderKey = match[1];
    const variable = match[2];
    if (placeholderKey) {
      if (open !== null) return `nested <placeholder:${placeholderKey}> inside an open tag`;
      if (placeholderKey !== key) {
        return `<placeholder:${placeholderKey}> is not available for this event (use <placeholder:${key}>)`;
      }
      open = text;
    } else if (text.toLowerCase() === "</placeholder>") {
      if (open === null) return "stray </placeholder> without an opening tag";
      open = null;
    } else if (open === null && variable) {
      if (!allowed.has(variable)) {
        return `unknown variable {${variable}} for this event (allowed: ${TEMPLATE_VARIABLES[kind].join(", ")})`;
      }
    } else if (open === null && text.toLowerCase().startsWith("<placeholder")) {
      return `malformed <placeholder> tag (${text}) — an opening tag must be exactly <placeholder:${key}>`;
    } else if (open === null && text.startsWith("{") && text !== "{") {
      return `unclosed ${text} — a variable must close with }`;
    }
  }
  if (open !== null) return "unclosed <placeholder> tag";
  return null;
};
var validateTemplates = (templates) => {
  for (const kind of EVENT_KINDS) {
    const template = templates[kind];
    if (!template) continue;
    const problem = validateTemplate(kind, template);
    if (problem) return `${kind}: ${problem}`;
  }
  return null;
};
var renderTemplate = (kind, template, values, labels) => {
  const key = PLACEHOLDER_KEY[kind];
  const segment = new RegExp(`<placeholder:${key}>[\\s\\S]*?<\\/placeholder>`, "gi");
  const replaced = template.replace(segment, labels[key]);
  return replaced.replace(TOKEN, (text, placeholderKey, variable) => {
    if (placeholderKey) return labels[key];
    if (text.toLowerCase() === "</placeholder>") return "";
    if (variable) return values[variable] ?? "";
    return text;
  });
};

// src/format.ts
var TELEGRAM_TEXT_MAX = 4096;
var DETAIL_MAX = 160;
var clipAt = (text, max) => {
  if (text.length <= max) return text;
  let end = max - 1;
  if (end > 0 && text.charCodeAt(end - 1) >= 55296 && text.charCodeAt(end - 1) <= 56319) {
    end -= 1;
  }
  return `${text.slice(0, end)}…`;
};
var clipTail = (text, max) => {
  if (text.length <= max) return text;
  let start = text.length - (max - 1);
  if (start > 0 && text.charCodeAt(start) >= 56320 && text.charCodeAt(start) <= 57343) {
    start += 1;
  }
  return `…${text.slice(start)}`;
};
var truncate = (text) => clipAt(text, TELEGRAM_TEXT_MAX);
var shorten = (text, max = DETAIL_MAX) => {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return clipAt(oneLine, max);
};
var readGitContext = (directory, stopAt) => {
  if (!directory) return null;
  let dir = import_node_path.default.resolve(directory);
  const boundary = stopAt ? import_node_path.default.resolve(stopAt) : null;
  let gitEntry = null;
  for (; ; ) {
    if (boundary && dir === boundary) break;
    const candidate = import_node_path.default.join(dir, ".git");
    if (import_node_fs.default.existsSync(candidate)) {
      gitEntry = candidate;
      break;
    }
    const parent = import_node_path.default.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (!gitEntry) return null;
  const worktree = import_node_path.default.basename(import_node_path.default.dirname(gitEntry));
  let gitDir = gitEntry;
  let repo = worktree;
  try {
    if (import_node_fs.default.statSync(gitEntry).isFile()) {
      const raw = import_node_fs.default.readFileSync(gitEntry, "utf8");
      const found = /^gitdir:\s*(.+)\s*$/m.exec(raw);
      if (!found) return null;
      gitDir = import_node_path.default.resolve(import_node_path.default.dirname(gitEntry), found[1].trim());
      const normalized = gitDir.replace(/\\/g, "/");
      const worktreesAt = normalized.lastIndexOf("/.git/worktrees/");
      repo = worktreesAt >= 0 ? import_node_path.default.basename(normalized.slice(0, worktreesAt)) : import_node_path.default.basename(import_node_path.default.dirname(gitEntry));
    }
  } catch {
    return null;
  }
  let branch = null;
  try {
    const head = import_node_fs.default.readFileSync(import_node_path.default.join(gitDir, "HEAD"), "utf8").trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    branch = ref ? ref[1] : head.slice(0, 8);
  } catch {
    branch = null;
  }
  return { repo, worktree, branch };
};
var locationLine = (context) => {
  if (!context) return "";
  const parts = [context.repo];
  if (context.worktree && context.worktree !== context.repo) parts.push(context.worktree);
  if (context.branch) parts.push(context.branch);
  return parts.join(" · ");
};
var sessionTitle = (content) => content && content.sessionTitle ? content.sessionTitle : "";
var clip = (text, max) => clipAt(text, max);
var templateValues = (request, strings, renderOverride) => {
  const { event, content } = request;
  const git = readGitContext(event.project?.directory ?? null);
  return {
    repo: git?.repo ?? "",
    worktree: git?.worktree ?? "",
    branch: git?.branch ?? "",
    location: locationLine(git),
    title: sessionTitle(content) || strings.sessionFallback,
    reply: renderOverride?.reply !== void 0 ? clipTail(renderOverride.reply, REPLY_MAX) : content && content.type === "turn-finished" ? clip(content.reply, REPLY_MAX) : "",
    reason: content && content.type === "turn-failed" ? shorten(content.error?.message || content.error?.type || strings.unknownError) : "",
    action: content && content.type === "permission-asked" ? content.action : "",
    resources: content && content.type === "permission-asked" && content.resources?.length ? shorten(content.resources.join(", "), 80) : "",
    ask: content && content.type === "question-asked" ? content.ask?.title ?? "" : ""
  };
};
var formatMessage = (request, locale, templates, renderOverride) => {
  const strings = stringsFor(locale);
  const { event, content } = request;
  const kind = renderOverride?.kind ?? EVENT_OF_TYPE[event.type];
  if (kind && kind !== "relay" && templates) {
    const template = templates[kind];
    const contentMatches = kind === "finished" && content?.type === "turn-finished" || kind === "failed" && content?.type === "turn-failed" || kind === "permission" && content?.type === "permission-asked" || kind === "question" && (content?.type === "question-asked" || renderOverride?.kind === "question" && content?.type === "turn-finished");
    if (template && contentMatches && !validateTemplate(kind, template)) {
      const rendered = truncate(renderTemplate(kind, template, templateValues(request, strings, renderOverride), strings));
      if (rendered.trim()) return rendered;
    }
  }
  const location = locationLine(readGitContext(event.project?.directory ?? null));
  const title = sessionTitle(content) || strings.sessionFallback;
  const head = location ? `${location}
📄 ${title}` : `📄 ${title}`;
  switch (event.type) {
    case "turn-finished": {
      if (!content || content.type !== "turn-finished") return null;
      if (renderOverride?.kind === "question") {
        return truncate(`${strings.evQuestion}
${head}`);
      }
      if (renderOverride?.kind === "relay") {
        return truncate(`${strings.evRelay}
${head}`);
      }
      return truncate(`${strings.evFinished}
${head}`);
    }
    case "turn-failed": {
      if (!content || content.type !== "turn-failed") return null;
      const reason = content.error?.message || content.error?.type || strings.unknownError;
      return truncate(`${strings.evFailed}
${head}
⚠️ ${shorten(reason)}`);
    }
    case "permission-asked": {
      if (!content || content.type !== "permission-asked") return null;
      const what = content.resources?.length ? `${content.action} (${shorten(content.resources.join(", "), 80)})` : content.action;
      return truncate(`${strings.evPermission}
${head}
${shorten(what)}`);
    }
    case "question-asked": {
      if (!content || content.type !== "question-asked") return null;
      const ask = content.ask?.title || strings.evQuestion;
      return truncate(`${strings.evQuestion}
${head}
${shorten(ask)}`);
    }
    default:
      return null;
  }
};

// src/judge.ts
var import_node_fs2 = __toESM(require("node:fs"));
var import_node_os = __toESM(require("node:os"));
var import_node_path2 = __toESM(require("node:path"));
var import_node_http = __toESM(require("node:http"));
var import_node_https = __toESM(require("node:https"));
var JUDGE_TIMEOUT_MS = 5e3;
var JUDGE_TAIL_MAX = 2e3;
var JUDGE_RESPONSE_MAX_BYTES = 64 * 1024;
var isLoopbackHost = (hostname) => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
};
var refusesCredentialsOverPlaintext = (protocol, hostname, hasCredentials) => hasCredentials && protocol !== "https:" && !isLoopbackHost(hostname);
var isHighSurrogate = (code) => code >= 55296 && code <= 56319;
var isLowSurrogate = (code) => code >= 56320 && code <= 57343;
var tail = (text, max = JUDGE_TAIL_MAX) => {
  if (!text || max <= 0) return "";
  if (text.length <= max) {
    let end2 = text.length;
    if (end2 > 0 && isHighSurrogate(text.charCodeAt(end2 - 1))) end2 -= 1;
    return text.slice(0, end2);
  }
  let start = text.length - max;
  const end = text.length;
  if (start < end && isLowSurrogate(text.charCodeAt(start))) start += 1;
  let stop = end;
  if (stop > start && isHighSurrogate(text.charCodeAt(stop - 1))) stop -= 1;
  return text.slice(start, stop);
};
var readJson = (filePath) => {
  try {
    const raw = import_node_fs2.default.readFileSync(filePath, "utf8");
    return { ok: true, value: JSON.parse(raw) };
  } catch (error) {
    const code = error?.code;
    return { ok: false, missing: code === "ENOENT" };
  }
};
var readClientJudgeEndpoint = () => {
  const configDir = import_node_path2.default.join(import_node_os.default.homedir(), ".config", "openchamber");
  const classification = readJson(import_node_path2.default.join(configDir, "classification.json"));
  if (classification.ok) {
    const value = classification.value;
    if (value && typeof value === "object" && value.source === "off") return "disabled";
  } else if (!classification.missing) {
    return null;
  }
  const endpointFile = readJson(import_node_path2.default.join(configDir, "classifier-endpoint.json"));
  if (!endpointFile.ok) return null;
  const parsed = endpointFile.value;
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
  const endpoint = parsed.endpoint;
  if (!endpoint || typeof endpoint !== "object") return null;
  const url = typeof endpoint.url === "string" ? endpoint.url.trim() : "";
  const model = typeof endpoint.model === "string" ? endpoint.model.trim() : "";
  if (!url || !model) return null;
  const rawFormat = endpoint.format;
  let format;
  if (rawFormat !== void 0) {
    if (rawFormat !== "systemone" && rawFormat !== "decisions") return null;
    format = rawFormat;
  }
  const key = typeof endpoint.key === "string" ? endpoint.key : void 0;
  return {
    url,
    model,
    ...key ? { key } : {},
    ...format ? { format } : {}
  };
};
var chooseEndpoint = (client, panel) => {
  if (client === "disabled") return "disabled";
  const format = panel.format === "" ? "systemone" : panel.format;
  const url = panel.url.trim();
  const key = panel.key.trim();
  const model = panel.model.trim();
  if ((format === "systemone" || format === "decisions") && url && key && model) {
    return { source: "panel", url, model, key, format };
  }
  if (client && typeof client === "object") {
    return { source: "client", ...client };
  }
  return null;
};
var INSTRUCTIONS = [
  "Classify the agent reply by what it needs from the user (reply may be in English or Chinese).",
  "relay: the agent is relaying status about work another agent (such as a sub-agent) is doing, or says it will report back once background work finishes — the user does not need to reply now.",
  'complete: the agent finished the task. A completed report still counts as complete even if it ends with an optional suggestion, a next-step offer, or a closing "want me to also do X?" — if the user could stop here with the task done, choose complete, not question.',
  "question: choose only when the reply mainly asks the user something and the agent cannot proceed without that answer; a follow-up offer appended to finished work is not a blocking question.",
  "",
  "按回复需要用户做什么来分类（回复可能是中文或英文）。",
  "relay：转述其他 agent（如子 agent）正在做的工作状态，或表示后台任务完成后再汇报，用户现在无需回复。",
  "complete：任务已完成。即便末尾附带可选建议、后续可做的提议或「要不要我顺便做 X？」，只要用户到此即可视为任务完成，就判 complete，而非 question。",
  "question：仅当回复主要在向用户提问、且必须拿到回答才能继续时才判 question；已完成工作后追加的下一步提议不算阻塞性问题。"
].join("\n");
var CRITERIA = {
  relay: "The agent is forwarding status about another agent's work, or is waiting for a background/sub-agent task to finish before reporting; no reply is needed now. / 转述其他 agent 的工作状态或等待后台/子任务完成，用户现在无需回复。",
  complete: 'The task is finished. A completed report that ends with an optional suggestion, next-step offer, or offhand "shall I also do X?" is still complete — the user can stop here. / 任务已完成；末尾附带可选建议或「要不要顺便做 X？」仍属完成，用户可就此结束。',
  question: "The agent is asking the user a question and genuinely needs the answer to proceed; the user should reply. / 正在向用户提问且必须得到回答才能继续，用户需要回复；已完成任务后的后续提议不属此类。"
};
var isChoice = (value) => value === "relay" || value === "complete" || value === "question";
var postJson = (url, payload, key, timeoutMs) => new Promise((resolve, reject) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    reject(new Error(`cannot parse the judge URL: ${url}`));
    return;
  }
  if (refusesCredentialsOverPlaintext(parsedUrl.protocol, parsedUrl.hostname, Boolean(key))) {
    reject(new Error("refusing to send the judge API key over plaintext HTTP to a non-loopback host; use an https:// URL"));
    return;
  }
  const viaTls = parsedUrl.protocol === "https:";
  const requestModule = viaTls ? import_node_https.default : import_node_http.default;
  const body = JSON.stringify(payload);
  const headers = {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body)
  };
  if (key) headers.authorization = `Bearer ${key}`;
  let settled = false;
  let timer;
  const finish = (fn) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    fn();
  };
  const req = requestModule.request(
    {
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname.replace(/^\[|\]$/g, ""),
      port: parsedUrl.port || (viaTls ? 443 : 80),
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: "POST",
      headers
    },
    (res) => {
      let raw = "";
      let receivedBytes = 0;
      res.on("data", (chunk) => {
        receivedBytes += chunk.length;
        if (receivedBytes > JUDGE_RESPONSE_MAX_BYTES) {
          finish(() => reject(new Error("judge response is too large")));
          req.destroy();
          return;
        }
        raw += chunk.toString("utf8");
      });
      res.on("end", () => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          finish(() => reject(new Error(`judge answered HTTP ${status}`)));
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          finish(() => resolve(parsed));
        } catch {
          finish(() => reject(new Error("judge returned invalid JSON")));
        }
      });
      res.on("aborted", () => finish(() => reject(new Error("judge response was aborted"))));
      res.on("error", (error) => finish(() => reject(error)));
    }
  );
  timer = setTimeout(() => {
    req.destroy(new Error("judge request timed out"));
    finish(() => reject(new Error("judge request timed out")));
  }, timeoutMs);
  req.on("error", (error) => finish(() => reject(error)));
  req.end(body);
});
var classify = async (options) => {
  const { endpoint } = options;
  const format = endpoint.format ?? "systemone";
  const reply = tail(options.reply);
  const title = options.title;
  const timeoutMs = options.timeoutMs ?? JUDGE_TIMEOUT_MS;
  let payload;
  if (format === "decisions") {
    const content = [{ type: "input_text", text: reply }];
    if (title) content.push({ type: "input_text", text: title });
    payload = {
      model: endpoint.model,
      input: [
        {
          role: "user",
          content
        }
      ],
      questions: [
        {
          name: "message_kind",
          type: "choice",
          instructions: INSTRUCTIONS,
          choices: [
            { value: "relay", description: CRITERIA.relay },
            { value: "complete", description: CRITERIA.complete },
            { value: "question", description: CRITERIA.question }
          ]
        }
      ]
    };
  } else {
    payload = {
      model: endpoint.model,
      state: { reply, ...title ? { title } : {} },
      questions: {
        message_kind: {
          type: "choice",
          instructions: INSTRUCTIONS,
          criteria: {
            relay: CRITERIA.relay,
            complete: CRITERIA.complete,
            question: CRITERIA.question
          }
        }
      }
    };
  }
  const response = await postJson(endpoint.url, payload, endpoint.key, timeoutMs);
  let choice;
  if (format === "decisions") {
    const answers = response.answers;
    if (!Array.isArray(answers)) throw new Error("judge response has no answers array");
    const entry = answers.find(
      (item) => item && typeof item === "object" && item.name === "message_kind"
    );
    choice = entry?.choice;
  } else {
    const answers = response.answers;
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
      throw new Error("judge response has no answers object");
    }
    const entry = answers.message_kind;
    choice = entry && typeof entry === "object" ? entry.choice : void 0;
  }
  if (!isChoice(choice)) throw new Error(`judge returned an invalid choice: ${String(choice)}`);
  return choice;
};

// service/main.ts
var SESSION_SEND_BUDGET_MS = SESSION_EVENT_TIMEOUT_MS - 1e3;
var JUDGE_SEND_RESERVE_MS = 2e3;
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var serviceToken = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
if (!port || !serviceToken) {
  console.error("OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required");
  process.exit(1);
}
var openchamber = createServiceHost({ env: process.env });
var DEBUG = /^(1|true|yes)$/i.test(process.env.TG_NOTIFIER_DEBUG ?? "");
var EMPTY_CONFIG = {
  botToken: "",
  chatId: "",
  proxy: "",
  messageLocale: "",
  uiLocale: "",
  tplFinished: "",
  tplFailed: "",
  tplPermission: "",
  tplQuestion: "",
  judgeEnabled: false,
  judgeFormat: "",
  judgeUrl: "",
  judgeKey: "",
  judgeModel: ""
};
var dataDir = process.env.OPENCHAMBER_SERVICE_DATA_DIR;
var configPath = dataDir ? import_node_path3.default.join(dataDir, "config.json") : import_node_path3.default.join(import_node_os2.default.homedir(), ".openchamber", "telegram-notifier", "config.json");
var asTrimmedString = (value) => typeof value === "string" ? value.trim() : "";
var templateField = (value) => typeof value === "string" ? value : "";
var readConfig = () => {
  try {
    const parsed = JSON.parse(import_node_fs3.default.readFileSync(configPath, "utf8"));
    return {
      botToken: asTrimmedString(parsed.botToken),
      chatId: asTrimmedString(parsed.chatId),
      proxy: asTrimmedString(parsed.proxy),
      messageLocale: asTrimmedString(parsed.messageLocale),
      uiLocale: asTrimmedString(parsed.uiLocale),
      tplFinished: templateField(parsed.tplFinished),
      tplFailed: templateField(parsed.tplFailed),
      tplPermission: templateField(parsed.tplPermission),
      tplQuestion: templateField(parsed.tplQuestion),
      judgeEnabled: parsed.judgeEnabled === true,
      judgeFormat: asTrimmedString(parsed.judgeFormat),
      judgeUrl: asTrimmedString(parsed.judgeUrl),
      judgeKey: asTrimmedString(parsed.judgeKey),
      judgeModel: asTrimmedString(parsed.judgeModel)
    };
  } catch {
    return { ...EMPTY_CONFIG };
  }
};
var writeConfig = (config) => {
  const dir = import_node_path3.default.dirname(configPath);
  import_node_fs3.default.mkdirSync(dir, { recursive: true, mode: 448 });
  const tmp = import_node_path3.default.join(dir, `.config.json.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  let backup;
  try {
    import_node_fs3.default.writeFileSync(tmp, JSON.stringify(config), { encoding: "utf8", mode: 384 });
    try {
      import_node_fs3.default.renameSync(tmp, configPath);
    } catch (renameError) {
      if (process.platform === "win32" && import_node_fs3.default.existsSync(configPath)) {
        backup = import_node_fs3.default.readFileSync(configPath);
        import_node_fs3.default.unlinkSync(configPath);
        try {
          import_node_fs3.default.renameSync(tmp, configPath);
        } catch (secondError) {
          if (backup) import_node_fs3.default.writeFileSync(configPath, backup, { mode: 384 });
          throw secondError;
        }
      } else {
        throw renameError;
      }
    }
    if (process.platform !== "win32") import_node_fs3.default.chmodSync(configPath, 384);
  } catch (error) {
    try {
      import_node_fs3.default.unlinkSync(tmp);
    } catch {
    }
    throw error;
  }
};
var maskToken = (token) => token.length <= 6 ? "••••" : `${token.slice(0, 4)}…${token.slice(-2)}`;
var judgeView = (config) => {
  const client = readClientJudgeEndpoint();
  const chosen = chooseEndpoint(client, {
    format: config.judgeFormat,
    url: config.judgeUrl,
    key: config.judgeKey,
    model: config.judgeModel
  });
  const judgeClientAvailable = client !== null && client !== "disabled";
  if (chosen === "disabled" || chosen === null || chosen.source === "panel") {
    return {
      judgeFormat: chosen === null ? config.judgeFormat : config.judgeFormat || "systemone",
      judgeUrl: config.judgeUrl,
      judgeModel: config.judgeModel,
      judgeKeySet: Boolean(config.judgeKey),
      judgeKeyMask: config.judgeKey ? maskToken(config.judgeKey) : "",
      judgeSource: chosen === "disabled" ? "off" : chosen === null ? "none" : "panel",
      judgeClientAvailable
    };
  }
  return {
    judgeFormat: chosen.format ?? "systemone",
    judgeUrl: chosen.url,
    judgeModel: chosen.model,
    judgeKeySet: Boolean(chosen.key),
    judgeKeyMask: chosen.key ? maskToken(chosen.key) : "",
    judgeSource: "client",
    judgeClientAvailable
  };
};
var configView = (config) => {
  const judge = judgeView(config);
  return {
    configured: Boolean(config.botToken && config.chatId),
    tokenSet: Boolean(config.botToken),
    chatIdSet: Boolean(config.chatId),
    chatId: config.chatId,
    proxy: config.proxy,
    messageLocale: config.messageLocale,
    uiLocale: config.uiLocale,
    tplFinished: config.tplFinished,
    tplFailed: config.tplFailed,
    tplPermission: config.tplPermission,
    tplQuestion: config.tplQuestion,
    judgeEnabled: config.judgeEnabled,
    judgeFormat: judge.judgeFormat,
    judgeUrl: judge.judgeUrl,
    judgeModel: judge.judgeModel,
    judgeKeySet: judge.judgeKeySet,
    judgeKeyMask: judge.judgeKeyMask,
    judgeSource: judge.judgeSource,
    judgeClientAvailable: judge.judgeClientAvailable,
    tokenMask: config.botToken ? maskToken(config.botToken) : ""
  };
};
var committedNeedsConfig = null;
var desiredNeedsConfig = null;
var needsConfigPending = false;
var needsConfigPublished = false;
var needsConfigRetryTimer;
var needsConfigRetryDelay = 250;
var syncNeedsConfiguration = async (message) => {
  desiredNeedsConfig = message;
  if (needsConfigPending) return;
  if (needsConfigRetryTimer) {
    clearTimeout(needsConfigRetryTimer);
    needsConfigRetryTimer = void 0;
  }
  needsConfigPending = true;
  try {
    while (!needsConfigPublished || desiredNeedsConfig !== committedNeedsConfig) {
      const next = desiredNeedsConfig;
      try {
        await openchamber.needsConfiguration(next);
        committedNeedsConfig = next;
        needsConfigPublished = true;
        needsConfigRetryDelay = 250;
      } catch {
        needsConfigPublished = false;
        if (needsConfigRetryTimer) clearTimeout(needsConfigRetryTimer);
        const delay = needsConfigRetryDelay;
        needsConfigRetryDelay = Math.min(needsConfigRetryDelay * 2, 5e3);
        needsConfigRetryTimer = setTimeout(() => {
          needsConfigRetryTimer = void 0;
          void syncNeedsConfiguration(desiredNeedsConfig);
        }, delay);
        needsConfigRetryTimer.unref?.();
        return;
      }
    }
  } finally {
    needsConfigPending = false;
  }
};
var publishNeedsConfigFromDisk = (warningLocale) => {
  const latest = readConfig();
  const message = latest.botToken && latest.chatId ? null : stringsFor(warningLocale).needsConfig;
  void syncNeedsConfiguration(message);
};
var broadcastPending = false;
var broadcastLatest;
var broadcastConfig = async (config) => {
  broadcastLatest = config;
  if (broadcastPending) return;
  broadcastPending = true;
  try {
    while (broadcastLatest) {
      const next = broadcastLatest;
      broadcastLatest = void 0;
      try {
        await openchamber.emit("config-changed", configView(next));
      } catch {
      }
    }
  } finally {
    broadcastPending = false;
  }
};
var json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
var MAX_BODY = SESSION_EVENT_REPLY_MAX * 6 + 64 * 1024;
var readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      reject(new Error("body too large"));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  req.on("error", reject);
});
var parseJsonBody = (raw) => {
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("body must be a JSON object");
  }
  return parsed;
};
var TELEGRAM_HOST = "api.telegram.org";
var TELEGRAM_ENDPOINT = process.env.TG_NOTIFIER_TEST_ENDPOINT === "1" ? { host: process.env.TG_NOTIFIER_TEST_HOST || TELEGRAM_HOST, port: Number(process.env.TG_NOTIFIER_TEST_PORT) || 443 } : { host: TELEGRAM_HOST, port: 443 };
var envProxy = () => {
  for (const name of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
};
var normalizeProxy = (raw) => {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  return new URL(withScheme);
};
var connectThroughProxy = (proxyRaw, timeoutMs = 1e4) => new Promise((resolve, reject) => {
  if (timeoutMs <= 0) {
    reject(new Error("the proxy connection budget is exhausted"));
    return;
  }
  let proxy;
  try {
    proxy = normalizeProxy(proxyRaw);
  } catch {
    reject(new Error(`cannot parse the proxy URL: ${proxyRaw}`));
    return;
  }
  if (proxy.protocol !== "http:" && proxy.protocol !== "https:") {
    reject(new Error("only http/https proxies are supported (e.g. http://127.0.0.1:7890)"));
    return;
  }
  const hasCredentials = proxy.username !== "" || proxy.password !== "";
  if (refusesCredentialsOverPlaintext(proxy.protocol, proxy.hostname, hasCredentials)) {
    reject(new Error("refusing to send proxy credentials over plaintext HTTP to a non-loopback host; use https:// or a local proxy"));
    return;
  }
  let authorization;
  if (hasCredentials) {
    let user;
    let pass;
    try {
      user = decodeURIComponent(proxy.username);
      pass = decodeURIComponent(proxy.password);
    } catch {
      reject(new Error("proxy credentials contain invalid percent-encoding"));
      return;
    }
    authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  }
  const viaTls = proxy.protocol === "https:";
  const requestModule = viaTls ? import_node_https2.default : import_node_http2.default;
  const budget = Math.max(1, Math.min(1e4, timeoutMs));
  let settled = false;
  let timer;
  const finish = (fn) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    fn();
  };
  const req = requestModule.request({
    host: proxy.hostname.replace(/^\[|\]$/g, ""),
    port: Number(proxy.port) || (viaTls ? 443 : 80),
    method: "CONNECT",
    path: `${TELEGRAM_HOST}:443`,
    headers: { host: `${TELEGRAM_HOST}:443` },
    agent: false,
    timeout: budget
  });
  if (authorization) {
    req.setHeader("proxy-authorization", authorization);
  }
  timer = setTimeout(() => {
    req.destroy();
    finish(() => reject(new Error("connecting to the proxy timed out")));
  }, budget);
  req.once("connect", (res, socket) => {
    if (res.statusCode === 200) {
      clearTimeout(timer);
      if (settled) {
        socket.destroy();
        return;
      }
      settled = true;
      req.setTimeout(0);
      resolve(socket);
      return;
    }
    socket.destroy();
    finish(() => reject(new Error(`the proxy refused CONNECT (HTTP ${res.statusCode})`)));
  });
  req.once("timeout", () => {
    if (settled) return;
    req.destroy();
    finish(() => reject(new Error("connecting to the proxy timed out")));
  });
  req.once("error", (error) => finish(() => reject(new Error(`could not reach the proxy: ${error.message}`))));
  req.end();
});
var TelegramDeliveryUncertain = class extends Error {
};
var telegramRequest = async (proxyRaw, pathname, payload, timeoutMs = 15e3) => {
  const proxy = proxyRaw.trim() || envProxy();
  return new Promise((resolve, reject) => {
    const budget = Math.max(1, timeoutMs);
    const deadline = Date.now() + budget;
    let timer;
    const clearTimer = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = void 0;
    };
    let agent;
    if (proxy) {
      agent = new import_node_https2.default.Agent({ keepAlive: false });
      agent.createConnection = (_options, callback) => {
        if (!callback) return void 0;
        connectThroughProxy(proxy, deadline - Date.now()).then(
          (socket) => callback(null, import_node_tls.default.connect({ socket, servername: TELEGRAM_HOST })),
          // Node calls back with no stream on failure; the typings omit that.
          (error) => callback(error, void 0)
        );
        return void 0;
      };
    }
    const req = import_node_https2.default.request(
      {
        host: TELEGRAM_ENDPOINT.host,
        port: TELEGRAM_ENDPOINT.port,
        path: pathname,
        method: "POST",
        agent,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload)
        }
      },
      (res) => {
        const decoder = new import_node_string_decoder.StringDecoder("utf8");
        let data = "";
        let settled = false;
        const fail = (error) => {
          if (settled) return;
          settled = true;
          clearTimer();
          agent?.destroy();
          reject(new TelegramDeliveryUncertain(error.message));
        };
        res.on("data", (chunk) => {
          data += decoder.write(chunk);
        });
        res.on("end", () => {
          data += decoder.end();
          settled = true;
          clearTimer();
          let body = {};
          try {
            body = JSON.parse(data);
          } catch {
          }
          resolve({ status: res.statusCode ?? 0, body });
        });
        res.on("aborted", () => fail(new Error("the Telegram response was aborted")));
        res.on("error", (error) => fail(error));
        res.on("close", () => fail(new Error("the Telegram connection closed early")));
      }
    );
    timer = setTimeout(() => req.destroy(new Error("the Telegram request timed out")), budget);
    let requestSent = false;
    req.on("finish", () => {
      requestSent = true;
    });
    req.on("error", (error) => {
      clearTimer();
      agent?.destroy();
      reject(requestSent ? new TelegramDeliveryUncertain(error.message) : error);
    });
    req.end(payload);
  });
};
var observedHostLocale = "";
var localeHeaderObservation = 0;
var localeQuerySequence = 0;
var appliedLocaleQuery = 0;
var requestHostLocale = (req) => {
  const header = req.headers[OPENCHAMBER_LOCALE_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value === "string" && isOpenChamberLocale(value)) {
    observedHostLocale = value;
    localeHeaderObservation += 1;
    return value;
  }
  return "";
};
var hostLocale = async (requested, budgetMs = 1500) => {
  if (requested) return requested;
  if (observedHostLocale) return observedHostLocale;
  try {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(""), budgetMs);
      timer.unref?.();
    });
    const headerAtQuery = localeHeaderObservation;
    const queryAtStart = ++localeQuerySequence;
    const locale = await Promise.race([
      openchamber.readLocale?.() ?? Promise.resolve(""),
      timeout
    ]);
    if (timer) clearTimeout(timer);
    if (typeof locale === "string" && locale) {
      if (localeHeaderObservation === headerAtQuery && queryAtStart > appliedLocaleQuery) {
        observedHostLocale = locale;
        appliedLocaleQuery = queryAtStart;
      }
      return locale;
    }
  } catch {
  }
  return process.env.OPENCHAMBER_LOCALE ?? "";
};
var messageLocaleFor = async (config, requested = "") => resolveLocale(config.messageLocale || await hostLocale(requested));
var sendTelegram = async (text, locale, configSnapshot, timeoutMs = 15e3) => {
  const strings = stringsFor(locale);
  if (DEBUG) console.error(`[telegram-notifier] outgoing (${locale}):
${text}
---`);
  const config = configSnapshot ?? readConfig();
  if (!config.botToken || !config.chatId) {
    publishNeedsConfigFromDisk(locale);
    return { ok: false, error: strings.notConfigured };
  }
  const usingProxy = Boolean(config.proxy.trim() || envProxy());
  let answer;
  let lastError;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError = lastError ?? new Error("the delivery budget is exhausted");
      break;
    }
    try {
      answer = await telegramRequest(
        config.proxy,
        `/bot${config.botToken}/sendMessage`,
        JSON.stringify({ chat_id: config.chatId, text }),
        remaining
      );
      lastError = void 0;
      break;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (lastError instanceof TelegramDeliveryUncertain) break;
    }
  }
  if (!answer) {
    if (lastError instanceof TelegramDeliveryUncertain) {
      return { ok: false, error: strings.deliveryUncertain };
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    const hint = usingProxy ? "" : ` ${strings.directHint}`;
    return { ok: false, error: `${fmt(strings.callFailed, { error: message })}${hint}` };
  }
  const parsed = answer.body;
  if (answer.status < 200 || answer.status >= 300 || parsed.ok !== true) {
    const reason = parsed.description ?? `HTTP ${answer.status}`;
    return { ok: false, error: fmt(strings.refused, { reason }) };
  }
  return { ok: true };
};
var server = import_node_http2.default.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${serviceToken}`) {
    json(res, 401, { error: "unauthorized" });
    return;
  }
  const requestedLocale = requestHostLocale(req);
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const method = req.method ?? "GET";
  if (url.pathname === "/health" && method === "GET") {
    json(res, 200, { ok: true });
    return;
  }
  if (url.pathname === "/config" && method === "GET") {
    json(res, 200, configView(readConfig()));
    return;
  }
  if (url.pathname === "/config" && method === "PUT") {
    void readBody(req).then(async (raw) => {
      const body = parseJsonBody(raw);
      const current = readConfig();
      const next = {
        // An empty token means "keep the stored one", so editing only the
        // other fields cannot silently wipe the credential.
        botToken: typeof body.botToken === "string" && body.botToken.trim() ? body.botToken.trim() : current.botToken,
        chatId: typeof body.chatId === "string" ? body.chatId.trim() : current.chatId,
        proxy: typeof body.proxy === "string" ? body.proxy.trim() : current.proxy,
        messageLocale: typeof body.messageLocale === "string" ? body.messageLocale.trim() : current.messageLocale,
        uiLocale: typeof body.uiLocale === "string" ? body.uiLocale.trim() : current.uiLocale,
        tplFinished: typeof body.tplFinished === "string" ? body.tplFinished : current.tplFinished,
        tplFailed: typeof body.tplFailed === "string" ? body.tplFailed : current.tplFailed,
        tplPermission: typeof body.tplPermission === "string" ? body.tplPermission : current.tplPermission,
        tplQuestion: typeof body.tplQuestion === "string" ? body.tplQuestion : current.tplQuestion,
        judgeEnabled: typeof body.judgeEnabled === "boolean" ? body.judgeEnabled : current.judgeEnabled,
        judgeFormat: typeof body.judgeFormat === "string" ? body.judgeFormat.trim() : current.judgeFormat,
        judgeUrl: typeof body.judgeUrl === "string" ? body.judgeUrl.trim() : current.judgeUrl,
        judgeKey: typeof body.judgeKey === "string" && body.judgeKey.trim() ? body.judgeKey.trim() : current.judgeKey,
        judgeModel: typeof body.judgeModel === "string" ? body.judgeModel.trim() : current.judgeModel
      };
      const templateProblem = validateTemplates({
        finished: next.tplFinished,
        failed: next.tplFailed,
        permission: next.tplPermission,
        question: next.tplQuestion
      });
      if (templateProblem) {
        json(res, 400, { ok: false, error: templateProblem });
        return;
      }
      if (next.judgeFormat && next.judgeFormat !== "systemone" && next.judgeFormat !== "decisions") {
        json(res, 400, { ok: false, error: "judgeFormat must be systemone or decisions" });
        return;
      }
      if (next.judgeUrl) {
        let parsedJudgeUrl;
        try {
          const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(next.judgeUrl) ? next.judgeUrl : `http://${next.judgeUrl}`;
          parsedJudgeUrl = new URL(withScheme);
        } catch {
          json(res, 400, { ok: false, error: "judgeUrl is not a valid URL" });
          return;
        }
        if (parsedJudgeUrl.protocol !== "http:" && parsedJudgeUrl.protocol !== "https:") {
          json(res, 400, { ok: false, error: "judgeUrl must be an http or https URL" });
          return;
        }
        if (next.judgeEnabled && next.judgeKey && refusesCredentialsOverPlaintext(parsedJudgeUrl.protocol, parsedJudgeUrl.hostname, true)) {
          json(res, 400, { ok: false, error: "judgeUrl must use https when a judge key is sent to a non-loopback host" });
          return;
        }
        next.judgeUrl = parsedJudgeUrl.toString();
      }
      if (next.judgeEnabled) {
        const selected = chooseEndpoint(readClientJudgeEndpoint(), {
          format: next.judgeFormat,
          url: next.judgeUrl,
          key: next.judgeKey,
          model: next.judgeModel
        });
        const source = selected === "disabled" ? "off" : selected === null ? "none" : selected.source;
        if (source !== "client" && source !== "off") {
          const formatOk = next.judgeFormat === "" || next.judgeFormat === "systemone" || next.judgeFormat === "decisions";
          if (!formatOk || !next.judgeUrl || !next.judgeKey || !next.judgeModel) {
            json(res, 400, { ok: false, error: "judge config is incomplete: format, url, key and model are required" });
            return;
          }
        }
      }
      writeConfig(next);
      const locale = await messageLocaleFor(next);
      const latest = readConfig();
      const warningLocale = latest.messageLocale ? resolveLocale(latest.messageLocale) : locale;
      publishNeedsConfigFromDisk(warningLocale);
      void broadcastConfig(latest);
      json(res, 200, configView(next));
    }).catch((error) => json(res, 400, { ok: false, error: error instanceof Error ? error.message : "bad request" }));
    return;
  }
  if (url.pathname === "/test" && method === "POST") {
    void readBody(req).then(async (raw) => {
      const locale = await messageLocaleFor(readConfig(), requestedLocale);
      let text = stringsFor(locale).testMessage;
      try {
        const body = parseJsonBody(raw);
        if (typeof body.text === "string" && body.text.trim()) text = body.text;
      } catch {
      }
      json(res, 200, await sendTelegram(truncate(text), locale));
    }).catch(() => json(res, 400, { ok: false, error: "could not read the request" }));
    return;
  }
  if (url.pathname === SESSION_EVENTS_PATH && method === "POST") {
    const requestStartedAt = Date.now();
    void readBody(req).then(async (body) => {
      const request = readSessionEventRequest(body);
      if (!request) {
        json(res, 400, { ok: false, error: "not a session event this service understands" });
        return;
      }
      if (request.event.session.parentId && (request.event.type === "turn-finished" || request.event.type === "turn-failed")) {
        json(res, 200, { ok: true });
        return;
      }
      try {
        const config = readConfig();
        const locale = await messageLocaleFor(config, requestedLocale);
        const templates = {
          finished: config.tplFinished,
          failed: config.tplFailed,
          permission: config.tplPermission,
          question: config.tplQuestion
        };
        const text = formatMessage(request, locale, templates);
        if (!text) {
          json(res, 200, { ok: true });
          return;
        }
        let outText = text;
        if (config.judgeEnabled && request.event.type === "turn-finished" && request.content?.type === "turn-finished") {
          const replyTail = tail(request.content.reply);
          if (replyTail) {
            const endpoint = chooseEndpoint(readClientJudgeEndpoint(), {
              format: config.judgeFormat,
              url: config.judgeUrl,
              key: config.judgeKey,
              model: config.judgeModel
            });
            if (endpoint && endpoint !== "disabled") {
              const classifyBudgetMs = Math.min(
                JUDGE_TIMEOUT_MS,
                SESSION_SEND_BUDGET_MS - (Date.now() - requestStartedAt) - JUDGE_SEND_RESERVE_MS
              );
              if (classifyBudgetMs > 0) {
                try {
                  const choice = await classify({
                    endpoint,
                    reply: replyTail,
                    title: request.content.sessionTitle ?? "",
                    timeoutMs: classifyBudgetMs
                  });
                  if (choice === "relay") {
                    const relayText = formatMessage(request, locale, templates, {
                      kind: "relay",
                      reply: replyTail
                    });
                    if (relayText === null) {
                      json(res, 200, { ok: true });
                      return;
                    }
                    outText = relayText;
                  }
                  if (choice === "question") {
                    outText = formatMessage(request, locale, templates, {
                      kind: "question",
                      reply: replyTail
                    }) ?? text;
                  }
                } catch {
                }
              }
            }
          }
        }
        const sendTimeout = Math.max(0, SESSION_SEND_BUDGET_MS - (Date.now() - requestStartedAt));
        json(res, 200, await sendTelegram(outText, locale, config, sendTimeout));
      } catch (error) {
        json(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }).catch(() => json(res, 500, { ok: false, error: "could not read the request" }));
    return;
  }
  json(res, 404, { error: "not-found" });
});
server.listen(port, "127.0.0.1");
var initial = readConfig();
void messageLocaleFor(initial).then(async (locale) => {
  publishNeedsConfigFromDisk(locale);
});
