import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { appendFile,mkdtemp,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assemble,openBundle,readRows,PACKAGE_BYTES } from "../src/cue-file/bundle.js";
import { compactLights,oldLights,readCompact,readOld } from "../src/cue-file/lights.js";
import { checkProp,checkChange,schedule,stations } from "../src/cue-file/cues.js";
import { differences,recode } from "../src/cue-file/recode.js";
import { examine,hierarchy,verifyRange } from "../src/cue-file/parts-review.js";
import { inventory as paths,limits,readVenue } from "../src/cue-file/sources.js";
import { inventory,lamps,normal,props,scenes,source,tour } from "../examples/tour.js";

test("both input formats retain correct records, actual byte boundaries and edition",()=>{
  const input=source();
  const names=openBundle(input[0].bytes);
  const details=openBundle(input[1].bytes);
  assert.equal(names.edition,1);
  assert.equal(details.edition,2);
  assert.equal(names.tour,tour);
  assert.equal(details.physical,input[1].bytes.length);
  assert.deepEqual(names.parts.map(row=>row.rows.kind),["stations","scenes"]);
  assert.deepEqual(names.parts[1].rows.values,scenes);
  assert.deepEqual(details.parts[0].rows.values,[lamps[0],lamps[1],lamps[2]]);
  assert.ok(details.parts.every(part=>part.origin.edition===2));
  assert.equal(details.parts.at(-1)?.origin.end,details.physical);
});

test("old format never silently expands compact sequences; both verify long and short forms",()=>{
  const old=oldLights(lamps.slice(0,2));
  assert.deepEqual(readOld(old),lamps.slice(0,2));
  const packed=compactLights([{base:lamps[0],count:2,stride:12}]);
  assert.equal(packed.length,12);
  assert.ok(packed.length<old.length);
  assert.deepEqual(readCompact(packed),lamps.slice(0,2));
  assert.throws(()=>readOld(old.subarray(0,-1)),/incomplete/);
  assert.throws(()=>readCompact(packed.subarray(0,-1)),/incomplete/);
  assert.throws(()=>assemble(tour,1,[{kind:"lights",id:1,rows:[{base:lamps[0],count:2,stride:12}]}]),/explicit changes/);
});

test("bounded expansion rejects an excessive duration, repetition count and decoded rows",()=>{
  assert.throws(()=>compactLights([{base:lamps[0],count:513,stride:1}]),/repetition count/);
  assert.throws(()=>compactLights([{base:lamps[0],count:2,stride:256}]),/repetition interval/);
  assert.throws(()=>compactLights([{base:{...lamps[0],start:3550},count:10,stride:12}]),/exceeds rehearsal block/);
  const repeated=Array.from({length:10},()=>({base:lamps[0],count:500,stride:1}));
  assert.throws(()=>compactLights(repeated),/expanded lighting sheet/);
  const good=compactLights([{base:lamps[0],count:2,stride:6}]);
  good.writeUInt16LE(600,10);
  assert.throws(()=>readCompact(good),/count/);
});

test("truncation retains independently verified earlier scenes and marks its origin",()=>{
  const {bytes}=source()[1];
  const old=openBundle(bytes);
  const cut=openBundle(bytes.subarray(0,-1));
  assert.deepEqual(cut.parts.map(x=>x.origin.part),[4,5,6,7,8]);
  assert.equal(cut.defects.length,1);
  assert.equal(cut.defects[0].id,9);
  assert.equal(cut.defects[0].offset,old.parts.at(-1)?.origin.offset);
  assert.equal(cut.defects[0].end,bytes.length);
  assert.deepEqual(cut.parts[2].rows.values,[lamps[3]]);
});

test("invalid directory withholds all parts, independently damaged body preserves others",()=>{
  const {bytes}=source()[1];
  const invalidHeader=Buffer.from(bytes);
  invalidHeader[16]^=1;
  const held=openBundle(invalidHeader);
  assert.equal(held.parts.length,0);
  assert.equal(held.tour,null);
  assert.match(held.defects[0].cause,/directory/);
  const alteredBody=Buffer.from(bytes);
  const at=openBundle(bytes).parts[1].origin.offset;
  alteredBody[at]^=1;
  const changed=openBundle(alteredBody);
  assert.deepEqual(changed.parts.map(x=>x.origin.part),[4,6,7,8,9]);
  assert.equal(changed.defects[0].offset,at);
  assert.match(changed.defects[0].cause,/checksum/);
});

test("unregistered bytes, noncontiguous directory entries and unsupported editions remain unverified",()=>{
  const {bytes}=source()[0];
  const trailer=Buffer.concat([bytes,Buffer.from([0xff])]);
  const unknown=openBundle(trailer);
  assert.deepEqual(unknown.parts,[]);
  assert.match(unknown.defects[0].cause,/unexpected bytes/);
  const offset=Buffer.from(bytes);
  offset.writeUInt32BE(offset.readUInt32BE(18)+1,18);
  offset.writeUInt32BE(createHash("sha256").update(offset.subarray(14,42)).digest().readUInt32BE(),10);
  const inconsistent=openBundle(offset);
  assert.equal(inconsistent.parts.length,0);
  assert.match(inconsistent.defects[0].cause,/directory bounds/);
  const edition=Buffer.from(bytes);
  edition[4]=3;
  assert.match(openBundle(edition).defects[0].cause,/identification/);
  assert.match(openBundle(Buffer.alloc(PACKAGE_BYTES+1)).defects[0].cause,/unsupported/);
});

