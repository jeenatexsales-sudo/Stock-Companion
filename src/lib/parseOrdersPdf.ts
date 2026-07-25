// PDF parsers for Meesho-style shipping labels and manifests.
// Both use pdf.js loaded on window (already used by the Labels page).

declare global {
  interface Window { pdfjsLib: any; PDFLib: any; }
}

export type ParsedRow = { sku: string; size: string; qty: number; orderNo?: string; page?: number; courier?: string };

const SIZE_PAT =
  "(?:\\d+\\s*[-–]\\s*\\d+\\s*(?:Years?|Yrs?|Y|Months?|M)|\\d+\\s*(?:Years?|Yrs?|Y|Months?)|Free\\s*Size|One\\s*Size|XXXS|XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|\\d{1,3}(?:\\.\\d+)?)";

// Courier/shipping-partner name printed near the top of each Meesho label, just above the
// destination/AWB block (e.g. "... Check the payable amount on the app  Shadowfax  Pickup ...").
// Some partners are printed with internal spacing that varies label to label (e.g. "Xpress Bees"
// vs "Xpressbees"), so the pattern tolerates optional whitespace and results are normalized below.
export const COURIER_PAT = /(Delhivery|Shadowfax|Xpress\s*Bees|Ecom\s*Express|DTDC|Blue\s*Dart|Valmo|Ekart|India\s*Post|Amazon\s*Shipping|Shree\s*Maruti)/i;

const COURIER_CANONICAL: Record<string, string> = {
  delhivery: "Delhivery",
  shadowfax: "Shadowfax",
  xpressbees: "Xpressbees",
  ecomexpress: "Ecom Express",
  dtdc: "DTDC",
  bluedart: "Blue Dart",
  valmo: "Valmo",
  ekart: "Ekart",
  indiapost: "India Post",
  amazonshipping: "Amazon Shipping",
  shreemaruti: "Shree Maruti",
};

export function extractCourier(pageText: string): string {
  const m = COURIER_PAT.exec(pageText.replace(/\s+/g, " "));
  if (!m) return "";
  const key = m[1].replace(/\s+/g, "").toLowerCase();
  return COURIER_CANONICAL[key] ?? m[1].trim();
}

async function ensureScript(src: string, isReady: () => boolean, name: string) {
  if (isReady()) return;
  const s = document.createElement("script");
  s.src = src;
  await new Promise<void>((resolve, reject) => {
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${name}`));
    document.head.appendChild(s);
  });
  const start = Date.now();
  while (!isReady()) {
    if (Date.now() - start > 15000) throw new Error(`${name} not available`);
    await new Promise((r) => setTimeout(r, 80));
  }
}

export async function ensurePdfJs() {
  await ensureScript(
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
    () => !!window.pdfjsLib,
    "pdf.js",
  );
  if (window.pdfjsLib && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }
}

export function extractLabelRow(pageText: string): { sku: string; size: string; qty: number; orderNo?: string } {
  const text = pageText.replace(/\s+/g, " ");
  let sku = "";
  let size = "";
  let qty = 0;
  let orderNo: string | undefined;
  const tableMatch = /SKU\s+Size\s+Qty\s+Color\s+Order\s*No\.?\s+(.+?)(?:\s+TAX\s+INVOICE|\s+BILL\s+TO|$)/i.exec(text);
  if (tableMatch) {
    const row = tableMatch[1].trim();
    const re = new RegExp(`^(.+?)\\s+(${SIZE_PAT})\\s+(\\d+)\\s+(.+?)\\s+(\\d{8,}(?:_\\d+)?)$`, "i");
    const m = re.exec(row);
    if (m) {
      sku = m[1].trim();
      size = m[2].trim();
      qty = parseInt(m[3], 10) || 0;
      orderNo = m[5];
    } else {
      const m2 = /^(.+?)\s+(\d+)\s+(\S+(?:\s\S+)?)\s+(\d{8,}(?:_\d+)?)$/.exec(row);
      if (m2) {
        sku = m2[1].replace(/\s+\S+$/, "").trim();
        qty = parseInt(m2[2], 10) || 0;
        orderNo = m2[4];
      }
    }
  }
  if (!sku) {
    const sm = /SKU\s*[:\-]\s*([A-Za-z0-9_\-()\s]+?)(?:\s{2,}|\n|$)/i.exec(text);
    if (sm) sku = sm[1].trim();
  }
  if (!size) {
    const sz = /(?:size|sz)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/ ]{0,20}?)(?:\s{2,}|\n|,|\||$)/i.exec(text);
    if (sz) size = sz[1].trim();
  }
  if (qty <= 0) qty = 1;
  return { sku, size, qty, orderNo };
}

export async function parseLabelPdf(file: File): Promise<ParsedRow[]> {
  await ensurePdfJs();
  const ab = await file.arrayBuffer();
  const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
  const rows: ParsedRow[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const tc = await page.getTextContent();
    const text = tc.items.map((it: any) => it.str).join(" ");
    const r = extractLabelRow(text);
    if (r.sku) rows.push({ ...r, page: i + 1 });
  }
  return rows;
}

const STANDARD_SIZES = ["XXXS", "XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "2XL", "3XL", "4XL", "5XL", "6XL"];

export async function parseManifestPdf(file: File): Promise<ParsedRow[]> {
  await ensurePdfJs();
  const ab = await file.arrayBuffer();
  const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
  const rows: ParsedRow[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items.map((it: any) => it.str).join(" ");
    const tokens = text.split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i];
      if (/^\d{9,}$/.test(tok)) {
        const subOrder = tok;
        const variation = tokens[i + 1] || "";
        if (!/^\d+_\d+$/.test(variation)) { i++; continue; }
        const awb = tokens[i + 2] || "";
        if (!/^[A-Za-z0-9]{8,}$/.test(awb)) { i++; continue; }
        const skuParts: string[] = [];
        let qty = 0;
        let size = "";
        let j = i + 3;
        while (j < tokens.length) {
          const t = tokens[j];
          if (/^\d+$/.test(t)) {
            const n1 = tokens[j + 1] || "";
            const n2 = tokens[j + 2] || "";
            const twoTokenAge = (n1 + " " + n2).trim();
            const ageRe = /^\d+\s*[-–]\s*\d+\s*(Years?|Yrs?|Months?)$/i;
            const singleAge = /^\d+\s*[-–]\s*\d+$/;
            const nextIsSize = STANDARD_SIZES.includes(n1.toUpperCase()) || /^free$/i.test(n1) || /^onesize$/i.test(n1);
            if (ageRe.test(twoTokenAge)) {
              qty = parseInt(t, 10); size = twoTokenAge; j += 3; break;
            } else if (nextIsSize) {
              qty = parseInt(t, 10); size = n1; j += 2; break;
            } else if (singleAge.test(n1)) {
              qty = parseInt(t, 10); size = n1; j += 2; break;
            } else {
              skuParts.push(t); j++;
            }
          } else {
            skuParts.push(t); j++;
          }
        }
        if (qty > 0) {
          rows.push({ sku: skuParts.join(" ").trim(), size, qty, orderNo: subOrder + variation, page: p });
          i = j;
          continue;
        }
      }
      i++;
    }
  }
  return rows;
}
