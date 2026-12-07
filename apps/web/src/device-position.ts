export type DevicePosition = {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
};
let cached: DevicePosition | undefined, pending: Promise<DevicePosition> | undefined;
export function recentDevicePosition() {
  return cached && Date.now() - cached.timestamp < 20000 ? cached : undefined;
}
export async function getDevicePosition(force = false): Promise<DevicePosition> {
  if (!force && recentDevicePosition()) return cached!;
  if (pending) return pending;
  if (!window.isSecureContext)
    throw new Error('Location access requires HTTPS. Open the secure site address.');
  if (!navigator.geolocation)
    throw new Error(
      'This browser cannot determine location. Use a supported browser with location enabled.',
    );
  pending = new Promise<DevicePosition>((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const result = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
        };
        if (result.accuracy > 100) {
          reject(new Error('Location accuracy is too low. Enable precise location and try again.'));
          return;
        }
        cached = result;
        resolve(result);
      },
      (error) =>
        reject(
          new Error(
            error.code === 1
              ? 'Allow location access in your browser settings, then try again.'
              : 'Cannot determine your location. Enable location services and try again.',
          ),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: force ? 0 : 10000 },
    ),
  ).finally(() => {
    pending = undefined;
  });
  return pending;
}
