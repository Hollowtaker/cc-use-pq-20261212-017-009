import { openBundle,hash,readRows,type Range } from "./bundle.js";
import { whole } from "./cues.js";

type Package={id:string;bytes:Buffer};

export function examine(original:Package[], maximum:number) {
  whole(original.length,1,24,"too many archive files");
  whole(maximum,1,300,"issue count");
  const list=[...original].sort((a,b)=>a.id.localeCompare(b.id,"en"));
  const identities=new Set(list.map(row=>row.id));
  if (identities.size!==list.length) throw new RangeError("archive inspection repeats a source identity");
  const works=[];
  let recorded=0;
  const tours=new Set<number>();
  const kinds=new Map<string,number>();
  for (const item of list) {
    const parsed=openBundle(item.bytes);
    recorded+=parsed.physical;
    if (parsed.tour!==null) tours.add(parsed.tour);
    for (const part of parsed.parts) {
      kinds.set(part.rows.kind,(kinds.get(part.rows.kind)??0)+part.rows.values.length);
    }
    for (const problem of parsed.defects) {
      works.push({file:item.id,part:problem.id,reason:problem.cause,interval:{start:problem.offset,end:problem.end}});
    }
  }
  return {files:list.length,recorded,tours:[...tours].sort((a,b)=>a-b),table:Object.fromEntries(kinds),
    issues:works.slice(0,maximum),omitted:Math.max(0,works.length-maximum)};
}

export function verifyRange(data:Buffer,position:Range) {
  const {offset,end,edition,kind,part,fingerprint}=position;
  whole(part,1,65535,"part number");
  if (edition!==1 && edition!==2) throw new RangeError("unknown archive edition");
  whole(offset,0,data.length-1,"part starts beyond cue sheet");
  whole(end,offset+1,data.length,"part ends beyond cue sheet");
  const found=openBundle(data).parts.find(row=>row.origin.part===part);
  if (!found || found.origin.kind!==kind || found.origin.offset!==offset || found.origin.end!==end || found.origin.edition!==edition) {
    return {valid:false as const,reason:"claim differs from the verified directory"};
  }
  const emitted=data.subarray(offset,end);
  if (hash(emitted)!==fingerprint) return {valid:false as const,reason:"physical part digest differs"};
  const decoded=readRows(emitted,kind,edition);
  return {valid:true as const,count:decoded.values.length,proof:found.origin};
}

export function hierarchy(data:Buffer) {
  const parsed=openBundle(data);
  const numbers=new Map<number,{props:number;lights:number;hasSchedule:boolean;from:number;to:number;parts:Set<number>}>();
  for (const part of parsed.parts) {
    const meta=part.origin;
    if (part.rows.kind==="stations") continue;
    const options=part.rows;
    for (const row of options.values) {
      const scene="index" in row ? row.index : row.scene;
      const range=numbers.get(scene)??{props:0,lights:0,hasSchedule:false,from:meta.offset,to:meta.end,parts:new Set<number>()};
      range.parts.add(meta.part);
      range.from=Math.min(range.from,meta.offset);
      range.to=Math.max(range.to,meta.end);
      if (options.kind==="scenes") range.hasSchedule=true;
      if (options.kind==="props") range.props++;
      if (options.kind==="lights") range.lights++;
      numbers.set(scene,range);
    }
  }
  return {tour:parsed.tour,edition:parsed.edition,scenes:[...numbers].sort(([a],[b])=>a-b)
    .map(([index,listing])=>({index,...listing,parts:[...listing.parts].sort((a,b)=>a-b)}))};
}
