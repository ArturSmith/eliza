import { describe, expect, it } from 'vitest';
import {
  distanceMeters,
  inside,
  readPosition,
  DeviceLocationError,
} from '../apps/api/src/device-location';
import type { Request } from 'express';
const centre = { latitude: 59.9139, longitude: 10.7522, radius: 250 };
const point = { ...centre, accuracy: 5, timestamp: Date.now() };
const request = (value?: unknown) =>
  ({
    headers:
      value === undefined
        ? {}
        : { 'x-eliza-location': typeof value === 'string' ? value : JSON.stringify(value) },
  }) as Request;
describe('device geofence', () => {
  it('measures metres, including the date line, and includes uncertainty at the boundary', () => {
    expect(distanceMeters(centre, centre)).toBe(0);
    expect(
      distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }),
    ).toBeCloseTo(111195, 0);
    expect(
      distanceMeters({ latitude: 0, longitude: 179.999 }, { latitude: 0, longitude: -179.999 }),
    ).toBeLessThan(225);
    expect(inside(point, centre)).toBe(true);
    expect(inside({ ...point, latitude: 60 }, centre)).toBe(false);
    expect(inside({ ...point, accuracy: 101 }, centre)).toBe(false);
    expect(inside({ ...point, accuracy: 26 }, { ...centre, radius: 50 })).toBe(false);
    expect(inside({ ...point, latitude: centre.latitude + 0.0022, accuracy: 10 }, centre)).toBe(
      false,
    );
  });
  it.each([
    undefined,
    'bad json',
    'x'.repeat(513),
    { ...point, latitude: 91 },
    { ...point, longitude: -181 },
    { ...point, accuracy: -1 },
    { ...point, timestamp: Date.now() - 100000 },
    { ...point, timestamp: Date.now() + 20000 },
  ])('rejects absent, malformed or stale coordinates %#', (value) => {
    expect(() => readPosition(request(value))).toThrow(DeviceLocationError);
  });
  it('distinguishes poor accuracy and accepts a fresh precise position', () => {
    expect(readPosition(request({ ...point, radius: undefined }))).toEqual({
      latitude: point.latitude,
      longitude: point.longitude,
      accuracy: point.accuracy,
      timestamp: point.timestamp,
    });
    try {
      readPosition(request({ latitude: 0, longitude: 0, accuracy: 101, timestamp: Date.now() }));
      throw Error('accepted');
    } catch (e) {
      expect((e as DeviceLocationError).code).toBe('DEVICE_LOCATION_INACCURATE');
    }
  });
});
