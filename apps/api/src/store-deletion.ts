import { exportStoreFile } from './store-transfer-export.js';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Module,
  Post,
  Req,
  Res,
  UseGuards,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { PoolClient } from 'pg';
import { requireStoreOwner } from './store-owner.js';
import { z } from 'zod';
import { AuthModule, AuthService } from './auth.js';
import { AccessGuard, type AuthRequest, Require, parse, verifyPassword } from './security.js';
import { Operations } from './operations.js';

const identifier = (name: string) => '"' + name.replaceAll('"', '""') + '"';
async function storeTables(client: PoolClient): Promise<string[]> {
  return (
    await client.query(
      `SELECT table_name FROM information_schema.columns
     WHERE table_schema='public' AND column_name='store_id' ORDER BY table_name`,
    )
  ).rows.map((row) => row.table_name);
}

// Delete children first, keeping every FK active. Unknown dependency cycles fail
// closed and roll back; identifiers come only from trusted database metadata.
async function deletionOrder(client: PoolClient, names: string[]) {
  const edges = (
    await client.query(
      `SELECT t.relname AS child,p.relname AS parent FROM pg_constraint c
     JOIN pg_class t ON t.oid=c.conrelid JOIN pg_class p ON p.oid=c.confrelid
     WHERE c.contype='f' AND c.connamespace='public'::regnamespace`,
    )
  ).rows as { child: string; parent: string }[];
  const remaining = new Set(names),
    order: string[] = [];
  while (remaining.size) {
    const leaves = [...remaining].filter(
      (table) =>
        !edges.some(
          (edge) =>
            edge.parent === table &&
            edge.child !== table &&
            remaining.has(edge.child) &&
            // The nullable mutable link is cleared explicitly before deleting history.
            !(edge.child === 'markdown_units' && edge.parent === 'sale_items'),
        ),
    );
    if (!leaves.length)
      throw new ConflictException(
        'Store deletion is blocked by a database dependency. No data was deleted.',
      );
    for (const table of leaves) {
      order.push(table);
      remaining.delete(table);
    }
  }
  return order;
}

@Controller('store-profile')
@UseGuards(AccessGuard)
class StoreDeletionController {
  constructor(
    private operations: Operations,
    private auth: AuthService,
  ) {}

  @Get('deletion-export')
  @Require('settings.manage')
  async export(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.operations.transaction(async (client) => {
      return exportStoreFile(client, req);
    });
  }

  @Post('delete')
  @HttpCode(200)
  @Require('settings.manage')
  async delete(
    @Body() input: unknown,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parse(
      z
        .object({
          storeId: z.string().uuid(),
          name: z.string().min(1).max(120),
          version: z.number().int().positive(),
          password: z.string().min(1).max(1024),
        })
        .strict(),
      input,
    );
    if (body.storeId !== req.context.store.id)
      throw new ForbiddenException('Only the current store can be deleted.');
    await this.auth.limit('store-deletion:' + req.context.store.id + ':' + req.context.user.id);
    await this.operations.transaction(async (client) => {
      const account = await requireStoreOwner(client, req);
      if (!(await verifyPassword(body.password, account.password_hash)))
        throw new UnauthorizedException('Password is incorrect.');
      const store = (
        await client.query(
          'SELECT name,settings_version,organization_id FROM stores WHERE id=$1 FOR UPDATE',
          [body.storeId],
        )
      ).rows[0];
      if (!store) throw new ConflictException('This store no longer exists.');
      if (body.name !== store.name || body.version !== store.settings_version)
        throw new ConflictException(
          'Store details changed or the name does not match. Reload settings and try again.',
        );
      await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [
        store.organization_id,
      ]);
      const order = await deletionOrder(client, await storeTables(client));
      await client.query("SELECT set_config('eliza.deleting_store',$1,true)", [body.storeId]);
      await client.query('UPDATE markdown_units SET sale_item_id=NULL WHERE store_id=$1', [
        body.storeId,
      ]);
      for (const table of ['sessions', 'pos_sessions', 'price_tag_sessions', 'pin_attempts']) {
        await client.query(
          `DELETE FROM ${identifier(table)} WHERE device_id IN (SELECT id FROM devices WHERE store_id=$1)`,
          [body.storeId],
        );
      }
      for (const table of order)
        await client.query(`DELETE FROM public.${identifier(table)} WHERE store_id=$1`, [
          body.storeId,
        ]);
      await client.query('DELETE FROM stores WHERE id=$1', [body.storeId]);
      await client.query(
        'DELETE FROM organizations WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM stores WHERE organization_id=$1)',
        [store.organization_id],
      );
    });
    for (const name of [
      'eliza_session',
      'eliza_device',
      'eliza_register',
      'eliza_pos_session',
      'eliza_price_tags_session',
    ])
      res.clearCookie(name, { path: '/api' });
    res.setHeader('Cache-Control', 'no-store');
    return { deleted: true };
  }
}
@Module({ imports: [AuthModule], controllers: [StoreDeletionController], providers: [Operations] })
export class StoreDeletionModule {}
