/**
 * Message-kind judge (Jev): classify a turn-finished reply into
 * relay / complete / question by calling the configured decision endpoint.
 *
 * Reads the client's own classifier config when present, otherwise falls back
 * to the panel fields. Any failure is the caller's cue to fall back to the
 * normal finished notification; nothing here ever blocks delivery.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

export const JUDGE_TIMEOUT_MS = 5000;
export const JUDGE_TAIL_MAX = 2000;
/** A classification answer is a small JSON object; cap the buffered response. */
const JUDGE_RESPONSE_MAX_BYTES = 64 * 1024;

/** Loopback hosts may carry credentials over plaintext HTTP; remote ones may not. */
export const isLoopbackHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
};

/**
 * Credentials may travel only over TLS, or over plaintext HTTP to a loopback
 * host. One predicate so the judge Bearer send, the proxy CONNECT send, and the
 * PUT save-time check can never drift apart again.
 *
 * Caller obligations:
 * - Pass `hasCredentials` reflecting the real credential shape (e.g. the proxy
 *   uses `username !== '' || password !== ''`, so an empty-username-but-set
 *   password still counts; judge uses `Boolean(key)`).
 * - `protocol` may be any URL scheme. The predicate refuses any non-https
 *   scheme when credentials are present; the proxy and PUT callers additionally
 *   pre-narrow to http/https before reaching this point, judge does not.
 */
export const refusesCredentialsOverPlaintext = (
  protocol: string,
  hostname: string,
  hasCredentials: boolean,
): boolean => hasCredentials && protocol !== 'https:' && !isLoopbackHost(hostname);

export type JudgeChoice = 'relay' | 'complete' | 'question';
export type JudgeFormat = 'systemone' | 'decisions';

export type JudgeEndpoint = {
  url: string;
  model: string;
  key?: string;
  format?: JudgeFormat;
};

export type PanelJudgeConfig = {
  format: string;
  url: string;
  key: string;
  model: string;
};

export type ClientJudgeEndpoint = 'disabled' | JudgeEndpoint | null;

export type ChosenEndpoint =
  | 'disabled'
  | ({ source: 'client' | 'panel' } & JudgeEndpoint);

export type ClassifyOptions = {
  endpoint: JudgeEndpoint;
  reply: string;
  title: string;
  timeoutMs?: number;
};

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * Tail of a reply, keeping newlines, with no orphaned surrogate at either edge
 * (a cut can split a surrogate pair; truncated host input can end on a lone
 * high half).
 */
export const tail = (text: string | undefined, max = JUDGE_TAIL_MAX): string => {
  if (!text || max <= 0) return '';
  if (text.length <= max) {
    let end = text.length;
    if (end > 0 && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
    return text.slice(0, end);
  }
  let start = text.length - max;
  const end = text.length;
  if (start < end && isLowSurrogate(text.charCodeAt(start))) start += 1;
  let stop = end;
  if (stop > start && isHighSurrogate(text.charCodeAt(stop - 1))) stop -= 1;
  return text.slice(start, stop);
};

const readJson = (filePath: string): { ok: true; value: unknown } | { ok: false; missing: boolean } => {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return { ok: false, missing: code === 'ENOENT' };
  }
};

/**
 * Read the client's own classifier configuration. `source: "off"` is an
 * explicit opt-out and returns the `disabled` sentinel (never falls back to
 * the panel). Anything missing or malformed returns null.
 */
