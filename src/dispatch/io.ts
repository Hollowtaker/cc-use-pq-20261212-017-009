import { open, link, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { whole } from "../cue-file/cues.js";
import { limits } from "../cue-file/sources.js";
import type { Venue } from "../rig/plan.js";

type Request={venue:string;scenes:number[];facility:Venue};
const CAP=12*1024*1024;

function fields(value:unknown,expected:string[]) {
  if (!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).length!==expected.length
      || expected.some(label=>!Object.hasOwn(value,label))) throw new RangeError("invalid venue dispatch record");
  return value as {[key:string]:unknown};
}

export function requests(value:unknown) {
  if (!Array.isArray(value) || !value.length || value.length>20) throw new RangeError("venue request count outside limits");
  return value.map(raw=>{
    const row=fields(raw,["venue","scenes","facility"]);
    if (typeof row.venue!=="string" || !/^[A-Z][A-Z0-9_-]{0,32}$/.test(row.venue) || !Array.isArray(row.scenes)
        || row.scenes.length<1 || row.scenes.length>120) throw new RangeError("invalid venue scene list");
    const scenes=row.scenes.map(x=>whole(x,1,65535,"invalid scene ID"));
    if (new Set(scenes).size!==scenes.length) throw new RangeError("same scene requested twice");
    return {venue:row.venue,scenes,facility:limits(row.facility)} satisfies Request;
  });
}

export async function save(name:string,value:unknown) {
  const bytes=Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value)+"\n");
  if (bytes.length>CAP) throw new RangeError("output size outside file limit");
  const path=resolve(name);
  const candidate=resolve(dirname(path),".show-"+randomUUID());
  const handle=await open(candidate,"wx",0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await link(candidate,path);
  } finally {
    await unlink(candidate);
  }
  return bytes.length;
}
