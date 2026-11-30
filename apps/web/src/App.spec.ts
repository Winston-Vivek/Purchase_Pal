import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.vue';
import { createAppRouter } from './router';
import { clearSessionHint, setSessionHint } from './test/session-hint';

/**
 * FE-APP-01..02 (F-05). On a first visit to a protected page the app waits
 * for /auth/me, which on a sleeping free-tier host took ~30 s. The screen
 * used to be blank for all of it.
 */
describe('App first load', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    // A returning visitor: the hint says there may be a session to check.
    setSessionHint();
    // A session check that never answers during the test.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    clearSessionHint();
  });

  const mountAt = (path: string) => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const router = createAppRouter(createMemoryHistory());
    void router.push(path);
    return mount(App, { global: { plugins: [pinia, router] } });
  };

  it('FE-APP-01 shows a loading message while the first page waits for the session', async () => {
    const wrapper = mountAt('/dashboard');
    await vi.advanceTimersByTimeAsync(0);

    const status = wrapper.find('[role="status"]');
    expect(status.exists()).toBe(true);
    expect(status.text()).toMatch(/loading/i);
  });

  it('FE-APP-02 explains the wait when the server is slow to wake', async () => {
    const wrapper = mountAt('/dashboard');
    await vi.advanceTimersByTimeAsync(5000);

    expect(wrapper.find('[role="status"]').text()).toMatch(/waking up|up to a minute/i);
  });
});
