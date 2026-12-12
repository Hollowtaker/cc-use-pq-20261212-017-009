import { open } from "node:fs/promises";
import { hash, PACKAGE_BYTES } from "./bundle.js";
import { material, type Source, type Venue } from "../rig/plan.js";

const FILES=24;
const MAX_BUNDLE_SET=18*1024*1024;
type Item={id:string;path:string};

function object(input:unknown,keys:string[]) {
  if (!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).length!==keys.length
      || keys.some(key=>!Object.hasOwn(input,key))) throw new RangeError("unsupported rehearsal input fields");
  return input as {[key:string]:unknown};
}

function label(value:unknown) {
  if (typeof value!=="string" || !/^[A-Z][A-Z0-9_-]{0,32}$/.test(value)) throw new RangeError("source has invalid identity");
  return value;
}

export async function file(name:string,maximum:number,range?:{offset:number;end:number}) {
  const input=await open(name,"r");
  try {
    const before=await input.stat();
    if (!before.isFile() || before.size>maximum) throw new RangeError("cue input exceeds allowed size");
    const {offset,end}=range??{offset:0,end:before.size};
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(end) || offset<0 || end<offset || end>before.size) {
      throw new RangeError("requested original section no longer available");
    }
    const bytes=Buffer.alloc(end-offset);
    let total=0;
    while (total<bytes.length) {
      const part=await input.read(bytes,total,bytes.length-total,offset+total);
      if (!part.bytesRead) throw new Error("source was truncated during review");
      total+=part.bytesRead;
    }
    const after=await input.stat();
    if (after.mtimeMs!==before.mtimeMs || after.ctimeMs!==before.ctimeMs || after.size!==before.size) {
      throw new Error("source changed during review");
    }
    return bytes;
  } finally {
    await input.close();
  }
}

export async function json(name:string,maximum:number) {
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await file(name,maximum))) as unknown;
}

export function limits(raw:unknown):Venue {
  const input=object(raw,["areas","circuits","turnaround"]);
  if (!Array.isArray(input.areas) || !Array.isArray(input.circuits) || typeof input.turnaround!=="number") {
    throw new RangeError("venue capability rows required");
  }
  const circuits=input.circuits.map(row=>{
    const {id,watts}=object(row,["id","watts"]);
    if (typeof id!=="number" || typeof watts!=="number") throw new RangeError("invalid circuit limit");
    return {id,watts};
  });
  return {areas:input.areas,circuits,turnaround:input.turnaround};
}

export function inventory(raw:unknown):Item[] {
  if (!Array.isArray(raw) || !raw.length || raw.length>FILES) throw new RangeError("source inventory outside file count");
  const planned=raw.map(value=>{
    const item=object(value,["id","path"]);
    if (typeof item.path!=="string" || item.path.length===0 || item.path.includes("\0")) throw new RangeError("cue sheet path required");
    return {id:label(item.id),path:item.path};
  }).sort((a,b)=>a.id.localeCompare(b.id,"en"));
  if (new Set(planned.map(x=>x.id)).size!==planned.length) throw new RangeError("source identity is repeated");
  return planned;
}

export async function readVenue(sourcePath:string,tour:number) {
  const set=inventory(await json(sourcePath,65536));
  const store=new Map<string,string>();
  const sources=[];
  let budget=MAX_BUNDLE_SET;
  for (const item of set) {
    const bytes=await file(item.path,Math.min(budget,PACKAGE_BYTES));
    budget-=bytes.length;
    sources.push({id:item.id,bytes});
    store.set(item.id,item.path);
  }
  return {input:material(sources,tour),find:async (position:Source)=>{
    const cur=store.get(position.file);
    if (!cur) return null;
    try {
      const original=await file(cur,PACKAGE_BYTES,position);
      return hash(original)===position.fingerprint ? original : null;
    } catch(error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }};
}
