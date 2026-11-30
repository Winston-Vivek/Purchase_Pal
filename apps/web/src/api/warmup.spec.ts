import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetWarmUp, warmUp } from './warmup';

/** FE-AUTH-11: the warm-up ping itself. */
describe('warmUp', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    resetWarmUp();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('FE-AUTH-11 pings /api/v1/health once per page load, however often it is asked', () => {
    vi.stubEnv('VITE_WARMUP_PING', 'true');
    fetchMock.mockResolvedValue(new Response('{}'));

    warmUp();
    warmUp();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/health');
  });

  it('FE-AUTH-11 is off unless the setting says otherwise', () => {
    warmUp();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('FE-AUTH-11 a failed ping is swallowed: it is only a nudge', async () => {
    vi.stubEnv('VITE_WARMUP_PING', 'true');
    fetchMock.mockRejectedValue(new Error('offline'));

    expect(() => warmUp()).not.toThrow();
    await Promise.resolve();
  });
});