export const readClientJudgeEndpoint = (): ClientJudgeEndpoint => {
  const configDir = path.join(os.homedir(), '.config', 'openchamber');
  const classification = readJson(path.join(configDir, 'classification.json'));
  if (classification.ok) {
    const value = classification.value as Record<string, unknown> | null;
    if (value && typeof value === 'object' && value.source === 'off') return 'disabled';
  } else if (!classification.missing) {
    return null;
  }

  const endpointFile = readJson(path.join(configDir, 'classifier-endpoint.json'));
  if (!endpointFile.ok) return null;
  const parsed = endpointFile.value as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
  const endpoint = parsed.endpoint as Record<string, unknown> | null;
  if (!endpoint || typeof endpoint !== 'object') return null;
  const url = typeof endpoint.url === 'string' ? endpoint.url.trim() : '';
  const model = typeof endpoint.model === 'string' ? endpoint.model.trim() : '';
  if (!url || !model) return null;
  const rawFormat = endpoint.format;
  let format: JudgeFormat | undefined;
  if (rawFormat !== undefined) {
    if (rawFormat !== 'systemone' && rawFormat !== 'decisions') return null;
    format = rawFormat;
  }
  const key = typeof endpoint.key === 'string' ? endpoint.key : undefined;
  return {
    url,
    model,
    ...(key ? { key } : {}),
    ...(format ? { format } : {}),
  };
};

/**
 * Pick the endpoint. A complete panel configuration wins over the client
 * config; the client config is the fallback (and the prefill source for the
 * panel fields). `disabled` is an explicit opt-out and never falls back.
 */
export const chooseEndpoint = (
  client: ClientJudgeEndpoint,
  panel: PanelJudgeConfig,
): ChosenEndpoint | null => {
  if (client === 'disabled') return 'disabled';
  const format = panel.format === '' ? 'systemone' : panel.format;
  const url = panel.url.trim();
  const key = panel.key.trim();
  const model = panel.model.trim();
  if ((format === 'systemone' || format === 'decisions') && url && key && model) {
    return { source: 'panel', url, model, key, format };
  }
  if (client && typeof client === 'object') {
    return { source: 'client', ...client };
  }
  return null;
};

// The prompt is bilingual (English + Chinese): the agent may reply in either
// language. The decisive rule is what the reply needs from the user, not the
// language or whether the last line happens to be phrased as a question.
const INSTRUCTIONS = [
  'Classify the agent reply by what it needs from the user (reply may be in English or Chinese).',
  'relay: the agent is relaying status about work another agent (such as a sub-agent) is doing, or says it will report back once background work finishes — the user does not need to reply now.',
  'complete: the agent finished the task. A completed report still counts as complete even if it ends with an optional suggestion, a next-step offer, or a closing "want me to also do X?" — if the user could stop here with the task done, choose complete, not question.',
  'question: choose only when the reply mainly asks the user something and the agent cannot proceed without that answer; a follow-up offer appended to finished work is not a blocking question.',
  '',
  '按回复需要用户做什么来分类（回复可能是中文或英文）。',
  'relay：转述其他 agent（如子 agent）正在做的工作状态，或表示后台任务完成后再汇报，用户现在无需回复。',
  'complete：任务已完成。即便末尾附带可选建议、后续可做的提议或「要不要我顺便做 X？」，只要用户到此即可视为任务完成，就判 complete，而非 question。',
  'question：仅当回复主要在向用户提问、且必须拿到回答才能继续时才判 question；已完成工作后追加的下一步提议不算阻塞性问题。',
].join('\n');
const CRITERIA: Record<JudgeChoice, string> = {
  relay: "The agent is forwarding status about another agent's work, or is waiting for a background/sub-agent task to finish before reporting; no reply is needed now. / 转述其他 agent 的工作状态或等待后台/子任务完成，用户现在无需回复。",
  complete: 'The task is finished. A completed report that ends with an optional suggestion, next-step offer, or offhand "shall I also do X?" is still complete — the user can stop here. / 任务已完成；末尾附带可选建议或「要不要顺便做 X？」仍属完成，用户可就此结束。',
  question: 'The agent is asking the user a question and genuinely needs the answer to proceed; the user should reply. / 正在向用户提问且必须得到回答才能继续，用户需要回复；已完成任务后的后续提议不属此类。',
};

const isChoice = (value: unknown): value is JudgeChoice =>
  value === 'relay' || value === 'complete' || value === 'question';

