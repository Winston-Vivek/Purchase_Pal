/**
 * Wakes a sleeping API host before the visitor needs it.
 *
 * On a free-tier host the API sleeps when idle and the first request waits
 * ~30 s for it to start. The sign-in and register pages call this so the
 * server is usually awake by the time the form is submitted. A host that
 * never sleeps does not need it, so it is off unless VITE_WARMUP_PING=true.
 *
 * /health is public and touches the database, so it wakes both. Once per
 * page load; a failure is ignored, because this is only a nudge.
 */
let sent = false;

export function warmUp(): void {
  if (sent || import.meta.env.VITE_WARMUP_PING !== 'true') return;
  sent = true;
  void fetch('/api/v1/health').catch(() => undefined);
}

/** For tests: forget that the ping was sent. */
export function resetWarmUp(): void {
  sent = false;
}
