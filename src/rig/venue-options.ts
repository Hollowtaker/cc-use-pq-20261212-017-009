import { whole } from "../cue-file/cues.js";
import { plan,distinct,type Venue,type Source } from "./plan.js";

type Input=Parameters<typeof plan>[0];
type Option={name:string;capabilities:Venue};

function label(text:string) {
  if (typeof text!=="string" || !/^[A-Z][A-Z0-9_-]{0,32}$/.test(text)) throw new RangeError("venue needs an independent identifier");
  return text;
}

export function selection(input:Input, choices:Option[], scenes:number[]) {
  whole(choices.length,1,15,"venue alternative count");
  whole(scenes.length,1,120,"scene selection size");
  const selected=scenes.map(index=>whole(index,1,65535,"scene identification"));
  const known=new Set<string>();
  if (new Set(selected).size!==selected.length) throw new RangeError("same scene offered twice");
  const candidates=choices.map(choice=>{
    const venue=label(choice.name);
    if (known.has(venue)) throw new RangeError("venue alternative repeated");
    known.add(venue);
    const tested=plan(input,choice.capabilities);
    return {venue,tested,scenes:new Map(tested.scenes.map(row=>[row.scene.index,row]))};
  });
  const disposition=[];
  for (const scene of selected) {
    const eligible=[];
    const withheld=[];
    for (const edition of candidates) {
      const row=edition.scenes.get(scene);
      if (!row) {
        withheld.push({venue:edition.venue,reasons:["scene registration missing"],proof:[]});
        continue;
      }
      if (row.status==="ready") {
        const bytes=row.proof.reduce((sum,item)=>sum+item.end-item.offset,0);
        eligible.push({venue:edition.venue,start:row.scene.start,end:row.scene.start+row.scene.seconds,bytes,proof:row.proof});
        continue;
      }
      const all=edition.tested.problems.filter(x=>x.scene===scene);
      withheld.push({venue:edition.venue,reasons:[...new Set(all.map(x=>x.why))],proof:distinct([...row.proof,...all.flatMap(item=>item.proof)])});
    }
    disposition.push({scene,eligible:eligible.sort((a,b)=>a.bytes-b.bytes || a.venue.localeCompare(b.venue,"en")),withheld});
  }
  return {tour:input.tour,chosen:disposition,unplaced:disposition.filter(row=>!row.eligible.length).map(row=>row.scene)};
}

export function activeCut(input:Input, choice:Venue, start:number,end:number, maximum:number) {
  whole(start,0,43199,"review lower bound");
  whole(end,start+1,43200,"review upper bound");
  whole(maximum,1,300,"affected details outside allowance");
  const state=plan(input,choice);
  const selected=state.scenes.filter(row=>row.scene.start<end && start<row.scene.start+row.scene.seconds);
  const mine=new Set(selected.map(row=>row.scene.index));
  const problems=state.problems.filter(row=>row.scene!==null && mine.has(row.scene));
  const counts=new Map<string,number>();
  for (const row of problems) counts.set(row.why,(counts.get(row.why)??0)+1);
  return {tour:input.tour,start,end,identified:selected.length,ready:selected.filter(x=>x.status==="ready").length,
    totalIssues:problems.length,counts:Object.fromEntries(counts),findings:problems.slice(0,maximum)};
}

export function effectOfCircuit(input:Input, baseline:Venue, circuit:number, watts:number) {
  whole(circuit,1,100,"circuit number");
  whole(watts,1,50000,"measured circuit watts");
  if (!baseline.circuits.some(x=>x.id===circuit)) return {known:false as const,reason:"circuit is absent from venue inventory"};
  const change={...baseline,circuits:baseline.circuits.map(row=>row.id===circuit ? {...row,watts} : row)};
  const first=plan(input,baseline), second=plan(input,change);
  const proof=new Map<number,Source[]>(second.problems.filter(row=>row.scene!==null && row.objects.includes(circuit))
    .map(row=>[row.scene!,row.proof]));
  const next=new Map(second.scenes.map(row=>[row.scene.index,row]));
  const affected=first.scenes.flatMap(row=>{
    const now=next.get(row.scene.index);
    if (!now || now.status===row.status) return [];
    return [{scene:row.scene.index,prior:row.status,updated:now.status,proof:distinct([...row.proof,...(proof.get(row.scene.index)??[])])}];
  });
  return {known:true as const,tour:input.tour,circuit,watts,affected};
}

export function auditAlternatives(input:Input, baseline:Venue, alternatives:Option[], from:number,to:number) {
  whole(from,0,43199,"observation starts");
  whole(to,from+1,43200,"observation ends");
  whole(alternatives.length,1,15,"venue candidate count");
  const origin=plan(input,baseline);
  const scenes=origin.scenes.filter(row=>row.scene.start>=from && row.scene.start+row.scene.seconds<=to).map(row=>row.scene.index);
  if (!scenes.length) return {tour:input.tour,from,to,compared:false as const,reason:"nothing complete inside observation window"};
  const options=selection(input,alternatives,scenes);
  const before=new Set(origin.scenes.filter(row=>row.status==="ready").map(row=>row.scene.index));
  const changes=options.chosen.flatMap(row=>{
    const candidates=row.eligible.map(option=>option.venue);
    if (!candidates.length && !before.has(row.scene)) return [];
    return [{scene:row.scene,previouslyReady:before.has(row.scene),nowReady:candidates,
      evidence:distinct(row.eligible.flatMap(item=>item.proof))}];
  });
  const restored=changes.filter(item=>!item.previouslyReady && item.nowReady.length>0).map(item=>item.scene);
  const lost=changes.filter(item=>item.previouslyReady && !item.nowReady.length).map(item=>item.scene);
  return {tour:input.tour,from,to,compared:true as const,alternatives:options,restored,lost,changes};
}
