import { ForbiddenException } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { cookie, hash } from './security.js';
// Temporary pause: keep saved rules and enable them again with this server flag.
export const locationAccessEnabled = () => process.env.DEVICE_LOCATION_ENFORCEMENT === 'true';
export const positionSchema = z
  .object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
    accuracy: z.number().finite().min(0),
    timestamp: z.number().finite(),
  })
  .strict();
export type Position = z.infer<typeof positionSchema>;
export class DeviceLocationError extends ForbiddenException {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export function readPosition(req: Request): Position {
  let value: unknown;
  const header = req.headers['x-eliza-location'];
  try {
    if (typeof header !== 'string' || header.length > 512) throw new Error();
    value = JSON.parse(header);
  } catch {
    throw new DeviceLocationError(
      'DEVICE_LOCATION_REQUIRED',
      'Allow location access to use this device.',
    );
  }
  const parsed = positionSchema.safeParse(value);
  if (
    !parsed.success ||
    Date.now() - parsed.data.timestamp > 90000 ||
    parsed.data.timestamp - Date.now() > 10000
  )
    throw new DeviceLocationError('DEVICE_LOCATION_REQUIRED', 'Refresh your location to continue.');
  if (parsed.data.accuracy > 100)
    throw new DeviceLocationError(
      'DEVICE_LOCATION_INACCURATE',
      'Location accuracy is too low. Enable precise location and try again.',
    );
  return parsed.data;
}
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const r = Math.PI / 180,
    dlat = (b.latitude - a.latitude) * r,
    dlon = (b.longitude - a.longitude) * r;
  const h =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dlon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
}
export function inside(
  position: Position,
  place: { latitude: number; longitude: number; radius: number },
) {
  return (
    position.accuracy <= Math.min(100, place.radius / 2) &&
    distanceMeters(position, place) + position.accuracy <= place.radius
  );
}
// A store rule applies before any per-device rule, including first enrollment.
export async function checkStoreLocation(
  c: Pick<PoolClient, 'query'>,
  req: Request,
  storeId: string,
  lock = false,
): Promise<boolean> {
  if (!locationAccessEnabled()) return false;
  // Read the policy after acquiring the lock: place edits may have committed
  // while enrollment was waiting, and need a fresh READ COMMITTED snapshot.
  if (lock) await c.query('SELECT id FROM stores WHERE id=$1 FOR SHARE', [storeId]);
  const store = (
    await c.query(
      `SELECT s.location_required,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('latitude',p.latitude,'longitude',p.longitude,'radius',p.radius)) FROM device_locations p WHERE p.store_id=s.id),'[]'::jsonb) AS places
    FROM stores s WHERE s.id=$1`,
      [storeId],
    )
  ).rows[0];
  if (!store)
    throw new DeviceLocationError(
      'DEVICE_LOCATION_OUTSIDE',
      'This shop is no longer available. Contact its owner.',
    );
  if (!store.location_required) return false;
  const position = readPosition(req);
  if (
    !store.places.some((p: { latitude: number; longitude: number; radius: number }) =>
      inside(position, p),
    )
  )
    throw new DeviceLocationError(
      'DEVICE_LOCATION_OUTSIDE',
      'Sign-in and work in this shop are only allowed at its approved locations.',
    );
  return true;
}
export type LocationDevice = {
  id: string;
  store_id: string;
  location_mode: string;
  origin_latitude: number | null;
  origin_longitude: number | null;
  location_radius: number;
};
export async function checkDeviceLocation(
  c: Pick<PoolClient, 'query'>,
  req: Request,
  device: LocationDevice,
) {
  if (!locationAccessEnabled()) return;
  if (await checkStoreLocation(c, req, device.store_id)) return;
  if (device.location_mode === 'none' || process.env.ELIZA_DESKTOP === 'true') return;
  const position = readPosition(req);
  const places =
    device.location_mode === 'origin'
      ? [
          {
            latitude: device.origin_latitude!,
            longitude: device.origin_longitude!,
            radius: device.location_radius,
          },
        ]
      : (
          await c.query(
            'SELECT latitude,longitude,radius FROM device_locations WHERE store_id=$1',
            [device.store_id],
          )
        ).rows;
  if (!places.some((p) => inside(position, p)))
    throw new DeviceLocationError(
      'DEVICE_LOCATION_OUTSIDE',
      'This device is outside its allowed area. Contact a manager or return to an allowed place.',
    );
}
const publicPaths = new Set([
  '/api/health',
  '/api/auth/status',
  '/api/auth/device-environment',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/setup',
  '/api/auth/logout',
]);
export function deviceLocationMiddleware(pool: Pool) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!locationAccessEnabled()) {
      next();
      return;
    }
    const path = req.path.toLowerCase().replace(/\/$/, '');
    if (
      !path.startsWith('/api/') ||
      publicPaths.has(path) ||
      path.startsWith('/api/integrations/')
    ) {
      next();
      return;
    }
    const register = cookie(req, 'eliza_register'),
      management = cookie(req, 'eliza_device'),
      session = cookie(req, 'eliza_session');
    if (!register && !management && !session) {
      next();
      return;
    }
    try {
      const devices = (
        await pool.query(
          `SELECT d.id,d.store_id,d.location_mode,d.origin_latitude,d.origin_longitude,d.location_radius FROM devices d
    WHERE (d.token_hash=$1 OR d.token_hash=$2 OR EXISTS (SELECT 1 FROM sessions s WHERE s.device_id=d.id AND s.token_hash=$3 AND s.expires_at>now())) AND d.active AND d.removed_at IS NULL`,
          [hash(register), hash(management), hash(session)],
        )
      ).rows;
      for (const device of devices) await checkDeviceLocation(pool, req, device);
      next();
    } catch (error) {
      if (error instanceof DeviceLocationError)
        res.status(403).json({ message: error.message, code: error.code });
      else next(error);
    }
  };
}
