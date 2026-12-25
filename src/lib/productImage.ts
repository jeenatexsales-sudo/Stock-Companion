// Only optimise new still photos. Keep the original for small files, animations,
// unsupported browsers, decode errors, or when re-encoding would use more space.
export async function prepareProductImage(file: File): Promise<File> {
  if (file.size < 256 * 1024 || !["image/jpeg","image/png"].includes(file.type)
      || typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap | undefined;
  try {
    if (file.type === "image/png") {
      // Animated PNG has an acTL chunk before the first IDAT chunk.
      const header = new DataView(await file.slice(0,65536).arrayBuffer());
      let still = false;
      for (let i=8; i+8<=header.byteLength; i+=12+header.getUint32(i)) {
        const tag=header.getUint32(i+4);
        if (tag===0x6163544c) return file;
        if (tag===0x49444154) { still=true; break; }
      }
      if (!still) return file;
    }
    bitmap = await createImageBitmap(file);
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob|null>(done=>canvas.toBlob(done,"image/webp",0.88));
    if (!blob || blob.size===0 || blob.size>=file.size || blob.type!=="image/webp") return file;
    return new File([blob],file.name.replace(/\.[^.]*$/,"")+".webp",{type:blob.type});
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
