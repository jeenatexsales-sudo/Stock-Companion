import { useState, useRef, useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ManualCropCanvas } from "@/components/ManualCropCanvas";
import { SkuMergeGroups, type SkuInfo, type MergeGroup } from "@/components/SkuMergeGroups";
import { FileText, Upload, Download, Settings, Loader2, Info, Layers, Search, ShoppingCart, ClipboardList, FileSpreadsheet, Printer, Truck, Boxes, Crop } from "lucide-react";
import { toast } from "sonner";
import { extractSize, resolveSizeOrder, normalizeSize } from "@/lib/sizeOrder";
import { OrderImportReview } from "@/components/OrderImportReview";
import { extractLabelRow, extractCourier, type ParsedRow } from "@/lib/parseOrdersPdf";
import { buildPackingList, packingListToCsv } from "@/lib/packingList";
import { catalogsQuery } from "@/lib/queries";
import { StatCard } from "@/components/StatCard";

declare global { interface Window { pdfjsLib: any; PDFLib: any; } }

type LayoutType = "label_printer" | "a4";
type OrientationType = "auto" | "portrait" | "landscape";
type SortType = "none" | "sku" | "courier";

const THERMAL_SIZES: Record<string, { w: number; h: number; label: string }> = {
  "4x6": { w: 288, h: 432, label: "4×6 inch (Standard)" },
  "4x4": { w: 288, h: 288, label: "4×4 inch (Square)" },
};

