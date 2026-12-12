import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,readdir,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hash,openBundle } from "../src/cue-file/bundle.js";
import { material } from "../src/rig/plan.js";
import { confirm,ready } from "../src/dispatch/rehearsal.js";
import { proofOverlap,checkArchives,distribute } from "../src/dispatch/compare.js";
import { rehearsalAudit,rehearsalChange } from "../src/dispatch/chronicle.js";
import { requests,save } from "../src/dispatch/io.js";
import { run } from "../src/main.js";
import { normal,readMemory,source,tour } from "../examples/tour.js";

const request={venue:"NORTH",scenes:[11,12],facility:normal};
const later={venue:"SOUTH",scenes:[13],facility:normal};

test("venue receipt can re-derive the scene plan without reading source files",async()=>{
  const files=source();
  const result=await ready(material(files,tour),request,10000,readMemory(files));
  assert.ok(result.ready);
  assert.deepEqual(result.sheet.show.map(row=>[row.scene,row.start,row.finish]),[[11,100,150],[12,165,230]]);
  assert.deepEqual(result.sheet.show.map(row=>[row.lighting,row.props]),[[3,1],[1,1]]);
  const confirmed=confirm(result.sheet);
  assert.deepEqual(confirmed.verified,[11,12]);
  assert.equal(confirmed.venue,"NORTH");
  assert.equal(confirmed.tour,77);
  assert.equal(confirmed.physicalBytes,result.sheet.payload.reduce((sum,row)=>sum+(row.position.end-row.position.offset),0));
});

test("receipt recomputation detects a scene assertion inconsistent with valid physical parts",async()=>{
  const files=source();
  const result=await ready(material(files,tour),request,10000,readMemory(files));
  assert.ok(result.ready);
  const {stamp,...original}=result.sheet;
  assert.ok(stamp);
  const altered={...original,show:original.show.map(row=>({...row,finish:row.finish+1}))};
  const moved={...altered,stamp:hash(Buffer.from(JSON.stringify(altered)))};
  assert.throws(()=>confirm(moved),/reproduced/);
  assert.throws(()=>confirm({...result.sheet,bytes:9}),/inventory/);
  const missing=original.payload.filter(row=>row.position.part!==5);
  const unavailable={...original,payload:missing,bytes:missing.reduce((sum,row)=>sum+row.position.end-row.position.offset,0)};
  assert.throws(()=>confirm({...unavailable,stamp:hash(Buffer.from(JSON.stringify(unavailable)))}),/reproduced/);
});

test("if a verified stage cannot be represented inside the physical limit, hold its receipt",async()=>{
  const files=source();
  const venue=material(files,tour);
  const old=await ready(venue,request,10000,readMemory(files));
  assert.ok(old.ready);
  const tight=await ready(venue,request,old.sheet.bytes-1,readMemory(files));
  assert.equal(tight.ready,false);
  if (!tight.ready) assert.ok(tight.held.every(row=>row.reason.includes("exceeds venue allowance")));
  const lost=await ready(venue,request,10000,readMemory(files.slice(0,1)));
  assert.equal(lost.ready,false);
  if (!lost.ready) assert.match(lost.held[0].reason,/could not be read/);
  await assert.rejects(ready(venue,{...request,scenes:[11,11]},10000,readMemory(files)),/twice/);
});

test("archive audit reports a missing source independently of a still valid portable plan",async()=>{
  const files=source();
  const result=await ready(material(files,tour),later,10000,readMemory(files));
  assert.ok(result.ready);
  const original=await checkArchives(result.sheet,readMemory(files));
  assert.equal(original.archiveAvailable,true);
  assert.deepEqual(original.missing,[]);
  const modified=[files[0],{...files[1],bytes:files[1].bytes.subarray(0,-1)}];
  const unavailable=await checkArchives(result.sheet,readMemory(modified));
  assert.equal(unavailable.archiveAvailable,false);
  assert.deepEqual(unavailable.missing.map(x=>x.part),[9]);
  assert.deepEqual(confirm(result.sheet).verified,[13]);
  assert.throws(()=>requests([{...request,facility:{...request.facility,extra:true}}]),/fields/);
});

