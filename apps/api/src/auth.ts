import {
  readPosition,
  checkDeviceLocation,
  checkStoreLocation,
  locationAccessEnabled,
} from './device-location.js';
import { readOnboarding, saveOnboarding } from './onboarding.js';
import {
  Body,
  ConflictException,
  ForbiddenException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Injectable,
  Module,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { and, eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { loginSchema, permissions, setupSchema, cashierPermissions } from '@eliza/contracts';
import { Database } from './database.js';
import { setupAuthorized, registrationEnabled } from './production.js';
import {
  AccessGuard,
  type AuthRequest,
  cookie,
  hash,
  parse,
  passwordHash,
  token,
  verifyPassword,
} from './security.js';
import { audits, devices, employees, organizations, roles, sessions, stores } from './schema.js';
@Injectable()
export class AuthService {
  constructor(private database: Database) {}
  async limit(ip: string) {
    await this.database.pool.query('DELETE FROM auth_attempts WHERE expires_at < now()');
    const result = await this.database.pool.query(
      `INSERT INTO auth_attempts(key,count,expires_at) VALUES($1,1,now()+interval '10 minutes')
       ON CONFLICT(key) DO UPDATE SET
         count=CASE WHEN auth_attempts.expires_at < now() THEN 1 ELSE auth_attempts.count+1 END,
         expires_at=CASE WHEN auth_attempts.expires_at < now() THEN now()+interval '10 minutes' ELSE auth_attempts.expires_at END
       RETURNING count`,
      [hash(ip)],
    );
    if (result.rows[0].count > 20)
      throw new HttpException('Too many attempts. Try again in ten minutes.', 429);
  }
  // Attempts are counted before the password check, so simultaneous guesses cannot slip past
  // the limit. A correct password gives its attempt back: staff in one shop share an address.
  async verifiedLogin(ip: string, input: unknown) {
    await this.limit(ip);
    const user = await this.login(input);
    await this.database.pool.query(
      'UPDATE auth_attempts SET count=count-1 WHERE key=$1 AND count>0',
      [hash(ip)],
    );
    return user;
  }
  async setup(input: unknown) {
    return this.createOwner(parse(setupSchema, input), true);
  }
  async register(input: unknown) {
    if (!registrationEnabled())
      throw new ForbiddenException('Store registration is currently disabled.');
    return this.createOwner(parse(setupSchema, input), false);
  }
  private async createOwner(body: ReturnType<typeof setupSchema.parse>, bootstrap: boolean) {
    const encoded = await passwordHash(body.password);
    try {
      return await this.database.db.transaction(async (tx) => {
        if (bootstrap) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(734101)`);
          if ((await tx.select().from(organizations).limit(1)).length)
            throw new ConflictException(
              'This application has already been set up. Please sign in.',
            );
        }
        const existing = await tx
          .select({ id: employees.id })
          .from(employees)
          .where(sql`lower(${employees.email}) = ${body.email}`)
          .limit(1);
        if (existing.length)
          throw new ConflictException('An account with this email already exists. Please sign in.');
        const [org] = await tx.insert(organizations).values({ name: body.storeName }).returning();
        const [store] = await tx
          .insert(stores)
          .values({
            organizationId: org.id,
            name: body.storeName,
            currency: body.currency,
            timezone: body.timezone,
          })
          .returning();
        const [ownerRole] = await tx
          .insert(roles)
          .values({ storeId: store.id, name: 'Owner', permissions: [...permissions] })
          .returning();
        const [generalRole] = await tx
          .insert(roles)
          .values({ storeId: store.id, name: 'General employee', permissions: [] })
          .returning();
        await tx.insert(roles).values([
          {
            storeId: store.id,
            name: 'Manager',
            permissions: permissions.filter((p) => !['settings.manage', 'team.manage'].includes(p)),
          },
          { storeId: store.id, name: 'Cashier', permissions: cashierPermissions },
          { storeId: store.id, name: 'Receiving clerk', permissions: ['purchases.quick_receive'] },
        ]);
        const [owner] = await tx
          .insert(employees)
          .values({
            storeId: store.id,
            roleId: ownerRole.id,
            name: body.ownerName,
            employeeCode: 'OWNER',
            email: body.email,
            passwordHash: encoded,
          })
          .returning();
        await tx.execute(
          sql`INSERT INTO employee_roles(employee_id,role_id,store_id) VALUES(${owner.id},${ownerRole.id},${store.id}),(${owner.id},${generalRole.id},${store.id})`,
        );
        return { id: owner.id, storeId: store.id };
      });
    } catch (error) {
      const failure = error as {
        code?: string;
        constraint?: string;
        cause?: { code?: string; constraint?: string };
      };
      const duplicate = failure.cause ?? failure;
      if (duplicate.code === '23505' && duplicate.constraint === 'employees_email_key')
        throw new ConflictException('An account with this email already exists. Please sign in.');
      throw error;
    }
  }
  async login(input: unknown) {
    const body = parse(loginSchema, input);
    const [user] = await this.database.db
      .select()
      .from(employees)
      .where(eq(employees.email, body.email));
    const valid = await verifyPassword(
      body.password,
      user?.passwordHash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`,
    );
    if (!user || !user.active || !valid)
      throw new UnauthorizedException('Email or password is incorrect.');
    return user;
  }
  async issue(
    user: { id: string; storeId: string },
    req: Request,
    res: Response,
    environment: 'management' | 'pos' | 'price_tags' | 'price_check' = 'management',
  ) {
    const secret = token(),
      newDeviceToken = token();
    const client = await this.database.pool.connect();
    let device: any,
      isNew = false;
    try {
      await client.query('BEGIN');
      await checkStoreLocation(client, req, user.storeId, true);
      const actor = (
        await client.query(
          `SELECT e.id FROM employees e WHERE e.id=$1 AND e.store_id=$2 AND e.active FOR SHARE`,
          [user.id, user.storeId],
        )
      ).rows[0];
      if (!actor) throw new UnauthorizedException('Your access changed. Sign in again.');
      const assigned = (
        await client.query(
          `SELECT r.permissions FROM roles r WHERE r.store_id=$1 AND (r.id=(SELECT role_id FROM employees WHERE id=$2) OR EXISTS(SELECT 1 FROM employee_roles er WHERE er.employee_id=$2 AND er.role_id=r.id AND er.store_id=$1)) FOR SHARE OF r`,
          [user.storeId, user.id],
        )
      ).rows;
      const access = [...new Set(assigned.flatMap((r) => r.permissions))];
      device = (
        await client.query(
          `SELECT * FROM devices WHERE store_id=$1 AND removed_at IS NULL AND (token_hash=$2 OR token_hash=$3)
        ORDER BY CASE WHEN token_hash=$2 THEN 0 ELSE 1 END LIMIT 1 FOR UPDATE`,
          [user.storeId, hash(cookie(req, 'eliza_register')), hash(cookie(req, 'eliza_device'))],
        )
      ).rows[0];
      if (device && !device.active)
        throw new UnauthorizedException('This device has been blocked. Contact the store owner.');
      if (device && device.type !== environment)
        throw new UnauthorizedException(
          'This device is assigned to another workspace. Ask a manager to change it in Devices.',
        );
      if (device) await checkDeviceLocation(client, req, device);
      else {
        if (!access.includes('devices.manage'))
          throw new ForbiddenException(
            'A manager must connect new devices. Ask your manager to connect this browser first.',
          );
        const position =
          !locationAccessEnabled() || process.env.ELIZA_DESKTOP === 'true'
            ? null
            : readPosition(req);
        const names = {
          management: 'Management browser',
          pos: 'Checkout',
          price_tags: 'Price Tags',
          price_check: 'Price checker',
        };
        device = (
          await client.query(
            `INSERT INTO devices(store_id,name,type,token_hash,location_mode,origin_latitude,origin_longitude)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
            [
              user.storeId,
              names[environment],
              environment,
              hash(newDeviceToken),
              position ? 'origin' : 'none',
              position?.latitude ?? null,
              position?.longitude ?? null,
            ],
          )
        ).rows[0];
        isNew = true;
        await client.query(
          `INSERT INTO audits(store_id,employee_id,device_id,action,entity_id,details) VALUES($1,$2,$3,'Device registered',$3,$4)`,
          [
            user.storeId,
            user.id,
            device.id,
            JSON.stringify({
              name: device.name,
              type: device.type,
              locationMode: device.location_mode,
            }),
          ],
        );
      }
      if (environment === 'management')
        await client.query(
          "INSERT INTO sessions(token_hash,employee_id,device_id,expires_at) VALUES($1,$2,$3,now()+interval '12 hours')",
          [hash(secret), user.id, device.id],
        );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    const options = {
      httpOnly: true,
      sameSite: 'strict' as const,
      secure: process.env.NODE_ENV === 'production' && process.env.ELIZA_DESKTOP !== 'true',
      path: '/api',
    };
    if (environment === 'management')
      res.cookie('eliza_session', secret, { ...options, maxAge: 12 * 3600_000 });
    else res.clearCookie('eliza_session', { path: '/api' });
    const deviceSecret = isNew
      ? newDeviceToken
      : device.token_hash === hash(cookie(req, 'eliza_register'))
        ? cookie(req, 'eliza_register')
        : cookie(req, 'eliza_device');
    res.cookie('eliza_device', deviceSecret, { ...options, maxAge: 365 * 86400_000 });
    res.clearCookie('eliza_register', { path: '/api' });
    if (isNew || environment === 'management')
      for (const name of ['eliza_pos_session', 'eliza_price_tags_session'])
        res.clearCookie(name, { path: '/api' });
    return {
      ok: true,
      environment,
      path:
        environment === 'management'
          ? '/'
          : environment === 'pos'
            ? '/pos'
            : environment === 'price_tags'
              ? '/price-tags'
              : '/price-check',
    };
  }
}
@Controller('auth')
export class AuthController {
  constructor(
    private database: Database,
    private auth: AuthService,
  ) {}
  @Get('device-environment') async environment(@Req() req: Request) {
    const register = cookie(req, 'eliza_register'),
      management = cookie(req, 'eliza_device');
    if (!register && !management)
      return { type: 'management', registered: false, locationRequired: false };
    const device = (
      await this.database.pool.query(
        `SELECT d.type,d.active,d.location_mode,s.location_required FROM devices d JOIN stores s ON s.id=d.store_id WHERE d.removed_at IS NULL AND (d.token_hash=$1 OR d.token_hash=$2)
      ORDER BY CASE WHEN d.token_hash=$1 THEN 0 ELSE 1 END LIMIT 1`,
        [hash(register), hash(management)],
      )
    ).rows[0];
    return {
      type: device?.type ?? 'management',
      registered: !!device,
      blocked: device ? !device.active : false,
      locationRequired:
        locationAccessEnabled() &&
        !!device?.active &&
        (device.location_required ||
          (device.location_mode !== 'none' && process.env.ELIZA_DESKTOP !== 'true')),
    };
  }
  @Get('location-check') async locationCheck(@Req() req: Request) {
    const device = (
      await this.database.pool.query(
        `SELECT * FROM devices WHERE removed_at IS NULL AND active AND (token_hash=$1 OR token_hash=$2)
      ORDER BY CASE WHEN token_hash=$1 THEN 0 ELSE 1 END LIMIT 1`,
        [hash(cookie(req, 'eliza_register')), hash(cookie(req, 'eliza_device'))],
      )
    ).rows[0];
    if (!device) throw new UnauthorizedException('Please sign in to continue.');
    await checkDeviceLocation(this.database.pool, req, device);
    return { ok: true };
  }
  @Get('status') async status() {
    return {
      registrationEnabled: registrationEnabled(),
      needsSetup:
        (await this.database.db.select({ id: organizations.id }).from(organizations).limit(1))
          .length === 0,
    };
  }
  @Post('setup') async setup(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.limit(req.ip ?? 'local');
    if (!setupAuthorized(req.headers['x-eliza-setup-token']))
      throw new ForbiddenException(
        'A valid setup token is required. Contact the deployment administrator.',
      );
    if (locationAccessEnabled() && process.env.ELIZA_DESKTOP !== 'true') readPosition(req);
    const user = await this.auth.setup(body);
    return this.auth.issue(user, req, res);
  }
  @Post('register') async register(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.limit(req.ip ?? 'local');
    if (!registrationEnabled())
      throw new ForbiddenException('Store registration is currently disabled.');
    if (locationAccessEnabled() && process.env.ELIZA_DESKTOP !== 'true') readPosition(req);
    const user = await this.auth.register(body);
    return this.auth.issue(user, req, res);
  }
  @Post('login') @HttpCode(200) async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.auth.verifiedLogin(req.ip ?? 'local', body);
    const input = parse(
      z.object({
        environment: z
          .enum(['management', 'pos', 'price_tags', 'price_check'])
          .default('management'),
      }),
      body,
    );
    return this.auth.issue(user, req, res, input.environment);
  }
  @Post('reclaim-device') @HttpCode(200) async reclaimDevice(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.auth.verifiedLogin(req.ip ?? 'local', body);
    const registerToken = cookie(req, 'eliza_register');
    const managementToken = cookie(req, 'eliza_device');
    let deviceToken = registerToken || managementToken;
    if (!deviceToken) throw new UnauthorizedException('This browser is not an enrolled device.');
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const device = (
        await client.query(
          'SELECT id,store_id,type,active,token_hash FROM devices WHERE token_hash=$1 OR token_hash=$2 ORDER BY CASE WHEN token_hash=$1 THEN 0 ELSE 1 END LIMIT 1 FOR UPDATE',
          [hash(registerToken), hash(managementToken)],
        )
      ).rows[0];
      if (device?.token_hash === hash(managementToken)) deviceToken = managementToken;
      if (!device || device.store_id !== user.storeId || !device.active)
        throw new UnauthorizedException('This device cannot be switched to Management.');
      const role = (
        await client.query(
          "SELECT (SELECT COALESCE(jsonb_agg(DISTINCT p.value),'[]'::jsonb) FROM employee_roles er JOIN roles rr ON rr.id=er.role_id AND rr.store_id=er.store_id CROSS JOIN LATERAL jsonb_array_elements_text(rr.permissions) p(value) WHERE er.employee_id=e.id AND er.store_id=e.store_id) AS permissions FROM employees e JOIN roles r ON r.id=e.role_id AND r.store_id=e.store_id WHERE e.id=$1 AND e.store_id=$2 AND e.active",
          [user.id, user.storeId],
        )
      ).rows[0];
      if (!role?.permissions.includes('devices.manage'))
        throw new ForbiddenException('Only a manager can change this device environment.');
      if (
        (
          await client.query("SELECT id FROM shifts WHERE device_id=$1 AND status='open' LIMIT 1", [
            device.id,
          ])
        ).rowCount
      )
        throw new ConflictException(
          'Close the open cashier shift before switching this device to Management.',
        );
      await client.query("UPDATE devices SET type='management' WHERE id=$1", [device.id]);
      await client.query('DELETE FROM sessions WHERE device_id=$1', [device.id]);
      await client.query('DELETE FROM pos_sessions WHERE device_id=$1', [device.id]);
      await client.query('DELETE FROM price_tag_sessions WHERE device_id=$1', [device.id]);
      await client.query(
        "INSERT INTO audits(store_id,employee_id,device_id,action,entity_id,details) VALUES($1,$2,$3,'Device environment changed',$3,$4)",
        [user.storeId, user.id, device.id, JSON.stringify({ from: device.type, to: 'management' })],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const result = await this.auth.issue(user, req, res);
    res.cookie('eliza_device', deviceToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production' && process.env.ELIZA_DESKTOP !== 'true',
      path: '/api',
      maxAge: 365 * 86400_000,
    });
    res.clearCookie('eliza_register', { path: '/api' });
    res.clearCookie('eliza_pos_session', { path: '/api' });
    res.clearCookie('eliza_price_tags_session', { path: '/api' });
    return result;
  }
  @Get('onboarding') @UseGuards(AccessGuard) onboarding(@Req() req: AuthRequest) {
    return readOnboarding(this.database.pool, {
      storeId: req.context.store.id,
      employeeId: req.context.user.id,
    });
  }
  @Post('onboarding') @UseGuards(AccessGuard) saveOnboarding(
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return saveOnboarding(
      this.database.pool,
      { storeId: req.context.store.id, employeeId: req.context.user.id },
      body,
    );
  }
  @Get('session') @UseGuards(AccessGuard) session(@Req() req: AuthRequest) {
    return req.context;
  }
  @Post('logout') @HttpCode(200) async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.database.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, hash(cookie(req, 'eliza_session'))));
    res.clearCookie('eliza_session', { path: '/api' });
    return { ok: true };
  }
}
@Module({
  controllers: [AuthController],
  providers: [AuthService, AccessGuard],
  exports: [AccessGuard, AuthService],
})
export class AuthModule {}
