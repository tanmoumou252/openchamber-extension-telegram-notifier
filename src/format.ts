import fs from 'node:fs';
import path from 'node:path';

import type {
  GuestSessionEventContent,
  GuestSessionEventRequest,
} from '@openchamber/sdk';

import { stringsFor, type Locale, type Strings } from './i18n.js';
import { EVENT_OF_TYPE, REPLY_MAX, renderTemplate, validateTemplate, type EventKind } from './template.js';

export const TELEGRAM_TEXT_MAX = 4096; // Telegram's per-message limit
export const DETAIL_MAX = 160; // cap for the one line of detail some events carry

/** Clip to `max` chars plus an ellipsis without splitting a UTF-16 surrogate pair. */
const clipAt = (text: string, max: number): string => {
  if (text.length <= max) return text;
  let end = max - 1;
  // If the boundary lands on the low half of a surrogate pair, step back one
  // unit; if it lands right after a high surrogate, step back before it.
  if (end > 0 && text.charCodeAt(end - 1) >= 0xD800 && text.charCodeAt(end - 1) <= 0xDBFF) {
    end -= 1;
  }
  return `${text.slice(0, end)}…`;
};

/** Keep the ending of an oversized text within `max`, marking the cut with a leading ellipsis. */
const clipTail = (text: string, max: number): string => {
  if (text.length <= max) return text;
  let start = text.length - (max - 1);
  // Do not start on the low half of a surrogate pair.
  if (start > 0 && text.charCodeAt(start) >= 0xDC00 && text.charCodeAt(start) <= 0xDFFF) {
    start += 1;
  }
  return `…${text.slice(start)}`;
};

export const truncate = (text: string): string => clipAt(text, TELEGRAM_TEXT_MAX);

export const shorten = (text: string, max = DETAIL_MAX): string => {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return clipAt(oneLine, max);
};

export type GitContext = { repo: string; worktree: string; branch: string | null };

/**
 * Resolve repo / worktree / branch by reading `.git` directly.
 * No subprocess, so the extension needs no extra permission and triggers no
 * re-approval prompt. A main worktree has a `.git` directory; a linked one has
 * a `.git` file pointing at `<main repo>/.git/worktrees/<name>`.
 * Returns null for a directory that is not under a repository. The ancestor
 * walk runs until the filesystem root; `stopAt` optionally bounds it (the
 * boundary itself is not inspected), which keeps "no repository" expectations
 * hermetic on machines whose temp directory sits under an unrelated repository.
 */
