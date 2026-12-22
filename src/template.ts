/**
 * Custom message templates: syntax, validation, rendering and prefill.
 *
 * The template language is deliberately tiny: <placeholder:key> segments are
 * replaced by the localized label (the hint text inside is for the reader
 * only), {name} slots take event data, and everything else is sent verbatim.
 * Platform-neutral: no Node imports, usable from the service, the panel and
 * the test suite alike.
 */
import type { Strings } from './i18n.js';

export const EVENT_KINDS = ['finished', 'failed', 'permission', 'question'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const TEMPLATE_MAX = 8192;
export const REPLY_MAX = 1024;

/** The one label key each event may reference. */
export const PLACEHOLDER_KEY: Record<EventKind, 'evFinished' | 'evFailed' | 'evPermission' | 'evQuestion'> = {
  finished: 'evFinished',
  failed: 'evFailed',
  permission: 'evPermission',
  question: 'evQuestion',
};

/** Data variables each event may reference. */
export const TEMPLATE_VARIABLES: Record<EventKind, readonly string[]> = {
  finished: ['repo', 'worktree', 'branch', 'location', 'title', 'reply'],
  failed: ['repo', 'worktree', 'branch', 'location', 'title', 'reason'],
  permission: ['repo', 'worktree', 'branch', 'location', 'title', 'action', 'resources'],
  question: ['repo', 'worktree', 'branch', 'location', 'title', 'ask', 'reply'],
};

/** Display order of the variable table in the panel. */
export const ALL_VARIABLES = ['repo', 'worktree', 'branch', 'location', 'title', 'reply', 'reason', 'action', 'resources', 'ask'] as const;

/** The event type strings map onto template kinds. */
export const EVENT_OF_TYPE: Record<string, EventKind | undefined> = {
  'turn-finished': 'finished',
  'turn-failed': 'failed',
  'permission-asked': 'permission',
  'question-asked': 'question',
};

export type TemplateValues = Readonly<Record<string, string>>;
type Labels = Pick<Strings, 'evFinished' | 'evFailed' | 'evPermission' | 'evQuestion'>;

// Order matters: the opening tag wins over the catch-all (every other
// "<placeholder…" fragment is a malformed tag), a complete {name} wins over
// an unclosed "{name", which wins over a bare "{". The "i" flag makes the
// tag names case-insensitive (HTML-style tolerance); the captured key stays
// case-sensitive and validateTemplate compares it exactly.
const TOKEN = /<placeholder:([A-Za-z]+)>|<placeholder[^>]*>?|<\/placeholder>|\{([A-Za-z]+)\}|\{[A-Za-z]+|\{/gi;

/** First problem with one template, or null when it is valid. */
export const validateTemplate = (kind: EventKind, template: string): string | null => {
  if (template.length > TEMPLATE_MAX) return `template exceeds ${TEMPLATE_MAX} characters`;
  const allowed = new Set(TEMPLATE_VARIABLES[kind]);
  const key = PLACEHOLDER_KEY[kind];
  let open: string | null = null;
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
    } else if (text.toLowerCase() === '</placeholder>') {
      if (open === null) return 'stray </placeholder> without an opening tag';
      open = null;
    } else if (open === null && variable) {
      if (!allowed.has(variable)) {
        return `unknown variable {${variable}} for this event (allowed: ${TEMPLATE_VARIABLES[kind].join(', ')})`;
      }
    } else if (open === null && text.toLowerCase().startsWith('<placeholder')) {
      // Catch-all: any other "<placeholder…" fragment — a
      // digit-suffixed key, a missing ">", a non-tag word — is a malformed
      // tag, never literal text. Case-insensitive: the TOKEN "i" flag also
      // matches uppercase spellings.
      return `malformed <placeholder> tag (${text}) — an opening tag must be exactly <placeholder:${key}>`;
    } else if (open === null && text.startsWith('{') && text !== '{') {
      return `unclosed ${text} — a variable must close with }`;
    }
    // A bare '{' not followed by a letter is literal text such as "{100%}".
  }
  if (open !== null) return 'unclosed <placeholder> tag';
  return null;
};

/** First problem across all four templates (empty strings mean "use default"). */
export const validateTemplates = (templates: Record<EventKind, string>): string | null => {
  for (const kind of EVENT_KINDS) {
    const template = templates[kind];
    if (!template) continue;
    const problem = validateTemplate(kind, template);
    if (problem) return `${kind}: ${problem}`;
  }
  return null;
};

/**
 * Render one template. Only call after validateTemplate passed; a malformed
 * input (hand-edited config) degrades to literal text rather than throwing —
 * the caller (format.ts) re-validates and falls back to the built-in layout.
 */
export const renderTemplate = (
  kind: EventKind,
  template: string,
  values: TemplateValues,
  labels: Labels,
): string => {
  const key = PLACEHOLDER_KEY[kind];
  // Collapse each complete placeholder segment (opening tag + hint text +
  // closing tag) to the localized label: the hint text is for the reader
  // only. The tag name is case-insensitive; the key was validated exactly.
  const segment = new RegExp(`<placeholder:${key}>[\\s\\S]*?<\\/placeholder>`, 'gi');
  const replaced = template.replace(segment, labels[key]);
  return replaced.replace(TOKEN, (text: string, placeholderKey?: string, variable?: string) => {
    if (placeholderKey) return labels[key];
    if (text.toLowerCase() === '</placeholder>') return '';
    if (variable) return values[variable] ?? '';
    return text; // bare "{", literal text, and the (unreachable) catch-all
  });
};

/** The prefill offered when the user switches to Custom mode. */
export const defaultTemplate = (kind: EventKind, label: string): string => {
  const head = `<placeholder:${PLACEHOLDER_KEY[kind]}>${label}</placeholder>\n{location}\n📄 {title}`;
  if (kind === 'failed') return `${head}\n⚠️ {reason}`;
  if (kind === 'permission') return `${head}\n{action} ({resources})`;
  if (kind === 'question') return `${head}\n{ask}`;
  return head;
};
