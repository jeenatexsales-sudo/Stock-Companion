// Size parsing, auto-ordering, and per-size-set manual override cache.

const LETTER_ORDER: Record<string, number> = {
  XXXS: -3, XXS: -2, XS: -1, S: 0, M: 1, L: 2, XL: 3,
  XXL: 4, "2XL": 4, XXXL: 5, "3XL": 5, "4XL": 6, "5XL": 7, "6XL": 8,
  FREE: 99, "FREE SIZE": 99, ONESIZE: 99, "ONE SIZE": 99,
};

const STORAGE_PREFIX = "labelSizeOrder:";

export function normalizeSize(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toUpperCase();
}

function classify(size: string): "letter" | "numeric" | "age" | "other" {
  const s = normalizeSize(size);
  if (s in LETTER_ORDER) return "letter";
  if (/^\d+(\.\d+)?$/.test(s)) return "numeric";
  if (/^\d+\s*[-–]\s*\d+/.test(s)) return "age";
  return "other";
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export function autoSortSizes(sizes: string[]): string[] {
  const uniq = Array.from(new Set(sizes.map(normalizeSize)));
  return uniq.sort((a, b) => {
    const ca = classify(a), cb = classify(b);
    if (ca === "letter" && cb === "letter") return LETTER_ORDER[a] - LETTER_ORDER[b];
    if (ca === "numeric" && cb === "numeric") return parseFloat(a) - parseFloat(b);
    if (ca === "age" && cb === "age") {
      const na = parseInt(a, 10), nb = parseInt(b, 10);
      return na - nb;
    }
    return naturalCompare(a, b);
  });
}

function keyForSet(sizes: string[]): string {
  const canonical = Array.from(new Set(sizes.map(normalizeSize))).sort().join("|");
  return STORAGE_PREFIX + canonical;
}

export function loadManualOrder(sizes: string[]): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(keyForSet(sizes));
    if (!raw) return null;
    const arr = JSON.parse(raw) as string[];
    const set = new Set(sizes.map(normalizeSize));
    const filtered = arr.filter((s) => set.has(s));
    if (filtered.length !== set.size) return null;
    return filtered;
  } catch {
    return null;
  }
}

export function saveManualOrder(sizes: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(keyForSet(sizes), JSON.stringify(sizes.map(normalizeSize)));
  } catch {
    /* ignore */
  }
}

export function resolveSizeOrder(sizes: string[]): string[] {
  const manual = loadManualOrder(sizes);
  if (manual) return manual;
  return autoSortSizes(sizes);
}

export function extractSize(text: string): string {
  const m = /(?:size|sz)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/ ]{0,20}?)(?:\s{2,}|\n|,|\||$)/i.exec(text);
  return m ? normalizeSize(m[1]) : "";
}
