// CSV parsers for Meesho's Orders and Returns supplier-panel exports. Orders files are a plain
// header + rows; Returns files (both "completed/delivered" and "in transit") are prefixed with a
// few supplier-metadata rows before the real header, so the header row is located by scanning
// rather than by a fixed skip-count — resilient if Meesho tweaks the preamble.
import Papa from "papaparse";

// Use the start of Meesho's export window in IST. File modification time can
// change when a sheet is copied, so never treat it as the export timestamp.
export function exportTime(filename?:string):string|null{
  const match=filename?.match(/_(\d{4}-\d{2}-\d{2})_(\d{1,2})_(\d{1,2})-\d{1,2}_\d{1,2}_\d+/);
  if(!match)return null;
  const [,date,h,m]=match;
  const ms=Date.parse(date);
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==date||+h>23||+m>59)return null;
  return date+"T"+h.padStart(2,"0")+":"+m.padStart(2,"0")+":00+05:30";
}

export type ParsedOrderRow = {
  exportedAt?:string|null;
  subOrderNo: string;
  status: string;
  orderDate: string | null;
  sku: string;
  size: string;
  productName: string;
  catalogId: string;
  qty: number | null;
  listedPrice: number | null;
  discountedPrice: number | null;
  packetId: string;
};

export type TransitStatus = "in_transit" | "completed_delivered";

export type ParsedReturnRow = {
  exportedAt?:string|null;
  suborderNumber: string;
  orderNumber: string;
  sku: string;
  size: string;
  productName: string;
  qty: number | null;
  typeOfReturn: string;
  subType: string;
  returnReason: string;
  detailedReturnReason: string;
  dispatchDate: string | null;
  returnCreatedDate: string | null;
  deliveredDate: string | null;
  expectedDeliveryDate: string | null;
  courierPartner: string;
  awbNumber: string;
};

function trimOrEmpty(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

function toIntOrNull(v: unknown): number | null {
  const s = trimOrEmpty(v);
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function toFloatOrNull(v: unknown): number | null {
  const s = trimOrEmpty(v);
  if (!s) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

// Meesho dates already arrive as YYYY-MM-DD; keep as-is if they look like one, else null rather
// than guessing at an unfamiliar format.
function toDateOrNull(v: unknown): string | null {
  const s = trimOrEmpty(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function parseCsvRows(file: File, strict = false): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      header: false,
      dynamicTyping: false,
      skipEmptyLines: true,
      complete: (results) => {
        if (strict && results.errors.length) reject(new Error("Check the CSV format. " + results.errors[0].message));
        else resolve(results.data);
      },
      error: (err) => reject(err),
    });
  });
}

function findHeaderRow(rows: string[][], requiredCols: string[], fileTypeLabel: string) {
  for (let i = 0; i < rows.length; i++) {
    const norm = rows[i].map(trimOrEmpty);
    if (requiredCols.every((rc) => norm.includes(rc))) {
      const colIndex: Record<string, number> = {};
      norm.forEach((c, idx) => { if (c) colIndex[c] = idx; });
      return { headerIdx: i, colIndex };
    }
  }
  throw new Error(
    `This doesn't look like a ${fileTypeLabel} export — couldn't find the columns ${requiredCols.map((c) => `"${c}"`).join(" and ")}. Check you picked the right file.`,
  );
}

export async function parseOrdersCsv(file: File, strict = false): Promise<ParsedOrderRow[]> {
  const exportedAt=exportTime(file.name);
  const rows = await parseCsvRows(file,strict);
  const columns = ["Sub Order No", "Reason for Credit Entry"];
  if (strict) columns.push("Order Date", "Quantity", "SKU", "Size");
  const { headerIdx, colIndex } = findHeaderRow(rows, columns, "Orders");
  const get = (row: string[], col: string) => (colIndex[col] != null ? row[colIndex[col]] : "");
  const out: ParsedOrderRow[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const subOrderNo = trimOrEmpty(get(row, "Sub Order No"));
    if (!subOrderNo) {
      if (strict && row.some(cell=>trimOrEmpty(cell))) throw new Error("Missing sub-order number on row "+(i+1));
      continue;
    }
    const orderDate=toDateOrNull(get(row,"Order Date"));
    const qty=strict ? Number(trimOrEmpty(get(row,"Quantity"))) : toIntOrNull(get(row,"Quantity"));
    if (strict && (!orderDate || !Number.isFinite(Date.parse(orderDate)) || new Date(orderDate).toISOString().slice(0,10)!==orderDate ||
        !Number.isSafeInteger(qty) || qty<=0 || !trimOrEmpty(get(row,"Reason for Credit Entry")))) {
      throw new Error("Check the order date, quantity and status on row "+(i+1));
    }
    out.push({
      exportedAt,
      subOrderNo,
      status: trimOrEmpty(get(row, "Reason for Credit Entry")).toUpperCase(),
      orderDate,
      sku: trimOrEmpty(get(row, "SKU")),
      size: trimOrEmpty(get(row, "Size")),
      productName: trimOrEmpty(get(row, "Product Name")),
      catalogId: trimOrEmpty(get(row, "Catalog ID")),
      qty,
      listedPrice: toFloatOrNull(get(row, "Supplier Listed Price (Incl. GST + Commission)")),
      discountedPrice: toFloatOrNull(get(row, "Supplier Discounted Price (Incl GST and Commision)")),
      packetId: trimOrEmpty(get(row, "Packet Id")),
    });
  }
  return out;
}

export async function parseReturnsCsv(file: File, transitStatus: TransitStatus): Promise<ParsedReturnRow[]> {
  const exportedAt=exportTime(file.name);
  const rows = await parseCsvRows(file);
  const fileTypeLabel = transitStatus === "completed_delivered" ? "Returns (Completed/Delivered)" : "Returns (In Transit)";
  const { headerIdx, colIndex } = findHeaderRow(rows, ["Suborder Number", "Type of Return"], fileTypeLabel);
  const get = (row: string[], col: string) => (colIndex[col] != null ? row[colIndex[col]] : "");
  const out: ParsedReturnRow[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const suborderNumber = trimOrEmpty(get(row, "Suborder Number"));
    if (!suborderNumber) continue;
    out.push({
      exportedAt,
      suborderNumber,
      orderNumber: trimOrEmpty(get(row, "Order Number")),
      sku: trimOrEmpty(get(row, "SKU")),
      size: trimOrEmpty(get(row, "Variation")),
      productName: trimOrEmpty(get(row, "Product Name")),
      qty: toIntOrNull(get(row, "Qty")),
      typeOfReturn: trimOrEmpty(get(row, "Type of Return")),
      subType: trimOrEmpty(get(row, "Sub Type")),
      returnReason: trimOrEmpty(get(row, "Return Reason")),
      detailedReturnReason: trimOrEmpty(get(row, "Detailed Return Reason")),
      dispatchDate: toDateOrNull(get(row, "Dispatch Date")),
      returnCreatedDate: toDateOrNull(get(row, "Return Created Date")),
      deliveredDate: toDateOrNull(get(row, "Delivered Date")),
      expectedDeliveryDate: toDateOrNull(get(row, "Expected Delivery Date")),
      courierPartner: trimOrEmpty(get(row, "Courier Partner")),
      awbNumber: trimOrEmpty(get(row, "AWB Number")),
    });
  }
  return out;
}
