import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ManualCropCanvas } from "@/components/ManualCropCanvas";
import { SkuMergeGroups } from "@/components/SkuMergeGroups";
import { FileText, Upload, Download, Settings, Loader2, Info, Layers, Search, ShoppingCart, ClipboardList, FileSpreadsheet, Printer, Truck, Boxes, Crop } from "lucide-react";
import { toast } from "sonner";
import { OrderImportReview } from "@/components/OrderImportReview";
import { extractLabelRow, extractCourier, type ParsedRow } from "@/lib/parseOrdersPdf";
import { buildPackingList, packingListToCsv } from "@/lib/packingList";
import { findCatalogForSku } from "@/lib/inventory";
import { catalogsQuery } from "@/lib/queries";
import { useAuth } from "@/hooks/use-auth";
import { detectLabelCrops } from "@/lib/labelCrop";
import {
  groupStorageKey, readGroups, applySavedGroups, updateSavedGroups, labelPrintBatches,
  type SkuInfo, type MergeGroup, type LabelSort,
} from "@/lib/labelGroups";
import { renderLabelPdf, createPackingPdf, type LabelLayout } from "@/lib/labelPdf";
import { ensurePdfJs } from "@/lib/parseOrdersPdf";
import { StatCard } from "@/components/StatCard";

declare global { interface Window { pdfjsLib: any; PDFLib: any; } }

type LayoutType = "label_printer" | "a4";
type OrientationType = "auto" | "portrait" | "landscape";

const THERMAL_SIZES: Record<string, { w: number; h: number; label: string }> = {
  "4x6": { w: 288, h: 432, label: "4×6 inch (Standard)" },
  "4x4": { w: 288, h: 288, label: "4×4 inch (Square)" },
};

