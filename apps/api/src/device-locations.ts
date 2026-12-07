import {
  Body,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  ParseUUIDPipe,
  Req,
  Module,
  UseGuards,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthModule } from './auth.js';
import { AccessGuard, Require, parse, type AuthRequest } from './security.js';
import { Operations, audit } from './operations.js';
import { Database } from './database.js';
const placeSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
    radius: z.number().int().min(50).max(5000),
    version: z.number().int().positive().optional(),
  })
  .strict();
@Controller('device-locations')
@UseGuards(AccessGuard)
class DeviceLocationsController {
  constructor(
    private database: Database,
    private operations: Operations,
  ) {}
  @Get() @Require('devices.manage') async list(@Req() req: AuthRequest) {
    return (
      await this.database.pool.query(
        'SELECT id,name,latitude,longitude,radius,version FROM device_locations WHERE store_id=$1 ORDER BY name,id',
        [req.context.store.id],
      )
    ).rows;
  }
  @Post() @Require('devices.manage') async create(@Body() input: unknown, @Req() req: AuthRequest) {
    const b = parse(placeSchema, input),
      { store, user, device } = req.context;
    return this.operations.transaction(async (c) => {
      await c.query('SELECT id FROM stores WHERE id=$1 FOR UPDATE', [store.id]);
      const row = (
        await c.query(
          'INSERT INTO device_locations(store_id,name,latitude,longitude,radius,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,latitude,longitude,radius,version',
          [store.id, b.name, b.latitude, b.longitude, b.radius, user.id],
        )
      ).rows[0];
      await audit(
        c,
        { storeId: store.id, employeeId: user.id, deviceId: device.id },
        'Allowed location created',
        row.id,
        { name: b.name, radius: b.radius },
      );
      return row;
    });
  }
  @Patch(':id') @Require('devices.manage') async edit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: unknown,
    @Req() req: AuthRequest,
  ) {
    const b = parse(placeSchema.extend({ version: z.number().int().positive() }), input),
      { store, user, device } = req.context;
    return this.operations.transaction(async (c) => {
      await c.query('SELECT id FROM stores WHERE id=$1 FOR UPDATE', [store.id]);
      const old = (
        await c.query('SELECT * FROM device_locations WHERE id=$1 AND store_id=$2 FOR UPDATE', [
          id,
          store.id,
        ])
      ).rows[0];
      if (!old) throw new NotFoundException('Allowed location not found.');
      if (old.version !== b.version)
        throw new ConflictException('Location settings changed. Reload and try again.');
      const row = (
        await c.query(
          'UPDATE device_locations SET name=$3,latitude=$4,longitude=$5,radius=$6,version=version+1 WHERE id=$1 AND store_id=$2 RETURNING id,name,latitude,longitude,radius,version',
          [id, store.id, b.name, b.latitude, b.longitude, b.radius],
        )
      ).rows[0];
      await audit(
        c,
        { storeId: store.id, employeeId: user.id, deviceId: device.id },
        'Allowed location updated',
        id,
        { name: b.name, radius: b.radius },
      );
      return row;
    });
  }
  @Delete(':id') @Require('devices.manage') async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthRequest,
  ) {
    const { store, user, device } = req.context;
    return this.operations.transaction(async (c) => {
      await c.query('SELECT id FROM stores WHERE id=$1 FOR UPDATE', [store.id]);
      const old = (
        await c.query('SELECT name FROM device_locations WHERE id=$1 AND store_id=$2', [
          id,
          store.id,
        ])
      ).rows[0];
      if (!old) throw new NotFoundException('Allowed location not found.');
      const other = (
        await c.query('SELECT 1 FROM device_locations WHERE store_id=$1 AND id<>$2 LIMIT 1', [
          store.id,
          id,
        ])
      ).rowCount;
      if (
        !other &&
        (
          await c.query(
            "SELECT 1 FROM devices WHERE store_id=$1 AND active AND removed_at IS NULL AND location_mode='places' LIMIT 1",
            [store.id],
          )
        ).rowCount
      )
        throw new BadRequestException(
          'Add another allowed place or change device rules before removing the last place.',
        );
      await c.query('DELETE FROM device_locations WHERE id=$1 AND store_id=$2', [id, store.id]);
      await audit(
        c,
        { storeId: store.id, employeeId: user.id, deviceId: device.id },
        'Allowed location removed',
        id,
        { name: old.name },
      );
      return { ok: true };
    });
  }
}
@Module({
  imports: [AuthModule],
  controllers: [DeviceLocationsController],
  providers: [Operations],
})
export class DeviceLocationsModule {}
