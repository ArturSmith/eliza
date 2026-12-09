import { describe, expect, it } from 'vitest';
import { documentInvoiceData } from '../apps/web/src/document-invoice-data';
import type { DocumentData, Product, Supplier } from '@eliza/contracts';
const data: DocumentData = {
  documentType: 'Invoice',
  language: 'en',
  title: 'Invoice',
  number: '',
  date: '',
  currency: '',
  summary: '',
  pages: 1,
  parties: [],
  fields: [],
  sections: [],
  tables: [],
  additionalText: [],
  annotations: [],
  printedTotal: '',
  extractionWarnings: [],
};
const product = {
  id: 'p1',
  name: 'Milk',
  sku: 'MILK',
  active: true,
  barcodes: ['123'],
  price: '90.00',
  cost: '70.00',
} as Product;
const supplier = {
  id: 's1',
  name: 'Dairy',
  code: 'DAIRY',
  companyNumber: '9988',
  active: true,
} as Supplier;
const table = (rows: string[][]) => ({
  id: 'goods',
  title: 'Goods',
  columns: [
    { key: 'name', label: 'Product', kind: 'text' as const },
    { key: 'barcode', label: 'Barcode', kind: 'text' as const },
    { key: 'qty', label: 'Quantity', kind: 'quantity' as const },
    { key: 'price', label: 'Price', kind: 'price' as const },
    { key: 'vat', label: 'VAT %', kind: 'text' as const },
  ],
  rows: rows.map((cells, index) => ({ rowNumber: String(index + 1), cells })),
  footerRows: [],
});
describe('invoice draft from a scan', () => {
  it('keeps missing data blank even when catalogue prices exist', () => {
    const result = documentInvoiceData(
      { ...data, tables: [table([['Milk', '123', '', '', '']])] },
      [product],
      [supplier],
    );
    expect(result).toMatchObject({ supplierId: '', reference: '', date: '', expectedDate: '' });
    expect(result.lines[0]).toMatchObject({
      productId: 'p1',
      quantity: '',
      unitCost: '',
      taxRate: '',
      sellingPrice: '',
    });
  });
  it('preserves printed values, explicit zero tax, dates and supplier identity', () => {
    const result = documentInvoiceData(
      {
        ...data,
        number: 'INV-1',
        date: '09.12.2026',
        parties: [{ role: 'Supplier', name: 'Dairy', details: '' }],
        fields: [
          { label: 'Expected delivery', value: '12.12.2026', kind: 'date', uncertain: false },
        ],
        tables: [table([['Milk', '123', '3', '5,40', '0%']])],
      },
      [product],
      [supplier],
    );
    expect(result).toMatchObject({
      supplierId: 's1',
      reference: 'INV-1',
      date: '2026-12-09',
      expectedDate: '2026-12-12',
    });
    expect(result.lines[0]).toMatchObject({
      quantity: '3',
      unitCost: '5.40',
      taxRate: '0',
      sellingPrice: '',
    });
  });
  it('does not silently choose an ambiguous barcode or drop an unreadable row', () => {
    const result = documentInvoiceData(
      {
        ...data,
        tables: [
          table([
            ['Milk', '123', '2', '4', ''],
            ['', '', '5', '', ''],
          ]),
        ],
      },
      [product, { ...product, id: 'p2' }],
      [],
    );
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ productId: '', source: { ambiguous: true } });
    expect(result.lines[1]).toMatchObject({ productId: '', quantity: '5' });
  });
  it('offers an empty row when no products were recognised', () => {
    expect(documentInvoiceData(data, [], []).lines).toEqual([
      { productId: '', quantity: '', unitCost: '', taxRate: '', sellingPrice: '' },
    ]);
  });
  it('leaves an unprinted unit cost blank when only a line total is available', () => {
    const source = table([['Milk', '123', '2', '10.00', '']]);
    source.columns[3] = { key: 'amount', label: 'Amount', kind: 'amount' as any };
    const result = documentInvoiceData({ ...data, tables: [source] }, [product], []);
    expect(result.lines[0].unitCost).toBe('');
  });
});
