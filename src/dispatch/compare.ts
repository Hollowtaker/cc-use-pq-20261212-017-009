import type { plan, Venue, Source } from "../rig/plan.js";
import { distinct } from "../rig/plan.js";
import { ready,confirm } from "./rehearsal.js";
import { whole } from "../cue-file/cues.js";

type Request={venue:string;scenes:number[];facility:Venue};
type Reader=(row:Source)=>Promise<Buffer|null>;
const FILE_LIMIT=3*1024*1024;
type Input=Parameters<typeof plan>[0];

export async function distribute(input:Input,requests:Request[],limit:number,locate:Reader) {
  whole(requests.length,1,20,"venue delivery count");
  whole(limit,1,FILE_LIMIT,"total venue delivery capacity");
  const delivered=[];
  const held=[];
  const venues=new Set<string>();
  let physical=0;
  for (const request of requests) {
    if (venues.has(request.venue)) throw new RangeError("venue appears more than once");
    venues.add(request.venue);
    const sheet=await ready(input,request,Math.max(1,limit-physical),locate);
    if (!sheet.ready) {
      held.push({venue:sheet.venue,problems:sheet.held});
      continue;
    }
    if (physical+sheet.sheet.bytes>limit) {
      held.push({venue:request.venue,problems:request.scenes.map(scene=>({scene,reason:"remaining bytes cannot cover a complete venue sheet"}))});
      continue;
    }
    const checked=confirm(sheet.sheet);
    physical+=checked.physicalBytes;
    delivered.push({venue:checked.venue,verified:checked.verified,bytes:checked.physicalBytes,sheet:sheet.sheet});
  }
  return {tour:input.tour,limit,physical,delivered,held};
}

export function proofOverlap(first:Parameters<typeof confirm>[0],second:Parameters<typeof confirm>[0]) {
  const a=confirm(first),b=confirm(second);
  const rows=distinct([...first.payload.map(x=>x.position),...second.payload.map(x=>x.position)]);
  const charged=a.physicalBytes+b.physicalBytes;
  const material=rows.reduce((total,row)=>total+row.end-row.offset,0);
  const key=(row:Source)=>[row.file,row.part,row.offset,row.end,row.fingerprint].join(":");
  const prior=new Set(first.payload.map(x=>key(x.position)));
  const copied=second.payload.filter(x=>prior.has(key(x.position))).map(x=>x.position);
  return {venues:[a.venue,b.venue],individual:charged,combined:material,repeatedBytes:charged-material,copied};
}

export async function checkArchives(raw:Parameters<typeof confirm>[0],locate:Reader) {
  const receipt=confirm(raw);
  const missing=[];
  for (const {position,encoded} of raw.payload) {
    const actual=await locate(position);
    if (!actual || actual.toString("base64")!==encoded) missing.push(position);
  }
  return {...receipt,archiveAvailable:missing.length===0,missing};
}
