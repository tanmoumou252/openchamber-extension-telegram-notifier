/**
 * Whether a captured value still matches a form field after a save.
 *
 * Used exclusively for clearing the token / judge-key secret fields after a
 * successful save when the user did not retype them (value equality against
 * the request-time snapshot). This is deliberately NOT the server-acceptance
 * decision — that lives in control-state.ts (acceptsServerValue). Secret
 * clearing is a one-shot value comparison; server acceptance is a per-control
 * revision state machine. Keeping the two apart is the point.
 */
export const shouldReset = (current: string, snapshot: string): boolean => current === snapshot;
