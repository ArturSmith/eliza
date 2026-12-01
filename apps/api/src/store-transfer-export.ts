import type { PoolClient } from 'pg';
import type { AuthRequest } from './security.js';
import { requireStoreOwner } from './store-owner.js';
import { expectedMigrations } from './migration-health.js';
import {
  catalog,
  fileChecksum,
  quote,
  secretColumn,
  transferFormat,
  type Row,
  type StoreFile,
} from './store-transfer-data.js';
export async function exportStoreFile(client: PoolClient, req: AuthRequest) {
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await requireStoreOwner(client, req);
  const metadata = await catalog(client),
    storeId = req.context.store.id;
  const store = (await client.query('SELECT * FROM stores WHERE id=$1', [storeId])).rows[0];
  const tables: Record<string, Row[]> = {};
  for (const [name, columns] of metadata.tables) {
    if (name === 'stores') continue;
    const selection = columns
      .map((c) =>
        ['date', 'timestamp'].includes(c.type)
          ? quote(c.name) + '::text AS ' + quote(c.name)
          : quote(c.name),
      )
      .join(',');
    const rows = (
      await client.query(
        `SELECT ${selection} FROM public.${quote(name)} WHERE store_id=$1${name === 'ai_messages' ? ' ORDER BY seq' : ''}`,
        [storeId],
      )
    ).rows;
    tables[name] = rows.map((row) =>
      Object.fromEntries(
        Object.entries(row)
          .filter(([key]) => !secretColumn(key))
          .map(([key, value]) => [
            key,
            columns.find((c) => c.name === key)?.type === 'bytea' && Buffer.isBuffer(value)
              ? { $binary: value.toString('base64') }
              : value,
          ]),
      ),
    );
  }
  // Normalize Date values before computing a checksum reproducible after JSON upload.
  const data = JSON.parse(
    JSON.stringify({
      format: transferFormat,
      exportedAt: new Date().toISOString(),
      schema: expectedMigrations,
      store,
      tables,
    }),
  ) as Omit<StoreFile, 'checksum'>;
  return { ...data, checksum: fileChecksum(data) };
}
