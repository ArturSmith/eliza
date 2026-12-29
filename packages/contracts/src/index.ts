export * from './phone-scanner.js';
export * from './loyalty.js';
import { loyaltySaleSchema } from './loyalty.js';
export * from './replenishment.js';
import { z } from 'zod';
export * from './store-layout.js';
export const permissions = [
  'loyalty.manage',
  'catalog.read',
  'costs.read',
  'catalog.write',
  'inventory.read',
  'inventory.adjust',
  'counts.manage',
  'counts.finalize',
  'audit.read',
  'team.read',
  'team.manage',
  'pos.access',
  'sales.read',
  'discount.approve',
  'refund.approve',
  'shift.approve',
  'cash.manage',
  'devices.manage',
  'settings.manage',
  'suppliers.read',
  'suppliers.manage',
  'purchases.read',
  'purchases.write',
  'purchases.receive',
  'purchases.quick_receive',
  'purchases.cost',
  'analytics.view',
  'analytics.margin',
  'expenses.read',
  'expenses.manage',
  'promotions.manage',
  'markdowns.manage',
] as const;
export type Permission = (typeof permissions)[number];
const short = z.string().trim().min(1).max(120);
export const money = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use a positive amount with at most two decimal places');
export const quantity = z
  .string()
  .regex(/^-?\d{1,9}(\.\d{1,3})?$/, 'Use a quantity with at most three decimal places');
export const units = [
  'piece',
  'kilogram',
  'gram',
  'liter',
  'milliliter',
  'pack',
  'box',
  'other',
] as const;
export const setupSchema = z.object({
  storeName: short,
  ownerName: short,
  email: z
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(12).max(128),
  currency: z.enum(['NOK', 'EUR', 'USD', 'GBP', 'SEK', 'DKK', 'RUB']),
  timezone: z
    .string()
    .max(80)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, 'Choose a valid time zone'),
});
export const loginSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(1).max(128),
});
export const maxProductPhotos = 6;
export const productImageSchema = z
  .string()
  .max(60000)
  .refine(
    (value) => /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value),
    'Choose a valid product photo',
  );
