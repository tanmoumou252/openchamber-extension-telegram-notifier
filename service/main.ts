import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import tls from 'node:tls';

import {
  OPENCHAMBER_LOCALE_HEADER,
  SESSION_EVENTS_PATH,
  SESSION_EVENT_REPLY_MAX,
  SESSION_EVENT_TIMEOUT_MS,
  createServiceHost,
  isOpenChamberLocale,
  readSessionEventRequest,
  type GuestSessionEventResult,
} from '@openchamber/sdk';

import { resolveLocale, stringsFor, fmt, type Locale } from '../src/i18n';
import { formatMessage, truncate } from '../src/format';
import { validateTemplates } from '../src/template';
import { chooseEndpoint, classify, JUDGE_TIMEOUT_MS, readClientJudgeEndpoint, refusesCredentialsOverPlaintext, tail } from '../src/judge';

// The host grants each session event a SESSION_EVENT_TIMEOUT_MS delivery
// window; reserve 1s for judge/format work so the send itself stays inside it.
const SESSION_SEND_BUDGET_MS = SESSION_EVENT_TIMEOUT_MS - 1000;

// Classification must leave room for the Telegram send inside the host's
// 10s delivery window: when the remaining budget cannot cover this reserve,
// classification is skipped and the finished notification goes out; otherwise
// the judge gets the smaller of its normal 5s limit and the time left after
// the reserve, so a slow event body can no longer starve the send.
const JUDGE_SEND_RESERVE_MS = 2000;

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const serviceToken = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
if (!port || !serviceToken) {
  console.error('OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required');
  process.exit(1);
}

const openchamber = createServiceHost({ env: process.env });

// Set TG_NOTIFIER_DEBUG=1 to log outgoing text to stderr; silent otherwise.
const DEBUG = /^(1|true|yes)$/i.test(process.env.TG_NOTIFIER_DEBUG ?? '');

type Answer = GuestSessionEventResult | { error: string };

type Config = {
  botToken: string;
  chatId: string;
  proxy: string;
  /** Language of the pushed Telegram messages. Empty means "follow OpenChamber". */
  messageLocale: string;
  /** Language of the panel itself. Empty means "follow OpenChamber". */
  uiLocale: string;
  /** Custom per-event message templates. Empty means "use the built-in format". */
  tplFinished: string;
  tplFailed: string;
  tplPermission: string;
  tplQuestion: string;
  /** Whether the turn-finished message-kind judge is enabled. */
  judgeEnabled: boolean;
  judgeFormat: string;
  judgeUrl: string;
  judgeKey: string;
  judgeModel: string;
};

const EMPTY_CONFIG: Config = {
  botToken: '', chatId: '', proxy: '', messageLocale: '', uiLocale: '',
  tplFinished: '', tplFailed: '', tplPermission: '', tplQuestion: '',
  judgeEnabled: false, judgeFormat: '', judgeUrl: '', judgeKey: '', judgeModel: '',
};

// Config lives in the extension's own data dir (created by the host, removed
// with the extension). Credentials are never written inside the package.
const dataDir = process.env.OPENCHAMBER_SERVICE_DATA_DIR;
const configPath = dataDir
  ? path.join(dataDir, 'config.json')
  : path.join(os.homedir(), '.openchamber', 'telegram-notifier', 'config.json');

const asTrimmedString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// Templates are stored and validated verbatim: truncating on read or on save
// would hide an oversized template from validateTemplates instead of refusing
// it, silently persisting text the user never wrote.
const templateField = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const readConfig = (): Config => {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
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
      judgeModel: asTrimmedString(parsed.judgeModel),
    };
  } catch {
    return { ...EMPTY_CONFIG };
  }
};

