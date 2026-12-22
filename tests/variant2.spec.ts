import { test, expect } from '@playwright/test';
import { Shop, student, moneyPattern } from './shop';
import { calculate, type Line } from './prices';

test.beforeEach(async ({ page }, testInfo) => {
  const shop = new Shop(page);
  await shop.login();
  if (testInfo.title.startsWith('T01 ')) return;
  await shop.reset();
  await shop.catalog();
});

test('T01 Вход и выход из рабочего пространства', async ({ page }) => {
  await expect(page.getByText(student.name, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(student.group, { exact: true }).first()).toBeVisible();
  await page.getByText('Выйти', { exact: true }).click();
  await expect(page.getByLabel(/ФИО|имя и фамилия/i)).toBeVisible();
  await expect(page.getByLabel(/группа/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Войти в магазин', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Добро пожаловать');
});

test('T02 Электроника в порядке возрастания цены', async ({ page }) => {
  const shop = new Shop(page);
  const expected = (await shop.products()).filter(p => p.category === 'electronics').sort((a, b) => a.price - b.price);
  expect(expected.map(p => p.id)).toEqual(['p09', 'p02', 'p04', 'p05']);
  expect(expected.map(p => p.price)).toEqual([400, 1000, 1999.99, 3333.33]);
  const category = page.locator('select:has(option[value="electronics"])');
  const sort = page.locator('select:has(option[value="price_asc"])');
  const expectedIds = expected.map(p => p.id);
  const expectedPrices = expected.map(p => Math.round(p.price * 100));
  async function observe(label: string) {
    const products = await shop.products();
    const selectedCategory = await category.inputValue();
    const ids = products.map(p => p.id);
    const prices = products.map(p => Math.round(p.price * 100));
    const categoryOK = selectedCategory === 'electronics' && products.every(p => p.category === 'electronics') && [...ids].sort().join(',') === [...expectedIds].sort().join(',');
    const orderOK = prices.every((price, index) => index === 0 || prices[index - 1] <= price);
    console.log(`[T02] ${label}; category=${selectedCategory || 'all'}; ids=${ids.join(',')}; priceKopecks=${prices.join(',')}; categoryOK=${categoryOK}; ascending=${orderOK}`);
    return { ids, prices, categoryOK, orderOK };
  }
  async function select(control: typeof category, value: string) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/products' && r.request().method() === 'GET');
    await control.selectOption(value);
    expect((await response).ok()).toBe(true);
    await expect(page.getByRole('status').filter({ hasText: 'Загрузка…' })).toHaveCount(0);
  }
  console.log(`[T02] expected category=electronics; ids=${expectedIds.join(',')}; priceKopecks=${expectedPrices.join(',')}`);
  await test.step('Выбрать категорию Электроника', async () => {
    await select(category, 'electronics');
    await expect.poll(async () => (await shop.products()).map(p => p.id).sort()).toEqual([...expectedIds].sort());
    const observed = await observe('после выбора категории');
    expect(observed.categoryOK).toBe(true);
  });
  await test.step('Включить сортировку и проверить два условия', async () => {
    await select(sort, 'price_asc');
    const observed = await observe('после сортировки');
    expect.soft(observed.categoryOK, 'Категория сохранена, состав выдачи точный').toBe(true);
    expect.soft(observed.orderOK, 'Цены расположены по возрастанию').toBe(true);
  });
  await test.step('Повторно выбрать категорию и проверить цены независимо', async () => {
    if (await category.inputValue() !== 'electronics') await select(category, 'electronics');
    const observed = await observe('после повторного выбора категории');
    expect.soft(observed.categoryOK, 'Категория и полный состав электроники').toBe(true);
    expect.soft(observed.orderOK, 'Цены внутри электроники по возрастанию').toBe(true);
    expect(observed.ids).toEqual(expectedIds);
    expect(observed.prices).toEqual(expectedPrices);
  });
});

test('T03 Уменьшение количества ламп в корзине', async ({ page }) => {
  const shop = new Shop(page);
  const lamp = await shop.product(/лампа/i);
  const cable = await shop.product(/кабель/i);
  await shop.add(lamp, 1);
  await shop.cart();
  await shop.checkCart([{ product: lamp, quantity: 1 }]);
  await shop.quantity(lamp, 2);
  await page.reload();
  await shop.checkCart([{ product: lamp, quantity: 2 }]);
  await shop.add(cable, 1);
  await shop.cart();
  await shop.checkCart([{ product: lamp, quantity: 2 }, { product: cable, quantity: 1 }]);
  await shop.quantity(lamp, 1);
  const lines = [{ product: lamp, quantity: 1 }, { product: cable, quantity: 1 }];
  await shop.checkCart(lines, true);
  await page.reload();
  await shop.checkCart(lines);
});

test('T04 Отказ в оформлении без имени получателя', async ({ page }) => {
  const shop = new Shop(page);
  const lamp = await shop.product(/лампа/i);
  await shop.history();
  const before = await shop.orderURLs();
  await shop.add(lamp, 1);
  await shop.cart();
  const lines = [{ product: lamp, quantity: 1 }];
  await shop.checkCart(lines);
  await shop.checkout('');
  await shop.submit().click();
  await expect(page.getByLabel('Имя получателя')).toBeFocused();
  expect(await page.getByLabel('Имя получателя').evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  await expect(page.getByLabel(/имя получателя/i)).toBeVisible();
  await expect(page.getByLabel(/имя получателя/i)).toHaveValue('');
  await shop.cart();
  await shop.checkCart(lines);
  await shop.history();
  expect(await shop.orderURLs()).toEqual(before);
});

async function purchase(shop: Shop) {
  const lamp = await shop.product(/лампа/i);
  const cable = await shop.product(/кабель/i);
  const lines = [{ product: lamp, quantity: 1 }, { product: cable, quantity: 2 }];
  await shop.history();
  const before = await shop.orderURLs();
  await shop.add(lamp, 1);
  await shop.add(cable, 1);
  await shop.cart();
  await shop.checkCart([{ product: lamp, quantity: 1 }, { product: cable, quantity: 1 }]);
  await shop.quantity(cable, 2);
  await shop.page.reload();
  await shop.checkCart(lines);
  await shop.checkout(student.name);
  const createdResponse = shop.page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/orders' && r.request().method() === 'POST');
  await shop.submit().click();
  const response = await createdResponse;
  expect(response.status()).toBe(201);
  const created = await response.json();
  expect(created.id).toEqual(expect.any(String));
  await expect(shop.page.getByText('Заказ оформлен. Спасибо за покупку!')).toBeVisible();
  await expect(shop.page).toHaveURL(new RegExp(`/orders/${created.id}$`));
  await expect(shop.page.getByRole('heading', { name: 'Состав заказа' })).toBeVisible();
  const orderURL = shop.page.url();
  const cartResponse = shop.page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/cart' && r.request().method() === 'GET');
  await shop.cart();
  await expect(shop.page.getByText('В корзине пока пусто')).toBeVisible();
  expect((await (await cartResponse).json()).items).toHaveLength(0);
  await shop.history();
  const link = shop.page.locator(`a[href="${new URL(orderURL).pathname}"]`).first();
  await expect(link).toBeVisible();
  const newOrders = (await shop.orderURLs()).filter(url => !before.includes(url));
  expect(newOrders).toEqual([orderURL]);
  const detailResponse = shop.page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/orders/${created.id}` && r.request().method() === 'GET');
  await link.click();
  await expect(shop.page).toHaveURL(orderURL);
  await expect(shop.page.getByRole('heading', { name: 'Состав заказа' })).toBeVisible();
  const detail = await (await detailResponse).json();
  expect(detail).toEqual(created);
  return { orderURL, lines, lamp, created: detail };
}


async function checkOrder(shop: Shop, lines: Line[]) {
  const composition = shop.page.getByRole('heading', { name: 'Состав заказа' }).locator('..');
  await expect(composition.getByText(/\d+\s*шт\.\s*×/)).toHaveCount(lines.length);
  for (const line of lines) {
    const row = composition.locator('.order-item').filter({ has: shop.page.getByText(line.product.name, { exact: true }) });
    await expect(row).toHaveCount(1);
    await expect.soft(row.locator('p')).toContainText(new RegExp(`${line.quantity}\\s*шт\\.\\s*×`));
    await expect.soft(row.locator('p')).toContainText(moneyPattern(Math.round(line.product.price * 100)));
    await expect.soft(row.locator(':scope > strong')).toContainText(moneyPattern(Math.round(line.product.price * 100) * line.quantity));
  }
  const totals = calculate(lines);
  await shop.money('Товары', totals.subtotal);
  await shop.money('Скидка', totals.discount);
  await shop.money('Доставка', totals.delivery);
  await shop.money('Итого', totals.total);
}

test('T05 Покупка лампы и двух кабелей без скидки', async ({ page }) => {
  const shop = new Shop(page);
  const { lines, created } = await purchase(shop);
  await checkOrder(shop, lines);
  expect(created.items.map((item: { product_id: string; quantity: number }) => ({ id: item.product_id, quantity: item.quantity }))).toEqual(lines.map(line => ({ id: line.product.id, quantity: line.quantity })));
});

test('T06 Новая корзина сохраняет данные первого заказа', async ({ page }) => {
  const shop = new Shop(page);
  const { orderURL, lamp, created } = await purchase(shop);
  const initialContent = await page.locator('.order-item').allTextContents();
  const initialTotals = await page.getByRole('complementary').innerText();
  await shop.add(lamp, 1);
  await shop.cart();
  await shop.checkCart([{ product: lamp, quantity: 1 }]);
  const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/orders/${created.id}` && r.request().method() === 'GET');
  await page.goto(orderURL);
  await expect(page.getByRole('heading', { name: 'Состав заказа' })).toBeVisible();
  expect(await (await response).json()).toEqual(created);
  expect(await page.locator('.order-item').allTextContents()).toEqual(initialContent);
  expect(await page.getByRole('complementary').innerText()).toBe(initialTotals);
  const savedLamp = page.locator('.order-item').filter({ has: page.getByText(lamp.name, { exact: true }) });
  await expect(savedLamp.locator('p')).toContainText(/1\s*шт\.\s*×/);
});