export default function LabelsPage() {
  const [file, setFile] = useState<File | null>(null);
  const [layout, setLayout] = useState<LayoutType>("label_printer");
  const [orientation, setOrientation] = useState<OrientationType>("auto");
  const [sortBy, setSortBy] = useState<SortType>("sku");
  const [thermalSize, setThermalSize] = useState<string>("4x6");
  const [labelsPerSheet, setLabelsPerSheet] = useState(4);
  const [marginTop, setMarginTop] = useState("2");
  const [marginBottom, setMarginBottom] = useState("2");
  const [marginLeft, setMarginLeft] = useState("2");
  const [marginRight, setMarginRight] = useState("2");
  const [innerMargin, setInnerMargin] = useState("20");
  const [withBorder, setWithBorder] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [mergeMode, setMergeMode] = useState(false);
  const [detectedSkus, setDetectedSkus] = useState<SkuInfo[]>([]);
  const [pageMeta, setPageMeta] = useState<{ sku: string; courier: string; size: string }[]>([]);
  const [groups, setGroups] = useState<MergeGroup[]>([]);
  const [groupBlobs, setGroupBlobs] = useState<{ name: string; blob: Blob }[]>([]);
  const [combinedBlob, setCombinedBlob] = useState<Blob | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [deductOrders, setDeductOrders] = useState(false);
  const [orderReviewOpen, setOrderReviewOpen] = useState(false);
  const [orderReviewRows, setOrderReviewRows] = useState<ParsedRow[]>([]);

  const [packingRows, setPackingRows] = useState<ParsedRow[]>([]);
  const [packingGrouped, setPackingGrouped] = useState(true);
  const [generatingPacking, setGeneratingPacking] = useState(false);
  const [packingProgress, setPackingProgress] = useState(0);
  const [packingSearch, setPackingSearch] = useState("");
  const { data: catalogs = [] } = useQuery(catalogsQuery());

  const [showCropModal, setShowCropModal] = useState(false);
  const [firstPageImage, setFirstPageImage] = useState<string | null>(null);
  const [firstPageDims, setFirstPageDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [srcBytes, setSrcBytes] = useState<Uint8Array | null>(null);
  const [cropMode, setCropMode] = useState<"auto" | "manual">("auto");
  const [autoCropRects, setAutoCropRects] = useState<{ x: number; y: number; w: number; h: number }[]>([]);
  const [autoCropStatus, setAutoCropStatus] = useState<{ detected: number; total: number } | null>(null);
  const [detectingCrop, setDetectingCrop] = useState(false);
  const cropReady = cropMode === "auto" ? autoCropRects.length > 0 : !!cropRect;

  const ensureScript = async (src: string, isReady: () => boolean, name: string) => {
    if (isReady()) return;
    const s = document.createElement("script");
    s.src = src;
    await new Promise<void>((resolve, reject) => { s.onload = () => resolve(); s.onerror = () => reject(new Error(`Failed to load ${name}`)); document.head.appendChild(s); });
    const start = Date.now();
    while (!isReady()) { if (Date.now() - start > 15000) throw new Error(`${name} not available`); await new Promise((r) => setTimeout(r, 80)); }
  };

  const ensureLibs = async () => {
    await ensureScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", () => !!window.pdfjsLib, "pdf.js");
    await ensureScript("https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js", () => !!window.PDFLib, "pdf-lib");
    if (window.pdfjsLib && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }
  };

  // Finds where "TAX INVOICE" starts on each page and returns a per-page crop rect (fractions
  // of the page, full width) that keeps everything above it. Pages with no invoice section
  // (e.g. exchange labels) fall back to the full page rather than guessing a boundary.
  const detectAutoCropRects = async (doc: any) => {
    const rects: { x: number; y: number; w: number; h: number }[] = [];
    // Safety gap subtracted after the glyph top, so the crop lands cleanly above the text
    // (and any divider line under it) instead of skimming its top edge.
    const SAFETY_GAP = 0.006;
    let detected = 0;
    for (let i = 0; i < doc.numPages; i++) {
      setStatusMessage(`Auto-detecting crop ${i + 1}/${doc.numPages}…`);
      setProgress(((i + 1) / doc.numPages) * 100);
      const page = await doc.getPage(i + 1);
      const tc = await page.getTextContent();
      const vp = page.getViewport({ scale: 1 });
      const items = tc.items as any[];
      let taxY: number | null = null;
      let taxHeight = 10;
      for (let j = 0; j < items.length; j++) {
        const s = (items[j].str || "").trim();
        if (/^TAX$/i.test(s) && items[j + 1] && /^INVOICE$/i.test((items[j + 1].str || "").trim())) { taxY = items[j].transform[5]; taxHeight = items[j].height || 10; break; }
        if (/TAX\s*INVOICE/i.test(s)) { taxY = items[j].transform[5]; taxHeight = items[j].height || 10; break; }
      }
      if (taxY != null) {
        // transform[5] is the text baseline (PDF space is bottom-up); glyphs render above it,
        // so add the item's height to reach the visual top of "TAX INVOICE" before cropping.
        const glyphTopY = taxY + taxHeight;
        const frac = (vp.height - glyphTopY) / vp.height;
        rects.push({ x: 0, y: 0, w: 1, h: Math.max(0.05, Math.min(1, frac - SAFETY_GAP)) });
        detected++;
      } else {
        rects.push({ x: 0, y: 0, w: 1, h: 1 });
      }
    }
    return { rects, detected, total: doc.numPages };
  };

  const runAutoDetect = async (doc: any) => {
    setDetectingCrop(true);
    try {
      const { rects, detected, total } = await detectAutoCropRects(doc);
      setAutoCropRects(rects);
      setAutoCropStatus({ detected, total });
      toast.success(`Auto-crop ready — ${detected}/${total} labels detected` + (detected < total ? `, ${total - detected} used the full page` : ""));
    } catch (err: any) {
      toast.error("Auto-crop failed: " + (err.message ?? "Unknown"));
    } finally {
      setDetectingCrop(false); setProgress(0); setStatusMessage("");
    }
  };

  const switchCropMode = async (mode: "auto" | "manual") => {
    setCropMode(mode);
    if (!srcBytes) return;
    if (mode === "auto" && autoCropRects.length === 0) {
      await ensureLibs();
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
      await runAutoDetect(doc);
    } else if (mode === "manual" && !cropRect) {
      setShowCropModal(true);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!selected) return;
    if (selected.type !== "application/pdf") { toast.error("Please select a PDF"); return; }
    setFile(selected); setPdfBlob(null); setProgress(0); setStatusMessage(""); setCropRect(null);
    setDetectedSkus([]); setPageMeta([]); setGroups([]); setGroupBlobs([]); setCombinedBlob(null);
    setAutoCropRects([]); setAutoCropStatus(null);
    try {
      setStatusMessage("Loading preview…");
      await ensureLibs();
      const ab = await selected.arrayBuffer();
      const bytes = new Uint8Array(ab);
      setSrcBytes(bytes);
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 4 });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width; canvas.height = vp.height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      setFirstPageImage(canvas.toDataURL("image/png"));
      setFirstPageDims({ w: vp.width, h: vp.height });
      setStatusMessage("");
      if (cropMode === "auto") await runAutoDetect(doc);
      else setShowCropModal(true);
    } catch (err: any) {
      toast.error("Error reading PDF: " + (err.message ?? "Unknown"));
      setStatusMessage("");
    }
  };

  const handleCropConfirm = (rect: { x: number; y: number; w: number; h: number }) => {
    setCropRect({ x: rect.x / firstPageDims.w, y: rect.y / firstPageDims.h, w: rect.w / firstPageDims.w, h: rect.h / firstPageDims.h });
    setCropMode("manual");
    setShowCropModal(false);
    toast.success("Crop area set");
  };

  const triggerDownload = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `Labels_${layout}_${new Date().toISOString().split("T")[0]}.pdf`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [layout]);

  const extractSortInfo = async (doc: any, idx: number) => {
    const page = await doc.getPage(idx + 1);
    const tc = await page.getTextContent();
    const text = tc.items.map((it: any) => it.str).join(" ").replace(/\s+/g, " ");
    const courier = extractCourier(text);
    let sku = "", size = "";
    const tableMatch = /SKU\s+Size\s+Qty\s+Color\s+Order\s*No\.?\s+(.+?)(?:\s+TAX\s+INVOICE|\s+BILL\s+TO|$)/i.exec(text);
    if (tableMatch) {
      const row = tableMatch[1].trim();
      const sizePat = "(?:\\d+\\s*[-–]\\s*\\d+\\s*(?:Years?|Yrs?|Y|Months?|M)|\\d+\\s*(?:Years?|Yrs?|Y|Months?)|Free\\s*Size|One\\s*Size|XXXS|XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|\\d{1,3}(?:\\.\\d+)?)";
      const re = new RegExp(`^(.+?)\\s+(${sizePat})\\s+(\\d+)\\s+(.+?)\\s+(\\d{8,}(?:_\\d+)?)$`, "i");
      const m = re.exec(row);
      if (m) { sku = m[1].trim(); size = m[2].trim(); }
      else { const m2 = /^(.+?)\s+(\d+)\s+(\S+(?:\s\S+)?)\s+(\d{8,}(?:_\d+)?)$/.exec(row); if (m2) sku = m2[1].replace(/\s+\S+$/, "").trim(); }
    }
    if (!sku) { const sm = /SKU\s*[:\-]\s*([A-Za-z0-9_\-()\s]+?)(?:\s{2,}|\n|$)/i.exec(text); if (sm) sku = sm[1].trim(); }
    if (!size) size = extractSize(text);
    return { sku, courier, size };
  };

  const detectSkus = async () => {
    if (!file || !srcBytes) { toast.error("Pick a PDF first"); return; }
    try {
      setProcessing(true);
      await ensureLibs();
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
      const meta: { sku: string; courier: string; size: string }[] = [];
      for (let i = 0; i < doc.numPages; i++) {
        setStatusMessage(`Scanning ${i + 1}/${doc.numPages}…`);
        setProgress((i / doc.numPages) * 100);
        meta.push(await extractSortInfo(doc, i));
      }
      setPageMeta(meta);
      const map = new Map<string, SkuInfo>();
      for (const m of meta) {
        const sku = m.sku || "(unknown)";
        const cur = map.get(sku) ?? { sku, count: 0, sizes: [] };
        cur.count++;
        if (m.size) cur.sizes.push(m.size);
        map.set(sku, cur);
      }
      const list = Array.from(map.values()).sort((a, b) => a.sku.localeCompare(b.sku));
      setDetectedSkus(list);
      setStatusMessage(`Detected ${list.length} unique SKUs across ${meta.length} labels`);
      toast.success(`Detected ${list.length} unique SKUs`);
    } catch (err: any) { toast.error("Detect failed: " + (err.message ?? "Unknown")); }
    finally { setProcessing(false); setProgress(0); }
  };

  // Groups detected SKUs by the product each one's catalog is already linked to in Inventory —
  // a one-click alternative to hand-picking SKUs into groups. Only worth an explicit group when
  // it actually merges 2+ detected SKUs; a lone SKU is left as its own group either way.
  const autoGroupByProduct = () => {
    if (detectedSkus.length === 0) { toast.error("Detect SKUs first"); return; }
    const bySku = new Map(catalogs.map((c) => [(c.sku ?? "").trim().toLowerCase(), c] as const));
    const byProduct = new Map<string, { name: string; skus: string[] }>();
    let unmatched = 0;
    for (const s of detectedSkus) {
      const catalog = bySku.get(s.sku.trim().toLowerCase());
      if (catalog?.product_id && catalog.product) {
        const g = byProduct.get(catalog.product_id) ?? { name: catalog.product.name, skus: [] };
        g.skus.push(s.sku);
        byProduct.set(catalog.product_id, g);
      } else {
        unmatched++;
      }
    }
    const sizesFor = (skuList: string[]) => {
      const bag: string[] = [];
      for (const s of detectedSkus) if (skuList.includes(s.sku)) bag.push(...s.sizes.filter(Boolean));
      return Array.from(new Set(bag));
    };
    const newGroups: MergeGroup[] = Array.from(byProduct.values())
      .filter((g) => g.skus.length > 1)
      .map((g) => ({ id: "auto-" + g.name, name: g.name, skus: g.skus, sizeOrder: resolveSizeOrder(sizesFor(g.skus)) }));
    setGroups(newGroups);
    if (newGroups.length === 0) {
      toast.info(unmatched === detectedSkus.length
        ? "None of the detected SKUs are linked to a product yet — link catalogs in Inventory first."
        : "No product links more than one detected SKU — nothing to merge.");
    } else {
      toast.success(`Auto-grouped into ${newGroups.length} product${newGroups.length === 1 ? "" : "s"}` + (unmatched ? ` — ${unmatched} SKU${unmatched === 1 ? "" : "s"} left ungrouped (no catalog link)` : ""));
    }
  };

  const packingList = useMemo(
    () => (packingRows.length > 0 ? buildPackingList(packingRows, packingGrouped ? groups : [], catalogs) : null),
    [packingRows, packingGrouped, groups, catalogs],
  );

  const filteredPackingRows = useMemo(() => {
    if (!packingList) return [];
    const needle = packingSearch.trim().toLowerCase();
    if (!needle) return packingList.rows;
    return packingList.rows.filter((r) => r.name.toLowerCase().includes(needle) || r.skus.some((s) => s.toLowerCase().includes(needle)));
  }, [packingList, packingSearch]);

  const generatePackingList = async () => {
    if (!file || !srcBytes) { toast.error("Pick a PDF first"); return; }
    setGeneratingPacking(true); setPackingProgress(0);
    try {
      await ensureLibs();
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
      const rows: ParsedRow[] = [];
      for (let i = 0; i < doc.numPages; i++) {
        setPackingProgress(Math.round((i / doc.numPages) * 100));
        const page = await doc.getPage(i + 1);
        const tc = await page.getTextContent();
        const text = tc.items.map((it: any) => it.str).join(" ");
        rows.push({ ...extractLabelRow(text), courier: extractCourier(text), page: i + 1 });
      }
      setPackingRows(rows);
      setPackingProgress(100);
      const withSku = rows.filter((r) => r.sku).length;
      if (withSku === 0) toast.error("No SKU rows could be read from this PDF");
      else if (withSku < rows.length) toast.warning(`${rows.length - withSku} of ${rows.length} labels couldn't be parsed — check them manually`);
      else toast.success(`Packing list ready from ${rows.length} labels`);
    } catch (err: any) {
      toast.error("Packing list failed: " + (err.message ?? "Unknown"));
    } finally { setGeneratingPacking(false); }
  };

  const downloadPackingListCsv = () => {
    if (!packingList) return;
    const csv = packingListToCsv(packingList);
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `Packing_List_${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const downloadPackingListPdf = async () => {
    if (!packingList) return;
    try {
      await ensureLibs();
      const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
      const pdf = await PDFDocument.create();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

      // Portrait A4 — a size-matrix grid (one column per size) reads far better than
      // prose-in-a-cell, and gives each size column room to breathe. Mapped physical sizes
      // (S/M/L/XL etc.) keep the column count small enough that portrait stays comfortable.
      const pageW = 595.28, pageH = 841.89;
      const marginX = 40, marginTop = 40, marginBottom = 40;
      const contentW = pageW - marginX * 2;

      const ink = rgb(0.16, 0.11, 0.07);
      const gray = rgb(0.45, 0.4, 0.35);
      const cream = rgb(0.97, 0.94, 0.89);
      const grandTint = rgb(0.93, 0.83, 0.73);
      const terracotta = rgb(0.7, 0.32, 0.16);
      const border = rgb(0.85, 0.8, 0.72);
      const white = rgb(1, 1, 1);

      const sizeOrder = packingList.sizeOrder;
      const numSizeCols = Math.max(sizeOrder.length, 1);
      const nameColW = 150;
      const totalColW = 55;
      // No floor here — the table must always fit within contentW regardless of column count
      // (a hard minimum previously let many-column tables overflow past the page margin).
      const sizeColW = (contentW - nameColW - totalColW) / numSizeCols;
      const tableW = nameColW + sizeColW * numSizeCols + totalColW;
      const sizeFont = sizeColW < 20 ? 5.5 : sizeColW < 26 ? 6.5 : sizeColW < 34 ? 7.5 : sizeColW < 44 ? 9 : sizeColW < 55 ? 10 : 11;
      const colX: number[] = [];
      { let x = marginX + nameColW; for (let i = 0; i < numSizeCols; i++) { colX.push(x); x += sizeColW; } }
      const totalColX = marginX + nameColW + sizeColW * numSizeCols;

      const shortSize = (sz: string) =>
        sz.replace(/\s*YEARS?$/i, "Y").replace(/\s*MONTHS?$/i, "M").replace(/^FREE SIZE$/i, "FREE")
          .replace(/^ONE SIZE$/i, "ONE").replace(/^\(NO SIZE\)$/i, "N/A");

      const wrapText = (text: string, f: any, size: number, maxWidth: number): string[] => {
        const words = text.split(" ").filter(Boolean);
        const lines: string[] = [];
        let cur = "";
        for (const w of words) {
          const test = cur ? cur + " " + w : w;
          if (f.widthOfTextAtSize(test, size) > maxWidth && cur) { lines.push(cur); cur = w; }
          else cur = test;
        }
        if (cur || lines.length === 0) lines.push(cur);
        return lines;
      };

      let page = pdf.addPage([pageW, pageH]);
      let y = pageH - marginTop;

      const centerText = (text: string, f: any, size: number, cx: number, yy: number, color = ink) => {
        const w = f.widthOfTextAtSize(text, size);
        page.drawText(text, { x: cx - w / 2, y: yy, size, font: f, color });
      };

      const HEADER_ROW_H = 34;

      const drawTableHeader = () => {
        page.drawRectangle({ x: marginX, y: y - HEADER_ROW_H, width: tableW, height: HEADER_ROW_H, color: terracotta });
        page.drawText("SKU / GROUP", { x: marginX + 8, y: y - HEADER_ROW_H / 2 - 3, size: 10, font: bold, color: white });
        sizeOrder.forEach((sz, i) => centerText(shortSize(sz), bold, sizeFont, colX[i] + sizeColW / 2, y - HEADER_ROW_H / 2 - 3, white));
        centerText("TOTAL", bold, 10, totalColX + totalColW / 2, y - HEADER_ROW_H / 2 - 3, white);
        // column dividers across the header
        for (let i = 0; i <= numSizeCols; i++) {
          const gx = marginX + nameColW + i * sizeColW;
          page.drawLine({ start: { x: gx, y }, end: { x: gx, y: y - HEADER_ROW_H }, thickness: 0.5, color: white });
        }
        y -= HEADER_ROW_H;
      };

      const drawPageHeader = (isFirst: boolean) => {
        if (isFirst) {
          page.drawText("Packing List", { x: marginX, y: y - 24, size: 24, font: bold, color: ink });
          page.drawText(`${file?.name ?? "shipping labels"}  ·  Generated ${new Date().toLocaleString()}`, { x: marginX, y: y - 42, size: 10, font, color: gray });
          y -= 60;

          const chipGap = 10;
          const chips: [string, string][] = [
            ["Total pieces", String(packingList.totalQty)],
            ["Shipments", String(packingList.totalShipments)],
            ["SKUs / Groups", String(packingList.rows.length)],
          ];
          if (packingList.unresolvedLabels) chips.push(["Unparsed labels", String(packingList.unresolvedLabels)]);
          const chipW = (contentW - chipGap * (chips.length - 1)) / chips.length;
          const chipH = 40;
          chips.forEach(([label, value], i) => {
            const x = marginX + i * (chipW + chipGap);
            page.drawRectangle({ x, y: y - chipH, width: chipW, height: chipH, color: cream });
            page.drawText(label.toUpperCase(), { x: x + 10, y: y - 15, size: 7.5, font: bold, color: gray });
            page.drawText(value, { x: x + 10, y: y - 32, size: 18, font: bold, color: terracotta });
          });
          y -= chipH + 22;
        } else {
          page.drawText("Packing List (continued)", { x: marginX, y: y - 15, size: 12, font: bold, color: ink });
          y -= 28;
        }
        drawTableHeader();
      };

      drawPageHeader(true);

      const ensureSpace = (needed: number) => {
        if (y - needed < marginBottom) {
          page = pdf.addPage([pageW, pageH]);
          y = pageH - marginTop;
          drawPageHeader(false);
        }
      };

      const drawGridRow = (rowH: number, fillColor?: any) => {
        const rowTop = y, rowBottom = y - rowH;
        if (fillColor) page.drawRectangle({ x: marginX, y: rowBottom, width: tableW, height: rowH, color: fillColor });
        for (let i = 0; i <= numSizeCols; i++) {
          const gx = marginX + nameColW + i * sizeColW;
          page.drawLine({ start: { x: gx, y: rowTop }, end: { x: gx, y: rowBottom }, thickness: 0.4, color: border });
        }
        page.drawLine({ start: { x: marginX, y: rowBottom }, end: { x: marginX + tableW, y: rowBottom }, thickness: 0.4, color: border });
      };

      packingList.rows.forEach((row, idx) => {
        const hasSub = row.skus.length > 1;
        const rowH = hasSub ? 32 : 25;
        ensureSpace(rowH);
        drawGridRow(rowH, idx % 2 === 1 ? cream : undefined);
        const rowTop = y;
        const nameLine = wrapText(row.name, bold, 10, nameColW - 14)[0] ?? row.name;
        page.drawText(nameLine, { x: marginX + 8, y: rowTop - 15, size: 10, font: bold, color: ink });
        if (hasSub) {
          const sub = wrapText(row.skus.join(" + "), font, 7.5, nameColW - 14)[0] ?? "";
          page.drawText(sub, { x: marginX + 8, y: rowTop - 25, size: 7.5, font, color: gray });
        }
        const midY = rowTop - rowH / 2 - 3;
        sizeOrder.forEach((sz, i) => {
          const qty = row.bySize[sz];
          if (qty) centerText(String(qty), font, sizeFont + 1, colX[i] + sizeColW / 2, midY, ink);
        });
        centerText(String(row.total), bold, 11, totalColX + totalColW / 2, midY, terracotta);
        y -= rowH;
      });

      const GRAND_ROW_H = 29;
      ensureSpace(GRAND_ROW_H);
      drawGridRow(GRAND_ROW_H, grandTint);
      const gRowTop = y, gMidY = gRowTop - GRAND_ROW_H / 2 - 3;
      page.drawText("GRAND TOTAL", { x: marginX + 8, y: gMidY, size: 10.5, font: bold, color: ink });
      sizeOrder.forEach((sz, i) => {
        const qty = packingList.sizeTotals[sz];
        if (qty) centerText(String(qty), bold, sizeFont + 1, colX[i] + sizeColW / 2, gMidY, ink);
      });
      centerText(String(packingList.totalQty), bold, 11.5, totalColX + totalColW / 2, gMidY, terracotta);
      y -= GRAND_ROW_H + 26;

      const courierEntries = Object.entries(packingList.courierTotals).sort(([, a], [, b]) => b - a);
      const chipW2 = 140, chipH2 = 38, gap2 = 8;
      const perRow = Math.max(1, Math.floor((tableW + gap2) / (chipW2 + gap2)));
      const courierRows = Math.ceil(courierEntries.length / perRow);
      ensureSpace(26 + courierRows * (chipH2 + gap2));
      page.drawText("Shipments by courier", { x: marginX, y: y - 13, size: 13, font: bold, color: ink });
      y -= 28;
      courierEntries.forEach(([courier, count], i) => {
        const col = i % perRow, row = Math.floor(i / perRow);
        const x = marginX + col * (chipW2 + gap2);
        const rowY = y - row * (chipH2 + gap2);
        page.drawRectangle({ x, y: rowY - chipH2, width: chipW2, height: chipH2, color: cream });
        page.drawText(courier, { x: x + 10, y: rowY - 16, size: 9, font: bold, color: ink });
        page.drawText(String(count), { x: x + 10, y: rowY - 32, size: 15, font: bold, color: terracotta });
      });
      y -= courierRows * (chipH2 + gap2);

      const pages = pdf.getPages();
      pages.forEach((p: any, i: number) => {
        const label = `Page ${i + 1} of ${pages.length}`;
        const w = font.widthOfTextAtSize(label, 9);
        p.drawText(label, { x: pageW - marginX - w, y: marginBottom - 18, size: 9, font, color: gray });
      });

      const bytes = await pdf.save();
      const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `Packing_List_${new Date().toISOString().split("T")[0]}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error("PDF generation failed: " + (err.message ?? "Unknown"));
    }
  };

  const getCropRectForPage = (origIdx: number) => {
    if (cropMode === "auto") return autoCropRects[origIdx] ?? { x: 0, y: 0, w: 1, h: 1 };
    return cropRect!;
  };

  const renderLabelsToPdf = async (doc: any, pageOrder: number[], onProgress: (frac: number) => void): Promise<Uint8Array> => {
    const { PDFDocument, rgb } = window.PDFLib;
    const RENDER_SCALE = 2;
    const labels: { imgData: string; w: number; h: number }[] = [];
    for (let i = 0; i < pageOrder.length; i++) {
      const page = await doc.getPage(pageOrder[i] + 1);
      const vp = page.getViewport({ scale: RENDER_SCALE });
      const c = document.createElement("canvas");
      c.width = vp.width; c.height = vp.height;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const rect = getCropRectForPage(pageOrder[i]);
      const cx = Math.round(rect.x * vp.width), cy = Math.round(rect.y * vp.height);
      const cw = Math.round(rect.w * vp.width), ch = Math.round(rect.h * vp.height);
      const cc = document.createElement("canvas");
      cc.width = cw; cc.height = ch;
      const cctx = cc.getContext("2d")!;
      cctx.fillStyle = "white"; cctx.fillRect(0, 0, cw, ch);
      cctx.drawImage(c, cx, cy, cw, ch, 0, 0, cw, ch);
      labels.push({ imgData: cc.toDataURL("image/jpeg", 0.82), w: cw, h: ch });
      onProgress(((i + 1) / pageOrder.length) * 0.7);
    }

    if (layout === "label_printer") {
      const thermal = THERMAL_SIZES[thermalSize];
      const out = await PDFDocument.create();
      for (const lbl of labels) {
        let tw = thermal.w, th = thermal.h;
        if (orientation === "auto") { if (lbl.w > lbl.h) { tw = Math.max(thermal.w, thermal.h); th = Math.min(thermal.w, thermal.h); } else { tw = Math.min(thermal.w, thermal.h); th = Math.max(thermal.w, thermal.h); } }
        else if (orientation === "landscape") { tw = Math.max(thermal.w, thermal.h); th = Math.min(thermal.w, thermal.h); }
        else { tw = Math.min(thermal.w, thermal.h); th = Math.max(thermal.w, thermal.h); }
        const page = out.addPage([tw, th]);
        const img = await out.embedJpg(lbl.imgData);
        const ia = lbl.w / lbl.h, pa = tw / th;
        let dw, dh; if (ia > pa) { dw = tw; dh = tw / ia; } else { dh = th; dw = th * ia; }
        page.drawImage(img, { x: (tw - dw) / 2, y: (th - dh) / 2, width: dw, height: dh });
      }
      return await out.save();
    }
    const mm = (n: number) => n * 2.83465;
    const mT = mm(parseFloat(marginTop) || 2), mB = mm(parseFloat(marginBottom) || 2);
    const mL = mm(parseFloat(marginLeft) || 2), mR = mm(parseFloat(marginRight) || 2);
    const mI = mm(parseFloat(innerMargin) || 8);
    let a4W = 595.28, a4H = 841.89;
    if (orientation === "landscape" || (orientation === "auto" && labelsPerSheet >= 4)) [a4W, a4H] = [a4H, a4W];
    let cols = 1, rows = 1;
    if (labelsPerSheet === 2) { if (a4W > a4H) cols = 2; else rows = 2; }
    if (labelsPerSheet === 4) { cols = 2; rows = 2; }
    const availW = a4W - mL - mR, availH = a4H - mT - mB;
    const cellW = (availW - mI * (cols - 1)) / cols, cellH = (availH - mI * (rows - 1)) / rows;
    const out = await PDFDocument.create();
    let page = out.addPage([a4W, a4H]); let cell = 0;
    for (let i = 0; i < labels.length; i++) {
      const lbl = labels[i];
      if (cell >= cols * rows) { page = out.addPage([a4W, a4H]); cell = 0; }
      const col = cell % cols, row = Math.floor(cell / cols);
      const x = mL + col * (cellW + mI), yTop = mT + row * (cellH + mI);
      const ia = lbl.w / lbl.h, ca = cellW / cellH;
      let dw, dh; if (ia > ca) { dw = cellW; dh = cellW / ia; } else { dh = cellH; dw = cellH * ia; }
      const dx = x + (cellW - dw) / 2, dyTop = yTop + (cellH - dh) / 2, dy = a4H - dyTop - dh;
      const img = await out.embedJpg(lbl.imgData);
      page.drawImage(img, { x: dx, y: dy, width: dw, height: dh });
      if (withBorder) page.drawRectangle({ x, y: a4H - yTop - cellH, width: cellW, height: cellH, borderWidth: 0.5, borderColor: rgb(0.85, 0.8, 0.72) });
      cell++;
      onProgress(0.7 + ((i + 1) / labels.length) * 0.3);
    }
    return await out.save();
  };

  const processLabels = async () => {
    if (!file || !srcBytes) { toast.error("Pick a PDF first"); return; }
    if (!cropReady) { toast.error("Set a crop area first"); return; }
    if (deductOrders) {
      try {
        setProcessing(true); setStatusMessage("Scanning labels for orders…");
        await ensureLibs();
        const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
        const rows: ParsedRow[] = [];
        for (let i = 0; i < doc.numPages; i++) {
          const page = await doc.getPage(i + 1);
          const tc = await page.getTextContent();
          const text = tc.items.map((it: any) => it.str).join(" ");
          const r = extractLabelRow(text);
          if (r.sku) rows.push({ ...r, page: i + 1 });
        }
        if (rows.length === 0) { toast.error("No orders detected on the labels"); setProcessing(false); return; }
        setOrderReviewRows(rows); setOrderReviewOpen(true); setStatusMessage("");
      } catch (e: any) { toast.error("Scan failed: " + (e.message ?? "Unknown")); setStatusMessage(""); }
      finally { setProcessing(false); }
      return;
    }
    await runCropPipeline();
  };

  const runCropPipeline = async () => {
    if (!file || !srcBytes || !cropReady) return;
    setProcessing(true); setProgress(0); setPdfBlob(null); setGroupBlobs([]); setCombinedBlob(null);
    try {
      await ensureLibs();
      setProgress(5);
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
      const pageCount = doc.numPages;
      if (pageCount === 0) throw new Error("PDF has no pages");
      let meta = pageMeta;
      if (meta.length !== pageCount) {
        meta = [];
        for (let i = 0; i < pageCount; i++) { setStatusMessage(`Scanning ${i + 1}/${pageCount}…`); setProgress(5 + (i / pageCount) * 10); meta.push(await extractSortInfo(doc, i)); }
        setPageMeta(meta);
      }
      const primarySort = (a: number, b: number) => {
        if (sortBy === "sku") return meta[a].sku.localeCompare(meta[b].sku);
        if (sortBy === "courier") return meta[a].courier.localeCompare(meta[b].courier);
        return a - b;
      };
      if (!mergeMode) {
        const pageOrder = Array.from({ length: pageCount }, (_, i) => i).sort(primarySort);
        const bytes = await renderLabelsToPdf(doc, pageOrder, (f) => setProgress(15 + f * 85));
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
        setPdfBlob(blob); setProgress(100);
        setStatusMessage(`✓ ${pageCount} labels processed`);
        toast.success(`${pageCount} labels processed`);
        return;
      }
      const explicit = groups;
      const explicitSkus = new Set(explicit.flatMap((g) => g.skus));
      const singletonSkus = Array.from(new Set(meta.map((m) => m.sku || "(unknown)"))).filter((s) => !explicitSkus.has(s));
      const singletonGroups: MergeGroup[] = singletonSkus.map((sku) => {
        const sizes = Array.from(new Set(meta.filter((m) => (m.sku || "(unknown)") === sku).map((m) => m.size).filter(Boolean)));
        return { id: "sg-" + sku, name: sku, skus: [sku], sizeOrder: resolveSizeOrder(sizes) };
      });
      const allGroups = [...explicit, ...singletonGroups];
      const perGroupBlobs: { name: string; blob: Blob }[] = [];
      const { PDFDocument } = window.PDFLib;
      const combined = await PDFDocument.create();
      for (let gi = 0; gi < allGroups.length; gi++) {
        const g = allGroups[gi];
        setStatusMessage(`Processing ${g.name} (${gi + 1}/${allGroups.length})…`);
        const skuSet = new Set(g.skus);
        const pages = meta.map((m, idx) => ({ m, idx })).filter(({ m }) => skuSet.has(m.sku || "(unknown)"));
        if (pages.length === 0) continue;
        const sizeRank = new Map(g.sizeOrder.map((s, i) => [s, i]));
        pages.sort((a, b) => { const sa = sizeRank.get(normalizeSize(a.m.size)) ?? 9999; const sb = sizeRank.get(normalizeSize(b.m.size)) ?? 9999; if (sa !== sb) return sa - sb; return primarySort(a.idx, b.idx); });
        const pageOrder = pages.map((p) => p.idx);
        const bytes = await renderLabelsToPdf(doc, pageOrder, (f) => { const base = (gi / allGroups.length) * 90 + 5; setProgress(base + (f / allGroups.length) * 90); });
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
        perGroupBlobs.push({ name: g.name, blob });
        const src = await PDFDocument.load(bytes);
        const copied = await combined.copyPages(src, src.getPageIndices());
        copied.forEach((p: any) => combined.addPage(p));
      }
      const combinedBytes = await combined.save();
      const combinedB = new Blob([new Uint8Array(combinedBytes)], { type: "application/pdf" });
      setGroupBlobs(perGroupBlobs); setCombinedBlob(combinedB); setProgress(100);
      setStatusMessage(`✓ ${perGroupBlobs.length} groups processed`);
      toast.success(`${perGroupBlobs.length} group PDFs ready`);
    } catch (err: any) {
      console.error(err);
      toast.error("Error: " + (err.message ?? "Unknown"));
      setStatusMessage("Error: " + (err.message ?? "Unknown"));
    } finally { setProcessing(false); }
  };

  return (
    <>
      <div className="space-y-4">
        <div className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${file ? "border-success/50 bg-success/5" : "border-border hover:border-primary/40"}`} onClick={() => fileInputRef.current?.click()}>
          <input ref={fileInputRef} type="file" accept="application/pdf" className="hidden" onChange={handleFileChange} />
          <Upload className={`mx-auto mb-2 h-7 w-7 ${file ? "text-success" : "text-muted-foreground"}`} />
          <p className="text-sm font-medium">{file ? file.name : "Tap to upload shipping label PDF"}</p>
          {file && <p className="mt-0.5 text-[10px] text-muted-foreground">Tap to change</p>}
        </div>

        <Tabs defaultValue="print" className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="print"><Printer className="mr-1.5 h-3.5 w-3.5" />Print labels</TabsTrigger>
            <TabsTrigger value="packing"><ClipboardList className="mr-1.5 h-3.5 w-3.5" />Packing list</TabsTrigger>
          </TabsList>

          <TabsContent value="print" className="mt-3 space-y-4">
        {firstPageImage && (
          <div className="space-y-2">
            <div className="flex items-center gap-1 rounded-xl border border-border bg-card p-1">
              <button type="button" onClick={() => switchCropMode("auto")}
                className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${cropMode === "auto" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                Auto crop
              </button>
              <button type="button" onClick={() => switchCropMode("manual")}
                className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${cropMode === "manual" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                Manual crop
              </button>
            </div>

            {cropMode === "auto" ? (
              detectingCrop ? (
                <div className="rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground">Detecting label boundaries…</div>
              ) : autoCropStatus ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/10 p-3">
                  <span className="text-xs font-medium">
                    ✓ Auto-crop ready — {autoCropStatus.detected}/{autoCropStatus.total} labels detected
                    {autoCropStatus.detected < autoCropStatus.total && ` (${autoCropStatus.total - autoCropStatus.detected} used the full page — no invoice section found, e.g. exchange labels)`}
                  </span>
                  <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setShowCropModal(true)}><Crop className="mr-1 h-3.5 w-3.5" /> Adjust</Button>
                </div>
              ) : (
                <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs font-medium">⚠ Auto-crop hasn't run yet — re-select the PDF above.</div>
              )
            ) : cropRect ? (
              <div className="flex items-center justify-between rounded-xl border border-success/30 bg-success/10 p-3">
                <span className="text-xs font-medium">✓ Crop area set ({Math.round(cropRect.w * 100)}% × {Math.round(cropRect.h * 100)}%)</span>
                <Button variant="ghost" size="sm" onClick={() => setShowCropModal(true)}>Re-crop</Button>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-xl border border-warning/40 bg-warning/10 p-3">
                <span className="text-xs font-medium">⚠ Crop area required before you can process</span>
                <Button size="sm" onClick={() => setShowCropModal(true)}>Set crop area</Button>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label className="text-xs">Layout</Label>
            <Select value={layout} onChange={(e) => setLayout(e.target.value as LayoutType)}>
              <option value="label_printer">Thermal printer</option><option value="a4">A4 sheet</option>
            </Select>
          </div>
          <div className="space-y-1.5"><Label className="text-xs">Orientation</Label>
            <Select value={orientation} onChange={(e) => setOrientation(e.target.value as OrientationType)}>
              <option value="auto">Auto</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option>
            </Select>
          </div>
          <div className="space-y-1.5"><Label className="text-xs">Sort</Label>
            <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortType)}>
              <option value="none">Original order</option><option value="sku">By SKU</option><option value="courier">By courier</option>
            </Select>
          </div>
          {layout === "label_printer" ? (
            <div className="space-y-1.5"><Label className="text-xs">Label size</Label>
              <Select value={thermalSize} onChange={(e) => setThermalSize(e.target.value)}>
                {Object.entries(THERMAL_SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
            </div>
          ) : (
            <div className="space-y-1.5"><Label className="text-xs">Labels / sheet</Label>
              <Select value={labelsPerSheet} onChange={(e) => setLabelsPerSheet(parseInt(e.target.value))}>
                <option value={1}>1</option><option value={2}>2</option><option value={4}>4 (recommended)</option>
              </Select>
            </div>
          )}
        </div>

        {layout === "a4" && (
          <div className="space-y-3 rounded-2xl border border-border bg-card p-3">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold"><Settings className="h-3.5 w-3.5" /> A4 settings</h4>
            <div className="grid grid-cols-4 gap-2">
              <Input type="number" value={marginTop} onChange={(e) => setMarginTop(e.target.value)} placeholder="Top mm" />
              <Input type="number" value={marginBottom} onChange={(e) => setMarginBottom(e.target.value)} placeholder="Btm mm" />
              <Input type="number" value={marginLeft} onChange={(e) => setMarginLeft(e.target.value)} placeholder="Left mm" />
              <Input type="number" value={marginRight} onChange={(e) => setMarginRight(e.target.value)} placeholder="Right mm" />
            </div>
            <div className="flex items-center gap-3">
              <div className="flex-1"><Label className="text-xs">Inner margin (mm)</Label><Input type="number" value={innerMargin} onChange={(e) => setInnerMargin(e.target.value)} /></div>
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={withBorder} onChange={(e) => setWithBorder(e.target.checked)} /> Cell border</label>
            </div>
          </div>
        )}

        <div className="space-y-2 rounded-2xl border border-border bg-card p-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
            <input type="checkbox" checked={mergeMode} onChange={(e) => setMergeMode(e.target.checked)} />
            <Layers className="h-3.5 w-3.5" /> Merge duplicate SKUs & sort each group by size
          </label>
          {mergeMode && (
            <>
              <p className="text-[11px] text-muted-foreground">Applied on top of the sort above. Scan the PDF, then either auto-group by the product each SKU is linked to in Inventory, or manually group SKUs that are the same product with different codes.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={detectSkus} disabled={processing || !file}>
                  <Search className="mr-1 h-3.5 w-3.5" /> {detectedSkus.length > 0 ? "Re-scan SKUs" : "Detect SKUs"}
                </Button>
                {detectedSkus.length > 0 && (
                  <Button size="sm" variant="outline" onClick={autoGroupByProduct} disabled={processing}>
                    <Boxes className="mr-1 h-3.5 w-3.5" /> Auto-group by product
                  </Button>
                )}
              </div>
              {detectedSkus.length > 0 && <SkuMergeGroups skus={detectedSkus} groups={groups} onChange={setGroups} />}
            </>
          )}
        </div>

        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3">
          <label className="flex cursor-pointer items-start gap-2 text-xs font-semibold">
            <input type="checkbox" className="mt-0.5" checked={deductOrders} onChange={(e) => setDeductOrders(e.target.checked)} />
            <span className="flex-1">
              <span className="flex items-center gap-1.5"><ShoppingCart className="h-3.5 w-3.5" /> Deduct these labels from inventory as orders</span>
              <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">On Process, review parsed SKUs/sizes/qty and confirm before cropping. Confirmed items become daily order entries.</span>
            </span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={processLabels} disabled={processing || !file || !cropReady || detectingCrop} size="lg" className="flex-1" title={!file ? "Upload a PDF first" : detectingCrop ? "Detecting crop area…" : !cropReady ? "Set a crop area first" : undefined}>
            {processing ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Processing…</> : <><FileText className="mr-2 h-4 w-4" /> Process</>}
          </Button>
          {pdfBlob && !processing && !mergeMode && (
            <Button onClick={() => triggerDownload(pdfBlob)} size="lg" variant="success" className="flex-1"><Download className="mr-2 h-4 w-4" /> Download</Button>
          )}
        </div>

        {mergeMode && (groupBlobs.length > 0 || combinedBlob) && !processing && (
          <div className="space-y-2 rounded-2xl border border-success/30 bg-success/5 p-3">
            <h4 className="text-xs font-semibold">Downloads</h4>
            <div className="grid gap-1.5">
              {groupBlobs.map((g) => (
                <Button key={g.name} size="sm" variant="outline" className="justify-start" onClick={() => {
                  const url = URL.createObjectURL(g.blob);
                  const a = document.createElement("a"); a.href = url; a.download = `Labels_${layout}_${g.name}_${new Date().toISOString().split("T")[0]}.pdf`;
                  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
                }}><Download className="mr-2 h-3.5 w-3.5" /> {g.name}.pdf</Button>
              ))}
              {combinedBlob && (
                <Button size="sm" variant="success" className="justify-start" onClick={() => {
                  const url = URL.createObjectURL(combinedBlob);
                  const a = document.createElement("a"); a.href = url; a.download = `Labels_${layout}_ALL_${new Date().toISOString().split("T")[0]}.pdf`;
                  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
                }}><Download className="mr-2 h-3.5 w-3.5" /> Download combined (all {groupBlobs.length} groups)</Button>
              )}
            </div>
          </div>
        )}

        {(processing || progress > 0) && (
          <div className="space-y-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} /></div>
            <p className="text-xs text-muted-foreground">{statusMessage}</p>
          </div>
        )}

        <div className="rounded-2xl border border-primary/15 bg-primary/5 p-3">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-primary"><Info className="h-3.5 w-3.5" /> How it works</h4>
          <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-[11px] text-muted-foreground">
            <li>Upload a PDF — auto-crop finds the "TAX INVOICE" text on each label and keeps everything above it, per page.</li>
            <li>Switch to manual crop any time to draw (or adjust) your own single crop area applied to every page.</li>
            <li>Defaults to thermal printer layout — switch to A4 sheet if you print on plain paper.</li>
          </ul>
        </div>
          </TabsContent>

          <TabsContent value="packing" className="mt-3 space-y-4">
            <div className="rounded-2xl border border-primary/15 bg-primary/5 p-3">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-primary"><Info className="h-3.5 w-3.5" /> What this does</h4>
              <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-[11px] text-muted-foreground">
                <li>Reads every label in the PDF and totals quantity per SKU, broken down by size.</li>
                <li>Turn on "Merge duplicate SKUs" in the Print tab first if you want the same product (under different SKU codes) counted together.</li>
                <li>Download as CSV (for Excel/Sheets) or a printable PDF packing sheet for your packer.</li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={generatePackingList} disabled={generatingPacking || !file} size="lg" className="flex-1">
                {generatingPacking ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reading labels…</> : <><ClipboardList className="mr-2 h-4 w-4" /> Generate packing list</>}
              </Button>
              {groups.length > 0 && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
                  <input type="checkbox" checked={packingGrouped} onChange={(e) => setPackingGrouped(e.target.checked)} />
                  Use merge groups
                </label>
              )}
            </div>

            {generatingPacking && (
              <div className="space-y-1.5">
                <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${packingProgress}%` }} /></div>
                <p className="text-xs text-muted-foreground">Scanning label {packingProgress}%…</p>
              </div>
            )}

            {packingList && !generatingPacking && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <StatCard label="Total pieces" value={packingList.totalQty} tone="from-primary/15 to-primary/5" />
                  <StatCard label="Shipments" value={packingList.totalShipments} tone="from-accent to-accent/40" />
                  <StatCard label="SKUs / Groups" value={packingList.rows.length} tone="from-success/20 to-success/5" />
                </div>

                {packingList.unresolvedLabels > 0 && (
                  <div className="rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-[11px] text-foreground">
                    ⚠ {packingList.unresolvedLabels} label{packingList.unresolvedLabels === 1 ? "" : "s"} couldn't be read automatically and {packingList.unresolvedLabels === 1 ? "is" : "are"} excluded from the totals below.
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button onClick={downloadPackingListCsv} variant="outline" size="sm" className="flex-1"><FileSpreadsheet className="mr-2 h-3.5 w-3.5" /> Download CSV</Button>
                  <Button onClick={downloadPackingListPdf} variant="success" size="sm" className="flex-1"><Download className="mr-2 h-3.5 w-3.5" /> Download PDF</Button>
                </div>

                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input placeholder="Search SKU…" value={packingSearch} onChange={(e) => setPackingSearch(e.target.value)} className="pl-9" />
                </div>

                <div className="space-y-2">
                  {filteredPackingRows.map((r) => (
                    <div key={r.name} className="rounded-2xl border border-border bg-card p-3 shadow-warm">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="truncate font-mono text-xs font-semibold">{r.name}</span>
                          {r.skus.length > 1 && <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{r.skus.join(" + ")}</div>}
                        </div>
                        <div className="text-right">
                          <div className="text-2xl font-bold tabular-nums leading-none">{r.total}</div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">pcs · {r.shipments} shipments</div>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {packingList.sizeOrder.filter((sz) => r.bySize[sz]).map((sz) => (
                          <span key={sz} className="inline-flex items-baseline gap-1 rounded-md bg-accent/60 px-2 py-1 text-xs">
                            <span className="text-[10px] uppercase opacity-70">{sz}</span><span className="font-bold tabular-nums">{r.bySize[sz]}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                  {filteredPackingRows.length === 0 && (
                    <p className="py-6 text-center text-xs text-muted-foreground">No SKUs match "{packingSearch}"</p>
                  )}
                </div>

                <div className="rounded-2xl border border-border bg-muted/40 p-3">
                  <h4 className="text-xs font-semibold">Grand total by size</h4>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {packingList.sizeOrder.filter((sz) => packingList.sizeTotals[sz]).map((sz) => (
                      <span key={sz} className="inline-flex items-baseline gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs">
                        <span className="text-[10px] uppercase opacity-70">{sz}</span><span className="font-bold tabular-nums">{packingList.sizeTotals[sz]}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-muted/40 p-3">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold"><Truck className="h-3.5 w-3.5" /> Shipments by courier</h4>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(packingList.courierTotals).sort(([, a], [, b]) => b - a).map(([courier, count]) => (
                      <span key={courier} className="inline-flex items-baseline gap-1 rounded-md bg-accent/60 px-2 py-1 text-xs">
                        <span className="opacity-70">{courier}</span><span className="font-bold tabular-nums">{count}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </>
            )}

            {!packingList && !generatingPacking && (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <ClipboardList className="mx-auto h-8 w-8 text-muted-foreground/50" />
                <p className="mt-2 text-sm font-medium">No packing list yet</p>
                <p className="text-xs text-muted-foreground">Upload a PDF above, then tap "Generate packing list".</p>
              </div>
            )}
          </TabsContent>
        </Tabs>

        {showCropModal && firstPageImage && (
          <ManualCropCanvas
            pageImageUrl={firstPageImage} pageWidth={firstPageDims.w} pageHeight={firstPageDims.h}
            initialRect={cropMode === "auto" ? autoCropRects[0] ?? null : cropRect}
            onConfirm={handleCropConfirm} onCancel={() => setShowCropModal(false)}
          />
        )}
      </div>

      <OrderImportReview open={orderReviewOpen} onOpenChange={setOrderReviewOpen} rows={orderReviewRows} source="label" autoConfirm onConfirmed={() => { void runCropPipeline(); }} />
    </>
  );
}
