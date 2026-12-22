/**
 * The panel's single source of truth for "may a server view overwrite this
 * control?". Every controllable field is a ControlState; the only decision is
 * acceptsServerValue, derived from two integers. Every server-view decision —
 * loading, saving, and config broadcasts — goes through this one rule instead
 * of per-path value baselines or shield flags that could drift apart.
 *
 * Phase model (derived, never stored):
 *   synced — revision <= saveRevision: the control matches the last successful
 *            save; a server view may overwrite it.
 *   dirty  — revision > saveRevision: the user edited since the last save (or a
 *            save is in flight / failed without a newer success); the control
 *            keeps its current value against any server view.
 *
 * The dirty phase also covers an in-flight or failed save: a save is only ever
 * issued after a markEdit (language pick) or a full save, so an in-flight or
 * failed save leaves revision above saveRevision and the control is already
 * dirty. No separate shield flag exists, so none can drift.
 */

/** Per-control server-acceptance state. Two integers, no DOM, no side effects. */
export type ControlState = {
  /** User edits since creation; monotonic. */
  revision: number;
  /** Revision pinned by the last successful save; monotonic. */
  saveRevision: number;
};

export type ControlPhase = 'synced' | 'dirty';

export const controlFor = (): ControlState => ({ revision: 0, saveRevision: 0 });

/** Derived phase; never stored, so it cannot drift from the integers. */
export const phaseOf = (s: ControlState): ControlPhase =>
  s.revision > s.saveRevision ? 'dirty' : 'synced';

export const isDirty = (s: ControlState): boolean => s.revision > s.saveRevision;

/** The single decision: may a server view's value overwrite this control? */
export const acceptsServerValue = (s: ControlState): boolean => !isDirty(s);

/** Record a user edit. Bumps revision, moving synced → dirty. */
export const markEdit = (s: ControlState): void => {
  s.revision += 1;
};

/** Capture the revision a save request is issued at. */
export const revisionAt = (s: ControlState): number => s.revision;

/**
 * Pin overwrite permission after a successful save. Pass the revision captured
 * by revisionAt when the request was issued. An edit made while the request was
 * in flight leaves revision above this pin, keeping the control dirty.
 * Never call on failure: the control stays dirty (shield) until a later success.
 */
export const markSaved = (s: ControlState, atRevision: number): void => {
  // Monotonic: an older save completion must not lower a newer successful pin.
  s.saveRevision = Math.max(s.saveRevision, atRevision);
};

/**
 * Resolve a control's next value against a server view. Synced → the server
 * value; dirty → the current value (draft preserved). `current` is the DOM's
 * present value, supplied by the caller; the state machine never touches DOM.
 */
export const applyServerValue = (s: ControlState, current: string, server: string): string =>
  acceptsServerValue(s) ? server : current;

/**
 * View-level freshness gate. A whole server view (GET response) is applied
 * only if no newer view was applied since the request began. Complements the
 * per-control decision: the gate rejects stale views wholesale;
 * acceptsServerValue protects individual drafts within a fresh view.
 */
export type ViewGate = { seq: number };

export const viewGate = (): ViewGate => ({ seq: 0 });

/** Capture the current view sequence before issuing a request. */
export const beginView = (g: ViewGate): number => g.seq;

/** Commit a view if still fresh; bumps seq on commit, rejects a stale one. */
export const commitView = (g: ViewGate, captured: number): boolean => {
  if (g.seq !== captured) return false;
  g.seq += 1;
  return true;
};

/** Mark that a newer view was applied (broadcast / save ack), invalidating any
 *  older in-flight GET captured before this point. */
export const bumpView = (g: ViewGate): void => {
  g.seq += 1;
};