export default function LabelsPage() {
  const [file, setFile] = useState<File | null>(null);
  const [layout, setLayout] = useState<LayoutType>("label_printer");
  const [orientation, setOrientation] = useState<OrientationType>("auto");
  const [sortBy, setSortBy] = useState<LabelSort>("sku");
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
  const [groups, setGroups] = useState<MergeGroup[]>([]);
  const [groupBlobs, setGroupBlobs] = useState<{ name: string; blob: Blob }[]>([]);
  const [packingBlob, setPackingBlob] = useState<Blob | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [deductOrders, setDeductOrders] = useState(false);
  const [orderReviewOpen, setOrderReviewOpen] = useState(false);
  const [orderReviewRows, setOrderReviewRows] = useState<ParsedRow[]>([]);

  const [packingRows, setPackingRows] = useState<ParsedRow[]>([]);
  const [packingGrouped, setPackingGrouped] = useState(true);
  const [generatingPacking, setGeneratingPacking] = useState(false);
  const [packingProgress, setPackingProgress] = useState(0);
  const [packingSearch, setPackingSearch] = useState("");
  const { user } = useAuth();
  const { data: catalogs = [], isError: catalogError } = useQuery({ ...catalogsQuery(), enabled: !!user });
  const storageKey = groupStorageKey(user?.id);
  const [savedGroups, setSavedGroups] = useState<MergeGroup[]>([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  useEffect(() => {
    setGroupsLoaded(false);
    try {
      const saved = readGroups(localStorage.getItem(storageKey));
      setSavedGroups(saved);
      setGroups(applySavedGroups(saved, detectedSkus));
      setGroupsLoaded(true);
    } catch {
      setSavedGroups([]);
      setGroups([]);
      toast.error("Saved groups could not be loaded. Existing saved data has not been overwritten.");
    }
  }, [storageKey, detectedSkus]);
  const changeGroups = (next: MergeGroup[]) => {
    setGroups(next);
    if (!groupsLoaded) { toast.error("Cannot save groups until saved data is available"); return; }
    const updated = updateSavedGroups(savedGroups, groups, next);
    try { localStorage.setItem(storageKey, JSON.stringify(updated)); setSavedGroups(updated); }
    catch { toast.error("Group changes could not be saved in this browser"); }
  };
  const restoreGroups = () => setGroups(applySavedGroups(savedGroups, detectedSkus));



  const [showCropModal, setShowCropModal] = useState(false);
  const [firstPageImage, setFirstPageImage] = useState<string | null>(null);
  const [firstPageDims, setFirstPageDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [srcBytes, setSrcBytes] = useState<Uint8Array | null>(null);
  const [cropMode, setCropMode] = useState<"auto" | "manual" | "none">("auto");
  const [autoCropRects, setAutoCropRects] = useState<{ x: number; y: number; w: number; h: number }[]>([]);
  const [autoCropStatus, setAutoCropStatus] = useState<{ detected: number; matched: number; review: number; total: number } | null>(null);
  const [detectingCrop, setDetectingCrop] = useState(false);
  const cropReady = cropMode === "auto" ? autoCropRects.length > 0 : cropMode === "none" ? true : !!cropRect;

  const ensureLibs = async () => {
    await ensurePdfJs();
    window.PDFLib = await import("pdf-lib");
  };

  const runAutoDetect = async (doc: any) => {
    setDetectingCrop(true);
    try {
      const { rects, detected, matched, review, total } = await detectLabelCrops(doc, f => setProgress(f * 100));
      setAutoCropRects(rects);
      setAutoCropStatus({ detected, matched, review, total });
      toast.success(`Auto-crop ready: ${detected} invoice boundaries, ${matched} labels matched to the batch`);
      if (review) toast.warning(`${review} pages could not be recognized. They are kept in full; use manual crop after checking them.`);
    } catch (err: any) {
      toast.error("Auto-crop failed: " + (err.message ?? "Unknown"));
    } finally {
      setDetectingCrop(false); setProgress(0); setStatusMessage("");
    }
  };

  const switchCropMode = async (mode: "auto" | "manual" | "none") => {
    setCropMode(mode);
    if (!srcBytes) return;
    if (mode === "auto" && autoCropRects.length === 0) {
      await ensureLibs();
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
      await runAutoDetect(doc);
      await doc.destroy();
    } else if (mode === "manual" && !cropRect) {
      setShowCropModal(true);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!selected) return;
    if (selected.type !== "application/pdf" && !selected.name.toLowerCase().endsWith(".pdf")) { toast.error("Please select a PDF"); return; }
    setLoadingFile(true); setSrcBytes(null); setFirstPageImage(null); setPackingRows([]); setPackingSearch(""); setShowCropModal(false);
    setFile(selected); setPdfBlob(null); setProgress(0); setStatusMessage(""); setCropRect(null);
    setDetectedSkus([]); setGroups([]); setGroupBlobs([]); setPackingBlob(null);
    setAutoCropRects([]); setAutoCropStatus(null);
    try {
      setStatusMessage("Loading preview…");
      await ensureLibs();
      const ab = await selected.arrayBuffer();
      const bytes = new Uint8Array(ab);
      setSrcBytes(bytes);
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 1.5, rotation: 0 });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width; canvas.height = vp.height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      setFirstPageImage(canvas.toDataURL("image/png"));
      setFirstPageDims({ w: vp.width, h: vp.height });
      setStatusMessage("");
      if (cropMode === "auto") await runAutoDetect(doc);
      else if (cropMode === "manual") setShowCropModal(true);
      if (mergeMode) await detectSkus(bytes);
      await doc.destroy();
    } catch (err: any) {
      toast.error("Error reading PDF: " + (err.message ?? "Unknown"));
      setSrcBytes(null); setFirstPageImage(null); setStatusMessage("");
    } finally { setLoadingFile(false); }
  };

  const handleCropConfirm = (rect: { x: number; y: number; w: number; h: number }) => {
    setCropRect({ x: rect.x / firstPageDims.w, y: rect.y / firstPageDims.h, w: rect.w / firstPageDims.w, h: rect.h / firstPageDims.h });
    setCropMode("manual");
    setShowCropModal(false);
    toast.success("Crop area set");
  };

  const triggerDownload = useCallback((blob: Blob, prefix = `Labels_${layout}`) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${prefix}_${new Date().toISOString().split("T")[0]}.pdf`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [layout]);

  const detectSkus = async (bytes = srcBytes) => {
    if (!bytes) { toast.error("Pick a PDF first"); return; }
    try {
      setProcessing(true);
      await ensureLibs();
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
      const map = new Map<string, SkuInfo>();
      for (let i = 0; i < doc.numPages; i++) {
        setStatusMessage(`Scanning ${i + 1}/${doc.numPages}…`);
        setProgress((i / doc.numPages) * 100);
        const page = await doc.getPage(i + 1);
        const tc = await page.getTextContent();
        const m = extractLabelRow(tc.items.map((it: any) => it.str).join(" "));
        const sku = m.sku || "(unknown)";
        const cur = map.get(sku) ?? { sku, count: 0, sizes: [] };
        cur.count++;
        if (m.size) cur.sizes.push(m.size);
        map.set(sku, cur);
      }
      const list = Array.from(map.values()).sort((a, b) => a.sku.localeCompare(b.sku));
      setDetectedSkus(list);
      const pageCount = doc.numPages;
      await doc.destroy();
      setStatusMessage(`Detected ${list.length} unique SKUs across ${pageCount} labels`);
      toast.success(`Detected ${list.length} unique SKUs`);
    } catch (err: any) { toast.error("Detect failed: " + (err.message ?? "Unknown")); }
    finally { setProcessing(false); setProgress(0); }
  };

  // Groups detected SKUs by the product each one's catalog is already linked to in Inventory —
  // a one-click alternative to hand-picking SKUs into groups. Only worth an explicit group when
  // it actually merges 2+ detected SKUs; a lone SKU is left as its own group either way.
  const autoGroupByProduct = () => {
    if (detectedSkus.length === 0) { toast.error("Detect SKUs first"); return; }
    // Preserve manual names and membership when re-running product detection.
    const manual = groups.filter(g => !g.id.startsWith("auto-"));
    const reserved = new Set(manual.flatMap(g => g.skus));
    const byProduct = new Map<string, { name: string; skus: string[] }>();
    let unmatched = 0;
    for (const s of detectedSkus) {
      if (reserved.has(s.sku)) continue;
      const catalog = findCatalogForSku(catalogs, s.sku);
      if (catalog?.product_id && catalog.product) {
        const g = byProduct.get(catalog.product_id) ?? { name: catalog.product.name, skus: [] };
        g.skus.push(s.sku);
        byProduct.set(catalog.product_id, g);
      } else {
        unmatched++;
      }
    }
    const newGroups: MergeGroup[] = Array.from(byProduct.entries())
      .filter(([, g]) => g.skus.length > 1)
      .map(([id, g]) => {
        const groupId = "auto-" + id;
        const existing = savedGroups.find(previous => previous.id === groupId);
        return { id: groupId, name: existing?.name || g.name, skus: g.skus };
      });
    if (newGroups.length) {
      const replaced = new Set(newGroups.map(g => g.id));
      changeGroups([...groups.filter(g => !replaced.has(g.id)), ...newGroups]);
    }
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
      await doc.destroy();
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
      triggerDownload(await createPackingPdf(packingList, file?.name ?? "Shipping labels"), "Packing_List");
    } catch (err: any) {
      toast.error("PDF generation failed: " + (err.message ?? "Unknown"));
    }
  };

  const getCropRectForPage = (origIdx: number) => {
    if (cropMode === "auto") return autoCropRects[origIdx] ?? { x: 0, y: 0, w: 1, h: 1 };
    if (cropMode === "none") return { x: 0, y: 0, w: 1, h: 1 };
    return cropRect!;
  };

  const layoutOptions: LabelLayout = { layout, orientation, thermal: THERMAL_SIZES[thermalSize], labelsPerSheet,
    margins: [marginTop, marginBottom, marginLeft, marginRight, innerMargin].map(Number), withBorder };
  const renderLabelsToPdf = async (source: any, pageOrder: number[], onProgress: (frac: number) => void) => {
    const rects = source.getPages().map((_: any, i: number) => getCropRectForPage(i));
    return renderLabelPdf(source, pageOrder, rects, layoutOptions, onProgress);
  };
  // A downloaded file must never silently refer to settings from an earlier run.
  useEffect(() => { setPdfBlob(null); setGroupBlobs([]); setPackingBlob(null); },
    [layout, orientation, sortBy, thermalSize, labelsPerSheet, marginTop, marginBottom, marginLeft, marginRight, innerMargin, withBorder, groups, mergeMode, cropMode, cropRect]);

  const processLabels = async () => {
    if (!file || !srcBytes) { toast.error("Pick a PDF first"); return; }
    if (!cropReady) { toast.error("Set a crop area first"); return; }
    if (deductOrders && (!user || catalogError)) { toast.error("Sign in with a working inventory connection before deducting orders"); return; }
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
    setProcessing(true); setProgress(0); setPdfBlob(null); setGroupBlobs([]); setPackingBlob(null);
    try {
      await ensureLibs();
      setProgress(5);
      const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
      const source = await window.PDFLib.PDFDocument.load(srcBytes);
      const parsedRows: ParsedRow[] = [];
      for (let i = 0; i < doc.numPages; i++) {
        const page = await doc.getPage(i + 1);
        const tc = await page.getTextContent();
        const text = tc.items.map((it: any) => it.str).join(" ");
        parsedRows.push({ ...extractLabelRow(text), courier: extractCourier(text), page: i + 1 });
      }
      setPackingRows(parsedRows);
      setPackingGrouped(mergeMode);
      setPackingSearch("");
      setStatusMessage("Preparing packing list…");
      try {
        const summary = buildPackingList(parsedRows, mergeMode ? groups : [], catalogs);
        setPackingBlob(await createPackingPdf(summary, file.name));
      } catch {
        toast.warning("Packing list unavailable. You can retry from the Packing list tab.");
      }
      const unread = parsedRows.filter(r => !r.sku).length;
      if (unread) toast.warning(`${unread} labels need manual checking; the packing list marks them as unread.`);
      const pageCount = doc.numPages;
      await doc.destroy();
      if (pageCount === 0) throw new Error("PDF has no pages");
      const batches = labelPrintBatches(parsedRows, mergeMode ? groups : null, sortBy);
      if (!mergeMode) {
        const out = await renderLabelsToPdf(source, batches[0].pageOrder, (f) => setProgress(15 + f * 80));
        const bytes = await out.save();
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
        setPdfBlob(blob); setProgress(100);
        setStatusMessage(`✓ ${pageCount} labels processed`);
        toast.success(`${pageCount} labels processed`);
        return;
      }
      const perGroupBlobs: { name: string; blob: Blob }[] = [];
      const { PDFDocument } = window.PDFLib;
      const combined = await PDFDocument.create();
      for (let gi = 0; gi < batches.length; gi++) {
        const { name, pageOrder } = batches[gi];
        setStatusMessage(`Processing ${name} (${gi + 1}/${batches.length})…`);
        const out = await renderLabelsToPdf(source, pageOrder, f => setProgress(5 + (gi + f) / batches.length * 90));
        const copied = await combined.copyPages(out, out.getPageIndices());
        copied.forEach((p: any) => combined.addPage(p));
        const bytes = await out.save();
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
        perGroupBlobs.push({ name, blob });

      }
      const combinedBytes = await combined.save();
      const combinedB = new Blob([new Uint8Array(combinedBytes)], { type: "application/pdf" });
      setGroupBlobs(perGroupBlobs); setPdfBlob(combinedB); setProgress(100);
      setStatusMessage(`✓ ${perGroupBlobs.length} groups processed`);
      toast.success(`${perGroupBlobs.length} group PDF${perGroupBlobs.length === 1 ? "" : "s"} ready`);
    } catch (err: any) {
      console.error(err);
      toast.error("Error: " + (err.message ?? "Unknown"));
      setStatusMessage("Error: " + (err.message ?? "Unknown"));
    } finally { setProcessing(false); }
  };

  return (
    <>
      <div className="space-y-4">
        <div className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${file ? "border-success/50 bg-success/5" : "border-border hover:border-primary/40"}`} onClick={() => !(processing || loadingFile || generatingPacking || detectingCrop) && fileInputRef.current?.click()}>
          <input ref={fileInputRef} type="file" accept="application/pdf" className="hidden" onChange={handleFileChange} />
          <Upload className={`mx-auto mb-2 h-7 w-7 ${file ? "text-success" : "text-muted-foreground"}`} />
          <p className="break-words text-sm font-medium">{file ? file.name : "Tap to upload shipping label PDF"}</p>
          {file && <p className="mt-0.5 text-[10px] text-muted-foreground">Tap to change</p>}
        </div>

        <fieldset disabled={processing || loadingFile || generatingPacking || detectingCrop} className="min-w-0 space-y-4">
        <Tabs defaultValue="print" className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="print"><Printer className="mr-1.5 h-3.5 w-3.5" />Print labels</TabsTrigger>
            <TabsTrigger value="packing"><ClipboardList className="mr-1.5 h-3.5 w-3.5" />Packing list</TabsTrigger>
          </TabsList>

          <TabsContent value="print" className="mt-3 space-y-4">
        {loadingFile && <p role="status" className="text-sm text-muted-foreground">Loading PDF and checking label boundaries…</p>}
        {firstPageImage && (
          <div className="space-y-2">
            <div className="flex items-center gap-1 rounded-xl border border-border bg-card p-1 [&_button]:min-h-10">
              <button type="button" onClick={() => switchCropMode("auto")}
                className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${cropMode === "auto" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                Auto crop
              </button>
              <button type="button" onClick={() => switchCropMode("manual")}
                className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${cropMode === "manual" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                Manual crop
              </button>
              <button type="button" onClick={() => switchCropMode("none")}
                className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${cropMode === "none" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                No crop
              </button>
            </div>

            {cropMode === "auto" ? (
              detectingCrop ? (
                <div className="rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground">Detecting label boundaries…</div>
              ) : autoCropStatus ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/10 p-3">
                  <span className="text-xs font-medium">
                    ✓ Auto-crop ready — {autoCropStatus.detected}/{autoCropStatus.total} labels detected
                    {autoCropStatus.matched > 0 && ` (${autoCropStatus.matched} no-invoice labels cropped to match the batch)`}
                    {autoCropStatus.review > 0 && ` — ${autoCropStatus.review} unrecognized pages kept in full: review manually`}
                  </span>
                  <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setShowCropModal(true)}><Crop className="mr-1 h-3.5 w-3.5" /> Adjust</Button>
                </div>
              ) : (
                <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs font-medium">⚠ Auto-crop hasn't run yet — re-select the PDF above.</div>
              )
            ) : cropMode === "none" ? (
              <div className="rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground">
                No cropping — labels print exactly as they are in the source PDF, invoice section included.
              </div>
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

        <div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2">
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
          <div className="space-y-1.5"><Label className="text-xs">{mergeMode ? "Within each size" : "Sort"}</Label>
            <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as LabelSort)}>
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
            <div className="grid grid-cols-2 gap-2 min-[440px]:grid-cols-4">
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
          <label className="touch-target flex cursor-pointer items-center gap-2 text-xs font-semibold">
            <input type="checkbox" checked={mergeMode} onChange={(e) => { setMergeMode(e.target.checked); if (e.target.checked) { if (detectedSkus.length) restoreGroups(); else if (srcBytes) void detectSkus(); } }} />
            <Layers className="h-3.5 w-3.5" /> Merge duplicate SKUs & sort each group by size
          </label>
          {mergeMode && (
            <>
              <p className="text-xs text-muted-foreground">This browser remembers your SKU groups and their names. Each upload sorts sizes from smallest to largest, including new sizes. Removing a group deletes its saved rule.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => detectSkus()} disabled={processing || !file}>
                  <Search className="mr-1 h-3.5 w-3.5" /> {detectedSkus.length > 0 ? "Re-scan SKUs" : "Detect SKUs"}
                </Button>
                {detectedSkus.length > 0 && (
                  <Button size="sm" variant="outline" onClick={autoGroupByProduct} disabled={processing || !user || catalogError || !catalogs.length}>
                    <Boxes className="mr-1 h-3.5 w-3.5" /> Auto-group by product
                  </Button>
                )}
              </div>
              {detectedSkus.length > 0 && <SkuMergeGroups skus={detectedSkus} groups={groups} onChange={changeGroups} />}
            </>
          )}
        </div>

        {(!user || catalogError) && <p className="text-xs text-muted-foreground">Local PDF tools work without sign-in. Inventory linking and mapped sizes need a working signed-in connection; until then packing lists use sizes printed on the labels.</p>}
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3">
          <label className="flex cursor-pointer items-start gap-2 text-xs font-semibold">
            <input type="checkbox" className="mt-0.5" checked={deductOrders} disabled={!user || catalogError} onChange={(e) => setDeductOrders(e.target.checked)} />
            <span className="flex-1">
              <span className="flex items-center gap-1.5"><ShoppingCart className="h-3.5 w-3.5" /> Deduct these labels from inventory as orders</span>
              <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">On Process, review parsed SKUs/sizes/qty and confirm before cropping. Confirmed items become daily order entries.</span>
            </span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={processLabels} disabled={processing || loadingFile || !srcBytes || !file || !cropReady || detectingCrop} size="lg" className="flex-1" title={!file ? "Upload a PDF first" : detectingCrop ? "Detecting crop area…" : !cropReady ? "Set a crop area first" : undefined}>
            {processing ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Processing…</> : <><FileText className="mr-2 h-4 w-4" /> Process</>}
          </Button>
        </div>

        {pdfBlob && !processing && (
          <div className="grid grid-cols-1 gap-2 rounded-2xl border border-success/30 bg-success/5 p-3">
            <Button variant="success" className="h-auto min-h-11 whitespace-normal" onClick={() => triggerDownload(pdfBlob, mergeMode ? `Labels_${layout}_ALL` : undefined)}>
              <Download className="h-4 w-4" />
              {mergeMode ? `Download combined (${groupBlobs.length} group${groupBlobs.length === 1 ? "" : "s"})` : "Download labels"}
            </Button>
            {packingBlob ? (
              <Button variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => triggerDownload(packingBlob, "Packing_List")}>
                <ClipboardList className="h-4 w-4" /> Download packing list (PDF)
              </Button>
            ) : <p className="text-xs text-destructive">Retry the PDF from the Packing list tab.</p>}
            {groupBlobs.map((g, i) => (
              <Button key={i} size="sm" variant="outline" className="min-w-0 justify-start"
                onClick={() => triggerDownload(g.blob, `Labels_${layout}_${g.name}`)}>
                <Download className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{g.name}.pdf</span>
              </Button>
            ))}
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
            <li>Pick "No crop" to print labels exactly as they are in the source PDF, invoice included.</li>
            <li>Process creates separate downloads for the labels and the A4 packing list.</li>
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
                <label className="touch-target flex cursor-pointer items-center gap-1.5 text-xs font-medium">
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
                    <div key={r.skus.join("|")} className="rounded-2xl border border-border bg-card p-3 shadow-surface">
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
        </fieldset>

        {showCropModal && firstPageImage && (
          <ManualCropCanvas
            pageImageUrl={firstPageImage} pageWidth={firstPageDims.w} pageHeight={firstPageDims.h}
            initialRect={cropMode === "auto" ? autoCropRects[0] ?? null : cropMode === "manual" ? cropRect : null}
            onConfirm={handleCropConfirm} onCancel={() => setShowCropModal(false)}
          />
        )}
      </div>

      {orderReviewOpen && <OrderImportReview open={orderReviewOpen} onOpenChange={setOrderReviewOpen} rows={orderReviewRows} source="label" autoConfirm onConfirmed={() => { setDeductOrders(false); void runCropPipeline(); }} />}
    </>
  );
}
