import { whole, MAX_SECONDS } from "../cue-file/cues.js";
import { plan, distinct, type Venue, type Source } from "./plan.js";

type Input=Parameters<typeof plan>[0];
type Plan=ReturnType<typeof plan>;

export function missing(input:Input,venue:Venue,maximum:number) {
  whole(maximum,1,200,"diagnostic limit");
  const disposition=plan(input,venue);
  const tasks=[];
  for (const part of disposition.damaged) {
    tasks.push({category:"binary part",reason:part.cause,part:part.id,file:part.file,range:[part.offset,part.end]});
  }
  for (const booking of disposition.problems) {
    tasks.push({category:"rehearsal",reason:booking.why,scene:booking.scene,objects:booking.objects,proof:booking.proof});
  }
  return {tour:input.tour,complete:disposition.scenes.filter(x=>x.status==="ready").length,
    withheld:disposition.scenes.filter(x=>x.status==="held").length,
    tasks:tasks.slice(0,maximum),remaining:Math.max(0,tasks.length-maximum)};
}

export function cueHistory(input:Input,index:number) {
  whole(index,1,65535,"scene");
  const window=[];
  const light=[];
  const props=[];
  for (const item of input.selected) {
    const rows=item.part.rows;
    if (rows.kind==="scenes") {
      window.push(...rows.values.filter(row=>row.index===index).map(row=>({row,evidence:item.origin})));
    } else if (rows.kind==="lights") {
      light.push(...rows.values.filter(row=>row.scene===index).map(row=>({row,evidence:item.origin})));
    } else if (rows.kind==="props") {
      props.push(...rows.values.filter(row=>row.scene===index).map(row=>({row,evidence:item.origin})));
    }
  }
  return {index,window,light,props};
}

function mark(planned:Plan) {
  return new Map(planned.scenes.map(item=>[item.scene.index,item]));
}

export function compareVenues(input:Input,first:Venue,next:Venue) {
  const base=plan(input,first);
  const current=plan(input,next);
  const previous=mark(base);
  const upcoming=mark(current);
  const admissible=[];
  const changed=[];
  for (const [index,later] of upcoming) {
    const past=previous.get(index);
    if (past?.status===later.status && later.status==="ready") admissible.push(index);
    if (past?.status!==later.status) {
      const why=current.problems.filter(row=>row.scene===index);
      changed.push({scene:index,before:past?.status??null,after:later.status,
        causes:[...new Set(why.map(item=>item.why))],proof:distinct([...(past?.proof??[]),...later.proof,...why.flatMap(x=>x.proof)])});
    }
  }
  return {tour:input.tour,sharedReady:admissible,changed,beforeHeld:base.scenes.filter(x=>x.status==="held").length,
    nextHeld:current.scenes.filter(x=>x.status==="held").length};
}

export function venueHours(input:Input,facility:Venue,first:number,last:number) {
  whole(first,0,MAX_SECONDS-1,"venue window begins");
  whole(last,first+1,MAX_SECONDS,"venue window ends");
  const all=plan(input,facility);
  const eligible=all.scenes.filter(row=>row.scene.start<last && row.scene.start+row.scene.seconds>first);
  const ready=eligible.filter(row=>row.status==="ready" && row.scene.start>=first && row.scene.start+row.scene.seconds<=last);
  const ids=new Set(ready.map(row=>row.scene.index));
  const outside=eligible.filter(row=>!ids.has(row.scene.index)).map(row=>({
    scene:row.scene.index,why:row.status==="held" ? "venue capabilities or source evidence still need confirmation" : "only part of scene is inside hours",
    proof:row.proof,
  }));
  const running=ready.reduce((sum,row)=>sum+row.scene.seconds,0);
  return {tour:input.tour,first,last,running,ready,outside};
}

export function demands(input:Input,scene:number) {
  const fact=cueHistory(input,scene);
  const fixtures=new Map<number,{uses:number;min:number;max:number;origins:Source[]}>();
  for (const row of fact.light) {
    const {station,level}=row.row;
    const state=fixtures.get(station)??{uses:0,min:level,max:level,origins:[]};
    state.uses++;
    state.min=Math.min(state.min,level);
    state.max=Math.max(state.max,level);
    state.origins.push(row.evidence);
    fixtures.set(station,state);
  }
  const reserves=new Map<number,{seconds:number;locations:Set<number>;origins:Source[]}>();
  for (const value of fact.props) {
    const {asset,load,release,area}=value.row;
    const state=reserves.get(asset)??{seconds:0,locations:new Set<number>(),origins:[]};
    state.seconds+=release-load;
    state.locations.add(area);
    state.origins.push(value.evidence);
    reserves.set(asset,state);
  }
  return {scene,fixtures:[...fixtures].sort(([a],[b])=>a-b).map(([station,row])=>({station,...row,origins:distinct(row.origins)})),
    props:[...reserves].sort(([a],[b])=>a-b).map(([asset,row])=>({asset,...row,locations:[...row.locations].sort((a,b)=>a-b),origins:distinct(row.origins)}))};
}
