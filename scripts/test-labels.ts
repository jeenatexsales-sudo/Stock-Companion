import assert from "node:assert/strict";
import fs from "node:fs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { detectLabelCrops } from "../src/lib/labelCrop";
import { renderLabelPdf, createPackingPdf, appendPackingPages, paperSize, type LabelLayout } from "../src/lib/labelPdf";
import { applySavedGroups, updateSavedGroups, readGroups, labelPrintBatches } from "../src/lib/labelGroups";
import { extractLabelRow, extractCourier } from "../src/lib/parseOrdersPdf";
import { buildPackingList, packingListToCsv } from "../src/lib/packingList";
import { autoSortSizes } from "../src/lib/sizeOrder";

async function main() {
  const pdfPath=process.argv[2];
  const { getDocument } = (await import("pdfjs-dist/legacy/build/pdf.js")).default;
  const bytes=fs.readFileSync(pdfPath);
  const doc=await getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:0}).promise;
  const crops=await detectLabelCrops(doc);
  const rows=[];
  for(let i=1;i<=doc.numPages;i++) {
    const page=await doc.getPage(i), {items}=await page.getTextContent();
    const text=items.map((t:any)=>t.str).join(" ");
    const row={...extractLabelRow(text),courier:extractCourier(text),page:i};
    assert.ok(row.sku,`Missing SKU on page ${i}`);
    assert.ok(row.size,`Missing size on page ${i}`);
    assert.ok(row.orderNo,`Missing order number on page ${i}`);
    assert.ok(crops.rects[i-1].h<.65,`Uncropped label ${i}`);
    const orderItem=items.find((t:any)=>t.str===row.orderNo) as any;
    if(orderItem)assert.ok((page.view[3]-orderItem.transform[5]+3)/(page.view[3]-page.view[1])<crops.rects[i-1].h,`Order number clipped on ${i}`);
    rows.push(row);
  }
  const summary=buildPackingList(rows);
  assert.equal(summary.totalShipments,doc.numPages);
  assert.equal(summary.unresolvedLabels,0);
  assert.equal(summary.totalQty,rows.reduce((s,r)=>s+r.qty,0));
  assert.equal(Object.values(summary.sizeTotals).reduce((s,n)=>s+n,0),summary.totalQty);
  assert.ok(packingListToCsv(summary).includes('TOTAL'));
  const all=labelPrintBatches(rows,null,"sku")[0].pageOrder;
  const source=await PDFDocument.load(bytes);
  const options:LabelLayout={layout:'label_printer',orientation:'auto',thermal:{w:288,h:432},labelsPerSheet:4,margins:[2,2,2,2,20],withBorder:true};
  const output=await renderLabelPdf(source,all,crops.rects,options);
  assert.equal(output.getPageCount(),doc.numPages);
  const packing = await createPackingPdf(summary, "Test labels");
  const packingBytes = new Uint8Array(await packing.arrayBuffer());
  const packingDoc = await PDFDocument.load(packingBytes);
  const packingPages = packingDoc.getPageCount();
  assert.ok(packingPages > 0);
  assert.ok(packingDoc.getPages().every(p=>p.getWidth()===595.28 && p.getHeight()===841.89));
  const outputPath='output/pdf/Labels_thermal_only.pdf';
  const labelBytes=await output.save();
  assert.equal((await PDFDocument.load(labelBytes)).getPageCount(),doc.numPages);
  fs.writeFileSync(outputPath,labelBytes);
  fs.writeFileSync('output/pdf/Packing_List_A4.pdf',packingBytes);
  assert.ok(output.getPages().every(p=>p.getWidth()===432&&p.getHeight()===288));
  // Verify variants and zero margins without changing business data.
  for(const orientation of ['auto','portrait','landscape'] as const)for(const side of [432,288]){
    const opt={...options,orientation,thermal:{w:288,h:side}};
    const variant=await renderLabelPdf(source,[0,85],crops.rects,opt);
    assert.deepEqual(variant.getPage(0).getSize(),{width:paperSize(opt)[0],height:paperSize(opt)[1]});
  }
  for(const count of [1,2,4]){
    const opt={...options,layout:'a4' as const,labelsPerSheet:count,margins:[0,0,0,0,0]};
    const variant=await renderLabelPdf(source,[0,1,2,3,4],crops.rects,opt);
    assert.equal(variant.getPageCount(),Math.ceil(5/count));
    await variant.save();
  }
  for(const rect of [{x:0,y:0,w:1,h:1},{x:.02,y:.02,w:.96,h:.37}]){
    const variant=await renderLabelPdf(source,[0],crops.rects.map(()=>rect),options);
    assert.equal(variant.getPageCount(),1);
    await variant.save();
  }
  await assert.rejects(renderLabelPdf(source,[0],crops.rects,{...options,layout:'a4',margins:[999,999,999,999,999]}));
  // Partial batches retain absent SKUs. Legacy custom ordering must never come back.
  const saved=[{id:'a',name:'Product A',skus:['A','B'],sizeOrder:['L','S','M']},{id:'c',name:'Product C',skus:['C'],sizeOrder:['S']}];
  const visible=applySavedGroups(readGroups(JSON.stringify(saved)),[{sku:' a ',count:1,sizes:['S','L','XL']}]);
  assert.deepEqual(visible,[{id:'a',name:'Product A',skus:[' a ']}]);
  const edited=updateSavedGroups(saved,visible,[{...visible[0],name:'Renamed'}]);
  assert.ok(!JSON.stringify(edited).includes("sizeOrder"));
  assert.equal(edited.find(g=>g.id==='a')!.skus.length,2);
  assert.equal(edited.find(g=>g.id==='a')!.name,'Renamed');
  assert.deepEqual(updateSavedGroups(saved,visible,[]).map(g=>g.id),['c']);
  assert.throws(()=>readGroups('{broken'));
  const regrouped=applySavedGroups(edited,[{sku:'B',count:1,sizes:['M']}]);
  assert.equal(regrouped[0].name,'Renamed');
  const named = updateSavedGroups([],[],[{...saved[0],name:"  Cotton shorts  "}]);
  const nextUpload = applySavedGroups(readGroups(JSON.stringify(named)),[{sku:"b",count:2,sizes:["S"]}]);
  assert.equal(nextUpload[0].name,"Cotton shorts");
  assert.equal(buildPackingList([{sku:"B",size:"S",qty:2}],nextUpload).rows[0].name,"Cotton shorts");
  assert.equal(updateSavedGroups(named,nextUpload,[{...nextUpload[0],name:" "}])[0].name,"Cotton shorts");
  // Simulate the December batch change, including a smaller size and a gap in the middle.
  const legacy=[{id:'pants',name:'Kids pants',skus:['A','B'],sizeOrder:['8-9 YEARS','10-11 YEARS','12-13 YEARS']}];
  const nextSizes=['10-11 Years','12-13 Years','1-2 Years','8-9 Years','9-10 Years','3-4 Years'];
  const batch=nextSizes.map((size,i)=>({sku:i%2?'A':'B',size,qty:1,courier:i%2?'X':'Y'}));
  const active=applySavedGroups(readGroups(JSON.stringify(legacy)),['A','B'].map(sku=>({
    sku,count:3,sizes:batch.filter(row=>row.sku===sku).map(row=>row.size),
  })));
  assert.deepEqual(active,[{id:'pants',name:'Kids pants',skus:['A','B']}]);
  for(const sort of ['none','sku','courier'] as const) {
    for(const rules of [active,legacy]) {
      const ordered=labelPrintBatches(batch,rules,sort);
      assert.deepEqual(ordered,[{name:'Kids pants',pageOrder:[2,5,3,4,0,1]}]);
    }
  }
  const expectedSizes=['1-2 YEARS','3-4 YEARS','8-9 YEARS','9-10 YEARS','10-11 YEARS','12-13 YEARS'];
  assert.deepEqual(buildPackingList(batch,active).sizeOrder,expectedSizes);
  assert.deepEqual(autoSortSizes(nextSizes),expectedSizes);
  assert.deepEqual(autoSortSizes(['30','8','14','18']),['8','14','18','30']);
  assert.deepEqual(autoSortSizes(['XL','XXL','S','XS','M','L']),['XS','S','M','L','XL','XXL']);
  assert.deepEqual(autoSortSizes(['XL','O','S','XXL','M','L']),['O','S','M','L','XL','XXL']);
  assert.deepEqual(autoSortSizes(['2 Years','6-12 Months','1-2 Years','3-6 Months']),
    ['3-6 MONTHS','6-12 MONTHS','1-2 YEARS','2 YEARS']);
  const extra=[...batch,{sku:'C',size:'L'},{sku:'C',size:''},{sku:'C',size:'S'}];
  assert.deepEqual(labelPrintBatches(extra,active,'sku')[1].pageOrder,[8,6,7]);
  assert.deepEqual(labelPrintBatches(batch,null,'none')[0].pageOrder,[0,1,2,3,4,5]);
  assert.deepEqual(labelPrintBatches(batch,null,'sku')[0].pageOrder,[5,3,1,2,4,0]);
  assert.deepEqual(labelPrintBatches(batch,[],'sku').map(g=>g.pageOrder),[[2,4,0],[5,3,1]]);
  // Duplicate display names must not combine unrelated products' quantities.
  const duplicateNames=buildPackingList([{sku:'A',size:'S',qty:2},{sku:'C',size:'S',qty:3}],saved.map(g=>({...g,name:'Same'})));
  assert.equal(duplicateNames.rows.length,2);
  // Synthetic long names/many sizes force packing-list pagination on a 4x4 roll.
  const stress=await PDFDocument.create();
  await appendPackingPages(stress,buildPackingList(Array.from({length:40},(_,i)=>({sku:'Very long product '+i+' '.repeat(1)+'x'.repeat(110),size:i+' Years',qty:i+1}))),[288,288],'Pagination test');
  fs.writeFileSync('tmp/pdfs/packing-stress.pdf',await stress.save());
  assert.ok(stress.getPageCount()>10);
  // No-invoice-only and split text invoice detection.
  const mock=(items:any[])=>({numPages:1,getPage:async()=>({view:[0,0,595,842],getTextContent:async()=>({items})})});
  const word=(str:string,y:number)=>({str,transform:[10,0,0,10,20,y],height:10});
  const split=await detectLabelCrops(mock([word('TAX',490),word('',490),word('INVOICE',490)]));
  assert.equal(split.detected,1);
  const exchange=await detectLabelCrops(mock([word('SKU Size Qty',530),word('A S 1 Blue 123456789_1',510)]));
  assert.equal(exchange.matched,1); assert.ok(exchange.rects[0].h<.5);
  const unknown=await detectLabelCrops(mock([])); assert.equal(unknown.review,1);assert.equal(unknown.rects[0].h,1);
  fs.writeFileSync('tmp/pdfs/verification.json',JSON.stringify({labelCount:doc.numPages,detected:crops.detected,exchanges:crops.matched,packingPages,totalQty:summary.totalQty,skuCount:summary.rows.length,outputOrder:all,crops:crops.rects,summary},null,2));
  await doc.destroy();
  console.log(JSON.stringify({passed:true,labels:rows.length,invoices:crops.detected,exchange:crops.matched,qty:summary.totalQty,skus:summary.rows.length,packingPages,outputPath}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
