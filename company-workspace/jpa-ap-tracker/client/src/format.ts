export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const PESO = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

export function formatMoney(amount: string | number): string {
  return PESO.format(typeof amount === 'number' ? amount : Number(amount));
}

/** Formats a 'YYYY-MM-DD' string without timezone conversion. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  });
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** AR screens: MM/DD/YYYY without timezone shift (from YYYY-MM-DD). */
export function formatDateMdY(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
}

const PLAIN_AMOUNT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Integer digits the server's money columns accept. */
const MAX_INTEGER_DIGITS = 12;

/** Reads a typed or formatted amount ("1,234.50"); NaN when blank or not a number. */
export function parseAmount(value: string | number): number {
  if (typeof value === 'number') return value;
  const plain = value.trim().replace(/,/g, '');
  return plain === '' ? NaN : Number(plain);
}

/** Thousand separators for amount previews (not currency symbol). */
export function formatAmountPlain(amount: string | number): string {
  const n = parseAmount(amount);
  if (!Number.isFinite(n)) return '';
  return PLAIN_AMOUNT.format(n);
}

/** Live input mask: digits and one dot only, comma thousands, at most `decimals` fraction digits. */
export function maskAmount(raw: string, decimals = 2): string {
  const cleaned = raw.replace(/[^\d.]/g, '');
  const dot = cleaned.indexOf('.');
  const integer = (dot === -1 ? cleaned : cleaned.slice(0, dot))
    .replace(/^0+(?=\d)/, '')
    .slice(0, MAX_INTEGER_DIGITS);
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (dot === -1 || decimals === 0) return grouped;
  const fraction = cleaned.slice(dot + 1).replace(/\./g, '').slice(0, decimals);
  return `${grouped || '0'}.${fraction}`;
}

/** Caret index in `masked` that keeps the same digits to its right as `caret` had in `raw`. */
export function caretAfterMask(raw: string, caret: number, masked: string): number {
  let right = raw.slice(caret).replace(/[^\d.]/g, '').length;
  let i = masked.length;
  while (i > 0 && right > 0) {
    i--;
    if (masked[i] !== ',') right--;
  }
  while (i > 0 && masked[i - 1] === ',') i--;
  return i;
}

/** Completes a typed amount on blur ("1,234.5" → "1,234.50"); blank or invalid input stays as typed. */
export function formatAmountOnBlur(value: string, decimals = 2): string {
  const n = parseAmount(value);
  if (!Number.isFinite(n)) return value;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.max(2, decimals),
  }).format(n);
}
