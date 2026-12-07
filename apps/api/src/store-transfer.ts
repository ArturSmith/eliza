import {
  BadRequestException,
  Body,
  ConflictException,
  ForbiddenException,
  Controller,
  Get,
  HttpCode,
  Module,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthModule } from './auth.js';
import { Operations, audit } from './operations.js';
import {
  AccessGuard,
  type AuthRequest,
  Require,
  hash,
  parse,
  passwordHash,
  token,
} from './security.js';
import { requireStoreOwner } from './store-owner.js';
import { exportStoreFile } from './store-transfer-export.js';
import { permissions, scaleBarcodeSchema, tagDesignSchema } from '@eliza/contracts';
import {
  assertEmpty,
  catalog,
  insertionOrder,
  invalidFile,
  orderedRows,
  quote,
  secretColumn,
  summary,
  validateFile,
  type Row,
} from './store-transfer-data.js';

@Controller('store-transfer')
@UseGuards(AccessGuard)
class StoreTransferController {
  constructor(private operations: Operations) {}
  @Get('export')
  @Require('settings.manage')
  async export(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.operations.transaction(async (client) => {
      return exportStoreFile(client, req);
    });
  }
  @Post('preview')
  @HttpCode(200)
  @Require('settings.manage')
  async preview(@Body() input: unknown, @Req() req: AuthRequest) {
    return this.operations.transaction(async (client) => {
      await requireStoreOwner(client, req);
      const metadata = await catalog(client);
      const file = validateFile(input, metadata);
      await assertEmpty(client, req.context.store.id, metadata);
      insertionOrder(metadata);
      return {
        ...summary(file),
        targetName: req.context.store.name,
        targetStoreId: req.context.store.id,
      };
    });
  }
  @Post('import')
  @HttpCode(200)
  @Require('settings.manage')
  async import(@Body() input: unknown, @Req() req: AuthRequest) {
    const body = parse(
      z
        .object({
          requestId: z.string().uuid(),
          targetStoreId: z.string().uuid(),
          checksum: z.string(),
          file: z.unknown(),
        })
        .strict(),
      input,
    );
    if (body.targetStoreId !== req.context.store.id)
      throw new ForbiddenException('The current store changed. Reload settings before importing.');
    try {
      return await this.operations.transaction(async (client) => {
        await requireStoreOwner(client, req);
        const target = req.context.store.id;
        await client.query('SELECT id FROM stores WHERE id=$1 FOR UPDATE', [target]);
        const prior = (
          await client.query(
            'SELECT request_id,file_checksum,summary FROM store_imports WHERE store_id=$1',
            [target],
          )
        ).rows[0];
        if (prior) {
          if (prior.request_id === body.requestId && prior.file_checksum === body.checksum)
            return prior.summary;
          throw new ConflictException(
            'This store has already imported data. Create another empty store to import again.',
          );
        }
        const metadata = await catalog(client),
          file = validateFile(body.file, metadata);
        if (body.checksum !== file.checksum) invalidFile();
        await assertEmpty(client, target, metadata);
        const order = insertionOrder(metadata);
        const ids = new Map<string, string>([[String(file.store.id).toLowerCase(), target]]);
        const remap = (id: string) => {
          const key = id.toLowerCase();
          if (!ids.has(key)) ids.set(key, randomUUID());
          return ids.get(key)!;
        };
        for (const [name, rows] of Object.entries(file.tables))
          for (const row of rows)
            for (const c of metadata.tables.get(name)!)
              if (
                c.type === 'uuid' &&
                c.name !== 'customer_subject' &&
                typeof row[c.name] === 'string'
              )
                remap(String(row[c.name]));
        const existingRoles = (
          await client.query('SELECT id,name FROM roles WHERE store_id=$1', [target])
        ).rows;
        const mappedRoles = new Set<string>();
        for (const role of file.tables.roles) {
          if (
            !Array.isArray(role.permissions) ||
            !role.permissions.every((p) => (permissions as readonly unknown[]).includes(p))
          )
            invalidFile();
          const existing = existingRoles.find((r) => r.name === role.name);
          if (existing) {
            ids.set(String(role.id).toLowerCase(), existing.id);
            mappedRoles.add(String(role.id));
          }
        }
        const jsonRemap = (value: unknown, depth = 0): unknown => {
          if (depth > 40) invalidFile();
          if (typeof value === 'string') return ids.get(value.toLowerCase()) ?? value;
          if (Array.isArray(value)) return value.map((v) => jsonRemap(v, depth + 1));
          if (value && typeof value === 'object')
            return Object.fromEntries(
              Object.entries(value).map(([k, v]) => [k, jsonRemap(v, depth + 1)]),
            );
          return value;
        };
        // Credentials are generated from fresh random secrets and never restored.
        const inaccessiblePassword = await passwordHash(token());
        const usedCodes = new Set(
          (
            await client.query('SELECT employee_code FROM employees WHERE store_id=$1', [target])
          ).rows.map((row) => row.employee_code),
        );
        const markdownLinks: { id: string; saleId: string }[] = [],
          messageSequences = new Map<string, string>();
        await client.query("SELECT set_config('eliza.importing_store',$1,true)", [target]);
        for (const name of order) {
          for (const original of orderedRows(name, file.tables[name], metadata)) {
            if (name === 'roles' && mappedRoles.has(String(original.id))) continue;
            const row: Row = {};
            for (const c of metadata.tables.get(name)!) {
              if (c.identity) continue;
              let value = original[c.name];
              if (secretColumn(c.name)) {
                if (c.name === 'password_hash') value = inaccessiblePassword;
                else if (c.name === 'card_token') value = token();
                else if (c.name === 'token_hash' || c.name === 'request_hash')
                  value = hash(token());
                else if (c.nullable) value = null;
                else invalidFile();
              } else if (c.name === 'store_id') value = target;
              else if (
                c.type === 'uuid' &&
                typeof value === 'string' &&
                c.name !== 'customer_subject'
              )
                value = remap(value);
              else if (c.type === 'jsonb')
                value = value === null ? null : JSON.stringify(jsonRemap(value));
              else if (c.type === 'bytea') {
                if (
                  !value ||
                  typeof value !== 'object' ||
                  typeof (value as Row).$binary !== 'string'
                )
                  invalidFile();
                value = Buffer.from((value as Row).$binary as string, 'base64');
              }
              row[c.name] = value;
            }
            if (name === 'employees') {
              row.email = null;
              row.pin_hash = null;
              row.active = false;
              if (usedCodes.has(row.employee_code))
                row.employee_code =
                  'IMP-' + String(row.id).replaceAll('-', '').slice(0, 12).toUpperCase();
              usedCodes.add(row.employee_code);
            }
            if (name === 'devices') {
              row.active = false;
              row.location_mode = 'none';
              row.origin_latitude = null;
              row.origin_longitude = null;
              row.location_version = 1;
            }
            if (name === 'markdown_units') {
              if (row.sale_item_id)
                markdownLinks.push({ id: String(row.id), saleId: String(row.sale_item_id) });
              row.sale_item_id = null;
              row.barcode = (
                await client.query('SELECT next_markdown_barcode() AS value')
              ).rows[0].value;
            }
            const columns = Object.keys(row);
            const result = await client.query(
              `INSERT INTO public.${quote(name)}(${columns.map(quote).join(',')}) VALUES(${columns.map((_, i) => '$' + (i + 1)).join(',')})${name === 'device_records' ? ' ON CONFLICT(id) DO NOTHING' : ''}${name === 'ai_messages' ? ' RETURNING seq' : ''}`,
              columns.map((c) => row[c]),
            );
            if (name === 'ai_messages')
              messageSequences.set(String(original.seq), String(result.rows[0].seq));
          }
        }
        for (const link of markdownLinks)
          await client.query(
            'UPDATE markdown_units SET sale_item_id=$1 WHERE id=$2 AND store_id=$3',
            [link.saleId, link.id, target],
          );
        for (const conversation of file.tables.ai_conversations)
          await client.query(
            'UPDATE ai_conversations SET summary_through_seq=$1 WHERE id=$2 AND store_id=$3',
            [
              messageSequences.get(String(conversation.summary_through_seq)) ?? '0',
              remap(String(conversation.id)),
              target,
            ],
          );
        // Preserve the new store name and account. Restore all other store settings.
        if (
          typeof file.store.currency !== 'string' ||
          !/^[A-Z]{3}$/.test(file.store.currency) ||
          typeof file.store.timezone !== 'string'
        )
          invalidFile();
        try {
          new Intl.DateTimeFormat('en', { timeZone: file.store.timezone }).format();
        } catch {
          invalidFile();
        }
        scaleBarcodeSchema.parse(file.store.scale_barcode);
        tagDesignSchema.parse(file.store.tag_design);
        const settings = metadata.tables
          .get('stores')!
          .filter(
            (c) =>
              ![
                'id',
                'organization_id',
                'name',
                'settings_version',
                'location_required',
                'location_policy_version',
              ].includes(c.name),
          );
        await client.query(
          `UPDATE stores SET ${settings.map((c, i) => quote(c.name) + '=$' + (i + 2)).join(',')},settings_version=settings_version+1 WHERE id=$1`,
          [
            target,
            ...settings.map((c) =>
              c.type === 'jsonb' ? JSON.stringify(file.store[c.name]) : file.store[c.name],
            ),
          ],
        );
        const counters: Record<string, string> = {};
        for (const [kind, table, column, prefix] of [
          ['sale', 'sales', 'receipt_number', 'E'],
          ['refund', 'refunds', 'number', 'RF'],
          ['purchase', 'purchases', 'number', 'PO'],
          ['receipt', 'goods_receipts', 'number', 'GR'],
        ]) {
          let max = 0n;
          for (const row of file.tables[table]) {
            const match = String(row[column]).match(new RegExp('^' + prefix + '-([0-9]{1,18})$'));
            if (match && BigInt(match[1]) > max) max = BigInt(match[1]);
          }
          counters[kind] = max.toString();
        }
        const result = { ...summary(file), imported: true, targetName: req.context.store.name };
        await client.query(
          'INSERT INTO store_imports(store_id,request_id,file_checksum,source_name,summary,number_counters) VALUES($1,$2,$3,$4,$5,$6)',
          [
            target,
            body.requestId,
            body.checksum,
            file.store.name,
            JSON.stringify(result),
            JSON.stringify(counters),
          ],
        );
        await audit(
          client,
          { storeId: target, employeeId: req.context.user.id, deviceId: req.context.device.id },
          'Store data imported',
          target,
          { sourceName: file.store.name, fileChecksum: file.checksum, rows: result.totalRows },
        );
        return result;
      });
    } catch (error) {
      if (
        error instanceof z.ZodError ||
        ['23502', '23503', '23505', '23514', '22P02', '22007', '22008', '22003'].includes(
          (error as { code?: string }).code ?? '',
        )
      )
        throw new BadRequestException('The file contains inconsistent data. Nothing was imported.');
      throw error;
    }
  }
}
@Module({ imports: [AuthModule], controllers: [StoreTransferController], providers: [Operations] })
export class StoreTransferModule {}
