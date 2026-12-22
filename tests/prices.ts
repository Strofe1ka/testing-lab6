export type Product = { id: string; name: string; price: number; category: string };
export type Line = { product: Product; quantity: number };

export function calculate(lines: Line[], promo = false) {
  const subtotal = lines.reduce((sum, line) => sum + Math.round(line.product.price * 100) * line.quantity, 0);
  const discount = promo && subtotal >= 200_000 ? Math.floor((subtotal + 5) / 10) : 0;
  const delivery = subtotal - discount >= 300_000 || subtotal === 0 ? 0 : 30_000;
  return { subtotal, discount, delivery, total: subtotal - discount + delivery };
}
