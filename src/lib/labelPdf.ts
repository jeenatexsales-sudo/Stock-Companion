import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { CropRect } from "./labelCrop";
import type { PackingListSummary } from "./packingList";

export type LabelLayout = {
  layout: "label_printer" | "a4";
  orientation: "auto" | "portrait" | "landscape";
  thermal: { w: number; h: number };
  labelsPerSheet: number;
  margins: number[]; // top, bottom, left, right, inner in mm
  withBorder: boolean;
};

export function paperSize(options: LabelLayout, landscapeLabel = true): [number, number] {
  let [w,h] = options.layout === "a4" ? [595.28,841.89] : [options.thermal.w,options.thermal.h];
  const landscape = options.orientation === "landscape" || (options.orientation === "auto" &&
    (options.layout === "a4" ? options.labelsPerSheet >= 4 : landscapeLabel));
  return landscape ? [Math.max(w,h),Math.min(w,h)] : [Math.min(w,h),Math.max(w,h)];
}

// Embed original PDF artwork: barcodes and type retain their original precision, with no JPEG conversion.
export async function renderLabelPdf(source: PDFDocument, order: number[], rects: CropRect[], options: LabelLayout, progress = (_: number) => {}) {
  const out = await PDFDocument.create();
  const [mt,mb,ml,mr,gap] = options.margins.map(n => n * 72 / 25.4);
  if (options.margins.some(n => !Number.isFinite(n) || n < 0)) throw new Error("Margins must be zero or positive numbers");
  let sheet: ReturnType<PDFDocument["addPage"]> | undefined;
  for (let i = 0; i < order.length; i++) {
    const index = order[i], page = source.getPage(index), r = rects[index];
    if (!r || r.w <= 0 || r.h <= 0 || r.x < 0 || r.y < 0 || r.x+r.w > 1.001 || r.y+r.h > 1.001) throw new Error("Invalid crop area");
    const box = page.getCropBox(), w = box.width*r.w, h = box.height*r.h;
    const label = await out.embedPage(page, { left:box.x+r.x*box.width, right:box.x+(r.x+r.w)*box.width,
      bottom:box.y+box.height*(1-r.y-r.h), top:box.y+box.height*(1-r.y) });
    const [pw,ph] = paperSize(options,w>h);
    let x=2,y=2,cw=pw-4,ch=ph-4;
    if (options.layout === "label_printer") sheet=out.addPage([pw,ph]);
    else {
      const cols = options.labelsPerSheet === 4 || (options.labelsPerSheet === 2 && pw>ph) ? 2 : 1;
      const rows = options.labelsPerSheet/cols;
      cw=(pw-ml-mr-gap*(cols-1))/cols; ch=(ph-mt-mb-gap*(rows-1))/rows;
      if (cw <= 0 || ch <= 0) throw new Error("Margins leave no space for labels");
      const cell=i%options.labelsPerSheet;
      if (!cell) sheet=out.addPage([pw,ph]);
      x=ml+(cell%cols)*(cw+gap); y=ph-mt-(Math.floor(cell/cols)+1)*ch-Math.floor(cell/cols)*gap;
      if (options.withBorder) sheet!.drawRectangle({x,y,width:cw,height:ch,borderWidth:0.5,borderColor:rgb(.6,.6,.6)});
    }
    const scale=Math.min(cw/w,ch/h);
    sheet!.drawPage(label,{x:x+(cw-w*scale)/2,y:y+(ch-h*scale)/2,width:w*scale,height:h*scale});
    progress((i+1)/order.length);
  }
  return out;
}

export async function createPackingPdf(summary: PackingListSummary, sourceName: string) {
  const pdf = await PDFDocument.create();
  await appendPackingPages(pdf, summary, [595.28, 841.89], sourceName);
  return new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" });
}

export async function appendPackingPages(pdf: PDFDocument, summary: PackingListSummary, dimensions: [number,number], sourceName: string) {
  const font=await pdf.embedFont(StandardFonts.Helvetica), bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const [w,h]=dimensions, margin=14, width=w-margin*2;
  const start=pdf.getPageCount();
  // Built-in PDF fonts do not cover all Unicode. Replace unsupported glyphs rather than aborting the whole export.
  const clean=(text:string) => Array.from(text.replace(/[–—]/g,"-")).map(c=>{try{font.encodeText(c);return c;}catch{return "?";}}).join("");
  const wrap=(text:string,size:number,strong=false) => {
    const f=strong?bold:font, lines:string[]=[]; let line="";
    const separator=text.includes(" | ") ? " | " : " ";
    for(const word of clean(text).split(separator).filter(Boolean)) {
      const candidate=line ? line+separator+word : word;
      if(f.widthOfTextAtSize(candidate,size)<=width) { line=candidate; continue; }
      if(line) { lines.push(line); line=""; }
      for(const char of word) {
        if(f.widthOfTextAtSize(line+char,size)>width) { lines.push(line); line=""; }
        line+=char;
      }
    }
    if(line)lines.push(line.trimEnd()); return lines;
  };
  let page:ReturnType<PDFDocument["addPage"]>, y=0;
  const newPage=()=>{page=pdf.addPage([w,h]); y=h-margin; page.drawText("PACKING LIST",{x:margin,y:y-15,size:15,font:bold}); y-=31;};
  const line=(text:string,size=10,strong=false)=>{for(const s of wrap(text,size,strong)) {if(y<size+margin+14)newPage();page.drawText(s,{x:margin,y:y-size,size,font:strong?bold:font}); y-=size+5;}};
  newPage();
  line(sourceName,8);
  line(new Date().toLocaleString("en-IN",{timeZone:"Asia/Kolkata",hour12:true})+" IST",8);
  line(`${summary.totalQty} pieces | ${summary.totalShipments} shipments`,12,true);
  if(summary.unresolvedLabels)line(`CHECK: ${summary.unresolvedLabels} unread labels excluded from piece totals`,10,true);
  y-=6;
  for(const row of summary.rows) {
    if(y<80)newPage();
    line(`${row.name} - ${row.total} pcs`,12,true);
    if(row.skus.length>1)line(row.skus.join(" + "),8);
    line(summary.sizeOrder.filter(s=>row.bySize[s]).map(s=>`${s}: ${row.bySize[s]}`).join("   |   "),11);
    line(`${row.shipments} shipments`,8);
    y-=5;
  }
  line(`GRAND TOTAL: ${summary.totalQty} pieces`,12,true);
  line(summary.sizeOrder.map(s=>`${s}: ${summary.sizeTotals[s]}`).join("   |   "),10);
  line("SHIPMENTS BY COURIER",11,true);
  for(const [name,count] of Object.entries(summary.courierTotals))line(`${name}: ${count}`,10);
  const count=pdf.getPageCount()-start;
  pdf.getPages().slice(start).forEach((p,i)=>p.drawText(`Packing list ${i+1}/${count}`,{x:margin,y:8,size:8,font}));
}
