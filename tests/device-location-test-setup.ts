// Exercise retained geofence behavior in integration fixtures. Individual tests may pause it.
process.env.DEVICE_LOCATION_ENFORCEMENT = 'true';
// Simulate the position sent by a browser for existing platform API tests.
// Production has no test exemption; location-specific tests use nativeFetch.
export const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    url.pathname.toLowerCase().startsWith('/api/')
  ) {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    if (!headers.has('X-Eliza-Location'))
      headers.set(
        'X-Eliza-Location',
        JSON.stringify({
          latitude: 59.9139,
          longitude: 10.7522,
          accuracy: 5,
          timestamp: Date.now(),
        }),
      );
    return nativeFetch(input, { ...init, headers });
  }
  return nativeFetch(input, init);
};