export const productSchema = z.object({
  brand: z.string().trim().max(120).optional(),
  volume: z.string().trim().max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  source: z
    .object({
      barcode: z.string().regex(/^\d{8,14}$/),
      brand: z.string().max(120),
      quantity: z.string().max(120),
      imageImported: z.boolean(),
    })
    .nullable()
    .optional(),
  image: z.union([productImageSchema, z.literal('')]).optional(),
  images: z.array(productImageSchema).max(maxProductPhotos).optional(),
  name: short,
  sku: short,
  category: short,
  unit: z.enum(units),
  taxRate: money
    .refine(
      (v) => /^\d+(\.\d{1,2})?$/.test(v) && toScaled(v, 2) <= 10000n,
      'Tax rate must be between 0 and 100',
    )
    .default('0'),
  price: z
    .union([money, z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' || v == null ? null : v)),
  cost: z
    .union([money, z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' || v == null ? null : v)),
  minStock: quantity.refine(
    (v) => isQuantity(v) && toScaled(v, 3) >= 0n,
    'Minimum stock cannot be negative',
  ),
  plu: z.string().trim().max(20).default(''),
  barcodes: z
    .array(z.string().trim().min(1).max(100))
    .max(20)
    .refine((v) => new Set(v).size === v.length, 'Barcodes must be unique'),
});
export const adjustmentSchema = z.object({
  productId: z.uuid(),
  unitCost: money.nullable().optional(),
  sellingPrice: money.optional(),
  expectedSellingPrice: money.nullable().optional(),
  supplierId: z.uuid().optional(),
  quantity: quantity.refine(
    (v) => isQuantity(v) && toScaled(v, 3) !== 0n,
    'Quantity cannot be zero',
  ),
  reason: z.enum([
    'opening_balance',
    'received',
    'damaged',
    'expired',
    'lost',
    'count_correction',
    'internal_use',
    'other',
  ]),
  notes: z.string().trim().max(500).default(''),
  requestId: z.uuid(),
});
export const deviceSchema = z.object({
  name: short,
  type: z.enum(['management', 'pos', 'price_tags', 'price_check']),
});
/** One shared catalog draft; each size becomes an independent stocked product. */
export const productVariantsSchema = productSchema
  .omit({
    volume: true,
    barcodes: true,
    sku: true,
    plu: true,
  })
  .extend({
    variants: z
      .array(
        z.object({
          volume: z.string().trim().min(1).max(120),
          barcode: z.string().trim().min(1).max(100),
        }),
      )
      .min(2)
      .max(50)
      .refine(
        (rows) => new Set(rows.map((row) => row.barcode)).size === rows.length,
        'Each volume variant must have a unique barcode.',
      )
      .refine(
        (rows) => new Set(rows.map((row) => row.volume.toLocaleLowerCase())).size === rows.length,
        'Each volume variant must have a different volume.',
      ),
  });
export function productDisplayName(product: { name: string; volume?: string | null }) {
  return [product.name, product.volume?.trim()].filter(Boolean).join(' · ');
}
export type ProductInput = z.infer<typeof productSchema>;
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;
/** A product with its photos: the only shape that may fill an edit form. */
export type Product = ProductSummary & { image: string; images: string[] };
/** A row of the product list, which refers to the cover photo without carrying any photo. */
export type ProductSummary = Omit<ProductInput, 'cost' | 'image' | 'images'> & {
  /** Version of the cover photo; empty when there is none. */
  photo?: string;
  regularPrice?: string | null;
  priceKind?: 'standard' | 'discount_all' | 'limited_discount';
  baseProductId?: string | null;
  stockValue?: string | null;
  averageCost?: string | null;
  unknownCostQuantity?: string;
  stockCostEstimated?: boolean;
  lastPurchaseCost?: string | null;
  lastPurchaseAt?: string | null;
  lastPurchaseSupplier?: string | null;
  cost: string | null;
  id: string;
  storeId: string;
  stock: string;
  active: boolean;
  createdAt: string;
};
export type Session = {
  user: { id: string; name: string; email: string; role: string; permissions: Permission[] };
  store: {
    id: string;
    name: string;
    currency: string;
    timezone: string;
    advancedFeaturesEnabled: boolean;
  };
  device: { id: string; name: string; type: 'management' | 'pos' | 'price_tags' | 'price_check' };
};
export type Movement = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  quantity: string;
  balance: string;
  reason: string;
  notes: string;
  actor: string;
  device: string;
  createdAt: string;
};
export type AuditEvent = {
  id: string;
  action: string;
  entityId: string;
  actor: string;
  device: string;
  details: unknown;
  createdAt: string;
};
export type Device = {
  id: string;
  name: string;
  type: 'management' | 'pos' | 'price_tags' | 'price_check';
  active: boolean;
  createdAt: string;
  locationMode: 'none' | 'origin' | 'places';
  originLatitude: number | null;
  originLongitude: number | null;
  locationRadius: number;
  locationVersion: number;
};
export type Employee = {
  id: string;
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  birthYear?: number | null;
  gender?: string | null;
  phone?: string | null;
  email: string;
  role: string;
  roleId: string;
  employeeCode: string;
  hasPin: boolean;
  hasQr: boolean;
  roleIds: string[];
  roles: string[];
  active: boolean;
  createdAt: string;
};
// Decimal strings at API boundaries; scaled integers for exact comparisons/calculations.
export function toScaled(value: string, scale: number): bigint {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new Error('Invalid decimal');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace('-', '').split('.');
  if (fraction.length > scale) throw new Error('Too many decimal places');
  return BigInt(whole + fraction.padEnd(scale, '0')) * (negative ? -1n : 1n);
}
export function fromScaled(value: bigint, scale: number): string {
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, '0');
  return scale ? `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}` : `${sign}${digits}`;
}

function isQuantity(v: string) {
  return /^-?\d{1,9}(\.\d{1,3})?$/.test(v);
}
export const cashierPermissions: Permission[] = ['catalog.read', 'pos.access'];
export const pinSchema = z.string().regex(/^\d{6}$/, 'Use exactly six digits');
export const employeeProfileSchema = z.object({
  firstName: z.string().trim().max(60).optional(),
  lastName: z.string().trim().max(60).optional(),
  birthYear: z
    .union([
      z.coerce
        .number()
        .int()
        .min(1900)
        .refine((v) => v <= new Date().getUTCFullYear(), 'Birth year cannot be in the future'),
      z.literal(''),
    ])
    .optional(),
  gender: z.enum(['', 'female', 'male', 'other', 'undisclosed']).optional(),
  phone: z
    .string()
    .trim()
    .max(40)
    .refine((v) => !v || /^\+?[0-9 ()-]{5,40}$/.test(v), 'Enter a valid contact phone')
    .optional(),
});
export const employeeSchema = z.object({
  ...employeeProfileSchema.shape,
  name: short,
  employeeCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,20}$/, 'Use letters, digits, or hyphens')
    .transform((v) => v.toUpperCase()),
  roleId: z.uuid(),
  email: z.union([z.email().max(254), z.literal('')]).default(''),
  password: z.union([z.string().min(12).max(128), z.literal('')]).default(''),
  pin: pinSchema,
  roleIds: z.array(z.uuid()).min(1).optional(),
});
export const pinLoginSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .transform((v) => v.toUpperCase()),
  pin: pinSchema,
});
export const qrCredentialSchema = z.object({
  qrCredential: z.string().regex(/^ELIZA-STAFF:[0-9a-f]{64}$/),
});
export const employeeUnlockSchema = z.union([pinLoginSchema, qrCredentialSchema]);
export const approvalSchema = employeeUnlockSchema;
export const startShiftSchema = z.object({ requestId: z.uuid(), openingCash: money });
export const closeShiftSchema = z.object({
  requestId: z.uuid(),
  countedCash: money,
  notes: z.string().trim().max(500).default(''),
  approval: approvalSchema.optional(),
});
export const cashSchema = z.object({
  requestId: z.uuid(),
  amount: money.refine(
    (v) => /^\d+(\.\d{1,2})?$/.test(v) && toScaled(v, 2) > 0n,
    'Amount must be positive',
  ),
  direction: z.enum(['in', 'out']),
  reason: z.string().trim().min(1).max(300),
});
export const saleSchema = z.object({
  requestId: z.uuid(),
  shiftId: z.uuid(),
  lines: z
    .array(
      z.object({
        productId: z.uuid(),
        quantity: quantity.refine(
          (v) => isQuantity(v) && toScaled(v, 3) > 0n,
          'Quantity must be positive',
        ),
        expectedPrice: money,
        expectedTaxRate: money,
        markdownUnitId: z.uuid().optional(),
      }),
    )
    .min(1)
    .max(100)
    .refine(
      (lines) => new Set(lines.map((l) => l.markdownUnitId ?? l.productId)).size === lines.length,
      'Combine duplicate products into one line',
    ),
  discountPercent: money
    .refine(
      (v) => /^\d+(\.\d{1,2})?$/.test(v) && toScaled(v, 2) <= 10000n,
      'Discount cannot exceed 100%',
    )
    .default('0'),
  payment: z.object({ method: z.enum(['cash', 'card']), tendered: money }),
  approval: approvalSchema.optional(),
  loyalty: loyaltySaleSchema.optional(),
});
export function calculateLine(
  price: string,
  quantity: string,
  taxRate: string,
  discountPercent = '0',
) {
  const cents = toScaled(price, 2),
    units = toScaled(quantity, 3),
    taxBps = toScaled(taxRate, 2),
    discountBps = toScaled(discountPercent, 2);
  if (
    cents < 0n ||
    units <= 0n ||
    taxBps < 0n ||
    taxBps > 10000n ||
    discountBps < 0n ||
    discountBps > 10000n
  )
    throw new Error('Invalid sale values');
  const gross = (cents * units + 500n) / 1000n;
  const discount = (gross * discountBps + 5000n) / 10000n;
  const total = gross - discount;
  const divisor = 10000n + taxBps;
  const tax = (total * taxBps + divisor / 2n) / divisor;
  return {
    gross: fromScaled(gross, 2),
    discount: fromScaled(discount, 2),
    total: fromScaled(total, 2),
    tax: fromScaled(tax, 2),
  };
}
/** Tax and revenue use the actual price; markdown remains visible in totals. */
export function calculatePricedLine(
  price: string,
  regularPrice: string | null | undefined,
  quantity: string,
  taxRate: string,
  discountPercent = '0',
) {
  const paid = calculateLine(price, quantity, taxRate, discountPercent);
  if (!regularPrice) return paid;
  const gross = calculateLine(regularPrice, quantity, taxRate).gross;
  return { ...paid, gross, discount: fromScaled(toScaled(gross, 2) - toScaled(paid.total, 2), 2) };
}
export type Role = { id: string; name: string; permissions: Permission[] };
export type Shift = {
  id: string;
  status: 'open' | 'closed';
  employeeName: string;
  deviceName: string;
  openingCash: string;
  expectedCash: string;
  countedCash: string | null;
  difference: string | null;
  openedAt: string;
  closedAt: string | null;
  notes: string;
  cashierId: string;
};
export type PosProduct = {
  /** Version of the photo; empty when there is none. */
  photo?: string;
  brand?: string;
  volume?: string;
  source?: ProductInput['source'];
  image?: string;
  id: string;
  name: string;
  sku: string;
  category: string;
  unit: string;
  price: string;
  regularPrice?: string | null;
  priceKind?: 'standard' | 'discount_all' | 'limited_discount';
  taxRate: string;
  stock: string;
  plu: string;
  barcodes: string[];
  markdownUnitId?: string;
  priceSource?: string;
  promotionId?: string | null;
};
export type PosContext = {
  registered: boolean;
  blocked?: boolean;
  device?: { id: string; name: string };
  store?: Session['store'];
  operator?: { id: string; name: string; employeeCode: string; permissions: Permission[] };
  shift?: Shift | null;
  employees?: { name: string; employeeCode: string }[];
};
export type Receipt = {
  loyalty?: {
    membershipId: string;
    mode?: 'collect' | 'spend';
    earned: string;
    spent: string;
    balanceAfter: string;
  };
  storeAddress?: string;
  storePhone?: string;
  businessNumber?: string;
  receiptFooter?: string;
  id: string;
  receiptNumber: string;
  createdAt: string;
  storeName: string;
  currency: string;
  timezone: string;
  cashierName: string;
  deviceName: string;
  shiftId: string;
  lines: {
    loyaltyDiscount?: string;
    loyaltyEarned?: string;
    saleItemId?: string;
    productId: string;
    name: string;
    category?: string;
    sku: string;
    unit: string;
    quantity: string;
    price: string;
    taxRate: string;
    baseUnitPrice?: string;
    pricingSource?: string;
    promotionId?: string | null;
    markdownUnitId?: string | null;
    gross: string;
    discount: string;
    tax: string;
    total: string;
  }[];
  subtotal: string;
  discount: string;
  tax: string;
  total: string;
  discountPercent: string;
  payment: { method: 'cash' | 'card'; tendered: string; change: string };
  approverName: string | null;
};