test("there is no partial venue release when aggregate allowance runs short",async()=>{
  const files=source();
  const venue=material(files,tour);
  const all=await distribute(venue,[request,later],10000,readMemory(files));
  assert.deepEqual(all.delivered.map(row=>row.venue),["NORTH","SOUTH"]);
  assert.equal(all.held.length,0);
  assert.equal(all.physical,all.delivered.reduce((total,row)=>total+row.bytes,0));
  const limited=await distribute(venue,[request,later],all.physical-1,readMemory(files));
  assert.deepEqual(limited.delivered.map(row=>row.venue),["NORTH"]);
  assert.equal(limited.held[0].venue,"SOUTH");
  const overlap=proofOverlap(all.delivered[0].sheet,all.delivered[1].sheet);
  assert.ok(overlap.repeatedBytes>0);
  assert.equal(overlap.individual,all.physical);
  assert.equal(overlap.individual-overlap.combined,overlap.repeatedBytes);
  await assert.rejects(distribute(venue,[request,request],10000,readMemory(files)),/more than once/);
});

test("each recipient can compare a prior receipt to a revised repertoire instead of replacing all assets",async()=>{
  const files=source();
  const a=await ready(material(files,tour),request,9000,readMemory(files));
  const b=await ready(material(files,tour),later,9000,readMemory(files));
  assert.ok(a.ready && b.ready);
  const cropped=[files[0],{...files[1],bytes:files[1].bytes.subarray(0,-2)}];
  const after=material(cropped,tour);
  const changed=await rehearsalChange(b.sheet,after,normal,10000,readMemory(cropped));
  assert.equal(changed.historic.archiveAvailable,false);
  assert.equal(changed.next,null);
  assert.equal(changed.blocked[0].scene,13);
  const batch=await rehearsalAudit([{receipt:a.sheet,venue:normal},{receipt:b.sheet,venue:normal}],after,10000,readMemory(cropped));
  assert.equal(batch.newReceipts,1);
  assert.equal(batch.held,1);
  assert.equal(batch.outcomes[0].historic.archiveAvailable,true);
  await assert.rejects(rehearsalAudit([{receipt:a.sheet,venue:normal},{receipt:a.sheet,venue:normal}],after,10000,readMemory(cropped)),/repeated/);
});

test("command-line output is exclusive and the next venue receives independently readable data",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"tour-receipt-"));
  try {
    const listing:{id:string;path:string}[]=[];
    for (const item of source()) {
      const path=join(dir,item.id);
      await writeFile(path,item.bytes);
      listing.push({id:item.id,path});
    }
    const manifest=join(dir,"listing.json"), k=join(dir,"facility.json"), receipt=join(dir,"venue.json"), requestPath=join(dir,"requests.json");
    await writeFile(manifest,JSON.stringify(listing));
    await writeFile(k,JSON.stringify(normal));
    await writeFile(requestPath,JSON.stringify([request]));
    const lookup=await run(["plan",manifest,"77",k]);
    assert.ok(lookup && "scenes" in lookup && lookup.scenes.length===3);
    await run(["export",manifest,"77",requestPath,"2000",receipt]);
    const saved=await readFile(receipt,"utf8");
    const opened=await run(["receive",receipt]);
    assert.ok(opened && "verified" in opened && opened.verified.length===2);
    await assert.rejects(run(["export",manifest,"77",requestPath,"2000",receipt]),/EEXIST/);
    assert.equal(await readFile(receipt,"utf8"),saved);
    assert.ok((await readdir(dir)).every(x=>!x.startsWith(".show-")));
    assert.equal(openBundle(await readFile(listing[0].path)).parts.length,2);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});

test("a concurrent publish to the same filename keeps exactly one valid payload",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"tour-write-"));
  try {
    const target=join(dir,"receipt.json");
    const found=await Promise.allSettled([save(target,{status:"first"}),save(target,{status:"second"})]);
    assert.equal(found.filter(row=>row.status==="fulfilled").length,1);
    const object=JSON.parse(await readFile(target,"utf8"));
    assert.ok(object.status==="first" || object.status==="second");
    assert.deepEqual(await readdir(dir),["receipt.json"]);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
