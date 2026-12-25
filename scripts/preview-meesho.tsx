// Offline entrypoint. No account, network, storage or database dependencies.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { MeeshoPreview } from "@/pages/inventory/MeeshoPreview";
import type { Mapping, InventoryFile } from "@/lib/meeshoInventory";
import { readMeeshoWorkbook } from "@/lib/meeshoWorkbook";

declare const SOURCE_FILE:string, SOURCE_BYTES:string, SAVED_LINKS:Mapping[], LINKS_DATE:string;
function App({initial}:{initial:InventoryFile}) {
  const [file,setFile] = useState<InventoryFile|null>(initial);
  return <main className="inventory-page mx-auto w-full max-w-[1120px] px-3 py-5 sm:px-6 sm:py-8">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
      <span className="font-serif text-xl font-semibold">Stock Companion</span>
      <span className="text-xs text-slate-600">Offline preview · Reload to restore the original export</span>
    </div>
    <MeeshoPreview file={file} onFile={setFile} catalogs={SAVED_LINKS}
      mappingNote={"Compared with the local copy of catalog links from " + LINKS_DATE + "."}/>
  </main>;
}

const container = document.getElementById("root")!;
const bytes = Uint8Array.from(atob(SOURCE_BYTES), ch=>ch.charCodeAt(0));
readMeeshoWorkbook(new File([bytes],SOURCE_FILE)).then(initial=>{
  createRoot(container).render(<App initial={initial}/>);
}).catch(error=>{
  container.textContent = "Workbook could not be validated. " + error.message;
});