// Supplier purchase costs exclude tax; selling prices use the separate inclusive-tax model.
export const supplierSchema = z.object({
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .default([])
    .transform((tags) =>
      tags.filter(
        (tag, index) =>
          tags.findIndex((other) => other.toLowerCase() === tag.toLowerCase()) === index,
      ),
    ),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,30}$/, 'Use letters, digits, or hyphens for the supplier code')
    .transform((v) => v.toUpperCase()),
  name: short,
  contactName: z.string().trim().max(120).default(''),
  contactPhone: z.string().trim().max(40).default(''),
  email: z.union([z.email().max(254), z.literal('')]).default(''),
  phone: z.string().trim().max(40).default(''),
  whatsappPhone: z
    .string()
    .trim()
    .regex(/^$|^\+[1-9]\d{6,14}$/, 'Use an international WhatsApp number, for example +4791234567')
    .default(''),
  address: z.string().trim().max(400).default(''),
  companyNumber: z.string().trim().max(100).default(''),
  paymentTerms: z.string().trim().max(200).default(''),
  notes: z.string().trim().max(1000).default(''),
});
const positiveQuantity = quantity.refine(
  (v) => /^\d{1,9}(\.\d{1,3})?$/.test(v) && toScaled(v, 3) > 0n,
  'Quantity must be positive',
);
const purchaseTax = money.refine(
  (v) => /^\d{1,9}(\.\d{1,2})?$/.test(v) && toScaled(v, 2) <= 10000n,
  'Tax must be between 0 and 100%',
);
const optionalDate = z
  .string()
  .refine(
    (v) =>
      v === '' ||
      (/^\d{4}-\d{2}-\d{2}$/.test(v) &&
        !Number.isNaN(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v),
    'Use a valid calendar date',
  );
export const purchasePaymentSchema = z.object({
  requestId: z.uuid(),
  version: z.number().int().positive(),
  status: z.enum(['unpaid', 'paid']),
  dueDate: optionalDate.default(''),
});
export const purchaseDraftSchema = z.object({
  supplierId: z.uuid(),
  supplierReference: z.string().trim().max(120).default(''),
  documentDate: optionalDate.default(''),
  buyerName: z.string().trim().max(200).default(''),
  buyerDetails: z.string().trim().max(500).default(''),
  driverName: z.string().trim().max(200).default(''),
  driverPhone: z.string().trim().max(40).default(''),
  goodsNumber: z.string().trim().max(120).default(''),
  buyerTaxNumber: z.string().trim().max(120).default(''),
  grossWeight: z.string().trim().max(80).default(''),
  documentVat: z.string().trim().max(80).default(''),
  returnAmount: z.string().trim().max(80).default(''),
  documentComment: z.string().trim().max(1000).default(''),
  expectedDate: optionalDate.default(''),
  notes: z.string().trim().max(1000).default(''),
  lines: z
    .array(
      z.object({
        productId: z.uuid(),
        quantity: positiveQuantity,
        unitCost: money.nullable().optional().default(null),
        taxRate: purchaseTax.default('0'),
        sellingPrice: money.optional(),
      }),
    )
    .min(1)
    .max(100)
    .refine(
      (lines) => new Set(lines.map((l) => l.productId)).size === lines.length,
      'Combine duplicate products into one order line',
    ),
});
export const receiptInputSchema = z.object({
  requestId: z.uuid(),
  version: z.number().int().positive(),
  deliveryReference: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(1000).default(''),
  paymentStatus: z.enum(['paid', 'unpaid']).optional(),
  paymentDueDate: optionalDate.optional(),
  lines: z
    .array(
      z
        .object({
          purchaseLineId: z.uuid(),
          quantity: positiveQuantity,
          expiryDate: z.iso.date().nullable().optional(),
          expiryBatches: z
            .array(
              z.object({
                quantity: positiveQuantity,
                expiryDate: z.iso.date().nullable().optional(),
              }),
            )
            .min(1)
            .max(50)
            .optional(),
          unitCost: money.optional(),
          taxRate: purchaseTax.optional(),
          sellingPrice: money.optional(),
          expectedSellingPrice: money.nullable().optional(),
        })
        .superRefine((line, ctx) => {
          if (!line.expiryBatches) return;
          // Field errors can still reach refinements; leave malformed quantities to their schemas.
          if (
            !/^\d{1,9}(?:\.\d{1,3})?$/.test(line.quantity) ||
            line.expiryBatches.some((batch) => !/^\d{1,9}(?:\.\d{1,3})?$/.test(batch.quantity))
          )
            return;
          if (line.expiryDate != null)
            ctx.addIssue({
              code: 'custom',
              path: ['expiryDate'],
              message: 'Use expiry batches or a single expiry date, not both',
            });
          if (
            line.expiryBatches.reduce((sum, batch) => sum + toScaled(batch.quantity, 3), 0n) !==
            toScaled(line.quantity, 3)
          )
            ctx.addIssue({
              code: 'custom',
              path: ['expiryBatches'],
              message: 'Expiry batch quantities must equal the received quantity',
            });
        }),
    )
    .min(1)
    .max(100)
    .refine(
      (lines) => new Set(lines.map((l) => l.purchaseLineId)).size === lines.length,
      'Each order line can only appear once',
    ),
});
export function calculatePurchaseLine(unitCost: string, quantity: string, taxRate: string) {
  const cents = toScaled(unitCost, 2),
    qty = toScaled(quantity, 3),
    bps = toScaled(taxRate, 2);
  if (cents < 0n || qty <= 0n || bps < 0n || bps > 10000n)
    throw new Error('Invalid purchase values');
  const subtotal = (cents * qty + 500n) / 1000n;
  const tax = (subtotal * bps + 5000n) / 10000n;
  return {
    subtotal: fromScaled(subtotal, 2),
    tax: fromScaled(tax, 2),
    total: fromScaled(subtotal + tax, 2),
  };
}
export type SupplierInput = z.infer<typeof supplierSchema>;
export type Supplier = SupplierInput & {
  id: string;
  active: boolean;
  version: number;
  createdAt: string;
};

// A supplier's quoted offer for a product. Costs exclude tax, matching purchase_lines.
export const supplierProductSchema = z.object({
  supplierId: z.uuid(),
  productId: z.uuid(),
  supplierSku: z.string().trim().max(60).default(''),
  packSize: positiveQuantity.default('1'),
  packCost: money,
  leadTimeDays: z.number().int().min(0).max(365).nullable().default(null),
  minimumOrder: z.union([positiveQuantity, z.null()]).default(null),
  notes: z.string().trim().max(500).default(''),
  active: z.boolean().default(true),
});
export type SupplierProductInput = z.infer<typeof supplierProductSchema>;
export type SupplierProduct = {
  id: string;
  supplierId: string;
  supplierName: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  supplierSku: string;
  packSize: string;
  packCost: string | null;
  unitCost: string | null;
  leadTimeDays: number | null;
  minimumOrder: string | null;
  notes: string;
  active: boolean;
  version: number;
  lastPaidCost: string | null;
  lastDeliveredAt: string | null;
  deliveries: number;
};

/**
 * Cost of one selling unit, derived from a pack price.
 *
 * Comparing pack prices directly would rank suppliers wrongly whenever their
 * pack sizes differ: a 250.00 case of 12 is cheaper per jar than a 22.00 single,
 * even though 250 > 22. Every supplier comparison must rank on this value.
 */
export function unitCost(packCost: string | null, packSize: string): string | null {
  if (packCost === null) return null;
  const cost = toScaled(packCost, 2);
  const size = toScaled(packSize, 3);
  if (size <= 0n) return null;
  // Scale to four decimals so small-unit items (grams, millilitres) do not
  // collapse to zero. Rounding must happen at the final scale, so the half
  // adjustment is applied in one division rather than two.
  return fromScaled((cost * 100000n + size / 2n) / size, 4);
}

/**
 * Ranks supplier offers for one product, cheapest first.
 *
 * Offers whose unit cost cannot be determined are returned last and flagged
 * rather than treated as free, so an incomplete row can never win a comparison.
 */
export function compareOffers<
  T extends { packCost: string | null; packSize: string; active: boolean },
>(
  offers: T[],
): (T & { unitCost: string | null; cheapest: boolean; premiumPercent: number | null })[] {
  const priced = offers.map((offer) => ({
    ...offer,
    unitCost: unitCost(offer.packCost, offer.packSize),
  }));
  const comparable = priced.filter((o) => o.active && o.unitCost !== null);
  comparable.sort((a, b) => Number(toScaled(a.unitCost!, 4) - toScaled(b.unitCost!, 4)));
  const best = comparable.length ? toScaled(comparable[0].unitCost!, 4) : null;
  return priced
    .map((offer) => {
      const value = offer.unitCost === null ? null : toScaled(offer.unitCost, 4);
      return {
        ...offer,
        cheapest: best !== null && value !== null && value === best && offer.active,
        premiumPercent:
          best === null || value === null || best === 0n
            ? null
            : Number(((value - best) * 10000n) / best) / 100,
      };
    })
    .sort((a, b) => {
      if (a.unitCost === null || !a.active) return 1;
      if (b.unitCost === null || !b.active) return -1;
      return Number(toScaled(a.unitCost, 4) - toScaled(b.unitCost, 4));
    });
}
export type PurchaseDraftInput = z.infer<typeof purchaseDraftSchema>;
export type ReceiptInput = z.infer<typeof receiptInputSchema>;
export type PurchaseStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';
export type PurchaseSummary = {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseStatus;
  version: number;
  expectedDate: string;
  createdAt: string;
  orderedAt: string | null;
  subtotal: string | null;
  tax: string | null;
  total: string | null;
  supplierReference: string;
  notes: string;
  cancelReason: string;
  lineCount: number;
  receivedQuantity: string;
  orderedQuantity: string;
};
export type PurchaseLine = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  orderedQuantity: string;
  receivedQuantity: string;
  unitCost: string | null;
  taxRate: string;
  subtotal: string | null;
  tax: string | null;
  total: string | null;
};
export type GoodsReceipt = {
  id: string;
  number: string;
  deliveryReference: string;
  notes: string;
  createdAt: string;
  actor: string;
  device: string;
  subtotal: string;
  tax: string;
  total: string;
  lines: {
    productId: string;
    productName: string;
    sku: string;
    unit: string;
    quantity: string;
    expiryDate?: string | null;
    expiryBatches?: { quantity: string; expiryDate: string | null }[];
    unitCost: string;
    taxRate: string;
    subtotal: string;
    tax: string;
    total: string;
  }[];
};
export type PurchaseDetail = PurchaseSummary & {
  supplier: Supplier;
  lines: PurchaseLine[];
  receipts: GoodsReceipt[];
};