const writeConfig = (config: Config): void => {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.config.json.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  let backup: Buffer | undefined;
  try {
    fs.writeFileSync(tmp, JSON.stringify(config), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.renameSync(tmp, configPath); // POSIX: atomic replace
    } catch (renameError) {
      // Windows cannot rename over an existing file: unlink first, then retry.
      if (process.platform === 'win32' && fs.existsSync(configPath)) {
        backup = fs.readFileSync(configPath);
        fs.unlinkSync(configPath);
        try {
          fs.renameSync(tmp, configPath);
        } catch (secondError) {
          // The target is gone: put the previous credentials back so a failed
          // write never silently drops a configured extension.
          if (backup) fs.writeFileSync(configPath, backup, { mode: 0o600 });
          throw secondError;
        }
      } else {
        throw renameError;
      }
    }
    if (process.platform !== 'win32') fs.chmodSync(configPath, 0o600);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* tmp may not exist */ }
    throw error;
  }
};

const maskToken = (token: string): string =>
  token.length <= 6 ? '••••' : `${token.slice(0, 4)}…${token.slice(-2)}`;

/** Shape handed to the panel. A type alias, so it satisfies the SDK's JsonValue. */
type ConfigView = {
  configured: boolean;
  tokenSet: boolean;
  chatIdSet: boolean;
  chatId: string;
  proxy: string;
  messageLocale: string;
  uiLocale: string;
  tplFinished: string;
  tplFailed: string;
  tplPermission: string;
  tplQuestion: string;
  judgeEnabled: boolean;
  judgeFormat: string;
  judgeUrl: string;
  judgeModel: string;
  judgeKeySet: boolean;
  judgeKeyMask: string;
  judgeSource: 'client' | 'panel' | 'none' | 'off';
  // Whether a usable client judge config exists as a fallback, independent of
  // which source won the selection: a complete panel config ('panel') can
  // coexist with an available client config the panel may fall back to.
  judgeClientAvailable: boolean;
  tokenMask: string;
};

/**
 * Which judge endpoint the service will use, and what the panel should show.
 * A complete panel configuration wins; otherwise the client config is used
 * and its values are echoed into the panel fields (the key only as a mask).
 */
const judgeView = (config: Config): {
  judgeFormat: string;
  judgeUrl: string;
  judgeModel: string;
  judgeKeySet: boolean;
  judgeKeyMask: string;
  judgeSource: ConfigView['judgeSource'];
  judgeClientAvailable: boolean;
} => {
  const client = readClientJudgeEndpoint();
  const chosen = chooseEndpoint(client, {
    format: config.judgeFormat,
    url: config.judgeUrl,
    key: config.judgeKey,
    model: config.judgeModel,
  });
  // 'disabled' is an explicit opt-out and never a fallback; null means the
  // client config is missing or malformed. Only a real endpoint object is
  // available for the panel's fallback validation.
  const judgeClientAvailable = client !== null && client !== 'disabled';
  if (chosen === 'disabled' || chosen === null || chosen.source === 'panel') {
    return {
      judgeFormat: chosen === null ? config.judgeFormat : (config.judgeFormat || 'systemone'),
      judgeUrl: config.judgeUrl,
      judgeModel: config.judgeModel,
      judgeKeySet: Boolean(config.judgeKey),
      judgeKeyMask: config.judgeKey ? maskToken(config.judgeKey) : '',
      judgeSource: chosen === 'disabled' ? 'off' : chosen === null ? 'none' : 'panel',
      judgeClientAvailable,
    };
  }
  return {
    judgeFormat: chosen.format ?? 'systemone',
    judgeUrl: chosen.url,
    judgeModel: chosen.model,
    judgeKeySet: Boolean(chosen.key),
    judgeKeyMask: chosen.key ? maskToken(chosen.key) : '',
    judgeSource: 'client',
    judgeClientAvailable,
  };
};

/** View returned to the panel. The token itself never leaves the service. */
const configView = (config: Config): ConfigView => {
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
    tokenMask: config.botToken ? maskToken(config.botToken) : '',
  };
};

let committedNeedsConfig: string | null = null;
let desiredNeedsConfig: string | null = null;
let needsConfigPending = false;
let needsConfigPublished = false; // the host's card state is unknown until we publish once
let needsConfigRetryTimer: NodeJS.Timeout | undefined;
let needsConfigRetryDelay = 250;

