import { exportTime, validateInventory, type SourceRow } from "./meeshoInventory";

// Narrow reader for the standard single-sheet Meesho export. Nothing is extracted
// to disk. Only the worksheet, its strings and workbook metadata are decoded.
const fileLimit = 12 * 1024 * 1024;
const xmlLimit = 16 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", {fatal:true});
function check(ok: unknown, message = "Incomplete or unsupported XLSX. Select a fresh Meesho export."): asserts ok {
  if (!ok) throw Error(message);
}

const crcTable = Uint32Array.from({length:256}, (_, n) => {
  for (let i=0; i<8; i++) n = (n>>>1) ^ ((n&1) ? 0xedb88320 : 0);
  return n;
});
function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc>>>8) ^ crcTable[(crc ^ byte)&255];
  return (crc ^ 0xffffffff) >>> 0;
}

async function inflate(input: Uint8Array, length:number) {
  let stream: DecompressionStream;
  try { stream = new DecompressionStream("deflate-raw"); }
  catch { throw Error("This browser cannot open XLSX files. Try a current Chrome, Edge or Safari browser."); }
  const reader = new Blob([input.slice()]).stream().pipeThrough(stream).getReader();
  const output = new Uint8Array(length);
  let position = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      check(position + part.value.length <= length);
      output.set(part.value, position);
      position += part.value.length;
    }
    check(position === length);
    return output;
  } finally { await reader.cancel().catch(()=>{}); }
}

function workbookParts(buffer: ArrayBuffer) {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const u16 = (i:number) => view.getUint16(i,true);
  const u32 = (i:number) => view.getUint32(i,true);
  const end = data.length - 22; // standard ZIP, no comments, spanning or ZIP64
  check(end >= 0 && u32(end) === 0x06054b50 && u32(end+4) === 0 && u16(end+20) === 0);
  const count = u16(end+10), start = u32(end+16);
  check(count <= 128 && count === u16(end+8) && start + u32(end+12) === end);
  const files = new Map<string,number>();
  let offset = start;
  for (let i=0; i<count; i++) {
    check(offset+46 <= end && u32(offset) === 0x02014b50);
    const nameLength = u16(offset+28);
    const name = decoder.decode(data.subarray(offset+46,offset+46+nameLength));
    check(!files.has(name));
    files.set(name, offset);
    offset += 46 + nameLength + u16(offset+30) + u16(offset+32);
  }
  check(offset === end && [...files.keys()].filter(n=>/^xl\/worksheets\/[^/]+\.xml$/.test(n)).length === 1,
    "Use the original single-sheet Meesho workbook.");
  return async (name:string, optional=false) => {
    const entry = files.get(name);
    if (entry === undefined && optional) return null;
    check(entry !== undefined);
    const size = u32(entry+24), packed = u32(entry+20), at = u32(entry+42), method = u16(entry+10);
    check(size <= xmlLimit && at+30 <= start && u32(at) === 0x04034b50 && !(u16(entry+8)&1));
    check((method === 0 || method === 8) && method === u16(at+8));
    const pos = at+30+u16(at+26)+u16(at+28);
    check(pos+packed <= start && decoder.decode(data.subarray(at+30,at+30+u16(at+26))) === name);
    const bytes = data.subarray(pos,pos+packed);
    const xml = method === 8 ? await inflate(bytes,size) : bytes;
    check(xml.length === size && crc32(xml) === u32(entry+16), "Workbook checksum failed. Download the export again.");
    const text = decoder.decode(xml);
    check(!/<!DOCTYPE|<!ENTITY/i.test(text));
    const doc = new DOMParser().parseFromString(text,"application/xml");
    check(!doc.getElementsByTagName("parsererror").length);
    return doc;
  };
}

const elements = (node:Document|Element, tag:string) => Array.from(node.getElementsByTagNameNS("*",tag));
const cellText = (node:Element) => elements(node,"t").map(t=>t.textContent).join("");

export async function readMeeshoWorkbook(file:File) {
  exportTime(file.name);
  check(file.size <= fileLimit, "Export exceeds the 12 MB preview limit.");
  const part = workbookParts(await file.arrayBuffer());
  const book = await part("xl/workbook.xml");
  const sheets = elements(book, "sheet");
  check(sheets.length === 1 && sheets[0].getAttribute("name") === "Inventory-Update-Data-Fill This",
    "Expected the Meesho Inventory-Update-Data-Fill This worksheet.");
  const shared = await part("xl/sharedStrings.xml", true);
  const strings = shared ? elements(shared,"si").map(cellText) : [];
  const sheet = await part("xl/worksheets/sheet1.xml");
  check(sheet.documentElement.localName === "worksheet" && !elements(sheet,"f").length,
    "Use the unedited export. Formulas are not supported.");
  const xmlRows = elements(sheet,"row");
  check(xmlRows.length <= 20002, "Export exceeds the 20,000-variant preview limit.");
  const rows: SourceRow[] = xmlRows.map(row=>{
    const line = Number(row.getAttribute("r"));
    const cells:string[] = [];
    for (const cell of elements(row,"c")) {
      const ref = /^([A-K])(\d+)$/.exec(cell.getAttribute("r") ?? "");
      check(ref && Number(ref[2]) === line, "Unexpected cell in row " + line);
      const column = ref[1].charCodeAt(0)-65;
      check(!(column in cells), "Duplicate cell in row " + line);
      const type = cell.getAttribute("t") ?? "n";
      const raw = elements(cell,"v")[0]?.textContent ?? "";
      if (type === "s") {
        check(/^\d+$/.test(raw) && Number(raw) < strings.length, "Missing text in row " + line);
        cells[column] = strings[Number(raw)];
      } else if (type === "inlineStr") cells[column] = cellText(cell);
      else {
        check(type === "n" || type === "str", "Unsupported data in row " + line);
        cells[column] = raw;
      }
    }
    return {line,cells};
  });
  return validateInventory(file.name,rows);
}