export const readGitContext = (directory: string | null, stopAt?: string): GitContext | null => {
  if (!directory) return null;
  let dir = path.resolve(directory);
  const boundary = stopAt ? path.resolve(stopAt) : null;
  let gitEntry: string | null = null;
  for (;;) {
    if (boundary && dir === boundary) break;
    const candidate = path.join(dir, '.git');
    if (fs.existsSync(candidate)) {
      gitEntry = candidate;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (!gitEntry) return null;

  const worktree = path.basename(path.dirname(gitEntry));
  let gitDir = gitEntry;
  let repo = worktree;

  try {
    if (fs.statSync(gitEntry).isFile()) {
      const raw = fs.readFileSync(gitEntry, 'utf8');
      const found = /^gitdir:\s*(.+)\s*$/m.exec(raw);
      if (!found) return null;
      gitDir = path.resolve(path.dirname(gitEntry), found[1].trim());
      const normalized = gitDir.replace(/\\/g, '/');
      // Only the verified linked-worktree layout (<main repo>/.git/worktrees/
      // <name>) renames the checkout after the main repo. Any other gitdir —
      // a submodule's .git/modules/<name>, a separate git dir — keeps the
      // checkout folder name, so {repo}/{location} identify the repository
      // as checked out instead of the superproject or an unrelated parent.
      const worktreesAt = normalized.lastIndexOf('/.git/worktrees/');
      repo = worktreesAt >= 0
        ? path.basename(normalized.slice(0, worktreesAt))
        : path.basename(path.dirname(gitEntry));
    }
  } catch {
    return null;
  }

  let branch: string | null = null;
  try {
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    // A detached HEAD degrades to a short sha.
    branch = ref ? ref[1] : head.slice(0, 8);
  } catch {
    branch = null;
  }

  return { repo, worktree, branch };
};

export const locationLine = (context: GitContext | null): string => {
  if (!context) return '';
  const parts = [context.repo];
  if (context.worktree && context.worktree !== context.repo) parts.push(context.worktree);
  if (context.branch) parts.push(context.branch);
  return parts.join(' · ');
};

const sessionTitle = (content?: GuestSessionEventContent): string =>
  content && content.sessionTitle ? content.sessionTitle : '';

export type MessageTemplates = {
  finished?: string;
  failed?: string;
  permission?: string;
  question?: string;
};

/** Reply clip that keeps newlines (shorten() would collapse them). */
const clip = (text: string, max: number): string => clipAt(text, max);

export type RenderOverride = { kind: EventKind | 'relay'; reply?: string };

/** The variable table every custom template can draw from. */
export const templateValues = (
  request: Pick<GuestSessionEventRequest, 'event' | 'content'>,
  strings: Strings,
  renderOverride?: RenderOverride,
): Record<string, string> => {
  const { event, content } = request;
  const git = readGitContext(event.project?.directory ?? null);
  return {
    repo: git?.repo ?? '',
    worktree: git?.worktree ?? '',
    branch: git?.branch ?? '',
    location: locationLine(git),
    title: sessionTitle(content) || strings.sessionFallback,
    reply: renderOverride?.reply !== undefined
      ? clipTail(renderOverride.reply, REPLY_MAX)
      : (content && content.type === 'turn-finished' ? clip(content.reply, REPLY_MAX) : ''),
    reason: content && content.type === 'turn-failed'
      ? shorten(content.error?.message || content.error?.type || strings.unknownError)
      : '',
    action: content && content.type === 'permission-asked' ? content.action : '',
    resources: content && content.type === 'permission-asked' && content.resources?.length
      ? shorten(content.resources.join(', '), 80)
      : '',
    ask: content && content.type === 'question-asked' ? (content.ask?.title ?? '') : '',
  };
};

/**
 * The message body for one session event, or null when the event carries
 * nothing to report.
 *
 * Lean on purpose: what happened, where it happened, which session. The agent's
 * reply text is never included — it is read in the app — unless a custom
 * template explicitly asks for it with the {reply} variable.
 */
export const formatMessage = (
  request: Pick<GuestSessionEventRequest, 'event' | 'content'>,
  locale: Locale,
  templates?: MessageTemplates,
  renderOverride?: RenderOverride,
): string | null => {
  const strings = stringsFor(locale);
  const { event, content } = request;

  // A custom template replaces the built-in layout for its event. The content
  // type guard mirrors the switch below (a mismatched content still yields
  // null), and an invalid template (hand-edited config) silently falls back
  // rather than dropping events.
  const kind = renderOverride?.kind ?? EVENT_OF_TYPE[event.type];
  if (kind && kind !== 'relay' && templates) {
    const template = templates[kind];
    const contentMatches =
      (kind === 'finished' && content?.type === 'turn-finished') ||
      (kind === 'failed' && content?.type === 'turn-failed') ||
      (kind === 'permission' && content?.type === 'permission-asked') ||
      (kind === 'question' && (content?.type === 'question-asked' || (renderOverride?.kind === 'question' && content?.type === 'turn-finished')));
    if (template && contentMatches && !validateTemplate(kind, template)) {
      const rendered = truncate(renderTemplate(kind, template, templateValues(request, strings, renderOverride), strings));
      if (rendered.trim()) return rendered;
    }
  }

  const location = locationLine(readGitContext(event.project?.directory ?? null));
  const title = sessionTitle(content) || strings.sessionFallback;
  const head = location ? `${location}\n📄 ${title}` : `📄 ${title}`;

  switch (event.type) {
    case 'turn-finished': {
      if (!content || content.type !== 'turn-finished') return null;
      if (renderOverride?.kind === 'question') {
        return truncate(`${strings.evQuestion}\n${head}`);
      }
      if (renderOverride?.kind === 'relay') {
        return truncate(`${strings.evRelay}\n${head}`);
      }
      return truncate(`${strings.evFinished}\n${head}`);
    }
    case 'turn-failed': {
      if (!content || content.type !== 'turn-failed') return null;
      const reason = content.error?.message || content.error?.type || strings.unknownError;
      return truncate(`${strings.evFailed}\n${head}\n⚠️ ${shorten(reason)}`);
    }
    case 'permission-asked': {
      if (!content || content.type !== 'permission-asked') return null;
      const what = content.resources?.length
        ? `${content.action} (${shorten(content.resources.join(', '), 80)})`
        : content.action;
      return truncate(`${strings.evPermission}\n${head}\n${shorten(what)}`);
    }
    case 'question-asked': {
      if (!content || content.type !== 'question-asked') return null;
      const ask = content.ask?.title || strings.evQuestion;
      return truncate(`${strings.evQuestion}\n${head}\n${shorten(ask)}`);
    }
    default:
      return null;
  }
};
