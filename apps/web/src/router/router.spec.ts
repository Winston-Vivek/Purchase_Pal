import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../stores/auth';
import { createAppRouter, resolveRedirect } from './index';
import { clearSessionHint, setSessionHint } from '../test/session-hint';

/**
 * FE-AUTH-03..06 from docs/test-cases.md §3.1.
 *
 * Guards are async and RETURN a route rather than calling next()
 * (vue-router-best-practices). The redirect-loop cases are the ones that
 * matter: a guard that sends you to /login from /login hangs the app.
 */
describe('Router guards', () => {
  const fetchMock = vi.fn();

  const DEMO = {
    id: 'u1',
    name: 'Ada Lovelace',
    email: 'ada@test.dev',
    warrantyAlertDays: 30,
    returnAlertDays: 7,
  };

  const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const signedOut = () =>
    fetchMock.mockResolvedValue(
      jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } }),
    );
  const signedIn = () => {
    setSessionHint();
    fetchMock.mockResolvedValue(jsonResponse(200, DEMO));
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSessionHint();
  });

  const router = () => createAppRouter(createMemoryHistory());

  it('FE-AUTH-03 a signed-out visitor is sent to sign in, with where they wanted to go', async () => {
    signedOut();
    const r = router();

    await r.push('/purchases');
    await r.isReady();

    expect(r.currentRoute.value.path).toBe('/login');
    expect(r.currentRoute.value.query.redirect).toBe('/purchases');
  });

  it('FE-AUTH-03 a signed-out visitor at sign in is left alone, not redirected to itself', async () => {
    signedOut();
    const r = router();

    await r.push('/login');

    expect(r.currentRoute.value.path).toBe('/login');
    expect(r.currentRoute.value.query.redirect).toBeUndefined();
  });

  it('FE-AUTH-04 the post-login target is the redirect when there is one', () => {
    expect(resolveRedirect({ redirect: '/purchases' })).toBe('/purchases');
    expect(resolveRedirect({ redirect: '/purchases?category=MOBILE' })).toBe(
      '/purchases?category=MOBILE',
    );
  });

  it('FE-AUTH-04 the post-login target falls back to the dashboard', () => {
    expect(resolveRedirect({})).toBe('/dashboard');
    expect(resolveRedirect({ redirect: '' })).toBe('/dashboard');
    expect(resolveRedirect({ redirect: ['/a', '/b'] })).toBe('/dashboard');
  });

  it('FE-AUTH-04 an off-site redirect is refused', () => {
    // ?redirect= is attacker-controllable: it survives a link in an email.
    // Anything that is not a path on this site is ignored.
    expect(resolveRedirect({ redirect: 'https://evil.example/steal' })).toBe('/dashboard');
    expect(resolveRedirect({ redirect: '//evil.example' })).toBe('/dashboard');
    expect(resolveRedirect({ redirect: 'javascript:alert(1)' })).toBe('/dashboard');
  });

  it('FE-AUTH-05 a signed-in visitor at sign in is moved on, with no loop', async () => {
    signedIn();
    const r = router();

    await r.push('/login');

    // The sign-in page no longer waits for the session check (F-05); the move
    // happens as soon as the check answers.
    await vi.waitFor(() => expect(r.currentRoute.value.path).toBe('/dashboard'));
  });

  it('FE-AUTH-07 a reset link opens even when someone is signed in', async () => {
    signedIn();
    const r = router();

    await r.push('/reset-password?token=abc123');

    // Bouncing here makes the emailed link look broken to someone resetting a
    // different account's password on a shared browser.
    expect(r.currentRoute.value.path).toBe('/reset-password');
    expect(r.currentRoute.value.query.token).toBe('abc123');
  });

  it('FE-AUTH-07 a confirm-email link opens even when someone is signed in', async () => {
    signedIn();
    const r = router();

    await r.push('/confirm-email?token=abc123');

    expect(r.currentRoute.value.path).toBe('/confirm-email');
  });

  it('FE-AUTH-07 forgot-password still bounces a signed-in visitor', async () => {
    signedIn();
    const r = router();

    await r.push('/forgot-password');

    // No token in it, so there is nothing a signed-in person needs from it.
    await vi.waitFor(() => expect(r.currentRoute.value.path).toBe('/dashboard'));
  });

  it('FE-AUTH-06 a valid cookie restores the session on first navigation', async () => {
    signedIn();
    const r = router();

    await r.push('/purchases');

    expect(r.currentRoute.value.path).toBe('/purchases');
    expect(useAuthStore().user).toEqual(DEMO);

    // Asked once, not on every navigation.
    const meCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'));
    expect(meCalls).toHaveLength(1);

    await r.push('/dashboard');
    const after = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'));
    expect(after).toHaveLength(1);
  });

  // ---- F-05: a slow /auth/me must not blank the public pages ---------------

  /** /auth/me that has not answered yet, like a server waking from sleep. */
  const pendingSession = () => {
    setSessionHint();
    let answer: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    return (response: Response) => answer(response);
  };

  it('FE-AUTH-08 sign-in renders while the session check is still pending', async () => {
    pendingSession();
    const r = router();

    await r.push('/login');

    expect(r.currentRoute.value.path).toBe('/login');
  });

  it('FE-AUTH-08 every public page opens without waiting for the session check', async () => {
    for (const path of [
      '/register',
      '/forgot-password',
      '/reset-password?token=t',
      '/confirm-email?token=t',
    ]) {
      setActivePinia(createPinia());
      pendingSession();
      const r = router();
      await r.push(path);
      expect(r.currentRoute.value.fullPath).toBe(path);
    }
  });

  it('FE-AUTH-09 a signed-in visitor on sign-in is moved on once the check answers', async () => {
    const answer = pendingSession();
    const r = router();
    await r.push('/login');
    expect(r.currentRoute.value.path).toBe('/login');

    answer(jsonResponse(200, DEMO));

    await vi.waitFor(() => expect(r.currentRoute.value.path).toBe('/dashboard'));
  });

  it('FE-AUTH-09 a protected page opened mid-check waits for the same check, and wins', async () => {
    const answer = pendingSession();
    const r = router();

    await r.push('/login');
    const going = r.push('/purchases');
    answer(jsonResponse(200, DEMO));
    await going;

    // The visitor asked for /purchases; the background check must not bounce
    // them to the dashboard instead.
    expect(r.currentRoute.value.path).toBe('/purchases');
    const meCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'));
    expect(meCalls).toHaveLength(1);
  });

  it('FE-AUTH-10 a visitor with no session hint reaches sign-in without any /auth/me call', async () => {
    const r = router();

    await r.push('/dashboard');

    expect(r.currentRoute.value.path).toBe('/login');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
