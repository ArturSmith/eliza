import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { fromScaled, toScaled } from '@eliza/contracts';
import { RegisterModule, RegisterService } from './register.js';
import { Operations, audit, type Actor } from './operations.js';
import { hash, parse } from './security.js';
export const cashPurchaseInput = z
  .object({ requestId: z.uuid(), shiftId: z.uuid(), version: z.number().int().positive() })
  .strict();
export async function cashPurchaseShift(c: PoolClient, a: Actor, id: string) {
  const shift = (
    await c.query(
      "SELECT id FROM shifts WHERE store_id=$1 AND device_id=$2 AND employee_id=$3 AND status='open' FOR UPDATE",
      [a.storeId, a.deviceId, a.employeeId],
    )
  ).rows[0];
  if (!shift || shift.id !== id)
    throw new ConflictException('Start your shift before paying a delivery.');
  return shift;
}
// Only delivered items count; cancelled/closed unreceived lines must not be charged.
const receiptLines = `FROM goods_receipt_lines l JOIN goods_receipts g ON g.id=l.receipt_id AND g.store_id=l.store_id WHERE g.purchase_id=p.id AND g.store_id=p.store_id`;
const allowedShortcut = `SELECT q.id FROM quick_receipt_shortcuts q JOIN products pr ON pr.id=q.product_id AND pr.store_id=q.store_id JOIN suppliers sp ON sp.id=q.supplier_id AND sp.store_id=q.store_id WHERE q.store_id=p.store_id AND q.supplier_id=p.supplier_id AND q.product_id=l.product_id AND q.active AND q.allow_cash_payment AND pr.active AND sp.active`;
const eligible = `p.status IN ('received','closed') AND p.payment_status='unpaid' AND EXISTS(SELECT 1 ${receiptLines}) AND NOT EXISTS(SELECT 1 ${receiptLines} AND NOT EXISTS(${allowedShortcut})) AND NOT EXISTS(SELECT 1 FROM cash_movements m WHERE m.purchase_id=p.id AND m.store_id=p.store_id)`;
export async function payPurchaseFromDrawer(
  c: PoolClient,
  a: Actor,
  id: string,
  b: z.infer<typeof cashPurchaseInput>,
) {
  // All drawer writers lock the shift first, so two registers cannot overdraw it.
  await cashPurchaseShift(c, a, b.shiftId);
  const p = (
    await c.query(
      'SELECT p.*,s.name AS supplier_name FROM purchases p JOIN suppliers s ON s.id=p.supplier_id AND s.store_id=p.store_id WHERE p.id=$1 AND p.store_id=$2 FOR UPDATE OF p',
      [id, a.storeId],
    )
  ).rows[0];
  if (!p) throw new NotFoundException('Purchase not found.');
  if (p.version !== b.version)
    throw new ConflictException('Order changed. Refresh before continuing.');
  if (!['received', 'closed'].includes(p.status) || p.payment_status !== 'unpaid')
    throw new ConflictException('Only completed, unpaid deliveries can be paid from checkout.');
  const lines = (
    await c.query(
      `SELECT DISTINCT l.product_id FROM goods_receipt_lines l JOIN goods_receipts g ON g.id=l.receipt_id AND g.store_id=l.store_id WHERE g.purchase_id=$1 AND g.store_id=$2 ORDER BY l.product_id`,
      [id, a.storeId],
    )
  ).rows;
  if (!lines.length) throw new BadRequestException('Receive the delivery before paying it.');
  // Hold approvals until commit: a manager's revocation cannot race the payout.
  const approved = (
    await c.query(
      `SELECT q.product_id FROM quick_receipt_shortcuts q JOIN products p ON p.id=q.product_id AND p.store_id=q.store_id JOIN suppliers s ON s.id=q.supplier_id AND s.store_id=q.store_id WHERE q.store_id=$1 AND q.supplier_id=$2 AND q.active AND q.allow_cash_payment AND p.active AND s.active AND q.product_id=ANY($3::uuid[]) ORDER BY q.id FOR SHARE OF q,p,s`,
      [a.storeId, p.supplier_id, lines.map((l) => l.product_id)],
    )
  ).rows;
  if (lines.some((l) => !approved.some((q) => q.product_id === l.product_id)))
    throw new BadRequestException(
      'A manager must allow cash payment for every delivered product and this supplier.',
    );
  const total = (
    await c.query(
      'SELECT COALESCE(sum(total),0)::numeric(14,2)::text AS total FROM goods_receipts WHERE purchase_id=$1 AND store_id=$2',
      [id, a.storeId],
    )
  ).rows[0].total;
  const amount = toScaled(total, 2);
  if (amount <= 0n)
    throw new BadRequestException('The delivery payment amount must be greater than zero.');
  const cash = (
    await c.query(
      'SELECT COALESCE(sum(amount),0)::numeric(14,2)::text AS total FROM cash_movements WHERE shift_id=$1 AND store_id=$2',
      [b.shiftId, a.storeId],
    )
  ).rows[0].total;
  if (amount > toScaled(cash, 2))
    throw new BadRequestException('Not enough cash in this register to pay the delivery.');
  const movement = (
    await c.query(
      `INSERT INTO cash_movements(store_id,shift_id,employee_id,device_id,amount,kind,reason,request_id,request_hash,purchase_id) VALUES($1,$2,$3,$4,$5,'out',$6,$7,$8,$9) RETURNING id`,
      [
        a.storeId,
        b.shiftId,
        a.employeeId,
        a.deviceId,
        fromScaled(-amount, 2),
        `Purchase ${p.number} · ${p.supplier_name}`,
        b.requestId,
        hash(
          JSON.stringify({
            action: 'purchase-cash-payment',
            purchaseId: id,
            ...b,
            employeeId: a.employeeId,
            deviceId: a.deviceId,
          }),
        ),
        id,
      ],
    )
  ).rows[0];
  await c.query(
    "UPDATE purchases SET payment_status='paid',paid_at=now(),version=version+1 WHERE id=$1 AND store_id=$2",
    [id, a.storeId],
  );
  await audit(c, a, 'Purchase paid from register', id, {
    movementId: movement.id,
    shiftId: b.shiftId,
    amount: total,
    supplierId: p.supplier_id,
  });
  return {
    purchaseId: id,
    number: p.number,
    amount: total,
    movementId: movement.id,
    shiftId: b.shiftId,
    paymentStatus: 'paid' as const,
  };
}
@Controller('pos/purchase-payments')
class PurchaseCashController {
  constructor(
    private operations: Operations,
    private registers: RegisterService,
  ) {}
  @Get() list(@Req() req: Request, @Query('page') pageInput?: string) {
    const page = parse(z.coerce.number().int().min(1).max(100000).default(1), pageInput);
    return this.operations.transaction(async (c) => {
      const a = await this.registers.operator(c, req);
      const shift = (
        await c.query(
          "SELECT id FROM shifts WHERE store_id=$1 AND device_id=$2 AND employee_id=$3 AND status='open'",
          [a.storeId, a.deviceId, a.employeeId],
        )
      ).rows[0];
      if (!shift) throw new ConflictException('Start your shift before paying a delivery.');
      const rows = (
        await c.query(
          `SELECT p.id,p.number,p.version,p.supplier_reference AS "supplierReference",s.name AS "supplierName",p.created_at AS "createdAt",(SELECT sum(g.total)::numeric(14,2)::text FROM goods_receipts g WHERE g.purchase_id=p.id AND g.store_id=p.store_id) AS total FROM purchases p JOIN suppliers s ON s.id=p.supplier_id AND s.store_id=p.store_id WHERE p.store_id=$1 AND ${eligible} AND (SELECT sum(g.total) FROM goods_receipts g WHERE g.purchase_id=p.id AND g.store_id=p.store_id)>0 ORDER BY p.created_at DESC,p.id LIMIT 26 OFFSET $2`,
          [a.storeId, (page - 1) * 25],
        )
      ).rows;
      for (const p of rows.slice(0, 25))
        p.lines = (
          await c.query(
            `SELECT l.product_name AS "productName",l.sku,l.unit,sum(l.quantity)::text AS quantity,sum(l.total)::numeric(14,2)::text AS total FROM goods_receipt_lines l JOIN goods_receipts g ON g.id=l.receipt_id AND g.store_id=l.store_id WHERE g.purchase_id=$1 AND g.store_id=$2 GROUP BY l.product_id,l.product_name,l.sku,l.unit ORDER BY l.product_name,l.sku`,
            [p.id, a.storeId],
          )
        ).rows;
      const cash = (
        await c.query(
          'SELECT COALESCE(sum(amount),0)::numeric(14,2)::text AS total FROM cash_movements WHERE shift_id=$1 AND store_id=$2',
          [shift.id, a.storeId],
        )
      ).rows[0].total;
      return {
        purchases: rows.slice(0, 25),
        more: rows.length > 25,
        page,
        shiftId: shift.id,
        cash,
      };
    });
  }
  @Post(':id') pay(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: unknown,
  ) {
    const b = parse(cashPurchaseInput, input);
    return this.operations.transaction(async (c) => {
      const a = await this.registers.operator(c, req);
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        a.storeId + b.requestId,
      ]);
      const signature = hash(
        JSON.stringify({
          action: 'cash-pay-purchase',
          id,
          ...b,
          employee: a.employeeId,
          device: a.deviceId,
        }),
      );
      const old = (
        await c.query(
          'SELECT request_hash,result FROM purchasing_commands WHERE store_id=$1 AND request_id=$2',
          [a.storeId, b.requestId],
        )
      ).rows[0];
      if (old) {
        if (old.request_hash !== signature)
          throw new ConflictException('This request was already used for another change.');
        return old.result;
      }
      const result = await payPurchaseFromDrawer(c, a, id, b);
      await c.query(
        "INSERT INTO purchasing_commands(store_id,request_id,action,request_hash,result,employee_id,device_id) VALUES($1,$2,'cash-pay-purchase',$3,$4,$5,$6)",
        [a.storeId, b.requestId, signature, JSON.stringify(result), a.employeeId, a.deviceId],
      );
      return result;
    });
  }
}
@Module({
  imports: [RegisterModule],
  controllers: [PurchaseCashController],
  providers: [Operations],
})
export class PurchaseCashModule {}
