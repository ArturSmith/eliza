import { ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { type AuthRequest, cookie, hash } from './security.js';
export async function requireStoreOwner(client: PoolClient, req: AuthRequest) {
  const result = await client.query(
    `SELECT e.password_hash FROM sessions s
     JOIN employees e ON e.id=s.employee_id
     JOIN roles r ON r.id=e.role_id AND r.store_id=e.store_id
     JOIN devices d ON d.id=s.device_id AND d.store_id=e.store_id
     WHERE s.token_hash=$1 AND s.expires_at>now() AND e.active AND d.active
       AND d.type='management' AND e.id=$2 AND e.store_id=$3 AND r.name='Owner'
       AND r.permissions ? 'settings.manage' FOR SHARE OF s,e,r,d`,
    [hash(cookie(req, 'eliza_session')), req.context.user.id, req.context.store.id],
  );
  if (!result.rows[0]) throw new ForbiddenException('Only a store owner can manage store data.');
  return result.rows[0] as { password_hash: string };
}