const syncNeedsConfiguration = async (message: string | null): Promise<void> => {
  desiredNeedsConfig = message;
  if (needsConfigPending) return; // the running queue will pick up the latest desire
  if (needsConfigRetryTimer) {
    clearTimeout(needsConfigRetryTimer);
    needsConfigRetryTimer = undefined;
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
        // No host, or the call failed. Do not spin (outside OpenChamber the
        // SDK rejects immediately) and do not give up: schedule one bounded
        // backoff retry that publishes the latest desire, so a newer call
        // made while the failing call was in flight is not stranded. Reset
        // the published flag too: the failed call may have changed the host
        // anyway, and the retry must reconcile the desired status regardless
        // of what the stale committed value claims.
        needsConfigPublished = false;
        if (needsConfigRetryTimer) clearTimeout(needsConfigRetryTimer);
        const delay = needsConfigRetryDelay;
        needsConfigRetryDelay = Math.min(needsConfigRetryDelay * 2, 5000);
        needsConfigRetryTimer = setTimeout(() => {
          needsConfigRetryTimer = undefined;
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

/**
 * Publish the configuration-status card from the latest config on disk, never
 * from a caller's snapshot: a save may have landed while the caller awaited an
 * async lookup. The configured check always reads disk; only the warning
 * wording follows the caller's already-resolved locale.
 */
const publishNeedsConfigFromDisk = (warningLocale: Locale): void => {
  const latest = readConfig();
  const message = latest.botToken && latest.chatId ? null : stringsFor(warningLocale).needsConfig;
  void syncNeedsConfiguration(message);
};

let broadcastPending = false;
let broadcastLatest: Config | undefined;

const broadcastConfig = async (config: Config): Promise<void> => {
  // Serialise emissions: the queue always delivers the newest config, so an
  // older emit can never land at the panel after a newer one.
  broadcastLatest = config;
  if (broadcastPending) return;
  broadcastPending = true;
  try {
    while (broadcastLatest) {
      const next = broadcastLatest;
      broadcastLatest = undefined;
      try {
        await openchamber.emit('config-changed', configView(next));
      } catch {
        // No panel listening, or the host is unavailable.
      }
    }
  } finally {
    broadcastPending = false;
  }
};

const json = (res: http.ServerResponse, status: number, body: Answer | Record<string, unknown>): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

// The host can send a turn-finished content.reply up to SESSION_EVENT_REPLY_MAX
// characters; JSON.stringify escapes control characters as six-byte unicode
// escapes, so six bytes per code unit is the serialization worst case, plus
// the JSON envelope. (Three bytes per code unit covered UTF-8 text only; a
// control-char-heavy reply could exceed the limit and be refused.)
const MAX_BODY = SESSION_EVENT_REPLY_MAX * 6 + 64 * 1024;

const readBody = (req: http.IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    // One decode over the joined bytes: a character split across two chunks
    // would turn into U+FFFD if each chunk were decoded on its own.
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

const parseJsonBody = (raw: string): Record<string, unknown> => {
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
};

const TELEGRAM_HOST = 'api.telegram.org';
/**
 * Test-only seam. Without TG_NOTIFIER_TEST_ENDPOINT=1 the endpoint stays
 * hardcoded and no environment value is read, so a stray variable cannot
 * redirect notifications.
 */
const TELEGRAM_ENDPOINT = process.env.TG_NOTIFIER_TEST_ENDPOINT === '1'
  ? { host: process.env.TG_NOTIFIER_TEST_HOST || TELEGRAM_HOST, port: Number(process.env.TG_NOTIFIER_TEST_PORT) || 443 }
  : { host: TELEGRAM_HOST, port: 443 };

/**
 * Node's fetch ignores system proxies, and OpenChamber does not pass its own
 * proxy to extension services, so the tunnel is built by hand here.
 * Verified shape: an https.Agent whose createConnection returns a tls.connect
 * socket over a CONNECT tunnel.
 */
/**
 * First *non-empty* proxy environment variable, in priority order. `??` would
 * select a defined-but-empty value and silently disable the working fallback,
 * so empty (or whitespace-only) entries are skipped and only an all-empty
 * environment falls back to a direct connection.
 */
const envProxy = (): string => {
  for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) {
    const value = (process.env[name] ?? '').trim();
    if (value) return value;
  }
  return '';
};

const normalizeProxy = (raw: string): URL => {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  return new URL(withScheme);
};

const connectThroughProxy = (proxyRaw: string, timeoutMs = 10000): Promise<net.Socket> =>
  new Promise((resolve, reject) => {
    if (timeoutMs <= 0) {
      reject(new Error('the proxy connection budget is exhausted'));
      return;
    }
    let proxy: URL;
    try {
      proxy = normalizeProxy(proxyRaw);
    } catch {
      reject(new Error(`cannot parse the proxy URL: ${proxyRaw}`));
      return;
    }
    if (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') {
      reject(new Error('only http/https proxies are supported (e.g. http://127.0.0.1:7890)'));
      return;
    }
    const hasCredentials = proxy.username !== '' || proxy.password !== '';
    if (refusesCredentialsOverPlaintext(proxy.protocol, proxy.hostname, hasCredentials)) {
      reject(new Error('refusing to send proxy credentials over plaintext HTTP to a non-loopback host; use https:// or a local proxy'));
      return;
    }
    // Decode and validate credentials before creating the CONNECT request:
    // malformed percent-encoding would otherwise throw after the request
    // exists, leaving it unsettled with no error handler to consume events.
    let authorization: string | undefined;
    if (hasCredentials) {
      let user: string;
      let pass: string;
      try {
        user = decodeURIComponent(proxy.username);
        pass = decodeURIComponent(proxy.password);
      } catch {
        reject(new Error('proxy credentials contain invalid percent-encoding'));
        return;
      }
      authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
    }
    const viaTls = proxy.protocol === 'https:';
    const requestModule = viaTls ? https : http;
    const budget = Math.max(1, Math.min(10000, timeoutMs));
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };
    const req = requestModule.request({
      host: proxy.hostname.replace(/^\[|\]$/g, ''),
      port: Number(proxy.port) || (viaTls ? 443 : 80),
      method: 'CONNECT',
      path: `${TELEGRAM_HOST}:443`,
      headers: { host: `${TELEGRAM_HOST}:443` },
      agent: false,
      timeout: budget,
    });
    if (authorization) {
      req.setHeader('proxy-authorization', authorization);
    }
    timer = setTimeout(() => {
      req.destroy();
      finish(() => reject(new Error('connecting to the proxy timed out')));
    }, budget);
    req.once('connect', (res, socket) => {
      if (res.statusCode === 200) {
        clearTimeout(timer);
        if (settled) {
          socket.destroy();
          return;
        }
        settled = true;
        req.setTimeout(0);
        resolve(socket as net.Socket);
        return;
      }
      socket.destroy();
      finish(() => reject(new Error(`the proxy refused CONNECT (HTTP ${res.statusCode})`)));
    });
    req.once('timeout', () => {
      if (settled) return;
      req.destroy();
      finish(() => reject(new Error('connecting to the proxy timed out')));
    });
    req.once('error', (error) => finish(() => reject(new Error(`could not reach the proxy: ${error.message}`))));
    req.end();
  });

class TelegramDeliveryUncertain extends Error {}

const telegramRequest = async (
  proxyRaw: string,
  pathname: string,
  payload: string,
  timeoutMs = 15000,
): Promise<{ status: number; body: Record<string, unknown> }> => {
  const proxy = proxyRaw.trim() || envProxy();
  return new Promise((resolve, reject) => {
    const budget = Math.max(1, timeoutMs);
    const deadline = Date.now() + budget;
    let timer: NodeJS.Timeout | undefined;
    const clearTimer = (): void => {
      if (!timer) return;
      clearTimeout(timer);
      timer = undefined;
    };
    let agent: https.Agent | undefined;
    if (proxy) {
      // A fresh agent per call: a tunnel socket is not reusable.
      agent = new https.Agent({ keepAlive: false });
      agent.createConnection = (_options, callback) => {
        // The tunnel is built asynchronously, so nothing is returned here; the
        // callback is what hands the socket (or the error) to the request.
        if (!callback) return undefined;
        connectThroughProxy(proxy, deadline - Date.now()).then(
          (socket) => callback(null, tls.connect({ socket, servername: TELEGRAM_HOST })),
          // Node calls back with no stream on failure; the typings omit that.
          (error: Error) => callback(error, undefined as unknown as tls.TLSSocket),
        );
        return undefined;
      };
    }
    const req = https.request(
      {
        host: TELEGRAM_ENDPOINT.host,
        port: TELEGRAM_ENDPOINT.port,
        path: pathname,
        method: 'POST',
        agent,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const decoder = new StringDecoder('utf8');
        let data = '';
        let settled = false;
        const fail = (error: Error): void => {
          if (settled) return;
          settled = true;
          clearTimer();
          agent?.destroy();
          // The POST may already have reached Telegram: never retry this.
          reject(new TelegramDeliveryUncertain(error.message));
        };
        res.on('data', (chunk: Buffer) => { data += decoder.write(chunk); });
        res.on('end', () => {
          data += decoder.end();
          settled = true;
          clearTimer();
          let body: Record<string, unknown> = {};
          try { body = JSON.parse(data) as Record<string, unknown>; } catch { /* keep empty */ }
          resolve({ status: res.statusCode ?? 0, body });
        });
        // A truncation after the headers surfaces on the response stream, not
        // on the request; without these the promise could never settle.
        res.on('aborted', () => fail(new Error('the Telegram response was aborted')));
        res.on('error', (error: Error) => fail(error));
        res.on('close', () => fail(new Error('the Telegram connection closed early')));
      },
    );
    // Covers the whole attempt, including the proxy CONNECT handshake (where
    // req.setTimeout alone has no socket yet).
    timer = setTimeout(() => req.destroy(new Error('the Telegram request timed out')), budget);
    // 'finish' fires once the POST was handed to the socket. A socket error
    // after that point does not prove Telegram never got the message, so it
    // must not be retried (probed: ECONNRESET and request timeouts land after
    // 'finish'; connection-refused lands before it).
    let requestSent = false;
    req.on('finish', () => { requestSent = true; });
    req.on('error', (error) => {
      clearTimer();
      agent?.destroy();
      reject(requestSent ? new TelegramDeliveryUncertain(error.message) : error);
    });
    req.end(payload);
  });
};

/**
 * The locale OpenChamber is currently using. Each request captures its own
 * validated header so a slow request cannot pick up a later request's locale;
 * the shared value is only a fallback for requests without a header.
 */
let observedHostLocale = '';
// Bumped by every request header observation. A readLocale query must not
// write the shared fallback if a header landed while the query was in flight.
let localeHeaderObservation = 0;
// Read queries take a start sequence; only a query started after the one that
// last wrote the shared fallback may replace it, so an older query resolving
// late cannot overwrite a newer query's result.
let localeQuerySequence = 0;
let appliedLocaleQuery = 0;

const requestHostLocale = (req: http.IncomingMessage): string => {
  const header = req.headers[OPENCHAMBER_LOCALE_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value === 'string' && isOpenChamberLocale(value)) {
    observedHostLocale = value; // shared fallback for header-less requests
    localeHeaderObservation += 1;
    return value;               // this request keeps its own value
  }
  return '';
};

const hostLocale = async (requested: string, budgetMs = 1500): Promise<string> => {
  if (requested) return requested;
  if (observedHostLocale) return observedHostLocale;
  try {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(''), budgetMs);
      timer.unref?.();
    });
    const headerAtQuery = localeHeaderObservation;
    const queryAtStart = ++localeQuerySequence;
    const locale = await Promise.race([
      openchamber.readLocale?.() ?? Promise.resolve(''),
      timeout,
    ]);
    if (timer) clearTimeout(timer);
    if (typeof locale === 'string' && locale) {
      // A header seen while this read was in flight is newer than the read:
      // keep it in the shared fallback, and still answer with this read's
      // own result for the request that issued the query. A query started
      // after the last applied query replaces it; an older query resolving
      // late cannot overwrite a newer query's result.
      if (localeHeaderObservation === headerAtQuery && queryAtStart > appliedLocaleQuery) {
        observedHostLocale = locale;
        appliedLocaleQuery = queryAtStart;
      }
      return locale;
    }
  } catch {
    // Host unreachable: fall through to the startup snapshot.
  }
  return process.env.OPENCHAMBER_LOCALE ?? '';
};

