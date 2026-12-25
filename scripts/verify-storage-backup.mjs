// Offline verification and optional recovery of table JSON. No network or live database writes.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import Papa from "papaparse";

export function verifyBackup(csv){
  const {data,errors}=Papa.parse(csv,{header:true,skipEmptyLines:true});
  assert.ok(!errors.length && data.length>0,"Incomplete CSV");
  const seen=new Set(),tables=new Map();
  let count=0;
  for(const part of data){
    const key=part.label+":"+part.part;
    assert.match(part.label,/^[a-z][a-z0-9_]*$/);
    assert.ok(!seen.has(key) && +part.total_parts===data.length,"Duplicate or missing export chunk");
    seen.add(key);
    const bytes=Buffer.from(part.payload,"base64");
    assert.equal(createHash("sha256").update(bytes).digest("hex"),part.checksum,"Damaged export chunk "+key);
    const raw=bytes.toString("utf8");
    const rows=JSON.parse(raw);
    assert.ok(Array.isArray(rows) && rows.length===+part.n && rows.length>0,"Wrong row count");
    count+=rows.length;
    if(!tables.has(part.label))tables.set(part.label,[]);
    // Preserve original numeric precision, date representation and nulls on recovery.
    tables.get(part.label).push(raw.slice(1,-1));
  }
  assert.ok(data.every(p=>Number(p.total_rows)===count),"Incomplete backup");
  return {count,tables};
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [, , file, path]=process.argv;
  if(!file)throw Error("Pass the private CSV from storage-backup.sql and optionally a new recovery folder.");
  const {count,tables}=verifyBackup(readFileSync(file,"utf8"));
  console.log("Verified",count,"rows across",tables.size,"non-empty tables.");
  if(path){
    mkdirSync(path,{recursive:false});
    for(const [table,parts] of tables)
      writeFileSync(join(path,table+".json"),"["+parts.join(",")+"]",{flag:"wx",mode:0o600});
  }
}
