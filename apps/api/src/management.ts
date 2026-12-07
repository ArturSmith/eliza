import {
  Body,
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Database } from './database.js';
import { AccessGuard, type AuthRequest, parse, Require } from './security.js';
import { AuthModule } from './auth.js';
import { audits, deviceRecords, devices, employees, roles } from './schema.js';
@Controller()
@UseGuards(AccessGuard)
export class ManagementController {
  constructor(private database: Database) {}
  @Get('audit') @Require('audit.read') async audit(@Req() req: AuthRequest) {
    return this.database.db
      .select({
        id: audits.id,
        action: audits.action,
        entityId: audits.entityId,
        actor: employees.name,
        device: deviceRecords.name,
        details: audits.details,
        createdAt: audits.createdAt,
      })
      .from(audits)
      .innerJoin(employees, eq(audits.employeeId, employees.id))
      .innerJoin(deviceRecords, eq(audits.deviceId, deviceRecords.id))
      .where(eq(audits.storeId, req.context.store.id))
      .orderBy(desc(audits.createdAt))
      .limit(100);
  }
  @Get('employees') @Require('team.read') async team(@Req() req: AuthRequest) {
    return this.database.db
      .select({
        id: employees.id,
        name: employees.name,
        firstName: sql<string>`CASE WHEN ${req.context.user.permissions.includes('team.manage')} THEN ${employees.firstName} END`,
        lastName: sql<string>`CASE WHEN ${req.context.user.permissions.includes('team.manage')} THEN ${employees.lastName} END`,
        birthYear: sql<number>`CASE WHEN ${req.context.user.permissions.includes('team.manage')} THEN ${employees.birthYear} END`,
        gender: sql<string>`CASE WHEN ${req.context.user.permissions.includes('team.manage')} THEN ${employees.gender} END`,
        phone: sql<string>`CASE WHEN ${req.context.user.permissions.includes('team.manage')} THEN ${employees.phone} END`,
        email: sql<string>`COALESCE(${employees.email},'')`,
        roleId: employees.roleId,
        employeeCode: employees.employeeCode,
        hasPin: sql<boolean>`${employees.pinHash} IS NOT NULL`,
        hasQr: sql<boolean>`EXISTS (SELECT 1 FROM employee_qr_credentials ec WHERE ec.employee_id=${employees.id})`,
        roleIds: sql<
          string[]
        >`ARRAY(SELECT er.role_id::text FROM employee_roles er WHERE er.employee_id=${employees.id} ORDER BY CASE WHEN er.role_id=${employees.roleId} THEN 0 ELSE 1 END,er.role_id)`,
        roles: sql<
          string[]
        >`ARRAY(SELECT r2.name FROM employee_roles er JOIN roles r2 ON r2.id=er.role_id WHERE er.employee_id=${employees.id} ORDER BY CASE WHEN er.role_id=${employees.roleId} THEN 0 ELSE 1 END,r2.name)`,
        role: roles.name,
        active: employees.active,
        createdAt: employees.createdAt,
      })
      .from(employees)
      .innerJoin(roles, eq(employees.roleId, roles.id))
      .where(eq(employees.storeId, req.context.store.id));
  }
  @Get('devices') @Require('devices.manage') async list(@Req() req: AuthRequest) {
    return this.database.db
      .select({
        id: devices.id,
        name: devices.name,
        type: devices.type,
        active: devices.active,
        createdAt: devices.createdAt,
        locationMode: devices.locationMode,
        originLatitude: devices.originLatitude,
        originLongitude: devices.originLongitude,
        locationRadius: devices.locationRadius,
        locationVersion: devices.locationVersion,
      })
      .from(devices)
      .where(and(eq(devices.storeId, req.context.store.id), sql`${devices.removedAt} IS NULL`));
  }
  @Delete('devices/:id') @Require('devices.manage') async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { store, user, device } = req.context;
    await this.database.db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(devices)
        .where(
          and(eq(devices.id, id), eq(devices.storeId, store.id), sql`${devices.removedAt} IS NULL`),
        )
        .for('update');
      if (!target) throw new NotFoundException('Device not found.');
      const open = await tx.execute(
        sql`SELECT id FROM shifts WHERE device_id=${id} AND status='open' LIMIT 1`,
      );
      if (open.rowCount)
        throw new BadRequestException('Close the open cashier shift before removing this device.');
      await tx
        .update(devices)
        .set({ active: false, removedAt: new Date() })
        .where(eq(devices.id, id));
      await tx.execute(sql`DELETE FROM sessions WHERE device_id=${id}`);
      await tx.execute(sql`DELETE FROM pos_sessions WHERE device_id=${id}`);
      await tx.execute(sql`DELETE FROM price_tag_sessions WHERE device_id=${id}`);
      await tx.execute(sql`DELETE FROM pin_attempts WHERE device_id=${id}`);
      await tx.insert(audits).values({
        storeId: store.id,
        employeeId: user.id,
        deviceId: device.id,
        action: 'Device removed',
        entityId: id,
        details: { name: target.name, type: target.type },
      });
      await tx.delete(devices).where(eq(devices.id, id));
    });
    if (id === device.id) {
      for (const name of [
        'eliza_session',
        'eliza_device',
        'eliza_register',
        'eliza_pos_session',
        'eliza_price_tags_session',
      ])
        res.clearCookie(name, { path: '/api' });
    }
    return { ok: true };
  }
  @Patch('devices/:id') @Require('devices.manage') async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: unknown,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(120),
        active: z.boolean(),
        type: z.enum(['management', 'pos', 'price_tags', 'price_check']).optional(),
        locationMode: z.enum(['none', 'origin', 'places']).optional(),
        locationRadius: z.number().int().min(50).max(5000).optional(),
        locationVersion: z.number().int().positive().optional(),
        origin: z
          .object({
            latitude: z.number().finite().min(-90).max(90),
            longitude: z.number().finite().min(-180).max(180),
          })
          .strict()
          .optional(),
      }),
      input,
    );
    const { store, user, device } = req.context;
    const policy =
      body.locationMode !== undefined ||
      body.locationRadius !== undefined ||
      body.origin !== undefined;
    const result = await this.database.db.transaction(async (tx) => {
      if (policy) await tx.execute(sql`SELECT id FROM stores WHERE id=${store.id} FOR UPDATE`);
      const [old] = await tx
        .select()
        .from(devices)
        .where(
          and(eq(devices.id, id), eq(devices.storeId, store.id), sql`${devices.removedAt} IS NULL`),
        )
        .for('update');
      if (!old) throw new NotFoundException('Device not found.');
      if (policy && body.locationVersion !== old.locationVersion)
        throw new ConflictException('Location settings changed. Reload and try again.');
      const locationMode = body.locationMode ?? old.locationMode;
      const originLatitude = body.origin?.latitude ?? old.originLatitude,
        originLongitude = body.origin?.longitude ?? old.originLongitude;
      if (locationMode === 'origin' && originLatitude === null)
        throw new BadRequestException('Capture a location before enabling the first-place rule.');
      if (
        locationMode === 'places' &&
        !(await tx.execute(sql`SELECT id FROM device_locations WHERE store_id=${store.id} LIMIT 1`))
          .rowCount
      )
        throw new BadRequestException('Add an allowed place before enabling this rule.');
      const type = body.type ?? old.type;
      if (old.type === 'pos' && type !== 'pos') {
        const open = await tx.execute(
          sql`SELECT id FROM shifts WHERE device_id=${id} AND status='open' LIMIT 1`,
        );
        if (open.rowCount)
          throw new BadRequestException(
            'Close the open cashier shift before changing this device.',
          );
      }
      await tx
        .update(devices)
        .set({
          name: body.name,
          active: body.active,
          type,
          locationMode,
          originLatitude,
          originLongitude,
          locationRadius: body.locationRadius ?? old.locationRadius,
          locationVersion: policy ? old.locationVersion + 1 : old.locationVersion,
        })
        .where(eq(devices.id, id));
      if (old.type !== type || !body.active) {
        await tx.execute(sql`DELETE FROM sessions WHERE device_id=${id}`);
        await tx.execute(sql`DELETE FROM pos_sessions WHERE device_id=${id}`);
        await tx.execute(sql`DELETE FROM price_tag_sessions WHERE device_id=${id}`);
      }
      await tx.insert(audits).values({
        storeId: store.id,
        employeeId: user.id,
        deviceId: device.id,
        action: 'Device updated',
        entityId: id,
        details: {
          before: {
            name: old.name,
            active: old.active,
            type: old.type,
            locationMode: old.locationMode,
          },
          after: { ...body, type },
        },
      });
      return { ok: true };
    });
    if (id === device.id && body.type && body.type !== device.type)
      res.clearCookie('eliza_register', { path: '/api' });
    return result;
  }
}
@Module({ imports: [AuthModule], controllers: [ManagementController] })
export class ManagementModule {}
