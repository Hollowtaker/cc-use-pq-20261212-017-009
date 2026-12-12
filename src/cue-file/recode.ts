import { assemble,openBundle, type Edition } from "./bundle.js";

type Part=Parameters<typeof assemble>[2][number];
type Decoded=ReturnType<typeof openBundle>;
type Change=Extract<Decoded["parts"][number]["rows"],{kind:"lights"}>["values"][number];

function runs(values:Change[]) {
  const ordered=[...values].sort((a,b)=>a.scene-b.scene || a.station-b.station || a.start-b.start);
  const plan:Extract<Part,{kind:"lights"}>["rows"]=[];
  for (let i=0;i<ordered.length;) {
    const base=ordered[i], next=ordered[i+1];
    const gap=next ? next.start-base.start : 0;
    const possible=gap>0 && gap<=255;
    let count=1;
    while (possible && i+count<ordered.length && count<512) {
      const item=ordered[i+count];
      if (item.scene!==base.scene || item.station!==base.station || item.duration!==base.duration
          || item.level!==base.level || item.start!==base.start+count*gap) break;
      count++;
    }
    plan.push({base,count,stride:count===1 ? 1 : gap});
    i+=count;
  }
  return plan;
}

function representation(value:Decoded) {
  const parts=value.parts.map(row=>{
    const records=row.rows.values.map(item=>JSON.stringify(item)).sort();
    return [row.origin.part,row.rows.kind,records];
  });
  return JSON.stringify(parts);
}

export function recode(bytes:Buffer,edition:Edition) {
  const decoded=openBundle(bytes);
  if (!decoded.tour || decoded.defects.length) return {converted:false as const,issues:decoded.defects};
  const entries=decoded.parts.map(({origin,rows}):Part=>{
    const id=origin.part;
    if (rows.kind==="lights") {
      const mapped=edition===1 ? rows.values.map(base=>({base,count:1,stride:1})) : runs(rows.values);
      return {kind:rows.kind,id,rows:mapped};
    }
    if (rows.kind==="props") return {kind:rows.kind,id,rows:rows.values};
    if (rows.kind==="scenes") return {kind:rows.kind,id,rows:rows.values};
    return {kind:rows.kind,id,rows:rows.values};
  });
  const output=assemble(decoded.tour,edition,entries);
  const checked=openBundle(output);
  if (checked.defects.length || representation(decoded)!==representation(checked)) throw new Error("converted cue data differs");
  return {converted:true as const,output,old:decoded.edition,next:edition,tour:decoded.tour,
    before:bytes.length,after:output.length,parts:checked.parts.length};
}

export function differences(first:Buffer,second:Buffer) {
  const a=openBundle(first),b=openBundle(second);
  const matches=a.tour!==null && a.tour===b.tour;
  if (!matches) return {comparable:false as const,expected:a.tour,actual:b.tour};
  const older=new Map(a.parts.map(item=>[item.origin.part,item]));
  const newer=new Map(b.parts.map(item=>[item.origin.part,item]));
  const changes=[];
  for (const part of [...new Set([...older.keys(),...newer.keys()])].sort((x,y)=>x-y)) {
    const first=older.get(part), second=newer.get(part);
    const normalized=(item:typeof first)=>item?.rows.values.map(value=>JSON.stringify(value)).sort();
    if (first?.rows.kind===second?.rows.kind && JSON.stringify(normalized(first))===JSON.stringify(normalized(second))) continue;
    changes.push({part,before:first?.rows.values.length??0,after:second?.rows.values.length??0,
      former:first?.origin??null,current:second?.origin??null});
  }
  return {comparable:true as const,changes,earlier:a.defects,later:b.defects,bytesChanged:b.physical-a.physical};
}
