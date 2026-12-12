import type { Change, Prop, Scene, Station } from "../cue-file/cues.js";
import { whole } from "../cue-file/cues.js";
import { openBundle, type Range } from "../cue-file/bundle.js";

export type Source=Range & { file:string; tour:number };
type Part=ReturnType<typeof openBundle>["parts"][number];
type Seen<T>={value:T;origin:Source};
type Circuit={id:number; watts:number};
export type Venue={areas:number[];circuits:Circuit[];turnaround:number};
type Problem={scene:number|null;why:string;objects:number[];proof:Source[]};

function name(value:string) {
  if (!/^[A-Z][A-Z0-9_-]{0,32}$/.test(value)) throw new RangeError("invalid cue source name");
  return value;
}
export function material(files:{id:string;bytes:Buffer}[], tour:number) {
  whole(tour,1,65535,"invalid touring project number");
  whole(files.length,1,24,"invalid cue source count");
  const arranged=[...files].map(row=>({...row,id:name(row.id)})).sort((a,b)=>a.id.localeCompare(b.id,"en"));
  if (new Set(arranged.map(row=>row.id)).size!==arranged.length) throw new RangeError("same cue source name repeated");
  const record:{ file:string; scan:ReturnType<typeof openBundle> }[]=[];
  const selected:{part:Part;origin:Source}[]=[];
  let bytes=0, clauses=0;
  for (const file of arranged) {
    const scan=openBundle(file.bytes);
    bytes+=scan.physical;
    if (bytes>18*1024*1024) throw new RangeError("touring material outside total allowance");
    record.push({file:file.id,scan});
    if (scan.tour!==tour) continue;
    for (const part of scan.parts) {
      clauses+=part.rows.values.length;
      if (clauses>60000) throw new RangeError("decoded touring plan outside row allowance");
      selected.push({part,origin:{...part.origin,file:file.id,tour}});
    }
  }
  return {selected,record,bytes,tour};
}

export function distinct(rows:Source[]) {
  const grouped=new Map<string,Source>();
  for (const row of rows) grouped.set([row.file,row.tour,row.part,row.offset,row.end,row.fingerprint].join(":"),row);
  return [...grouped.values()].sort((a,b)=>a.file.localeCompare(b.file,"en") || a.offset-b.offset || a.end-b.end);
}

function unique<T>(rows:Seen<T>[], measure:(x:T)=>number) {
  const groups=new Map<number,Map<string,Seen<T>[]>>();
  for (const row of rows) {
    const key=measure(row.value);
    const variants=groups.get(key)??new Map();
    const encoded=JSON.stringify(row.value);
    const matches=variants.get(encoded)??[];
    matches.push(row);
    variants.set(encoded,matches);
    groups.set(key,variants);
  }
  return groups;
}

function venue(input:Venue) {
  whole(input.turnaround,0,300,"venue turnaround outside supported range");
  whole(input.areas.length,1,15,"venue has no usable stage area");
  whole(input.circuits.length,1,100,"venue circuit count outside allowed range");
  const areas=new Set(input.areas.map(value=>whole(value,1,15,"venue area outside supported range")));
  const watts=new Map(input.circuits.map(row=>[
    whole(row.id,1,100,"venue circuit identity"),
    whole(row.watts,1,50000,"venue power allowance"),
  ]));
  if (areas.size!==input.areas.length || watts.size!==input.circuits.length) throw new RangeError("venue contains duplicate capabilities");
  return {areas,watts,turnaround:input.turnaround};
}

function getParts(input:ReturnType<typeof material>) {
  const fixtures:Seen<Station>[]=[], scenes:Seen<Scene>[]=[], lights:Seen<Change>[]=[], props:Seen<Prop>[]=[];
  for (const item of input.selected) {
    const data=item.part.rows;
    if (data.kind==="stations") for (const value of data.values) fixtures.push({value,origin:item.origin});
    else if (data.kind==="scenes") for (const value of data.values) scenes.push({value,origin:item.origin});
    else if (data.kind==="lights") for (const value of data.values) lights.push({value,origin:item.origin});
    else for (const value of data.values) props.push({value,origin:item.origin});
  }
  return {fixtures,scenes,lights,props};
}

