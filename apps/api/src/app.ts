import { PurchaseCashModule } from './purchase-cash.js';
import { DeviceLocationsModule } from './device-locations.js';
import { deviceLocationMiddleware, DeviceLocationError } from './device-location.js';
import { cookie, hash } from './security.js';
import { LoyaltyModule, customerServiceAuthorized } from './loyalty.js';
import { ReplenishmentModule } from './replenishment.js';
import { PurchaseDocumentError } from './purchase-document-error.js';
import 'reflect-metadata';
import {
  Catch,
  Controller,
  ExceptionFilter,
  ArgumentsHost,
  Get,
  HttpException,
  ServiceUnavailableException,
  Module,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { validateProduction } from './production.js';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import type { Request, Response, NextFunction } from 'express';
import { expectedMigrations } from './migration-health.js';
import { randomUUID } from 'node:crypto';
import { Database, DatabaseModule } from './database.js';
import { AuthModule } from './auth.js';
import { CatalogModule } from './catalog.js';
import { PriceActionsModule } from './price-actions.js';
import { PromotionsModule } from './promotions.js';
import { PricingReportModule } from './pricing-report.js';
import { StockCountsModule } from './stock-counts.js';
import { InventoryModule } from './inventory.js';
import { ManagementModule } from './management.js';
import { TeamModule } from './team.js';
import { RegisterModule } from './register.js';
import { RefundModule } from './refunds.js';
import { StoreTransferModule } from './store-transfer.js';
import { StoreDeletionModule } from './store-deletion.js';
import { StoreSettingsModule } from './store-settings.js';
import { GrossProfitModule } from './gross-profit.js';
import { FinancialMetricsModule } from './financial-metrics.js';
import { AnalyticsModule } from './analytics.js';
import { OwnerDashboardModule } from './owner-dashboard.js';
import { SalesSummaryModule } from './sales-summary.js';
import { PurchasingModule } from './purchasing.js';
import { PhoneScannerModule } from './phone-scanner.js';
import { QuickReceiptsModule } from './quick-receipts.js';
import { ScannedDocumentsModule } from './scanned-documents.js';
import { AiAgentModule } from './ai-agent.js';
import { CheckoutModule } from './checkout.js';
import { ExpensesModule } from './expenses.js';
import { PriceTagsModule } from './price-tags.js';
import { PriceCheckModule } from './price-check.js';
import { StoreLayoutModule } from './store-layout.js';
@Catch()
class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      res.status(error.getStatus()).json({
        message: error.message,
        ...(error instanceof DeviceLocationError ? { code: error.code } : {}),
        ...(error instanceof PurchaseDocumentError ? { details: error.details } : {}),
      });
      return;
    }
    const err = error as {
      code?: string;
      type?: string;
      cause?: { code?: string };
      stack?: string;
    };
    const code = err.code ?? err.cause?.code;
    // Previously surfaced as an opaque 500, which told the user nothing about
    // what to do next.
    if (err.type === 'entity.too.large') {
      res
        .status(413)
        .json({ message: 'This upload is too large. Use a smaller or lower-resolution file.' });
      return;
    }
    if (code === '23505') {
      res.status(409).json({
        message:
          'This code or record is already registered. Check the employee code, SKU, PLU, email, or barcode.',
      });
      return;
    }
    if (code === '23514' || code === '22003') {
      res.status(400).json({ message: 'This value is outside the allowed range.' });
      return;
    }
    console.error(
      JSON.stringify({
        level: 'error',
        requestId: res.getHeader('X-Request-Id'),
        stack: err.stack,
      }),
    );
    res
      .status(500)
      .json({ message: 'Something went wrong. Your change was not confirmed. Please try again.' });
  }
}
@Controller('health')
class HealthController {
  constructor(private database: Database) {}
  @Get() async health() {
    try {
      const applied = (
        await this.database.pool.query('SELECT name,checksum FROM schema_migrations')
      ).rows;
      if (
        !expectedMigrations.every((m) =>
          applied.some((r) => r.name === m.name && r.checksum === m.checksum),
        )
      )
        throw new Error('Migrations pending');
    } catch {
      throw new ServiceUnavailableException(
        'Database is unavailable or migrations need attention. Run the operational check.',
      );
    }
    return { status: 'ok' };
  }
}
@Module({
  imports: [
    LoyaltyModule,
    DatabaseModule,
    AuthModule,
    CatalogModule,
    PriceActionsModule,
    PromotionsModule,
    PricingReportModule,
    InventoryModule,
    ReplenishmentModule,
    StockCountsModule,
    ManagementModule,
    DeviceLocationsModule,
    TeamModule,
    RegisterModule,
    CheckoutModule,
    PriceTagsModule,
    PriceCheckModule,
    ExpensesModule,
    PurchasingModule,
    PhoneScannerModule,
    QuickReceiptsModule,
    PurchaseCashModule,
    ScannedDocumentsModule,
    AiAgentModule,
    SalesSummaryModule,
    AnalyticsModule,
    OwnerDashboardModule,
    GrossProfitModule,
    FinancialMetricsModule,
    StoreSettingsModule,
    StoreDeletionModule,
    StoreTransferModule,
    StoreLayoutModule,
    RefundModule,
  ],
  controllers: [HealthController],
})
class AppModule {}
export async function createApp() {
  validateProduction();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
    // Configured below instead, so the document upload route can carry a photo
    // without widening the limit for every other endpoint.
    bodyParser: false,
  });
  app.use(deviceLocationMiddleware(app.get(Database).pool));
  const appOrigin = process.env.APP_ORIGIN ?? 'http://localhost:5173';
  // Authenticate large-file routes before buffering their body. Nest guards
  // still recheck the same identity/permissions in the actual endpoint.
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    if (
      req.method !== 'POST' ||
      !['/api/store-transfer/preview', '/api/store-transfer/import'].includes(req.url.split('?')[0])
    ) {
      next();
      return;
    }
    if (req.headers.origin !== appOrigin || req.headers['x-eliza-request'] !== '1') {
      res.status(403).json({ message: 'This request must come from the Eliza application.' });
      return;
    }
    try {
      const secret = cookie(req, 'eliza_session');
      const session = secret
        ? (
            await app.get(Database).pool.query(
              `SELECT (r.name='Owner' AND r.permissions ? 'settings.manage') AS owner
         FROM sessions s JOIN employees e ON e.id=s.employee_id
         JOIN roles r ON r.id=e.role_id AND r.store_id=e.store_id
         JOIN devices d ON d.id=s.device_id AND d.store_id=e.store_id
         WHERE s.token_hash=$1 AND s.expires_at>now() AND e.active AND d.active AND d.type='management'`,
              [hash(secret)],
            )
          ).rows[0]
        : null;
      if (!session) {
        res.status(401).json({ message: 'Please sign in to continue.' });
        return;
      }
      if (!session.owner) {
        res.status(403).json({ message: 'Only a store owner can manage store data.' });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  });
  // Large store files use a dedicated parser. The ordinary JSON/document caps
  // below remain unchanged for every other endpoint.
  app.useBodyParser('json', {
    limit: '52mb',
    type: (req) =>
      req.method === 'POST' &&
      ['/api/store-transfer/preview', '/api/store-transfer/import'].includes(
        req.url?.split('?')[0] ?? '',
      ) &&
      req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json',
  });
  // Document photos only. Everything else keeps the tight default: `verify`
  // sees the fully buffered body, so the cap is enforced on actual bytes rather
  // than on a Content-Length header the client controls.
  app.useBodyParser('json', {
    limit: '12mb',
    verify: (req: Request, _res: Response, buf: Buffer) => {
      const route = req.method === 'POST' ? req.url?.split('?')[0] : '';
      if (
        (route === '/api/purchases/extract' && buf.length <= 6 * 1024 * 1024) ||
        (route === '/api/documents/scan' && buf.length <= 12 * 1024 * 1024) ||
        (/^\/api\/documents\/[0-9a-f-]{36}\/save$/i.test(route) && buf.length <= 8 * 1024 * 1024) ||
        buf.length <= 100 * 1024
      )
        return;
      throw Object.assign(new Error('request entity too large'), { type: 'entity.too.large' });
    },
  });
  // Only opt in behind a controlled ingress. Never trust arbitrary forwarded headers.
  const proxy = process.env.TRUST_PROXY;
  if (proxy)
    app.set(
      'trust proxy',
      /^\d+$/.test(proxy) ? Number(proxy) : proxy.split(',').map((v) => v.trim()),
    );
  app.setGlobalPrefix('api');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Scans/PDFs are fetched with location headers before creating local URLs.
          imgSrc: ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org'],
          frameSrc: ["'self'", 'blob:'],
        },
      },
    }),
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = Date.now();
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store');
    res.on('finish', () =>
      console.log(
        JSON.stringify({
          level: 'info',
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - started,
        }),
      ),
    );
    // Exempt only the dedicated integration namespace after authenticating its server credential.
    if (req.path.startsWith('/api/integrations/customer/v1/')) {
      if (!customerServiceAuthorized(req)) {
        res.status(401).json({ message: 'Customer integration is not authorized.' });
        return;
      }
      next();
      return;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.headers.origin !== appOrigin || req.headers['x-eliza-request'] !== '1') {
        res.status(403).json({ message: 'This request must come from the Eliza application.' });
        return;
      }
    }
    next();
  });
  app.useGlobalFilters(new Errors());
  if (process.env.SERVE_WEB === 'true') {
    const root = fileURLToPath(new URL('../../web/dist/', import.meta.url));
    if (!existsSync(root + 'index.html'))
      throw new Error('Build the web application before startup.');
    app.useStaticAssets(root, {
      index: false,
      fallthrough: true,
      // Vite puts a content hash in these file names, so a changed file always has
      // a new address. Everything else keeps the no-store set above, which is what
      // makes a new release appear on the next page load.
      setHeaders: (res: Response, path: string) => {
        if (path.startsWith(root + 'assets/'))
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        !['GET', 'HEAD'].includes(req.method) ||
        /^\/api(?:\/|$)/i.test(req.path) ||
        req.path.startsWith('/assets/') ||
        !req.accepts('html')
      )
        return next();
      res.sendFile('index.html', { root });
    });
  }
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Eliza API')
      .setDescription(
        'Local store management foundation. JSON request schemas live in @eliza/contracts. Mutations require Origin and X-Eliza-Request: 1.',
      )
      .setVersion('0.1.0')
      .addCookieAuth('eliza_session')
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }
  app.enableShutdownHooks();
  return app;
}
