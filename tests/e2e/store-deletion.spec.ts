import { test, expect } from './fixtures';

test('owner exports data and confirms store deletion from settings', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Store name', { exact: true }).fill('Store to delete');
  await page.getByLabel('Your name', { exact: true }).fill('Alex');
  await page.getByLabel('Email address', { exact: true }).fill('delete@example.test');
  await page.getByLabel('Password', { exact: true }).fill('local-test-password-123');
  await page.getByRole('button', { name: 'Create my store', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Store overview', exact: true })).toBeVisible();
  await page.goto('/settings');
  const section = page.locator('#store-deletion');
  await section.getByRole('button', { name: 'Delete store', exact: true }).scrollIntoViewIfNeeded();
  const download = page.waitForEvent('download');
  await section.getByRole('button', { name: 'Download store data', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^eliza-store-.*\.json$/);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const data = JSON.parse(Buffer.concat(chunks).toString());
  expect(data.store.name).toBe('Store to delete');
  expect(data.tables.employees[0].password_hash).toBeUndefined();
  await page.getByLabel('Language', { exact: true }).selectOption('ru');
  await expect(
    section.getByRole('heading', { name: 'Удалить магазин', exact: true }),
  ).toBeVisible();
  await section.getByRole('button', { name: 'Удалить магазин', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Удалить магазин навсегда?' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByLabel('Язык', { exact: true }).selectOption('en');
  await section.getByRole('button', { name: 'Delete store', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Permanently delete store?' });
  await expect(
    dialog.getByRole('button', { name: 'Permanently delete store', exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByLabel('Type the store name to confirm').fill('Wrong name');
  await dialog.getByLabel('Your password').fill('local-test-password-123');
  await expect(
    dialog.getByRole('button', { name: 'Permanently delete store', exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel('Type the store name to confirm').fill('Store to delete');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await dialog.screenshot({ path: '/private/tmp/eliza-delete-store-mobile.png' });
  // Closing the dialog must leave the store untouched and clear the password.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await section.getByRole('button', { name: 'Delete store', exact: true }).click();
  await expect(dialog.getByLabel('Your password')).toHaveValue('');
  await dialog.getByLabel('Type the store name to confirm').fill('Store to delete');
  await dialog.getByLabel('Your password').fill('wrong-password');
  await dialog.getByRole('button', { name: 'Permanently delete store', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Password is incorrect.');
  await dialog.getByLabel('Your password').fill('local-test-password-123');
  await dialog.getByRole('button', { name: 'Permanently delete store', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?storeDeleted=1/);
  await expect(page.getByRole('status')).toContainText('The store and its data have been deleted.');
  expect((await page.request.get('/api/auth/session')).status()).toBe(401);
  const status = await (await page.request.get('/api/auth/status')).json();
  expect(status.needsSetup).toBe(true);
});
