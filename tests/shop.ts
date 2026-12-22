import { expect, type Page, type Locator } from '@playwright/test';
import { calculate, type Line, type Product } from './prices';

export const student = {
  name: process.env.STUDENT_NAME ?? '',
  group: process.env.STUDENT_GROUP ?? '',
};

export class Shop {
  constructor(readonly page: Page) {}

  async login() {
    // Navigate first so that an unavailable stand is visible in the trace.
    expect(Boolean(student.name.trim()), 'Переменная STUDENT_NAME задана').toBe(true);
    expect(Boolean(student.group.trim()), 'Переменная STUDENT_GROUP задана').toBe(true);
    await this.page.goto('/');
    await this.page.getByLabel(/ФИО|имя и фамилия/i).fill(student.name);
    await this.page.getByLabel(/группа/i).fill(student.group);
    await this.page.getByRole('button', { name: 'Войти в магазин', exact: true }).click();
    await expect(this.page.getByText(student.name, { exact: true }).first()).toBeVisible();
    await expect(this.page.getByText(student.group, { exact: true }).first()).toBeVisible();
  }

  async reset() {
    expect(process.env.ALLOW_RESET, 'Разрешение на сброс рабочего пространства').toBe('1');
    await this.page.getByText(student.name, { exact: true }).first().click();
    await this.page.getByRole('button', { name: 'Сбросить пространство', exact: true }).click();
    const confirmation = this.page.getByRole('group', { name: 'Подтверждение сброса' });
    await expect(confirmation).toBeVisible();
    const resetResponse = this.page.waitForResponse(response => new URL(response.url()).pathname.startsWith('/api/v1/') && ['POST', 'DELETE', 'PATCH', 'PUT'].includes(response.request().method()));
    await confirmation.getByRole('button', { name: 'Да, сбросить пространство', exact: true }).click();
    expect((await resetResponse).ok(), 'Серверный ответ на сброс').toBe(true);
    await expect(confirmation).not.toBeVisible();
    const cartResponse = this.page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/cart' && response.request().method() === 'GET');
    await this.cart();
    await expect(this.page.getByText('В корзине пока пусто')).toBeVisible();
    const cart = await (await cartResponse).json();
    expect(cart.items).toHaveLength(0);
    await this.history();
    await expect(this.orderLinks()).toHaveCount(0);
  }

  async catalog() {
    await this.page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Каталог', exact: true }).click();
  }

  async cart() {
    await this.page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Корзина', exact: true }).click();
  }

  cards() { return this.page.locator('article[data-testid^="product-"]'); }

  async products(): Promise<Product[]> {
    await expect(this.cards().first()).toBeVisible();
    return this.cards().evaluateAll(cards => cards.map(card => {
      const link = card.querySelector('h3 a[href]');
      const name = link?.textContent?.trim();
      const id = card.getAttribute('data-testid')?.replace(/^product-/, '');
      const price = card.querySelector('.product-bottom strong')?.textContent?.match(/([\d\s\u00a0\u202f]+[,.]\d{2})\s*₽/)?.[1];
      const category = card.querySelector('.product-art')?.classList[1];
      if (!id || !name || !price || !category) throw new Error('Не удалось извлечь поля карточки');
      return { id, name, price: Number(price.replace(/\s/g, '').replace(',', '.')), category };
    }));
  }

  async product(pattern: RegExp): Promise<Product> {
    const found = (await this.products()).filter(p => pattern.test(p.name));
    expect(found).toHaveLength(1);
    return found[0];
  }

  async add(product: Product, quantity: number) {
    await this.catalog();
    const card = this.page.getByTestId(`product-${product.id}`);
    await expect(card).toHaveCount(1);
    for (let n = 0; n < quantity; n++) {
      const response = this.page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/cart/items' && r.request().method() === 'POST');
      await card.getByRole('button', { name: `В корзину: ${product.name}`, exact: true }).click();
      expect((await response).ok(), `Добавление ${product.name}`).toBe(true);
    }
  }

  row(product: Product): Locator {
    return this.page.getByRole('article').filter({ has: this.page.getByRole('spinbutton', { name: `Количество: ${product.name}`, exact: true }) });
  }

  async quantity(product: Product, quantity: number) {
    const row = this.row(product);
    await this.page.getByLabel(`Количество: ${product.name}`, { exact: true }).fill(String(quantity));
    const response = this.page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/cart/items/${product.id}` && r.request().method() === 'PATCH');
    await row.getByRole('button', { name: /обновить/i }).click();
    expect((await response).ok(), `Изменение количества ${product.name}`).toBe(true);
  }

  async money(label: string, cents: number, soft = false) {
    const summary = this.page.getByRole('complementary').filter({ has: this.page.getByRole('heading', { name: /^(Ваш заказ|Стоимость)$/ }) });
    const row = summary.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
    const check = soft ? expect.soft : expect;
    await check(row, `Пересчёт: ${label}`).toContainText(label === 'Доставка' && cents === 0 ? /Бесплатно|0[,.]00\s*₽/ : moneyPattern(cents));
  }

  async checkCart(lines: Line[], soft = false) {
    const totals = calculate(lines);
    const check = soft ? expect.soft : expect;
    await check(this.page.getByRole('button', { name: 'Обновить', exact: true })).toHaveCount(lines.length);
    for (const line of lines) {
      const row = this.row(line.product);
      await check(row).toHaveCount(1);
      await check(this.page.getByLabel(`Количество: ${line.product.name}`, { exact: true })).toHaveValue(String(line.quantity));
      await check(row).toContainText(moneyPattern(Math.round(line.product.price * 100)));
      await check(row.locator('strong')).toContainText(moneyPattern(Math.round(line.product.price * 100) * line.quantity));
    }
    await this.money('Товары', totals.subtotal, soft);
    await this.money('Скидка', totals.discount, soft);
    await this.money('Доставка', totals.delivery, soft);
    await this.money('Итого', totals.total, soft);
  }

  async checkout(name: string) {
    await this.page.getByLabel(/имя получателя/i).fill(name);
    await this.page.getByLabel(/адрес/i).fill('Москва, ул. Авиамоторная, 8');
  }

  submit() { return this.page.getByRole('button', { name: /подтвердить|оформить заказ/i }); }

  async history() { await this.page.getByRole('link', { name: 'Мои заказы', exact: true }).click(); }
  orderLinks() { return this.page.locator('a[href*="/orders/"]'); }
  async orderURLs() { return this.orderLinks().evaluateAll(links => [...new Set(links.map(link => (link as HTMLAnchorElement).href))]); }
}

export function moneyPattern(cents: number) {
  const rubles = Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '[\\s\\u00a0\\u202f]*');
  return new RegExp(`(?:^|[^\\d])${rubles}[,.]${String(cents % 100).padStart(2, '0')}\\s*₽`);
}