export function plan(input:ReturnType<typeof material>, raw:Venue) {
  const location=venue(raw);
  const {fixtures,scenes,lights,props}=getParts(input);
  const report:Problem[]=[];
  const stop=(why:string,scene:number|null,objects:number[],proof:Source[])=>report.push({scene,why,objects,proof:distinct(proof)});
  const inventory=unique(fixtures,x=>x.id);
  const time=unique(scenes,x=>x.index);
  const events:{key:string;scene:number;second:number;circuit:number;delta:number;station:number;origins:Source[]}[]=[];
  const reserves=new Map<number,{scene:number;loads:number;ends:number;proof:Source}[]>();
  const normalized=new Map<number,{scene:Scene;proof:Source[];lights:number;props:number}>();
  for (const [index,rows] of time) {
    const options=[...rows.values()];
    if (options.length!==1) stop("scene has competing positions",index,[index],options.flat().map(x=>x.origin));
    else normalized.set(index,{scene:options[0][0].value,proof:options[0].map(row=>row.origin),lights:0,props:0});
  }
  const byTime=[...normalized.values()].sort((a,b)=>a.scene.start-b.scene.start || a.scene.index-b.scene.index);
  let last:typeof byTime[number]|undefined;
  for (const item of byTime) {
    if (last && last.scene.start+last.scene.seconds+location.turnaround>item.scene.start) {
      stop("not enough staging turnaround",last.scene.index,[item.scene.index],[...item.proof,...last.proof]);
      stop("not enough staging turnaround",item.scene.index,[last.scene.index],[...item.proof,...last.proof]);
    }
    if (!last || item.scene.start+item.scene.seconds>last.scene.start+last.scene.seconds) last=item;
  }
  const resources=new Map<string,{end:number;origin:Source}>();
  const lightingCopies=new Map<string,Source[]>();
  for (const {value,origin} of lights) {
    const identity=JSON.stringify(value);
    const found=lightingCopies.get(identity)??[];
    found.push(origin);
    lightingCopies.set(identity,found);
  }
  const usedLights=new Set<string>();
  for (const {value,origin} of [...lights].sort((a,b)=>a.value.scene-b.value.scene || a.value.station-b.value.station || a.value.start-b.value.start)) {
    const identity=JSON.stringify(value);
    if (usedLights.has(identity)) continue;
    usedLights.add(identity);
    const scene=normalized.get(value.scene);
    const station=[...(inventory.get(value.station)?.values()??[])];
    if (!scene || station.length!==1) {
      stop("lighting requires a unique local fixture and scene",value.scene,[value.station],[origin,...station.flat().map(row=>row.origin)]);
      continue;
    }
    const fixture=station[0][0].value;
    const proof=[...lightingCopies.get(identity)!,...station[0].map(row=>row.origin)];
    if (value.start+value.duration>scene.scene.seconds || !location.areas.has(fixture.area) || !location.watts.has(fixture.circuit)) {
      stop("fixture cannot be used in this venue window",value.scene,[value.station],[...proof,...scene.proof]);
      continue;
    }
    const resource=value.scene+":"+value.station;
    const earlier=resources.get(resource);
    if (earlier && earlier.end>value.start) {
      stop("fixture has overlapping commands",value.scene,[value.station],[...proof,earlier.origin]);
      continue;
    }
    resources.set(resource,{end:value.start+value.duration,origin});
    const need=Math.ceil(fixture.maximum*value.level/100);
    const at=scene.scene.start+value.start;
    const impact={key:identity,scene:value.scene,circuit:fixture.circuit,station:fixture.id,origins:proof};
    events.push({...impact,second:at,delta:need},{...impact,second:at+value.duration,delta:-need});
    scene.lights++;
    for (const item of proof) scene.proof.push(item);
  }
  const usedProps=new Map<string,Source[]>();
  for (const {value,origin} of props) {
    const identity=JSON.stringify(value);
    const known=usedProps.get(identity)??[];
    known.push(origin);
    usedProps.set(identity,known);
  }
  const visitedProps=new Set<string>();
  for (const {value,origin} of props) {
    const identity=JSON.stringify(value);
    if (visitedProps.has(identity)) continue;
    visitedProps.add(identity);
    const scene=normalized.get(value.scene);
    if (!scene || value.release>scene.scene.seconds || !location.areas.has(value.area)) {
      stop("prop lacks a verified scene or permitted area",value.scene,[value.asset],[origin]);
      continue;
    }
    const history=reserves.get(value.asset)??[];
    const begins=scene.scene.start+value.load, ends=scene.scene.start+value.release;
    for (const prev of history) {
      if (prev.loads<ends && begins<prev.ends) {
        stop("same prop is booked twice",value.scene,[value.asset],[origin,prev.proof]);
        stop("same prop is booked twice",prev.scene,[value.asset],[origin,prev.proof]);
      }
    }
    history.push({scene:value.scene,loads:begins,ends,proof:origin});
    reserves.set(value.asset,history);
    scene.props++;
    for (const file of usedProps.get(identity)!) scene.proof.push(file);
  }
  const usage=new Map<number,{watts:number;active:Map<string,typeof events[number]>}>();
  const overloaded=new Set<string>();
  for (const row of events.sort((a,b)=>a.second-b.second || a.delta-b.delta)) {
    const electrical=usage.get(row.circuit)??{watts:0,active:new Map()};
    electrical.watts+=row.delta;
    if (row.delta>0) electrical.active.set(row.key,row);
    if (row.delta<0) electrical.active.delete(row.key);
    if (electrical.watts>location.watts.get(row.circuit)!) {
      const involved=[...electrical.active.values()];
      const sources=involved.flatMap(item=>item.origins);
      for (const affected of involved) {
        const key=affected.scene+":"+row.circuit;
        if (overloaded.has(key)) continue;
        overloaded.add(key);
        stop("fixture circuit exceeds simultaneous power limit",affected.scene,
          [row.circuit,...involved.map(item=>item.station)],sources);
      }
    }
    usage.set(row.circuit,electrical);
  }
  for (const row of byTime) {
    if (row.lights!==row.scene.lightingSlots || row.props!==row.scene.propSlots) {
      stop("scene is missing some of its registered rehearsal resources",row.scene.index,[row.scene.index],row.proof);
    }
  }
  const held=new Set(report.map(row=>row.scene));
  return {tour:input.tour,scenes:byTime.map(row=>({scene:row.scene,lights:row.lights,props:row.props,status:held.has(row.scene.index) ? "held" : "ready",
    proof:distinct(row.proof)})),problems:report,damaged:input.record.flatMap(row=>row.scan.defects.map(problem=>({file:row.file,...problem})))};
}
