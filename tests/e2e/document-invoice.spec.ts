import { test, expect } from './fixtures';
import { validateDocument } from '../../packages/contracts/src/scanned-document';
const docId = 'a0d891ab-a166-4d3c-b62a-b36be4dba811';
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7WQAAAAASUVORK5CYII=',
  'base64',
);
test('creates an invoice from an editable table in AI chat without inventing missing values or receiving stock', async ({
  page,
}) => {
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post('/api' + path, {
      data,
      headers: { Origin: 'http://localhost:5174', 'X-Eliza-Request': '1' },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await post('/auth/setup', {
    storeName: 'Invoice shop',
    ownerName: 'Owner',
    email: 'inline-invoice@test.example',
    password: 'owner-password-12345',
    currency: 'NOK',
    timezone: 'Europe/Oslo',
  });
  const supplier = await post('/suppliers', {
    requestId: crypto.randomUUID(),
    code: 'DAIRY',
    name: 'Document dairy',
  });
  const product = await post('/products', {
    name: 'Milk',
    sku: 'MILK',
    category: 'Dairy',
    unit: 'piece',
    price: '90',
    minStock: '0',
    barcodes: ['1234567890123'],
  });
  const other = await post('/products', {
    name: 'Bread',
    sku: 'BREAD',
    category: 'Bakery',
    unit: 'piece',
    price: '80',
    minStock: '0',
    barcodes: [],
  });
  const extracted = {
    documentType: 'Invoice',
    language: 'en',
    title: 'Invoice',
    number: 'INV-READ',
    date: '',
    currency: 'NOK',
    summary: '',
    pages: 1,
    parties: [{ role: 'Supplier', name: 'Document dairy', details: '' }],
    fields: [
      { label: 'Expected delivery', value: '12.12.2026', kind: 'date' as const, uncertain: false },
    ],
    sections: [],
    additionalText: [],
    annotations: [],
    printedTotal: '',
    extractionWarnings: [],
    tables: [
      {
        id: 'items',
        title: 'Goods',
        columns: [
          { key: 'name', label: 'Product', kind: 'text' as const },
          { key: 'barcode', label: 'Barcode', kind: 'text' as const },
          { key: 'qty', label: 'Quantity', kind: 'quantity' as const },
          { key: 'price', label: 'Price', kind: 'price' as const },
        ],
        rows: [
          { rowNumber: '1', cells: ['Milk', '1234567890123', '2', '3.00'] },
          { rowNumber: '2', cells: ['Unreadable product', '', '', ''] },
        ],
        footerRows: [],
      },
    ],
  };
  const record = {
    id: docId,
    filename: 'invoice.png',
    mimeType: 'image/png',
    documentType: 'Invoice',
    status: 'draft',
    version: 1,
    edited: extracted,
    extracted,
    validation: validateDocument(extracted),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  record.validation.warnings.push(
    'Quantity × price differs from printed amount in table row 1.',
    'The printed total could not be read as a number.',
  );
  await page.route('**/api/documents/' + docId, (route) => route.fulfill({ json: record }));
  await page.route('**/api/documents/scan', (route) => route.fulfill({ json: record }));
  await page.route('**/api/ai/**', (route) => {
    const conversation = {
      id: '2642ae59-34d3-43f4-8595-f9bf37e098a9',
      title: 'Invoice',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (route.request().url().endsWith('/messages/stream'))
      return route.fulfill({
        contentType: 'text/event-stream',
        body: 'event: done\ndata: ' + JSON.stringify({ conversation, messages: [] }) + '\n\n',
      });
    return route.fulfill({ json: route.request().method() === 'POST' ? conversation : [] });
  });
  await page.goto('/ai');
  await page
    .locator('input[type="file"][aria-label="Upload document"]')
    .setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: pixel });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Editable invoice' });
  // A named section has an implicit region role.
  await expect(editor).toBeVisible();
  await expect(editor.getByText('Supplier on document', { exact: false })).toHaveCount(0);
  await expect(editor.getByText('Document currency', { exact: false })).toHaveCount(0);
  await expect(editor.locator('.supplier-summary')).toHaveCount(0);
  await expect(editor.locator('.purchase-money-input > span').first()).toHaveText('NOK');
  await expect(editor.getByText('Quantity × price differs', { exact: false })).toHaveCount(0);
  await expect(
    editor.getByText('The printed total could not be read as a number.', { exact: true }),
  ).toHaveCount(0);
  await expect(editor.getByLabel('Supplier reference')).toHaveValue('INV-READ');
  await expect(editor.getByLabel('Document date (optional)')).toHaveValue('');
  await expect(editor.getByLabel('Expected delivery')).toHaveValue('2026-12-12');
  const first = editor.getByRole('row', { name: 'Purchase row 1', exact: true });
  const second = editor.getByRole('row', { name: 'Purchase row 2', exact: true });
  await expect(first.getByLabel('Unit cost excl. tax', { exact: true })).toHaveValue('3.00');
  await expect(first.getByLabel('Proposed selling price incl. tax (optional)')).toHaveValue('');
  await expect(first.getByLabel('Purchase tax %')).toHaveValue('');
  await expect(second.getByLabel('Quantity', { exact: true })).toHaveValue('');
  await expect(second.getByLabel('Unit cost excl. tax', { exact: true })).toHaveValue('');
  await first.getByLabel('Quantity', { exact: true }).fill('4');
  await first.getByLabel('Purchase tax %').fill('15');
  await second.getByRole('button', { name: 'Select a product', exact: true }).click();
  await second.getByRole('option', { name: /Bread/ }).click();
  await expect(second.getByLabel('Unit cost excl. tax', { exact: true })).toHaveValue('');
  await expect(second.getByLabel('Proposed selling price incl. tax (optional)')).toHaveValue('');
  await second.getByLabel('Quantity', { exact: true }).fill('3');
  await second.getByLabel('Unit cost excl. tax', { exact: true }).fill('5.00');
  await second.getByLabel('Purchase tax %').fill('0');
  await expect(editor.locator('.purchase-draft-totals')).toContainText('NOK');
  await editor.getByLabel('Supplier reference').fill('INV-REVIEWED');
  await editor.getByLabel('Document date (optional)').fill('2026-12-09');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(editor.getByRole('table')).toHaveCSS('display', 'table');
  await editor.getByRole('heading', { name: 'Review invoice' }).scrollIntoViewIfNeeded();
  expect(
    await page.locator('.ai-thread').evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: '/tmp/eliza-inline-invoice-mobile.png', animations: 'disabled' });
  await editor.getByRole('button', { name: 'Create invoice', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('Review the scanned rows');
  await editor.locator('.purchase-document-confirm input').check();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await editor.getByRole('table').scrollIntoViewIfNeeded();
  await editor.locator('.purchase-draft-scroll').evaluate((node) => {
    node.scrollLeft = 0;
  });
  await page.screenshot({ path: '/tmp/eliza-inline-invoice-desktop.png', animations: 'disabled' });
  await editor.getByRole('button', { name: 'Create invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice created' })).toBeVisible();
  await expect(page).toHaveURL(/\/ai/);
  const invoices = await (await page.request.get('/api/purchases')).json();
  expect(invoices).toHaveLength(1);
  const invoice = await (await page.request.get('/api/purchases/' + invoices[0].id)).json();
  expect(invoice).toMatchObject({
    supplier_id: supplier.id,
    supplier_reference: 'INV-REVIEWED',
    status: 'draft',
    document_date: '2026-12-09',
    total: '28.80',
    expected_date: '2026-12-12',
  });
  expect(invoice.lines.find((line: any) => line.product_id === product.id)).toMatchObject({
    ordered_quantity: '4.000',
    unit_cost: '3.00',
    tax_rate: '15.00',
  });
  expect(invoice.lines.find((line: any) => line.product_id === other.id)).toMatchObject({
    ordered_quantity: '3.000',
    unit_cost: '5.00',
  });
  const catalogue = await (await page.request.get('/api/products')).json();
  for (const item of catalogue) expect(item.stock).toBe('0.000');

  // Unknown scanned names remain in the field without pretending a supplier ID exists.
  record.edited.parties[0].name = 'NordMat Demo AS';
  record.version = 2;
  await page.goto('/ai?document=' + docId);
  const supplierField = editor.locator('.purchasing-order-basics > .search-select');
  await expect(supplierField).toContainText('NordMat Demo AS');
  await expect(supplierField).toContainText('Supplier not found.');
  await expect(editor.getByRole('button', { name: 'Create invoice', exact: true })).toBeDisabled();
  await supplierField.getByRole('button').click();
  await supplierField.getByRole('option', { name: /Document dairy/ }).click();
  await expect(editor.locator('.invoice-supplier-missing')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Create invoice', exact: true })).toBeEnabled();
  // Or create the scanned supplier explicitly, using its prefilled details.
  await page.reload();
  await editor.getByRole('button', { name: 'Create new supplier', exact: true }).click();
  await expect(editor.getByLabel('Supplier name', { exact: true })).toHaveValue('NordMat Demo AS');
  await editor.getByLabel('Supplier code', { exact: true }).fill('NORD-DEMO');
  await editor.getByRole('button', { name: 'Save supplier', exact: true }).click();
  await expect(supplierField).toContainText('NordMat Demo AS');
  await expect(supplierField).toContainText('NORD-DEMO');
  await expect(editor.locator('.invoice-supplier-missing')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Create invoice', exact: true })).toBeEnabled();
  const suppliers = await (await page.request.get('/api/suppliers')).json();
  expect(suppliers.filter((entry: any) => entry.name === 'NordMat Demo AS')).toHaveLength(1);
});
