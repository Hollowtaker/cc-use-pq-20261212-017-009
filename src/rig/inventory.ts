import { distinct, plan, type Source, type Venue } from "./plan.js";
import { whole } from "../cue-file/cues.js";

type Input=Parameters<typeof plan>[0];

export function partIndex(data:Input) {
  const items=new Map<number,{kind:string;rows:number;proof:Source[]}[]>();
  for (const {part,origin} of data.selected) {
    const matched=items.get(origin.part)??[];
    matched.push({kind:part.rows.kind,rows:part.rows.values.length,proof:[origin]});
    items.set(origin.part,matched);
  }
  return {tour:data.tour,parts:[...items].sort(([a],[b])=>a-b).map(([id,variants])=>({id,variants})),
    copies:data.record.map(item=>({file:item.file,tour:item.scan.tour,edition:item.scan.edition,defects:item.scan.defects,bytes:item.scan.physical})),
    total:data.bytes};
}

export function workday(input:Input, venue:Venue, group:number) {
  whole(group,1,500,"performing group");
  const all=plan(input,venue);
  const row=all.scenes.filter(item=>item.scene.group===group);
  const owned=new Set(row.map(x=>x.scene.index));
  const bad=all.problems.filter(item=>item.scene!==null && owned.has(item.scene));
  return {tour:input.tour,group,
    usable:row.filter(item=>item.status==="ready").map(item=>item.scene.index),
    held:row.filter(item=>item.status==="held").map(item=>item.scene.index),
    bounds:row.map(item=>({start:item.scene.start,end:item.scene.start+item.scene.seconds,scene:item.scene.index})),
    origins:distinct([...row.flatMap(item=>item.proof),...bad.flatMap(item=>item.proof)]),problems:bad};
}

export function removable(input:Input, venue:Venue, source:string) {
  const found=input.record.some(item=>item.file===source);
  if (!found) return {known:false as const,source};
  const next=plan({...input,selected:input.selected.filter(item=>item.origin.file!==source),
    record:input.record.filter(item=>item.file!==source)},venue);
  const before=plan(input,venue);
  const refs=new Map(next.scenes.map(item=>[item.scene.index,item]));
  const impacted=before.scenes.flatMap(item=>{
    const updated=refs.get(item.scene.index);
    if (updated?.status===item.status && updated?.lights===item.lights && updated?.props===item.props) return [];
    return [{scene:item.scene.index,prior:item.status,now:updated?.status??"missing",priorLights:item.lights,nowLights:updated?.lights??null,
      priorProps:item.props,nowProps:updated?.props??null,proof:distinct([...item.proof,...(updated?.proof??[])])}];
  });
  return {known:true as const,source,impacted};
}

export function stagingBudget(input:Input, venue:Venue, limit:number) {
  whole(limit,1,3*1024*1024,"staging proof cost");
  const state=plan(input,venue);
  const chosen=[];
  const rejected=[];
  let accepted:Source[]=[];
  let charged=0;
  for (const item of state.scenes) {
    if (item.status==="held") {
      rejected.push({scene:item.scene.index,reason:"scene requires review"});
      continue;
    }
    const combined=distinct([...accepted,...item.proof]);
    const count=combined.reduce((sum,row)=>sum+row.end-row.offset,0);
    if (count>limit) {
      rejected.push({scene:item.scene.index,reason:"complete scene evidence would use too much capacity"});
      continue;
    }
    chosen.push({scene:item.scene.index,additional:count-charged});
    charged=count;
    accepted=combined;
  }
  return {tour:input.tour,limit,charged,chosen,rejected,proof:accepted};
}