/** Explicit setting wins; otherwise follow OpenChamber's own language. */
const messageLocaleFor = async (config: Config, requested = ''): Promise<Locale> =>
  resolveLocale(config.messageLocale || (await hostLocale(requested)));

const sendTelegram = async (
  text: string,
  locale: Locale,
  configSnapshot?: Config,
  timeoutMs = 15000,
): Promise<GuestSessionEventResult> => {
  const strings = stringsFor(locale);
  if (DEBUG) console.error(`[telegram-notifier] outgoing (${locale}):\n${text}\n---`);

  const config = configSnapshot ?? readConfig();
  if (!config.botToken || !config.chatId) {
    // The event snapshot can be stale (a save may have landed while this
    // request was pending): publish the status from the current disk config,
    // but keep answering with the snapshot the event was delivered on.
    // Configuration-status callbacks are fire-and-forget: publishing the card
    // must never hold up the event response inside the host's delivery window.
    publishNeedsConfigFromDisk(locale);
    return { ok: false, error: strings.notConfigured };
  }
  const usingProxy = Boolean(config.proxy.trim() || envProxy());

  // Retry only failures known to happen before the POST was sent. A response
  // that dies after the headers leaves delivery uncertain — sending again
  // could notify the user twice. The timeout is a total budget across retries.
  let answer: { status: number; body: Record<string, unknown> } | undefined;
  let lastError: Error | undefined;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError = lastError ?? new Error('the delivery budget is exhausted');
      break;
    }
    try {
      answer = await telegramRequest(
        config.proxy,
        `/bot${config.botToken}/sendMessage`,
        JSON.stringify({ chat_id: config.chatId, text }),
        remaining,
      );
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (lastError instanceof TelegramDeliveryUncertain) break; // no retry
    }
  }

  if (!answer) {
    if (lastError instanceof TelegramDeliveryUncertain) {
      return { ok: false, error: strings.deliveryUncertain };
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    const hint = usingProxy ? '' : ` ${strings.directHint}`;
    // fmt inserts the values through a callback: String.replace would let a
    // '$'-pattern inside the error message rewrite the placeholder itself.
    return { ok: false, error: `${fmt(strings.callFailed, { error: message })}${hint}` };
  }
  const parsed = answer.body as { ok?: boolean; description?: string };
  if (answer.status < 200 || answer.status >= 300 || parsed.ok !== true) {
    const reason = parsed.description ?? `HTTP ${answer.status}`;
    return { ok: false, error: fmt(strings.refused, { reason }) };
  }
  return { ok: true };
};

