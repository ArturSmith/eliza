import {
  confidentTextMatch,
  normalizeMatchText,
  type DocumentData,
  type ProductSummary,
  type Supplier,
} from '@eliza/contracts';
import type { PurchaseHandoff } from './document-purchase';
import { documentPurchasePreview } from './document-purchase-preview';

// A match selects a catalogue record; it never supplies missing invoice prices or tax.
export function documentInvoiceData(
  data: DocumentData,
  products: ProductSummary[],
  suppliers: Supplier[],
): PurchaseHandoff {
  const preview = documentPurchasePreview(data);
  const active = products.filter((product) => product.active);
  const available = suppliers.filter((supplier) => supplier.active);
  const exactSuppliers = available.filter(
    (supplier) =>
      (preview.supplierCode &&
        normalizeMatchText(supplier.code) === normalizeMatchText(preview.supplierCode)) ||
      (preview.companyNumber &&
        normalizeMatchText(supplier.companyNumber) === normalizeMatchText(preview.companyNumber)),
  );
  const supplier =
    exactSuppliers.length === 1
      ? exactSuppliers[0]
      : exactSuppliers.length
        ? undefined
        : confidentTextMatch(preview.supplierName, available, (item) => item.name);
  const lines = preview.rows.map((row) => {
    const identifiers = active.filter((product) =>
      row.barcode
        ? product.barcodes.includes(row.barcode)
        : !!row.sku && normalizeMatchText(product.sku) === normalizeMatchText(row.sku),
    );
    const product =
      identifiers.length === 1
        ? identifiers[0]
        : identifiers.length || row.barcode || row.sku
          ? undefined
          : confidentTextMatch(row.description, active, (item) => item.name);
    return {
      productId: product?.id ?? '',
      quantity: row.quantity,
      unitCost: row.derivedCost ? '' : row.unitCost,
      taxRate: row.taxRate,
      sellingPrice: '',
      source: {
        description: row.description,
        supplierSku: row.sku,
        barcode: row.barcode,
        quantity: row.quantity,
        unitCost: row.unitCost,
        productId: product?.id ?? null,
        matchedBy: product
          ? row.barcode
            ? ('barcode' as const)
            : row.sku
              ? ('sku' as const)
              : ('name' as const)
          : null,
        ambiguous: identifiers.length > 1,
      },
    };
  });
  return {
    supplierId: supplier?.id ?? '',
    reference: preview.reference,
    date: preview.date,
    expectedDate: preview.expectedDate,
    supplierPrefill: {
      code: preview.supplierCode,
      name: preview.supplierName,
      phone: preview.supplierPhone,
      companyNumber: preview.companyNumber,
      contactName: preview.contactName,
      contactPhone: preview.contactPhone,
    },
    buyerName: preview.buyerName,
    buyerDetails: preview.buyerDetails,
    driverName: preview.driverName,
    driverPhone: preview.driverPhone,
    goodsNumber: preview.goodsNumber,
    buyerTaxNumber: preview.buyerTaxNumber,
    grossWeight: preview.grossWeight,
    documentVat: preview.documentVat,
    returnAmount: preview.returnAmount,
    documentComment: preview.documentComment,
    lines: lines.length
      ? lines
      : [{ productId: '', quantity: '', unitCost: '', taxRate: '', sellingPrice: '' }],
    focusLine: -1,
  };
}
