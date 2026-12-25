// Size order is derived from the current batch, independent of browser preferences.

const LETTER_ORDER: Record<string, number> = {
  O: -4, XXXS: -3, XXS: -2, XS: -1, S: 0, M: 1, L: 2, XL: 3,
  XXL: 4, "2XL": 4, XXXL: 5, "3XL": 5, "4XL": 6, "5XL": 7, "6XL": 8,
  FREE: 99, "FREE SIZE": 99, ONESIZE: 99, "ONE SIZE": 99,
};

export function normalizeSize(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toUpperCase();
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function rank(size: string): [number, number, number] {
  if (!size) return [4, 0, 0];
  if (/^\d+(\.\d+)?$/.test(size)) return [0, Number(size), 0];
  if (size in LETTER_ORDER) return [2, LETTER_ORDER[size], 0];
  const age = /^(\d+)(?:\s*[-–—]\s*(\d+))?\s*(YEARS?|YRS?|Y|MONTHS?|M)?$/.exec(size);
  if (age) {
    const unit = age[3]?.startsWith("M") ? 1 : 12;
    return [1, Number(age[1]) * unit, Number(age[2] ?? age[1]) * unit];
  }
  return [3, 0, 0];
}

export function compareSizes(left: string, right: string): number {
  const a = normalizeSize(left), b = normalizeSize(right);
  if (a === b) return 0;
  const x = rank(a), y = rank(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || natural.compare(a, b);
}

export function autoSortSizes(sizes: string[]): string[] {
  return [...new Set(sizes.map(normalizeSize))].sort(compareSizes);
}

export function extractSize(text: string): string {
  const m = /(?:size|sz)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/ ]{0,20}?)(?:\s{2,}|\n|,|\||$)/i.exec(text);
  return m ? normalizeSize(m[1]) : "";
}
