import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { Button } from "@/components/ui/button";
import { Crop, RotateCcw, Check } from "lucide-react";

interface Props {
  pageImageUrl: string;
  pageWidth: number;
  pageHeight: number;
  /** Optional starting crop, as fractions (0-1) of the page — pre-fills an adjustable box instead of an empty canvas. */
  initialRect?: { x: number; y: number; w: number; h: number } | null;
  onConfirm: (cropRect: { x: number; y: number; w: number; h: number }) => void;
  onCancel: () => void;
}

type DragMode = "none" | "draw" | "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";
const HANDLE_SIZE = 16;
const HANDLE_HIT = 22;

export function ManualCropCanvas({ pageImageUrl, initialRect, onConfirm, onCancel }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [scale, setScale] = useState(0);
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [dragMode, setDragMode] = useState<DragMode>("none");
  const [dragStart, setDragStart] = useState<{ mx: number; my: number; rect: typeof crop } | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      setImage(img);
      if (initialRect) {
        setCrop({ x: initialRect.x * img.width, y: initialRect.y * img.height, w: initialRect.w * img.width, h: initialRect.h * img.height });
      }
    };
    img.src = pageImageUrl;
  }, [pageImageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const prevent = (e: TouchEvent) => { e.preventDefault(); };
    canvas.addEventListener("touchstart", prevent, { passive: false });
    canvas.addEventListener("touchmove", prevent, { passive: false });
    canvas.addEventListener("touchend", prevent, { passive: false });
    const prevBody = document.body.style.overscrollBehavior;
    document.body.style.overscrollBehavior = "none";
    return () => {
      canvas.removeEventListener("touchstart", prevent);
      canvas.removeEventListener("touchmove", prevent);
      canvas.removeEventListener("touchend", prevent);
      document.body.style.overscrollBehavior = prevBody;
    };
  }, [image]);

  useLayoutEffect(() => {
    if (!image || !containerRef.current) return;
    // Only resize the display. The selected area stays in source-image pixels.
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setScale(Math.min(contentRect.width / image.width, contentRect.height / image.height, 1));
      setDragMode("none");
      setDragStart(null);
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [image]);

  useLayoutEffect(() => {
    if (image && canvasRef.current && scale > 0) redraw(canvasRef.current, image, scale, crop);
  }, [image, scale, crop]);

  const redraw = (canvas: HTMLCanvasElement, img: HTMLImageElement, ds: number, rect: typeof crop) => {
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (rect && rect.w > 2 && rect.h > 2) {
      const { x, y, w, h } = rect;
      ctx.fillStyle = "rgba(15,35,68,0.5)";
      ctx.fillRect(0, 0, canvas.width, y);
      ctx.fillRect(0, y + h, canvas.width, canvas.height - y - h);
      ctx.fillRect(0, y, x, h);
      ctx.fillRect(x + w, y, canvas.width - x - w, h);
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 2 / ds;
      ctx.setLineDash([6 / ds, 3 / ds]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      const hs = Math.min(HANDLE_SIZE / ds, Math.min(w, h) / 5);
      ctx.fillStyle = "#2563eb";
      const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h], [x + w / 2, y], [x + w / 2, y + h], [x, y + h / 2], [x + w, y + h / 2]];
      corners.forEach(([cx, cy]) => {
        ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2 / ds;
        ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
      });
    }
  };

  const getCanvasPos = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    const cx = "touches" in e ? e.touches[0].clientX : e.clientX;
    const cy = "touches" in e ? e.touches[0].clientY : e.clientY;
    return {
      x: Math.max(0, Math.min(canvas.width, ((cx - r.left) * canvas.width) / r.width)),
      y: Math.max(0, Math.min(canvas.height, ((cy - r.top) * canvas.height) / r.height)),
    };
  };

  const hitTest = (mx: number, my: number): DragMode => {
    if (!crop) return "draw";
    const { x, y, w, h } = crop;
    // Leave a draggable centre even on a small landscape preview.
    const hs = Math.min(HANDLE_HIT / scale, w / 3, h / 3);
    if (Math.abs(mx - x) < hs && Math.abs(my - y) < hs) return "nw";
    if (Math.abs(mx - (x + w)) < hs && Math.abs(my - y) < hs) return "ne";
    if (Math.abs(mx - x) < hs && Math.abs(my - (y + h)) < hs) return "sw";
    if (Math.abs(mx - (x + w)) < hs && Math.abs(my - (y + h)) < hs) return "se";
    if (mx > x + hs && mx < x + w - hs && Math.abs(my - y) < hs) return "n";
    if (mx > x + hs && mx < x + w - hs && Math.abs(my - (y + h)) < hs) return "s";
    if (my > y + hs && my < y + h - hs && Math.abs(mx - x) < hs) return "w";
    if (my > y + hs && my < y + h - hs && Math.abs(mx - (x + w)) < hs) return "e";
    if (mx > x && mx < x + w && my > y && my < y + h) return "move";
    return "draw";
  };

  const onDown = (e: React.MouseEvent | React.TouchEvent) => {
    const p = getCanvasPos(e);
    const m = hitTest(p.x, p.y);
    setDragMode(m);
    if (m === "draw") {
      setCrop({ x: p.x, y: p.y, w: 0, h: 0 });
      setDragStart({ mx: p.x, my: p.y, rect: { x: p.x, y: p.y, w: 0, h: 0 } });
    } else {
      setDragStart({ mx: p.x, my: p.y, rect: crop ? { ...crop } : null });
    }
  };

  const onMove = (e: React.MouseEvent | React.TouchEvent) => {
    if (dragMode === "none" || !dragStart || !dragStart.rect) return;
    const p = getCanvasPos(e);
    const dx = p.x - dragStart.mx, dy = p.y - dragStart.my;
    const r = dragStart.rect;
    const cw = canvasRef.current!.width, ch = canvasRef.current!.height;
    let nx = r.x, ny = r.y, nw = r.w, nh = r.h;
    if (dragMode === "draw") {
      nx = Math.min(dragStart.mx, p.x); ny = Math.min(dragStart.my, p.y);
      nw = Math.abs(p.x - dragStart.mx); nh = Math.abs(p.y - dragStart.my);
    } else if (dragMode === "move") {
      nx = Math.max(0, Math.min(cw - r.w, r.x + dx));
      ny = Math.max(0, Math.min(ch - r.h, r.y + dy));
    } else {
      if (dragMode.includes("w")) { nx = Math.max(0, r.x + dx); nw = r.w - dx; }
      if (dragMode.includes("e")) nw = r.w + dx;
      if (dragMode.includes("n")) { ny = Math.max(0, r.y + dy); nh = r.h - dy; }
      if (dragMode.includes("s")) nh = r.h + dy;
      if (nw < 10) nw = 10; if (nh < 10) nh = 10;
      nw = Math.min(nw, cw - nx); nh = Math.min(nh, ch - ny);
    }
    setCrop({ x: nx, y: ny, w: nw, h: nh });
  };

  const onUp = () => { setDragMode("none"); setDragStart(null); };
  const hasCrop = crop && crop.w > 10 && crop.h > 10;

  return (
    <div className="fixed inset-0 z-50 !mt-0 flex items-center justify-center bg-foreground/40 p-3">
      <div className="flex max-h-full w-full max-w-[95vw] flex-col overflow-hidden rounded-2xl bg-background shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-border p-3">
          <div className="flex items-center gap-2">
            <Crop className="h-5 w-5 text-primary" />
            <h3 className="font-serif text-sm font-semibold">{initialRect ? "Adjust crop area" : "Draw crop area on first label"}</h3>
          </div>
        </div>
        <div ref={containerRef} className="flex h-[min(60dvh,640px)] min-h-0 items-center justify-center bg-muted/40 p-3">
          {image ? (
            <canvas ref={canvasRef} width={image.width} height={image.height}
              style={{ width: image.width * scale, height: image.height * scale }}
              className="shrink-0 touch-none cursor-crosshair shadow"
              onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
              onTouchStart={onDown} onTouchMove={onMove} onTouchEnd={onUp} onTouchCancel={onUp} />
          ) : <p className="text-sm text-muted-foreground">Loading…</p>}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border p-3 [&_button]:h-10">
          <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setCrop(null)} disabled={!crop}><RotateCcw className="mr-1 h-3.5 w-3.5" /> Reset</Button>
            <Button size="sm" disabled={!hasCrop} onClick={() => crop && onConfirm({ x: Math.round(crop.x), y: Math.round(crop.y), w: Math.round(crop.w), h: Math.round(crop.h) })}>
              <Check className="mr-1 h-3.5 w-3.5" /> Apply
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