const postJson = (
  url: string,
  payload: unknown,
  key: string | undefined,
  timeoutMs: number,
): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      reject(new Error(`cannot parse the judge URL: ${url}`));
      return;
    }
    if (refusesCredentialsOverPlaintext(parsedUrl.protocol, parsedUrl.hostname, Boolean(key))) {
      reject(new Error('refusing to send the judge API key over plaintext HTTP to a non-loopback host; use an https:// URL'));
      return;
    }
    const viaTls = parsedUrl.protocol === 'https:';
    const requestModule = viaTls ? https : http;
    const body = JSON.stringify(payload);
    const headers: Record<string, string | number> = {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    };
    if (key) headers.authorization = `Bearer ${key}`;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };
    const req = requestModule.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname.replace(/^\[|\]$/g, ''),
        port: parsedUrl.port || (viaTls ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers,
      },
      (res) => {
        let raw = '';
        let receivedBytes = 0;
        res.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > JUDGE_RESPONSE_MAX_BYTES) {
            finish(() => reject(new Error('judge response is too large')));
            req.destroy();
            return;
          }
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            finish(() => reject(new Error(`judge answered HTTP ${status}`)));
            return;
          }
          try {
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            finish(() => resolve(parsed));
          } catch {
            finish(() => reject(new Error('judge returned invalid JSON')));
          }
        });
        res.on('aborted', () => finish(() => reject(new Error('judge response was aborted'))));
        res.on('error', (error: Error) => finish(() => reject(error)));
      },
    );
    timer = setTimeout(() => {
      req.destroy(new Error('judge request timed out'));
      finish(() => reject(new Error('judge request timed out')));
    }, timeoutMs);
    req.on('error', (error: Error) => finish(() => reject(error)));
    req.end(body);
  });

/**
 * Ask the judge for one choice. Throws on any transport or shape problem; the
 * caller turns a throw into the built-in finished notification.
 */
export const classify = async (options: ClassifyOptions): Promise<JudgeChoice> => {
  const { endpoint } = options;
  const format: JudgeFormat = endpoint.format ?? 'systemone';
  const reply = tail(options.reply);
  const title = options.title;
  const timeoutMs = options.timeoutMs ?? JUDGE_TIMEOUT_MS;

  let payload: unknown;
  if (format === 'decisions') {
    const content: Array<{ type: string; text: string }> = [{ type: 'input_text', text: reply }];
    if (title) content.push({ type: 'input_text', text: title });
    payload = {
      model: endpoint.model,
      input: [
        {
          role: 'user',
          content,
        },
      ],
      questions: [
        {
          name: 'message_kind',
          type: 'choice',
          instructions: INSTRUCTIONS,
          choices: [
            { value: 'relay', description: CRITERIA.relay },
            { value: 'complete', description: CRITERIA.complete },
            { value: 'question', description: CRITERIA.question },
          ],
        },
      ],
    };
  } else {
    payload = {
      model: endpoint.model,
      state: { reply, ...(title ? { title } : {}) },
      questions: {
        message_kind: {
          type: 'choice',
          instructions: INSTRUCTIONS,
          criteria: {
            relay: CRITERIA.relay,
            complete: CRITERIA.complete,
            question: CRITERIA.question,
          },
        },
      },
    };
  }

  const response = await postJson(endpoint.url, payload, endpoint.key, timeoutMs);
  let choice: unknown;
  if (format === 'decisions') {
    const answers = response.answers;
    if (!Array.isArray(answers)) throw new Error('judge response has no answers array');
    const entry = answers.find(
      (item) => item && typeof item === 'object' && (item as Record<string, unknown>).name === 'message_kind',
    ) as Record<string, unknown> | undefined;
    choice = entry?.choice;
  } else {
    const answers = response.answers;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      throw new Error('judge response has no answers object');
    }
    const entry = (answers as Record<string, unknown>).message_kind as Record<string, unknown> | undefined;
    choice = entry && typeof entry === 'object' ? entry.choice : undefined;
  }
  if (!isChoice(choice)) throw new Error(`judge returned an invalid choice: ${String(choice)}`);
  return choice;
};
