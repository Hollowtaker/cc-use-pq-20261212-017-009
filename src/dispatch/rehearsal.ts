import type { Venue } from "../rig/plan.js";
import { plan, distinct, type Source } from "../rig/plan.js";
import { hash, readRows } from "../cue-file/bundle.js";
import { whole } from "../cue-file/cues.js";

type Plan=ReturnType<typeof plan>;
type Reader=(row:Source)=>Promise<Buffer|null>;
type Check={scene:number;start:number;finish:number;lighting:number;props:number};
type Request={venue:string;scenes:number[];facility:Venue};
const MAX_PACKAGE=3*1024*1024;
const MAX_SCENES=120;
const MAX_ORIGINALS=3500;

function identifier(text:string) {
  if (!/^[A-Z][A-Z0-9_-]{0,32}$/.test(text)) throw new RangeError("venue must have a stable identity");
  return text;
}

function amount(list:Source[]) {
  return list.reduce((sum,row)=>sum+row.end-row.offset,0);
}

function names(items:number[]) {
  whole(items.length,1,MAX_SCENES,"requested scene count outside limits");
  const chosen=items.map(item=>whole(item,1,65535,"invalid scene number")).sort((a,b)=>a-b);
  if (new Set(chosen).size!==chosen.length) throw new RangeError("scene requested twice");
  return chosen;
}

function rows(input:Plan, selected:number[]) {
  const known=new Map(input.scenes.map(item=>[item.scene.index,item]));
  const observed:Check[]=[];
  const held=[];
  const proof:Source[]=[];
  for (const scene of selected) {
    const row=known.get(scene);
    if (!row || row.status==="held") {
      held.push({scene,reason:row ? "scene still needs a qualified rehearsal plan" : "scene absent from touring material"});
      continue;
    }
    observed.push({scene,start:row.scene.start,finish:row.scene.start+row.scene.seconds,lighting:row.lights,props:row.props});
    proof.push(...row.proof);
  }
  return {observed,held,proof:distinct(proof)};
}

export async function ready(input:Parameters<typeof plan>[0], request:Request, maximum:number, locate:Reader) {
  whole(maximum,1,MAX_PACKAGE,"venue proof allowance");
  const proposed=identifier(request.venue);
  const selected=names(request.scenes);
  const checked=rows(plan(input,request.facility),selected);
  if (checked.held.length) return {ready:false as const,venue:proposed,held:checked.held};
  if (checked.proof.length>MAX_ORIGINALS || amount(checked.proof)>maximum) {
    return {ready:false as const,venue:proposed,held:selected.map(scene=>({scene,reason:"complete rehearsal proof exceeds venue allowance"}))};
  }
  const payload=[];
  for (const row of checked.proof) {
    const bytes=await locate(row);
    if (!bytes || bytes.length!==row.end-row.offset || hash(bytes)!==row.fingerprint) {
      return {ready:false as const,venue:proposed,held:selected.map(scene=>({scene,reason:"a verified source part could not be read"}))};
    }
    payload.push({position:row,encoded:bytes.toString("base64")});
  }
  const output={version:"SHEET-1",tour:input.tour,venue:proposed,capabilities:request.facility,show:checked.observed,payload,bytes:amount(checked.proof)};
  return {ready:true as const,sheet:{...output,stamp:hash(Buffer.from(JSON.stringify(output)))}};
}

type Sheet=Extract<Awaited<ReturnType<typeof ready>>,{ready:true}>["sheet"];

export function confirm(sheet:Sheet) {
  const {version,tour,venue,capabilities,show,payload,bytes,stamp}=sheet;
  if (version!=="SHEET-1") throw new RangeError("unknown rehearsal receipt version");
  identifier(venue);
  whole(tour,1,65535,"tour identity missing");
  const expected=names(show.map(row=>row.scene));
  const shown=show.map(row=>{
    whole(row.start,0,43200,"scene start outside schedule");
    whole(row.finish,row.start+1,43200,"scene end outside schedule");
    whole(row.lighting,0,4096,"lighting range outside sheet");
    whole(row.props,0,4096,"prop count outside sheet");
    return row.scene;
  });
  if (JSON.stringify(shown)!==JSON.stringify(expected)) throw new RangeError("noncanonical scene sequence");
  whole(bytes,1,MAX_PACKAGE,"rehearsal sheet exceeds proof allowance");
  whole(payload.length,1,MAX_ORIGINALS,"source part count outside allowance");
  const positions=payload.map(x=>x.position);
  if (JSON.stringify(positions)!==JSON.stringify(distinct(positions)) || amount(positions)!==bytes) {
    throw new RangeError("rehearsal part inventory differs");
  }
  if (hash(Buffer.from(JSON.stringify({version,tour,venue,capabilities,show,payload,bytes})))!==stamp) {
    throw new RangeError("rehearsal sheet fingerprint differs");
  }
  const selected: Parameters<typeof plan>[0]["selected"]=[];
  for (const {position,encoded} of payload) {
    const {offset,end,part,tour:originTour,file}=position;
    identifier(file);
    whole(part,1,65535,"source part identity missing");
    whole(offset,0,MAX_PACKAGE-1,"source part start");
    whole(end,offset+1,MAX_PACKAGE,"source part end");
    if (position.edition!==1 && position.edition!==2) throw new RangeError("source part edition is not supported");
    if (tour!==originTour || encoded.length!==Math.ceil((end-offset)/3)*4) {
      throw new RangeError("source part does not belong to the recorded rehearsal");
    }
    const data=Buffer.from(encoded,"base64");
    if (data.length!==end-offset || data.toString("base64")!==encoded || hash(data)!==position.fingerprint) {
      throw new RangeError("source part differs from rehearsal claim");
    }
    const decodedPart={origin:position,rows:readRows(data,position.kind,position.edition)};
    selected.push({part:decodedPart,origin:position});
  }
  const replayed=rows(plan({selected,record:[],bytes,tour},capabilities),expected);
  if (replayed.held.length || JSON.stringify(replayed.observed)!==JSON.stringify(show)) {
    throw new RangeError("scene could not be reproduced independently from verified materials");
  }
  return {venue,tour,verified:shown,physicalBytes:bytes};
}
