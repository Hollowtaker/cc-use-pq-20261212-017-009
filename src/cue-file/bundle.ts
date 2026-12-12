import { createHash } from "node:crypto";
import { whole, checkProp, schedule, stations, type Prop, type Scene, type Station } from "./cues.js";
import { compactLights, oldLights, readCompact, readOld, type Run } from "./lights.js";

const SYNC=Buffer.from("CUEA");
const HEADER=14;
const LOCATION=14;
const MAX_PARTS=64;
export const PACKAGE_BYTES=3*1024*1024;
const PART_BYTES=65535;
const OBJECTS=4096;
export type Edition=1|2;
type Part =
  | {kind:"stations";id:number;rows:Station[]}
  | {kind:"scenes";id:number;rows:Scene[]}
  | {kind:"props";id:number;rows:Prop[]}
  | {kind:"lights";id:number;rows:Run[]};
const groups=["stations","scenes","props","lights"] as const;
type Kind=typeof groups[number];
export type Range={part:number;kind:Kind;edition:Edition;offset:number;end:number;fingerprint:string};
type Section={origin:Range;rows:ReturnType<typeof readRows>};
type Defect={id:number|null;offset:number;end:number;cause:string};

export function hash(bytes:Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
function checksum(bytes:Buffer) {
  return createHash("sha256").update(bytes).digest().readUInt32BE();
}

function rowSize(kind:Exclude<Kind,"lights">) { return {stations:7,scenes:12,props:10}[kind]; }

function body(part:Part,edition:Edition) {
  whole(part.rows.length,1,OBJECTS,"part row count outside supported range");
  if (part.kind==="lights") {
    if (edition===2) return compactLights(part.rows);
    const normalized=[];
    for (const run of part.rows) {
      if (run.count!==1) throw new RangeError("legacy light sheets require explicit changes");
      normalized.push(run.base);
    }
    return oldLights(normalized);
  }
  const size=rowSize(part.kind);
  const bytes=Buffer.alloc(size*part.rows.length);
  if (part.kind==="stations") {
    stations(part.rows);
    for (const [i,row] of part.rows.entries()) {
      const p=i*size;
      bytes.writeUInt16BE(row.id,p);
      bytes.writeUInt16BE(row.circuit,p+2);
      bytes.writeUInt16BE(row.maximum,p+4);
      bytes[p+6]=row.area;
    }
  }
  if (part.kind==="scenes") {
    schedule(part.rows);
    for (const [i,row] of part.rows.entries()) {
      const p=i*size;
      bytes.writeUInt16BE(row.index,p);
      bytes.writeUInt16BE(row.group,p+2);
      bytes.writeUInt16BE(row.start,p+4);
      bytes.writeUInt16BE(row.seconds,p+6);
      bytes.writeUInt16BE(row.lightingSlots,p+8);
      bytes.writeUInt16BE(row.propSlots,p+10);
    }
  }
  if (part.kind==="props") {
    for (const [i,value] of part.rows.entries()) {
      const row=checkProp(value), p=i*size;
      bytes.writeUInt16BE(row.asset,p);
      bytes.writeUInt16BE(row.scene,p+2);
      bytes.writeUInt16BE(row.load,p+4);
      bytes.writeUInt16BE(row.release,p+6);
      bytes.writeUInt16BE(row.area,p+8);
    }
  }
  return bytes;
}

export function readRows(source:Buffer,kind:Kind,edition:Edition) {
  if (!groups.includes(kind) || (edition!==1 && edition!==2)) throw new RangeError("unsupported source part classification");
  if (kind==="lights") return {kind,values:edition===1 ? readOld(source) : readCompact(source)};
  const size=rowSize(kind);
  if (!source.length || source.length%size || source.length/size>OBJECTS) throw new RangeError("part contains a partial record");
  const rows=Array.from({length:source.length/size},(_,i)=>i*size);
  if (kind==="stations") {
    const values=rows.map(p=>({id:source.readUInt16BE(p),circuit:source.readUInt16BE(p+2),maximum:source.readUInt16BE(p+4),area:source[p+6]}));
    stations(values);
    return {kind,values};
  }
  if (kind==="scenes") {
    const values=rows.map(p=>({index:source.readUInt16BE(p),group:source.readUInt16BE(p+2),start:source.readUInt16BE(p+4),seconds:source.readUInt16BE(p+6),
      lightingSlots:source.readUInt16BE(p+8),propSlots:source.readUInt16BE(p+10)}));
    schedule(values);
    return {kind,values};
  }
  const values=rows.map(p=>checkProp({asset:source.readUInt16BE(p),scene:source.readUInt16BE(p+2),load:source.readUInt16BE(p+4),
    release:source.readUInt16BE(p+6),area:source.readUInt16BE(p+8)}));
  return {kind,values};
}

export function assemble(tour:number,edition:Edition,entries:Part[]) {
  whole(tour,1,65535,"tour number missing");
  whole(edition,1,2,"unknown sheet edition");
  whole(entries.length,1,MAX_PARTS,"invalid directory length");
  const header=Buffer.alloc(HEADER+entries.length*LOCATION);
  SYNC.copy(header);
  header[4]=edition;
  header[5]=entries.length;
  header.writeUInt16BE(tour,6);
  header.writeUInt16BE(header.length,8);
  const list=[...entries].sort((a,b)=>a.id-b.id);
  const buffers=[header];
  let begin=header.length;
  let previous=0;
  for (const [i,part] of list.entries()) {
    const kind=groups.indexOf(part.kind);
    if (kind<0) throw new RangeError("unsupported sheet segment");
    const id=whole(part.id,previous+1,65535,"repeated part identity");
    const data=body(part,edition);
    whole(data.length,1,PART_BYTES,"part exceeds material budget");
    const p=HEADER+i*LOCATION;
    header.writeUInt16BE(id,p);
    header[p+2]=kind;
    header.writeUInt32BE(begin,p+4);
    header.writeUInt16BE(data.length,p+8);
    header.writeUInt32BE(checksum(data),p+10);
    begin+=data.length;
    if (begin>PACKAGE_BYTES) throw new RangeError("tour sheet exceeds total byte allowance");
    buffers.push(data);
    previous=id;
  }
  header.writeUInt32BE(checksum(header.subarray(HEADER)),10);
  return Buffer.concat(buffers,begin);
}

export function openBundle(bytes:Buffer) {
  const parts:Section[]=[];
  const defects:Defect[]=[];
  let edition:Edition|null=null, tour:number|null=null;
  const report=()=>({edition,tour,parts,defects,physical:bytes.length});
  const dispute=(cause:string,offset=0,end=Math.min(HEADER,bytes.length),id:number|null=null)=>{
    defects.push({id,offset,end,cause});
    return report();
  };
  if (bytes.length<HEADER || bytes.length>PACKAGE_BYTES || !SYNC.equals(bytes.subarray(0,4))) return dispute("unsupported cue sheet");
  const variant=bytes[4], count=bytes[5], declared=bytes.readUInt16BE(6), end=HEADER+count*LOCATION;
  if ((variant!==1 && variant!==2) || !declared || !count || count>MAX_PARTS) return dispute("invalid cue sheet identification");
  if (end>bytes.length || end!==bytes.readUInt16BE(8) || checksum(bytes.subarray(HEADER,end))!==bytes.readUInt32BE(10)) {
    return dispute("cue sheet directory cannot be independently verified");
  }
  edition=variant;
  tour=declared;
  let next=end, previous=0;
  const known=[];
  for (let p=HEADER;p<end;p+=LOCATION) {
    const id=bytes.readUInt16BE(p), type=groups[bytes[p+2]], from=bytes.readUInt32BE(p+4), size=bytes.readUInt16BE(p+8);
    if (id<=previous || !type || bytes[p+3] || from!==next || !size || from+size>PACKAGE_BYTES) {
      return dispute("entry disagrees with its directory bounds",p,p+LOCATION,id);
    }
    known.push({id,type,from,to:from+size,crc:bytes.readUInt32BE(p+10)});
    next=from+size;
    previous=id;
  }
  if (bytes.length>next) return dispute("unexpected bytes after cue sheet parts",next,bytes.length);
  for (const {id,type,from,to,crc} of known) {
    if (to>bytes.length) {
      defects.push({id,offset:from,end:to,cause:"cue sheet part ended before its declared boundary"});
      continue;
    }
    const material=bytes.subarray(from,to);
    if (checksum(material)!==crc) {
      defects.push({id,offset:from,end:to,cause:"cue sheet part did not pass checksum"});
      continue;
    }
    try {
      parts.push({origin:{part:id,kind:type,edition,offset:from,end:to,fingerprint:hash(material)},rows:readRows(material,type,edition)});
    } catch (issue) {
      if (!(issue instanceof RangeError)) throw issue;
      defects.push({id,offset:from,end:to,cause:issue.message});
    }
  }
  return report();
}
