import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { hash } from './security.js';
import { expectedMigrations } from './migration-health.js';

export const transferFormat = 'eliza-store-transfer-v1';
export const transferLimit = 50 * 1024 * 1024;
export const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
export const transientTables = new Set([
  'store_imports',
  'scanner_links',
  'employee_qr_credentials',
  'loyalty_qr_tokens',
  'loyalty_redemptions',
  'loyalty_prize_tokens',
  'purchasing_commands',
  'stock_count_commands',
  'price_action_requests',
  'ai_action_proposals',
  'manager_insight_states',
  'onboarding_progress',
]);
export const secretColumn = (key: string) =>
  key.includes('hash') || key.includes('token') || key === 'qr_credential';
export type Row = Record<string, unknown>;
export type Column = { name: string; type: string; identity: boolean; nullable: boolean };
export type ForeignKey = { child: string; parent: string; columns: string[]; references: string[] };
export type Catalog = { tables: Map<string, Column[]>; foreignKeys: ForeignKey[] };
export function invalidFile(): never {
  throw new BadRequestException(
    'This store file is invalid or incompatible. Download a new file from Store data.',
  );
}
export async function catalog(client: PoolClient): Promise<Catalog> {
  const columns = (
    await client.query(
      `SELECT c.table_name,c.column_name,c.udt_name,c.is_identity,c.is_nullable
     FROM information_schema.columns c WHERE c.table_schema='public' AND
     (c.table_name='stores' OR EXISTS(SELECT 1 FROM information_schema.columns s
       WHERE s.table_schema='public' AND s.table_name=c.table_name AND s.column_name='store_id'))
     ORDER BY c.table_name,c.ordinal_position`,
    )
  ).rows;
  const tables = new Map<string, Column[]>();
  for (const c of columns) {
    if (transientTables.has(c.table_name)) continue;
    const list = tables.get(c.table_name) ?? [];
    list.push({
      name: c.column_name,
      type: c.udt_name,
      identity: c.is_identity === 'YES',
      nullable: c.is_nullable === 'YES',
    });
    tables.set(c.table_name, list);
  }
  const foreignKeys = (
    await client.query(
      `SELECT t.relname AS child,p.relname AS parent,
     ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord)
       JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) AS columns,
     ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,ord)
       JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) AS references
     FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_class p ON p.oid=c.confrelid
     WHERE c.contype='f' AND c.connamespace='public'::regnamespace`,
    )
  ).rows as ForeignKey[];
  return { tables, foreignKeys };
}
const fileSchema = z
  .object({
    format: z.literal(transferFormat),
    exportedAt: z.string().datetime(),
    schema: z.array(z.object({ name: z.string(), checksum: z.string() })),
    store: z.record(z.string(), z.unknown()),
    tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
    checksum: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type StoreFile = z.infer<typeof fileSchema>;
export const fileChecksum = (file: Omit<StoreFile, 'checksum'>) => hash(JSON.stringify(file));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const tuple = (row: Row, keys: string[]) =>
  JSON.stringify(
    keys.map((k) => (typeof row[k] === 'string' ? String(row[k]).toLowerCase() : row[k])),
  );
function validValue(value: unknown, column: Column): boolean {
  if (value === null) return column.nullable;
  switch (column.type) {
    case 'uuid':
      return typeof value === 'string' && uuid.test(value);
    case 'text':
    case 'varchar':
    case 'bpchar':
      return typeof value === 'string';
    case 'bool':
      return typeof value === 'boolean';
    case 'int2':
    case 'int4':
    case 'int8':
      return (
        (typeof value === 'string' || typeof value === 'number') &&
        /^-?\d{1,20}$/.test(String(value)) &&
        (typeof value !== 'number' || Number.isSafeInteger(value))
      );
    case 'float8':
    case 'float4':
      return typeof value === 'number' && Number.isFinite(value);
    case 'numeric':
      return (
        (typeof value === 'string' || typeof value === 'number') &&
        /^-?\d{1,30}(\.\d{1,12})?$/.test(String(value))
      );
    case 'date':
    case 'timestamp':
    case 'timestamptz':
      return typeof value === 'string' && Number.isFinite(Date.parse(value));
    case 'jsonb':
    case 'json':
      return true;
    case 'bytea':
      return (
        !!value &&
        typeof value === 'object' &&
        typeof (value as Row).$binary === 'string' &&
        /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
          String((value as Row).$binary),
        )
      );
    default:
      return false;
  }
}
export function validateFile(input: unknown, metadata: Catalog): StoreFile {
  const parsed = fileSchema.safeParse(input);
  if (!parsed.success) invalidFile();
  const file = parsed.data;
  const { checksum, ...data } = file;
  if (Buffer.byteLength(JSON.stringify(file)) > transferLimit) invalidFile();
  if (
    checksum !== fileChecksum(data) ||
    JSON.stringify(file.schema) !== JSON.stringify(expectedMigrations)
  )
    invalidFile();
  if (typeof file.store.id !== 'string' || !uuid.test(file.store.id)) invalidFile();
  const storeColumns = metadata.tables.get('stores')!;
  if (
    Object.keys(file.store).some((key) => !storeColumns.some((c) => c.name === key)) ||
    storeColumns.some((c) => !(c.name in file.store) || !validValue(file.store[c.name], c))
  )
    invalidFile();
  const expected = [...metadata.tables.keys()].filter((name) => name !== 'stores');
  if (
    Object.keys(file.tables).length !== expected.length ||
    expected.some((name) => !Array.isArray(file.tables[name]))
  )
    invalidFile();
  let rowCount = 0;
  for (const [name, rows] of Object.entries(file.tables)) {
    const columns = metadata.tables.get(name);
    if (!columns || name === 'stores' || (rowCount += rows.length) > 250000) invalidFile();
    const ids = new Set<string>();
    for (const row of rows) {
      if (row.store_id !== file.store.id) invalidFile();
      if (Object.keys(row).some((key) => secretColumn(key) || !columns.some((c) => c.name === key)))
        invalidFile();
      for (const column of columns) {
        if (secretColumn(column.name) || column.identity) continue;
        if (!(column.name in row) || !validValue(row[column.name], column)) invalidFile();
      }
      if (typeof row.id === 'string') {
        if (ids.has(row.id.toLowerCase())) invalidFile();
        ids.add(row.id.toLowerCase());
      }
    }
  }
  // Check every FK against the FILE, not the live database. Even single-column
  // legacy FKs cannot reference another tenant or the new owner's live records.
  const indexes = new Map<string, Set<string>>();
  for (const fk of metadata.foreignKeys) {
    if (!file.tables[fk.child]) continue;
    const parents = fk.parent === 'stores' ? [file.store] : file.tables[fk.parent];
    if (!parents) invalidFile();
    const key = fk.parent + ':' + fk.references.join(',');
    if (!indexes.has(key))
      indexes.set(key, new Set(parents.map((row) => tuple(row, fk.references))));
    for (const row of file.tables[fk.child]) {
      if (fk.columns.some((c) => row[c] === null)) continue;
      const values = Object.fromEntries(fk.references.map((ref, i) => [ref, row[fk.columns[i]]]));
      if (!indexes.get(key)!.has(tuple(values, fk.references))) invalidFile();
    }
  }
  return file;
}
export function summary(file: StoreFile) {
  const count = (name: string) => file.tables[name]?.length ?? 0;
  return {
    sourceName: String(file.store.name),
    currency: String(file.store.currency),
    exportedAt: file.exportedAt,
    products: count('products'),
    suppliers: count('suppliers'),
    sales: count('sales'),
    purchases: count('purchases'),
    employees: count('employees'),
    memberships: count('loyalty_memberships'),
    openShifts: file.tables.shifts.filter((row) => row.status === 'open').length,
    totalRows: Object.values(file.tables).reduce((sum, rows) => sum + rows.length, 0),
    checksum: file.checksum,
  };
}
export async function assertEmpty(client: PoolClient, storeId: string, metadata: Catalog) {
  for (const name of metadata.tables.keys()) {
    if (
      [
        'stores',
        'roles',
        'employees',
        'devices',
        'device_records',
        'employee_roles',
        'audits',
      ].includes(name)
    )
      continue;
    if (
      (
        await client.query(`SELECT 1 FROM public.${quote(name)} WHERE store_id=$1 LIMIT 1`, [
          storeId,
        ])
      ).rowCount
    )
      throw new ConflictException(
        'Import is available only in a new empty store. Existing data will not be overwritten.',
      );
  }
  if ((await client.query('SELECT 1 FROM store_imports WHERE store_id=$1', [storeId])).rowCount)
    throw new ConflictException(
      'This store has already imported data. Create another empty store to import again.',
    );
  const staff = (
    await client.query('SELECT count(*)::int AS n FROM employees WHERE store_id=$1', [storeId])
  ).rows[0].n;
  if (staff !== 1)
    throw new ConflictException(
      'Import is available only in a new empty store. Existing data will not be overwritten.',
    );
}
export function insertionOrder(metadata: Catalog): string[] {
  const remaining = new Set([...metadata.tables.keys()].filter((n) => n !== 'stores'));
  const order: string[] = [];
  while (remaining.size) {
    const ready = [...remaining].filter(
      (name) =>
        !metadata.foreignKeys.some(
          (fk) =>
            fk.child === name &&
            fk.parent !== name &&
            remaining.has(fk.parent) &&
            !(name === 'markdown_units' && fk.parent === 'sale_items'),
        ),
    );
    if (!ready.length) invalidFile();
    for (const name of ready) {
      order.push(name);
      remaining.delete(name);
    }
  }
  return order;
}
// Order rows with self references (legacy product variants, batch origins, label
// replacements) before their children; cycles fail before any SQL is committed.
export function orderedRows(name: string, rows: Row[], metadata: Catalog): Row[] {
  const links = metadata.foreignKeys.filter((fk) => fk.child === name && fk.parent === name);
  if (!links.length) return rows;
  const remaining = new Set(rows),
    out: Row[] = [];
  while (remaining.size) {
    const ready = [...remaining].filter(
      (row) =>
        !links.some(
          (fk) =>
            !fk.columns.some((k) => row[k] === null) &&
            [...remaining].some(
              (parent) =>
                tuple(parent, fk.references) ===
                tuple(
                  Object.fromEntries(fk.references.map((ref, i) => [ref, row[fk.columns[i]]])),
                  fk.references,
                ),
            ),
        ),
    );
    if (!ready.length) invalidFile();
    for (const row of ready) {
      out.push(row);
      remaining.delete(row);
    }
  }
  return out;
}
