import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { ApiError, api } from '../api/client';
import type { UserResponse } from '../api/types';

/**
 * A setup store returning every piece of state (vue-pinia-best-practices).
 *
 * The real session is the httpOnly cookie, which this code cannot read. `user`
 * is only what the server last told us, so `restore()` asks rather than assumes.
 */
/** Whether the API's readable `signed_in` cookie is present. It holds no
 *  secret and grants nothing; it only says whether /auth/me is worth asking. */
function hasSessionHint(): boolean {
  return document.cookie.split(';').some((part) => part.trim().startsWith('signed_in='));
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<UserResponse | null>(null);
  const error = ref<string | null>(null);
  /** Field -> message from a 400, so a form can put each beside its input. */
  const fields = ref<Record<string, string>>({});
  const loading = ref(false);
  /** Whether restore() has run. The guard uses this so the session is checked
   *  once per page load rather than once per navigation. */
  const resolved = ref(false);

  const isAuthenticated = computed(() => user.value !== null);

  /** Signed out, and known to be: the guard need not ask the server again. */
  function clear(): void {
    user.value = null;
    resolved.value = true;
  }

  function message(failure: unknown): string {
    return failure instanceof ApiError
      ? failure.message
      : 'Something went wrong. Please try again.';
  }

  async function submit(path: string, body: Record<string, unknown>): Promise<boolean> {
    loading.value = true;
    error.value = null;
    fields.value = {};

    try {
      user.value = await api<UserResponse>(path, { method: 'POST', body, skipAuthRedirect: true });
      return true;
    } catch (failure) {
      user.value = null;
      error.value = message(failure);
      if (failure instanceof ApiError && failure.fields) fields.value = failure.fields;
      return false;
    } finally {
      loading.value = false;
      resolved.value = true;
    }
  }

  const login = (email: string, password: string): Promise<boolean> =>
    submit('/auth/login', { email, password });

  const register = (name: string, email: string, password: string): Promise<boolean> =>
    submit('/auth/register', { name, email, password });

  /** The check in flight, so concurrent callers share one request. */
  let restoring: Promise<void> | null = null;

  /** Asks the server who we are. A 401 here means "nobody", which is an
   *  answer, not a failure — hence skipAuthRedirect. Concurrent calls share
   *  one request (F-05: a public page starts it, a protected page awaits it). */
  function restore(): Promise<void> {
    // The session cookie is httpOnly, so it cannot be seen from here. The API
    // sets a readable `signed_in` hint beside it; with no hint there is no
    // session to find, so do not ask.
    if (!hasSessionHint()) {
      user.value = null;
      resolved.value = true;
      return Promise.resolve();
    }

    restoring ??= (async () => {
      try {
        user.value = await api<UserResponse>('/auth/me', { skipAuthRedirect: true });
      } catch {
        user.value = null;
      } finally {
        resolved.value = true;
        restoring = null;
      }
    })();
    return restoring;
  }

  async function logout(): Promise<void> {
    try {
      await api('/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } finally {
      // Cleared regardless: if the call failed the cookie may still be live,
      // but leaving the UI signed in would be worse than a stale cookie.
      clear();
      error.value = null;
      fields.value = {};
    }
  }

  return {
    user,
    error,
    fields,
    loading,
    resolved,
    isAuthenticated,
    login,
    register,
    logout,
    restore,
    clear,
  };
});