const server = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${serviceToken}`) {
    json(res, 401, { error: 'unauthorized' });
    return;
  }
  const requestedLocale = requestHostLocale(req);

  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const method = req.method ?? 'GET';

  if (url.pathname === '/health' && method === 'GET') {
    json(res, 200, { ok: true });
    return;
  }

  if (url.pathname === '/config' && method === 'GET') {
    json(res, 200, configView(readConfig()));
    return;
  }

  if (url.pathname === '/config' && method === 'PUT') {
    void readBody(req)
      .then(async (raw) => {
        const body = parseJsonBody(raw);
        const current = readConfig();
        const next: Config = {
          // An empty token means "keep the stored one", so editing only the
          // other fields cannot silently wipe the credential.
          botToken: typeof body.botToken === 'string' && body.botToken.trim() ? body.botToken.trim() : current.botToken,
          chatId: typeof body.chatId === 'string' ? body.chatId.trim() : current.chatId,
          proxy: typeof body.proxy === 'string' ? body.proxy.trim() : current.proxy,
          messageLocale: typeof body.messageLocale === 'string' ? body.messageLocale.trim() : current.messageLocale,
          uiLocale: typeof body.uiLocale === 'string' ? body.uiLocale.trim() : current.uiLocale,
          tplFinished: typeof body.tplFinished === 'string' ? body.tplFinished : current.tplFinished,
          tplFailed: typeof body.tplFailed === 'string' ? body.tplFailed : current.tplFailed,
          tplPermission: typeof body.tplPermission === 'string' ? body.tplPermission : current.tplPermission,
          tplQuestion: typeof body.tplQuestion === 'string' ? body.tplQuestion : current.tplQuestion,
          judgeEnabled: typeof body.judgeEnabled === 'boolean' ? body.judgeEnabled : current.judgeEnabled,
          judgeFormat: typeof body.judgeFormat === 'string' ? body.judgeFormat.trim() : current.judgeFormat,
          judgeUrl: typeof body.judgeUrl === 'string' ? body.judgeUrl.trim() : current.judgeUrl,
          judgeKey: typeof body.judgeKey === 'string' && body.judgeKey.trim() ? body.judgeKey.trim() : current.judgeKey,
          judgeModel: typeof body.judgeModel === 'string' ? body.judgeModel.trim() : current.judgeModel,
        };
        const templateProblem = validateTemplates({
          finished: next.tplFinished,
          failed: next.tplFailed,
          permission: next.tplPermission,
          question: next.tplQuestion,
        });
        if (templateProblem) {
          json(res, 400, { ok: false, error: templateProblem });
          return;
        }
        if (next.judgeFormat && next.judgeFormat !== 'systemone' && next.judgeFormat !== 'decisions') {
          json(res, 400, { ok: false, error: 'judgeFormat must be systemone or decisions' });
          return;
        }
        if (next.judgeUrl) {
          let parsedJudgeUrl: URL;
          try {
            const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(next.judgeUrl) ? next.judgeUrl : `http://${next.judgeUrl}`;
            parsedJudgeUrl = new URL(withScheme);
          } catch {
            json(res, 400, { ok: false, error: 'judgeUrl is not a valid URL' });
            return;
          }
          if (parsedJudgeUrl.protocol !== 'http:' && parsedJudgeUrl.protocol !== 'https:') {
            json(res, 400, { ok: false, error: 'judgeUrl must be an http or https URL' });
            return;
          }
          if (
            next.judgeEnabled &&
            next.judgeKey &&
            refusesCredentialsOverPlaintext(parsedJudgeUrl.protocol, parsedJudgeUrl.hostname, true)
          ) {
            json(res, 400, { ok: false, error: 'judgeUrl must use https when a judge key is sent to a non-loopback host' });
            return;
          }
          // Persist exactly the URL classification will use, so a scheme-less
          // input cannot pass validation and then fail inside postJson.
          next.judgeUrl = parsedJudgeUrl.toString();
        }
        if (next.judgeEnabled) {
          const selected = chooseEndpoint(readClientJudgeEndpoint(), {
            format: next.judgeFormat,
            url: next.judgeUrl,
            key: next.judgeKey,
            model: next.judgeModel,
          });
          const source = selected === 'disabled' ? 'off' : selected === null ? 'none' : selected.source;
          if (source !== 'client' && source !== 'off') {
            const formatOk = next.judgeFormat === '' || next.judgeFormat === 'systemone' || next.judgeFormat === 'decisions';
            if (!formatOk || !next.judgeUrl || !next.judgeKey || !next.judgeModel) {
              json(res, 400, { ok: false, error: 'judge config is incomplete: format, url, key and model are required' });
              return;
            }
          }
        }
        writeConfig(next);
        // The locale lookup is async: a newer save can land while it is
        // pending. Re-read the config on disk so the published status and
        // broadcast describe the latest state, never this stale snapshot.
        const locale = await messageLocaleFor(next);
        const latest = readConfig();
        const warningLocale = latest.messageLocale ? resolveLocale(latest.messageLocale) : locale;
        publishNeedsConfigFromDisk(warningLocale);
        void broadcastConfig(latest);
        json(res, 200, configView(next));
      })
      .catch((error) => json(res, 400, { ok: false, error: error instanceof Error ? error.message : 'bad request' }));
    return;
  }

  if (url.pathname === '/test' && method === 'POST') {
    void readBody(req)
      .then(async (raw) => {
        const locale = await messageLocaleFor(readConfig(), requestedLocale);
        let text = stringsFor(locale).testMessage;
        try {
          const body = parseJsonBody(raw);
          if (typeof body.text === 'string' && body.text.trim()) text = body.text;
        } catch {
          // Keep the default text.
        }
        json(res, 200, await sendTelegram(truncate(text), locale));
      })
      .catch(() => json(res, 400, { ok: false, error: 'could not read the request' }));
    return;
  }

  if (url.pathname === SESSION_EVENTS_PATH && method === 'POST') {
    const requestStartedAt = Date.now();
    void readBody(req)
      .then(async (body) => {
        const request = readSessionEventRequest(body);
        if (!request) {
          json(res, 400, { ok: false, error: 'not a session event this service understands' });
          return;
        }
        // Sub-agent sessions report internal status: their turn outcomes are
        // folded into the main session's own turn, so pushing them would
        // double-report every delegated task. Blocking asks (permission /
        // question) still notify because the main turn waits on the user.
        if (
          request.event.session.parentId &&
          (request.event.type === 'turn-finished' || request.event.type === 'turn-failed')
        ) {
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
            question: config.tplQuestion,
          };
          const text = formatMessage(request, locale, templates);
          if (!text) {
            // Not a pushed event type (or no transcript): answer ok so the
            // host does not treat this as a failure and start dropping events.
            json(res, 200, { ok: true });
            return;
          }
          let outText = text;
          if (
            config.judgeEnabled &&
            request.event.type === 'turn-finished' &&
            request.content?.type === 'turn-finished'
          ) {
            const replyTail = tail(request.content.reply);
            if (replyTail) {
              const endpoint = chooseEndpoint(readClientJudgeEndpoint(), {
                format: config.judgeFormat,
                url: config.judgeUrl,
                key: config.judgeKey,
                model: config.judgeModel,
              });
              if (endpoint && endpoint !== 'disabled') {
                // Bound classification by the remaining event budget so the
                // Telegram send always keeps its reserve; skip it entirely
                // when too little time remains and send the finished text.
                const classifyBudgetMs = Math.min(
                  JUDGE_TIMEOUT_MS,
                  SESSION_SEND_BUDGET_MS - (Date.now() - requestStartedAt) - JUDGE_SEND_RESERVE_MS,
                );
                if (classifyBudgetMs > 0) {
                  try {
                    const choice = await classify({
                      endpoint,
                      reply: replyTail,
                      title: request.content.sessionTitle ?? '',
                      timeoutMs: classifyBudgetMs,
                    });
                    if (choice === 'relay') {
                      const relayText = formatMessage(request, locale, templates, {
                        kind: 'relay',
                        reply: replyTail,
                      });
                      if (relayText === null) {
                        // Unreachable in practice (the content guard above
                        // already passed); a null render must never degrade a
                        // relay into the finished label, so drop it as before.
                        json(res, 200, { ok: true });
                        return;
                      }
                      outText = relayText;
                    }
                    if (choice === 'question') {
                      outText = formatMessage(request, locale, templates, {
                        kind: 'question',
                        reply: replyTail,
                      }) ?? text;
                    }
                  } catch {
                    // Judge failed or timed out: fall back to the finished text.
                  }
                }
              }
            }
          }
          // Every session event must stay inside the host's 10s delivery
          // window, judge or not; the judge budget is just the time already
          // spent before the send starts.
          const sendTimeout = Math.max(0, SESSION_SEND_BUDGET_MS - (Date.now() - requestStartedAt));
          json(res, 200, await sendTelegram(outText, locale, config, sendTimeout));
        } catch (error) {
          json(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      })
      .catch(() => json(res, 500, { ok: false, error: 'could not read the request' }));
    return;
  }

  json(res, 404, { error: 'not-found' });
});

server.listen(port, '127.0.0.1');

const initial = readConfig();
void messageLocaleFor(initial).then(async (locale) => {
  // Re-read after the async locale lookup: a save may have completed while
  // it was pending, and publishing status from the stale initial config
  // would mark a configured extension as unconfigured.
  publishNeedsConfigFromDisk(locale);
});