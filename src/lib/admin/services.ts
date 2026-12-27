// Services in the booking form: what Jobber's catalog offers and what goes into the job. Shared by the form and the API.

export interface Service {
  name: string;
  description: string;
  category: 'SERVICE' | 'PRODUCT';
  taxable: boolean;
  price: number;
}
/** A line of the job. The numbers are as the owner typed them. */
export interface Line extends Omit<Service, 'price'> {
  price: string;
  quantity: string;
}

/** The usual service, as it stood in the catalog in December 2026. For when the catalog can't be read. */
export const LABOR: Service = {
  name: 'General Handyman Labor', price: 69, taxable: true, category: 'SERVICE',
  description: 'Hourly labor charge for general handyman services including minor repairs, installations, and maintenance tasks.',
};
export const MAX_LINES = 20;
const [MAX_NAME, MAX_DESCRIPTION, MAX_NUMBER] = [300, 5000, 12];
const [MOST_QUANTITY, MOST_PRICE] = [999, 99_999];

/** A typed number, null when it isn't one. "1,5" is 1.5. */
function numberOf(text: string): number | null {
  const plain = text.trim().replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null;
}
export function quantityOf({ quantity }: Pick<Line, 'quantity'>): number | null {
  const n = numberOf(quantity);
  return n !== null && n > 0 && n <= MOST_QUANTITY ? n : null;
}
/** A discount in the catalog has a price below zero. */
export function priceOf({ price }: Pick<Line, 'price'>): number | null {
  const n = numberOf(price);
  return n !== null && Math.abs(n) <= MOST_PRICE ? Math.round(n * 100) / 100 : null;
}

/** What the lines cost, null while a number is wrong. */
export function totalOf(lines: Line[]): number | null {
  let cents = 0;
  for (const line of lines) {
    const [price, quantity] = [priceOf(line), quantityOf(line)];
    if (price === null || quantity === null) return null;
    cents += Math.round(price * quantity * 100);
  }
  return cents / 100;
}
export const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2).replace('.00', '')}`;

export const lineFrom = ({ price, ...service }: Service, quantity: string): Line => ({ ...service, price: String(price), quantity });

/** Reads lines from a request. Null when they aren't lines. */
export function readLines(v: unknown): Line[] | null {
  if (!Array.isArray(v) || v.length > MAX_LINES) return null;
  const isText = (t: unknown, max: number): t is string => typeof t === 'string' && t.length <= max;
  const lines = v.map((raw): Line | null => {
    const { name, description, category, taxable, price, quantity } = (raw ?? {}) as Record<string, unknown>;
    if (!isText(name, MAX_NAME) || !name.trim() || !isText(description, MAX_DESCRIPTION) || !isText(price, MAX_NUMBER) || !isText(quantity, MAX_NUMBER)) return null;
    if ((category !== 'SERVICE' && category !== 'PRODUCT') || typeof taxable !== 'boolean') return null;
    return { name: name.trim(), description, category, taxable, price: price.trim(), quantity: quantity.trim() };
  });
  return lines.every((l) => l !== null) ? lines : null;
}

/** The lines of a form. For a day it had only the hours of labor, before that nothing. */
export function linesOf(form: { lines?: unknown; hours?: unknown } | undefined): Line[] {
  if (form?.lines !== undefined) return readLines(form.lines) ?? [];
  return typeof form?.hours === 'string' && form.hours.trim() ? [lineFrom(LABOR, form.hours.trim().slice(0, MAX_NUMBER))] : [];
}

/** What Jobber's API takes. The catalog itself stays as it is. */
export const forJobber = (lines: Line[]) => lines.map((l) => ({
  name: l.name, description: l.description || undefined, category: l.category, taxable: l.taxable,
  unitPrice: priceOf(l)!, quantity: quantityOf(l)!, saveToProductsAndServices: false,
}));
