export type CropRect = { x: number; y: number; w: number; h: number };

export async function detectLabelCrops(doc: any, progress: (fraction: number) => void = () => {}) {
  const pages: { height: number | null; contentBottom: number; knownLabel: boolean }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    // Use the unrotated PDF coordinates for both detection and output embedding.
    const view = page.view;
    const pageHeight = view[3] - view[1];
    const { items } = await page.getTextContent();
    const words = items.filter((it: any) => it.str?.trim());
    const tax = words.find((it: any, j: number) => /^TAX\s*INVOICE$/i.test(it.str.trim()) ||
      (/^TAX$/i.test(it.str.trim()) && /^INVOICE$/i.test(words[j + 1]?.str.trim() ?? "")));
    const text = words.map((it: any) => it.str).join(" ");
    const bottom = words.length ? Math.max(...words.map((it: any) => view[3] - it.transform[5] + Math.max(3, it.height * 0.25))) : 0;
    pages.push({
      height: tax ? Math.max(0.05, Math.min(1, (view[3] - tax.transform[5] - (tax.height || 10) - 4) / pageHeight)) : null,
      contentBottom: Math.min(1, (bottom + 8) / pageHeight),
      knownLabel: /SKU\s+Size\s+Qty/i.test(text),
    });
    progress(i / doc.numPages);
  }
  const heights = pages.flatMap(p => p.height == null ? [] : [p.height]).sort((a,b) => a-b);
  const median = heights[Math.floor(heights.length / 2)];
  let matched = 0, review = 0;
  const rects: CropRect[] = pages.map(p => {
    let h = p.height;
    if (h == null && p.knownLabel) { h = Math.max(median ?? 0, p.contentBottom); matched++; }
    if (h == null) { h = 1; review++; }
    return { x: 0, y: 0, w: 1, h };
  });
  return { rects, detected: heights.length, matched, review, total: doc.numPages };
}