const nonnegativeQuantity = quantity.refine(
  (value) => isQuantity(value) && toScaled(value, 3) >= 0n,
  'Quantity cannot be negative',
);
export const shoppingListCreateSchema = z.object({
  requestId: z.uuid(),
  name: short,
  notes: z.string().trim().max(1000).default(''),
  pieceStockLimit: nonnegativeQuantity
    .refine(
      (value) => toScaled(value, 3) % 1000n === 0n,
      'Piece stock limit must be a whole number',
    )
    .optional(),
  kilogramStockLimit: nonnegativeQuantity.optional(),
});
export const shoppingListSaveSchema = shoppingListCreateSchema.extend({
  sections: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(120),
        category: short.optional(),
      }),
    )
    .max(500)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, 'Duplicate sections')
    .default([]),
  version: z.number().int().positive(),
  lines: z
    .array(
      z
        .object({
          sectionId: z.uuid().nullable().default(null),
          productId: z.uuid().nullable().default(null),
          label: z.string().trim().max(120).default(''),
          target: nonnegativeQuantity,
          quantity: nonnegativeQuantity,
          supplierId: z.uuid().nullable(),
          unitCost: money,
          taxRate: purchaseTax,
          notes: z.string().trim().max(300).default(''),
        })
        .refine(
          (line) => (line.productId !== null) !== (line.label !== ''),
          'Give either a catalogue product or a free-text item name.',
        )
        .refine(
          (line) => line.productId !== null || line.supplierId === null,
          'Free-text items cannot be assigned to a supplier.',
        ),
    )
    .max(500)
    .refine((lines) => {
      const ids = lines.map((line) => line.productId).filter((id) => id !== null);
      return new Set(ids).size === ids.length;
    }, 'Combine duplicate products into one line'),
});
export const shoppingListConvertSchema = z.object({
  requestId: z.uuid(),
  version: z.number().int().positive(),
  lineIds: z
    .array(z.uuid())
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length),
});
export function suggestedOrderQuantity(
  target: string,
  stock: string,
  incoming: string,
  drafts: string,
  unit: string,
) {
  let amount =
    toScaled(target, 3) - toScaled(stock, 3) - toScaled(incoming, 3) - toScaled(drafts, 3);
  if (amount < 0n) amount = 0n;
  if (['piece', 'pack', 'box'].includes(unit)) amount = ((amount + 999n) / 1000n) * 1000n;
  return fromScaled(amount, 3);
}
export function initialReorderTarget(minimum: string, unit: string) {
  const doubled = toScaled(minimum, 3) * 2n;
  return suggestedOrderQuantity(
    fromScaled(doubled > 1000n ? doubled : 1000n, 3),
    '0',
    '0',
    '0',
    unit,
  );
}
export type ShoppingListLine = {
  sectionId?: string | null;
  id: string;
  productId: string | null;
  label: string;
  name: string;
  category: string;
  sku: string;
  unit: string;
  active: boolean;
  stock: string;
  minStock: string;
  incoming: string;
  drafts: string;
  target: string;
  quantity: string;
  unitCost: string;
  taxRate: string;
  notes: string;
  supplierId: string | null;
  supplierName: string | null;
  supplierActive: boolean | null;
  purchaseId: string | null;
  purchaseNumber: string | null;
  purchaseStatus: string | null;
};
export type ShoppingList = {
  sections: { id: string; name: string; category?: string }[];
  id: string;
  name: string;
  notes: string;
  version: number;
  createdAt: string;
  lines: ShoppingListLine[];
};
export type ShoppingListSummary = Omit<ShoppingList, 'lines'> & {
  productCount: number;
  convertedCount: number;
};

