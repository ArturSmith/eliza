import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../apps/web/src/device-position', () => ({
  getDevicePosition: vi.fn(),
  recentDevicePosition: vi.fn(),
}));
import { api, apiResponse, ApiError } from '../apps/web/src/api';
import { getDevicePosition, recentDevicePosition } from '../apps/web/src/device-position';
const position = { latitude: 59.9139, longitude: 10.7522, accuracy: 5, timestamp: Date.now() };
let fetcher: ReturnType<typeof vi.fn>, events: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetcher = vi.fn();
  events = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('window', { dispatchEvent: events });
  vi.mocked(recentDevicePosition).mockReturnValue(undefined);
  vi.mocked(getDevicePosition).mockResolvedValue(position);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe('location-aware API responses', () => {
  it('preserves JSON responses', async () => {
    fetcher.mockResolvedValue(Response.json({ ok: true }));
    expect(await api('/products')).toEqual({ ok: true });
    expect(getDevicePosition).not.toHaveBeenCalled();
  });
  it('preserves binary response bytes and content type', async () => {
    fetcher.mockResolvedValue(
      new Response('%PDF-1.4\noriginal', { headers: { 'Content-Type': 'application/pdf' } }),
    );
    const response = await apiResponse('/documents/id/file');
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(await response.text()).toBe('%PDF-1.4\noriginal');
    expect(getDevicePosition).not.toHaveBeenCalled();
  });
  it('retries a location challenge once without consuming an event stream', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json(
          { code: 'DEVICE_LOCATION_REQUIRED', message: 'Refresh your location to continue.' },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        new Response('event: delta\ndata: {"text":"hello"}\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      );
    const body = { message: 'test' },
      response = await apiResponse('/ai/conversations/id/messages/stream', body);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[0][1].body);
    expect(fetcher.mock.calls[1][1].headers['X-Eliza-Location']).toBe(JSON.stringify(position));
    expect(await response.text()).toContain('hello');
  });
  it('blocks outside-area responses without retrying the operation', async () => {
    fetcher.mockResolvedValue(
      Response.json({ code: 'DEVICE_LOCATION_OUTSIDE', message: 'Outside' }, { status: 403 }),
    );
    await expect(api('/products')).rejects.toMatchObject({
      status: 403,
      code: 'DEVICE_LOCATION_OUTSIDE',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledTimes(1);
  });
  it('reports denied location permission and keeps ordinary network failures distinct', async () => {
    fetcher.mockResolvedValueOnce(
      Response.json({ code: 'DEVICE_LOCATION_REQUIRED' }, { status: 403 }),
    );
    vi.mocked(getDevicePosition).mockRejectedValue(new Error('Permission denied'));
    await expect(api('/products')).rejects.toMatchObject({ code: 'DEVICE_LOCATION_DENIED' });
    fetcher.mockRejectedValue(new Error('network'));
    await expect(api('/products')).rejects.toMatchObject({ status: 0 });
  });
});