test("typed record validation covers active intervals, invalid stage positions and duplicate names",()=>{
  assert.throws(()=>stations([inventory[0],inventory[0]]),/duplicated/);
  assert.throws(()=>stations([{...inventory[0],maximum:0}]),/power/);
  assert.throws(()=>schedule([scenes[0],{...scenes[1],start:120}]),/overlap/);
  assert.throws(()=>schedule([scenes[0],{...scenes[1],propSlots:-1}]),/slot count/);
  assert.throws(()=>checkChange({...lamps[0],level:101}),/intensity/);
  assert.throws(()=>checkProp({...props[0],release:props[0].load}),/released/);
  assert.throws(()=>readRows(Buffer.alloc(6),"scenes",1),/partial/);
});

test("verifying a range checks directory object identity as well as actual bytes",()=>{
  const {bytes}=source()[1];
  const record=openBundle(bytes).parts[0];
  const found=verifyRange(bytes,record.origin);
  assert.ok(found.valid);
  assert.equal(found.count,3);
  assert.equal(verifyRange(bytes,{...record.origin,kind:"props"}).valid,false);
  assert.equal(verifyRange(bytes,{...record.origin,fingerprint:"0".repeat(64)}).valid,false);
  assert.throws(()=>verifyRange(bytes,{...record.origin,end:bytes.length+1}),/beyond/);
  const tree=hierarchy(bytes);
  assert.equal(tree.scenes[0].hasSchedule,false);
  assert.deepEqual(tree.scenes[0].parts,[4,5]);
});

test("recode gives the same cue schedule in old hardware and preserves distinctions on change",()=>{
  const input=source()[1].bytes;
  const updated=recode(input,1);
  assert.ok(updated.converted);
  assert.equal(updated.next,1);
  assert.equal(openBundle(updated.output).parts.length,6);
  const compared=differences(input,updated.output);
  assert.ok(compared.comparable);
  assert.deepEqual(compared.changes,[]);
  const missing=differences(input,input.subarray(0,-1));
  assert.ok(missing.comparable);
  assert.deepEqual(missing.changes.map(row=>[row.part,row.before,row.after]),[[9,1,0]]);
  assert.equal(recode(input.subarray(0,-1),1).converted,false);
});

test("archive summary records new or clipped files without conflating their tour numbers",()=>{
  const input=source();
  const titled=examine([...input,{id:"SHORT",bytes:input[1].bytes.subarray(0,-2)},
    {id:"NEW",bytes:assemble(10,1,[{kind:"scenes",id:4,rows:scenes}])}],1);
  assert.deepEqual(titled.tours,[10,77]);
  assert.equal(titled.table.stations,3);
  assert.equal(titled.issues[0].file,"SHORT");
  assert.equal(titled.issues[0].part,9);
  assert.equal(titled.omitted,0);
});

test("disk reading proves exact physical ranges and detects a changed source",async()=>{
  const folder=await mkdtemp(join(tmpdir(),"rehearsal-files-"));
  try {
    const manifest=join(folder,"list.json");
    const pathsFound:{id:string;path:string}[]=[];
    for (const item of source()) {
      const path=join(folder,item.id);
      await writeFile(path,item.bytes);
      pathsFound.push({id:item.id,path});
    }
    await writeFile(manifest,JSON.stringify(pathsFound));
    const stored=await readVenue(manifest,tour);
    const item=stored.input.selected[0].origin;
    assert.ok(await stored.find(item));
    assert.equal(await stored.find({...item,fingerprint:"x".repeat(64)}),null);
    assert.equal(await stored.find({...item,file:"MISSING"}),null);
    await appendFile(pathsFound[1].path,Buffer.alloc(PACKAGE_BYTES));
    assert.equal(await stored.find(item),null);
    await assert.rejects(readVenue(manifest,tour),/allowed size/);
    assert.throws(()=>paths([pathsFound[0],pathsFound[0]]),/repeated/);
    assert.deepEqual(limits(normal),normal);
  } finally {
    await rm(folder,{recursive:true,force:true});
  }
});

test("archive examination preserves counts even when the damaged source must be withheld",()=>{
  const fixture=source();
  const invalid={id:"UNREADABLE",bytes:Buffer.alloc(4)};
  const clipped={id:"CLIPPED",bytes:fixture[1].bytes.subarray(0,-1)};
  const bundle=[...fixture,invalid,clipped];
  const limited=examine(bundle,1);
  const full=examine(bundle,20);
  assert.equal(limited.omitted,1);
  assert.equal(full.issues.length,2);
  assert.deepEqual(limited.table,full.table);
  assert.ok(full.issues.some(row=>row.file==="UNREADABLE" && row.part===null));
  assert.ok(full.issues.some(row=>row.file==="CLIPPED" && row.part===9));
  assert.throws(()=>examine([fixture[0],fixture[0]],10),/repeats a source/);
});