export const tagDesignSchema = z.object({
  regularWidthMm: z.number().int().min(45).max(120),
  regularHeightMm: z.number().int().min(35).max(90),
  weightWidthMm: z.number().int().min(70).max(120),
  weightHeightMm: z.number().int().min(45).max(100),
  gapMm: z.number().int().min(0).max(12),
  nameFontPt: z.number().int().min(9).max(18),
  priceFontPt: z.number().int().min(14).max(32),
  showStoreName: z.boolean(),
  showSku: z.boolean(),
  showUnit: z.boolean(),
  showBarcodeNumber: z.boolean(),
  showWeightUnitPrice: z.boolean(),
  showPackagePrice: z.boolean(),
});
export type TagDesign = z.infer<typeof tagDesignSchema>;

export const scaleBarcodeSchema = z
  .object({
    enabled: z.boolean(),
    prefix: z.string().regex(/^2[0-9]$/),
    productDigits: z.number().int().min(1).max(8),
    mode: z.enum(['weight', 'price']),
    decimals: z.number().int().min(0).max(3),
  })
  .refine(
    (value) => value.mode !== 'price' || value.decimals === 2,
    'Price labels must use two decimal places.',
  );
export type ScaleBarcodeSettings = z.infer<typeof scaleBarcodeSchema>;
export function decodeScaleBarcode(
  code: string,
  settings: ScaleBarcodeSettings,
): { productCode: string; quantity?: string; price?: string } | null {
  if (!settings.enabled || !code.startsWith(settings.prefix) || !/^\d+$/.test(code)) return null;
  if (!/^\d{13}$/.test(code)) throw new Error('Scale barcode must contain 13 digits.');
  const sum = [...code.slice(0, 12)].reduce(
    (sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  if ((10 - (sum % 10)) % 10 !== Number(code[12]))
    throw new Error('Scale barcode checksum is invalid.');
  const productCode = code.slice(2, 2 + settings.productDigits);
  const raw = BigInt(code.slice(2 + settings.productDigits, 12));
  if (raw === 0n) throw new Error('Scale label quantity or price must be greater than zero.');
  if (settings.mode === 'price') return { productCode, price: fromScaled(raw, 2) };
  return { productCode, quantity: fromScaled(raw * 10n ** BigInt(3 - settings.decimals), 3) };
}
/** Build an in-store weight label using the same format the register decodes. */
export function encodeScaleBarcode(
  productCode: string,
  quantity: string,
  settings: ScaleBarcodeSettings,
): string {
  const profile = scaleBarcodeSchema.parse(settings);
  if (!profile.enabled || profile.mode !== 'weight')
    throw new Error('Enable weight barcodes in store settings first.');
  if (!/^\d+$/.test(productCode)) throw new Error('Product PLU must contain only digits.');
  const normalizedCode = BigInt(productCode).toString();
  if (normalizedCode.length > profile.productDigits)
    throw new Error('Product PLU does not fit the configured barcode length.');
  const grams = toScaled(quantity, 3);
  if (grams <= 0n) throw new Error('Weight must be greater than zero.');
  const unit = 10n ** BigInt(3 - profile.decimals);
  if (grams % unit !== 0n)
    throw new Error('Weight has more decimal places than the barcode settings allow.');
  const valueDigits = 10 - profile.productDigits;
  const encodedWeight = grams / unit;
  if (encodedWeight >= 10n ** BigInt(valueDigits))
    throw new Error('Weight does not fit the configured barcode length.');
  const body =
    profile.prefix +
    normalizedCode.padStart(profile.productDigits, '0') +
    encodedWeight.toString().padStart(valueDigits, '0');
  const sum = [...body].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  return body + ((10 - (sum % 10)) % 10);
}

export function scalePriceQuantity(price: string, unitPrice: string): string {
  const cents = toScaled(price, 2),
    perKg = toScaled(unitPrice, 2);
  if (perKg <= 0n) throw new Error('Set a positive selling price before scanning a price label.');
  const grams = (cents * 1000n + perKg / 2n) / perKg;
  if (grams <= 0n || (grams * perKg + 500n) / 1000n !== cents)
    throw new Error(
      'Scale price cannot be matched to the current selling price. Weigh the product and enter its weight.',
    );
  return fromScaled(grams, 3);
}

export function productSku(name: string, plu: string): string {
  const suffix = plu ? '-' + plu : '';
  const stem = name.trim().replace(/\s+/gu, '-');
  return stem.slice(0, 120 - suffix.length) + suffix;
}
export * from './analytics.js';
export * from './extraction.js';
export * from './scanned-document.js';

/** Markup is added once to cost; the result is already VAT-inclusive. */
export const defaultMarkupSchema = z
  .string()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Use a markup between 0 and 1000 with at most two decimal places')
  .refine(
    (value) => Number(value) <= 1000,
    'Use a markup between 0 and 1000 with at most two decimal places',
  );

export function suggestSellingPrice(cost: string, markup: string): string {
  if (!money.safeParse(cost).success || !defaultMarkupSchema.safeParse(markup).success) return '';
  const cents = (toScaled(cost, 2) * (10000n + toScaled(markup, 2)) + 5000n) / 10000n;
  const result = fromScaled(cents, 2);
  return money.safeParse(result).success ? result : '';
}

export const expenseSchema = z
  .object({
    date: z.iso.date(),
    description: z.string().trim().min(1).max(200),
    category: z.string().trim().min(1).max(100),
    amount: money.refine((value) => Number(value) > 0, 'Amount must be greater than zero'),
    paymentMethod: z.enum(['cash', 'card', 'bank', 'other']),
    payee: z.string().trim().max(200).default(''),
    reference: z.string().trim().max(200).default(''),
    notes: z.string().trim().max(2000).default(''),
    paymentDate: z.iso.date().nullable().default(null),
    allocationMethod: z.enum(['ONE_TIME', 'EVEN_OVER_PERIOD']).default('ONE_TIME'),
    periodStart: z.iso.date().nullable().default(null),
    periodEnd: z.iso.date().nullable().default(null),
  })
  .superRefine((value, ctx) => {
    const period = value.allocationMethod === 'EVEN_OVER_PERIOD';
    if (period && (!value.periodStart || !value.periodEnd || value.periodStart > value.periodEnd))
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: 'Choose a valid economic expense period',
      });
    if (!period && (value.periodStart || value.periodEnd))
      ctx.addIssue({
        code: 'custom',
        path: ['allocationMethod'],
        message: 'One-time expenses cannot have a period',
      });
  });
