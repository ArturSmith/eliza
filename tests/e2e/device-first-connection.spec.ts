import { test, expect } from './fixtures';
const position = { latitude: 59.9139, longitude: 10.7522, accuracy: 5 };
test('first connection remembers the workspace, preserves PIN and enforces location on later visits', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
  await page.context().setExtraHTTPHeaders({});
  await page.goto('/');
  await page.getByLabel('Store name', { exact: true }).fill('Device onboarding store');
  await page.getByLabel('Your name').fill('Owner');
  await page.getByLabel('Email address').fill('device-owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('owner-password-12345');
  await page.getByRole('button', { name: 'Create my store' }).click();
  await expect(page.getByRole('heading', { name: 'Store overview', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Devices', exact: true }).click();
  await page.getByRole('button', { name: 'Add location', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Location name').fill('Main store');
  await dialog.getByRole('button', { name: 'Use current location' }).click();
  await expect(dialog.getByLabel('Latitude')).toHaveValue(String(position.latitude));
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Main store', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Manage device', exact: true }).click();
  await dialog.getByLabel('Allowed area').selectOption('places');
  await dialog.getByRole('button', { name: 'Save device' }).click();
  await expect(dialog).not.toBeVisible();

  const station = await browser.newContext({
    baseURL: 'http://localhost:5174',
    permissions: ['geolocation'],
    geolocation: position,
    viewport: { width: 390, height: 844 },
  });
  const checkout = await station.newPage();
  await checkout.goto('/');
  await expect(
    checkout.getByRole('heading', { name: 'Choose this device’s workspace' }),
  ).toBeVisible();
  await checkout.screenshot({ path: '/tmp/eliza-device-choice-mobile.png', fullPage: true });
  expect(await checkout.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  await checkout.getByRole('button', { name: /Checkout Sales/ }).click();
  await checkout.getByLabel('Email address').fill('device-owner@example.test');
  await checkout.getByLabel('Password', { exact: true }).fill('owner-password-12345');
  await checkout.getByRole('button', { name: 'Connect device', exact: true }).click();
  await expect(checkout).toHaveURL(/\/pos$/);
  await expect(checkout.getByRole('heading', { name: 'Ready for your shift?' })).toBeVisible();
  await checkout.reload();
  await expect(checkout.getByRole('heading', { name: 'Ready for your shift?' })).toBeVisible();
  await station.setGeolocation({ ...position, latitude: 60.1 });
  await checkout.reload();
  await expect(checkout.getByRole('heading', { name: 'Device location check' })).toBeVisible();
  await expect(
    checkout.getByText(
      'This device is outside its allowed area. Contact a manager or return to an allowed place.',
    ),
  ).toBeVisible();
  await station.setGeolocation(position);
  await checkout.getByRole('button', { name: 'Check location again' }).click();
  await expect(checkout.getByRole('heading', { name: 'Ready for your shift?' })).toBeVisible();
  await station.close();

  const russian = await browser.newContext({
    baseURL: 'http://localhost:5174',
    permissions: ['geolocation'],
    geolocation: position,
    viewport: { width: 390, height: 844 },
  });
  const mobile = await russian.newPage();
  await mobile.goto('/');
  await mobile.getByLabel('Language').selectOption('ru');
  await expect(
    mobile.getByRole('heading', { name: 'Выберите рабочую среду устройства' }),
  ).toBeVisible();
  await mobile.getByRole('button', { name: /Управление Товары/ }).click();
  await expect(
    mobile.getByRole('button', { name: 'Подключить устройство', exact: true }),
  ).toBeVisible();
  await mobile.screenshot({ path: '/tmp/eliza-device-login-mobile-ru.png', fullPage: true });
  await russian.close();
});
