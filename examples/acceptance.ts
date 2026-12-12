import assert from "node:assert/strict";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/main.js";
import { normal,source } from "./tour.js";

const folder=await mkdtemp(join(tmpdir(),"performer-desk-"));
try {
  const saved=source();
  const sources=[];
  for (const item of saved) {
    const path=join(folder,item.id);
    await writeFile(path,item.bytes);
    sources.push({path,id:item.id});
  }
  const manifest=join(folder,"manifest.json"), venue=join(folder,"venue.json");
  const request=join(folder,"request.json"), receipt=join(folder,"receipt.json");
  await writeFile(manifest,JSON.stringify(sources));
  await writeFile(venue,JSON.stringify(normal));
  await writeFile(request,JSON.stringify([{venue:"NORTH",scenes:[13],facility:normal}]));
  const before=await run(["plan",manifest,"77",venue]);
  assert.ok(before && "damaged" in before && before.scenes.every(row=>row.status==="ready"));
  const exported=await run(["export",manifest,"77",request,"2000",receipt]);
  assert.ok(exported && "sheet" in exported && exported.ready);
  await writeFile(sources[1].path,saved[1].bytes.subarray(0,-3));
  const after=await run(["plan",manifest,"77",venue]);
  assert.ok(after && "damaged" in after && after.damaged.length===1);
  assert.deepEqual(after.scenes.map(row=>row.status),["ready","ready","held"]);
  const archives=await run(["archive",manifest,"77",receipt]);
  assert.ok(archives && "archiveAvailable" in archives && !archives.archiveAvailable);
  const portable=await run(["receive",receipt]);
  assert.ok(portable && "verified" in portable && portable.verified[0]===13);
  console.log(JSON.stringify({closedParts:after.damaged.map(row=>row.id),ready:after.scenes.filter(row=>row.status==="ready").map(row=>row.scene.index),
    offlineVerified:portable.verified,originalAvailable:archives.archiveAvailable}));
} finally {
  await rm(folder,{recursive:true,force:true});
}