export type ExpenseInput = z.infer<typeof expenseSchema>;
export type Expense = ExpenseInput & { id: string; version: number; createdAt: string };

export const onboardingPages = [
  'overview',
  'products',
  'inventory',
  'replenishment',
  'shopping-lists',
  'stock-counts',
  'suppliers',
  'purchases',
  'digital-purchases',
  'ai',
  'analytics',
  'accounting',
  'action-center',
  'sales',
  'shifts',
  'audit',
  'team',
  'devices',
  'settings',
  'store-layout',
  'expenses',
  'promotions',
  'pos',
  'price-tags',
  'receipt',
  'refund',
  'price-check',
] as const;
export type OnboardingPage = (typeof onboardingPages)[number];
export const onboardingProgressSchema = z.object({
  pageId: z.enum(onboardingPages),
  version: z.number().int().min(1).max(100),
  status: z.enum(['completed', 'skipped']),
});
export type OnboardingProgress = z.infer<typeof onboardingProgressSchema>;

/** Allocate redeemed points cumulatively so cents reconcile exactly across lines and refunds. */
export function applyLoyaltyDiscount<
  T extends { total: string; discount: string; tax: string; taxRate: string },
>(
  lines: T[],
  member: {
    balance: string;
    maxPoints?: string;
    mode?: 'collect' | 'spend';
    earnPercent: string;
    redeemPercent?: string;
  },
) {
  const before = lines.reduce((sum, l) => sum + toScaled(l.total, 2), 0n);
  const mode = member.mode ?? (member.maxPoints ? 'spend' : 'collect');
  const balance = toScaled(member.balance, 2) > 0n ? toScaled(member.balance, 2) : 0n;
  const requested = member.maxPoints ? toScaled(member.maxPoints, 2) : balance;
  const percentLimit = (before * toScaled(member.redeemPercent ?? '100', 2)) / 10000n;
  const spent =
    mode === 'spend'
      ? [before, balance, requested, percentLimit].reduce((a, b) => (a < b ? a : b))
      : 0n;
  const earnRate = toScaled(member.earnPercent, 2);
  let allocated = 0n,
    cumulative = 0n,
    earnedAllocated = 0n;
  const result = lines.map((line) => {
    const original = toScaled(line.total, 2);
    cumulative += original;
    const target = before ? (spent * cumulative) / before : 0n,
      reduction = target - allocated;
    allocated = target;
    const earnedTarget =
      mode === 'collect' ? ((cumulative - allocated) * earnRate + 5000n) / 10000n : 0n;
    const lineEarned = earnedTarget - earnedAllocated;
    earnedAllocated = earnedTarget;
    const total = original - reduction,
      rate = toScaled(line.taxRate, 2),
      divisor = 10000n + rate;
    return {
      ...line,
      total: fromScaled(total, 2),
      discount: fromScaled(toScaled(line.discount, 2) + reduction, 2),
      tax: fromScaled((total * rate + divisor / 2n) / divisor, 2),
      loyaltyDiscount: fromScaled(reduction, 2),
      loyaltyEarned: fromScaled(lineEarned, 2),
    };
  });
  const earned = result.reduce((sum, l) => sum + toScaled(l.loyaltyEarned, 2), 0n);
  return { lines: result, earned: fromScaled(earned, 2), spent: fromScaled(spent, 2) };
}

export * from './action-questions.js';

// Quick receipts deliberately have no saved or suggested procurement cost.
export const quickReceiptShortcutSchema = z
  .object({
    name: short,
    supplierId: z.uuid(),
    productId: z.uuid(),
    taxRate: purchaseTax.default('0'),
    active: z.boolean().default(true),
    allowCashPayment: z.boolean().default(false),
  })
  .strict();
export const quickReceiptInputSchema = z
  .object({
    requestId: z.uuid(),
    cashShiftId: z.uuid().optional(),
    version: z.number().int().positive(),
    quantity: positiveQuantity,
    unitCost: money,
    expiryDate: optionalDate.default(''),
    deliveryReference: z.string().trim().max(120).default(''),
    notes: z.string().trim().max(2000).default(''),
  })
  .strict();
export type QuickReceiptShortcut = z.infer<typeof quickReceiptShortcutSchema> & {
  id: string;
  version: number;
  supplierName: string;
  productName: string;
  sku: string;
  unit: string;
  image: string | null;
  available: boolean;
};
export type QuickReceiptResult = {
  paymentStatus?: 'unpaid' | 'paid';
  purchaseId: string;
  receiptId: string;
  receiptNumber: string;
  quantity: string;
  total: string;
};
