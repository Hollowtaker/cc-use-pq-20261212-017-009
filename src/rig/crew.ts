import { MAX_SECONDS, whole } from "../cue-file/cues.js";
import { plan,distinct,type Venue,type Source } from "./plan.js";
import { cueHistory } from "./review.js";

type Input=Parameters<typeof plan>[0];
type Task={scene:number;asset:number;when:number;what:"lights on"|"lights end"|"load prop"|"release prop";proof:Source};

export function cues(input:Input, location:Venue, sceneNumber:number) {
  whole(sceneNumber,1,65535,"scene number outside range");
  const full=plan(input,location);
  const match=full.scenes.find(x=>x.scene.index===sceneNumber);
  if (!match || match.status==="held") return {available:false as const,scene:sceneNumber,issues:full.problems.filter(x=>x.scene===sceneNumber)};
  const traces=cueHistory(input,sceneNumber);
  const timetable:Task[]=[];
  const first=match.scene.start;
  const used=new Set<string>();
  for (const {row,evidence} of traces.light) {
    const k=JSON.stringify(row);
    if (used.has(k)) continue;
    used.add(k);
    timetable.push({scene:sceneNumber,asset:row.station,when:first+row.start,what:"lights on",proof:evidence},
      {scene:sceneNumber,asset:row.station,when:first+row.start+row.duration,what:"lights end",proof:evidence});
  }
  for (const {row,evidence} of traces.props) {
    const k=JSON.stringify(row);
    if (used.has(k)) continue;
    used.add(k);
    timetable.push({scene:sceneNumber,asset:row.asset,when:first+row.load,what:"load prop",proof:evidence},
      {scene:sceneNumber,asset:row.asset,when:first+row.release,what:"release prop",proof:evidence});
  }
  const priority={"lights end":0,"release prop":1,"load prop":2,"lights on":3};
  timetable.sort((a,b)=>a.when-b.when||priority[a.what]-priority[b.what]||a.asset-b.asset);
  return {available:true as const,scene:sceneNumber,timetable,resources:match.proof};
}

export function recoveryWindow(input:Input,venue:Venue,from:number,to:number,allowed:number) {
  whole(from,0,MAX_SECONDS-1,"rehearsal window starts");
  whole(to,from+1,MAX_SECONDS,"rehearsal window ends");
  whole(allowed,1,3*1024*1024,"concurrent equipment proof budget");
  const rehearsals=plan(input,venue);
  const retained=[];
  const bypass=[];
  let proof:Source[]=[];
  let bytes=0;
  for (const row of rehearsals.scenes) {
    const time=row.scene.start;
    const end=time+row.scene.seconds;
    if (time<from || end>to) continue;
    if (row.status!=="ready") {
      bypass.push({scene:row.scene.index,why:"some venue constraint or material is unresolved"});
      continue;
    }
    const updated=distinct([...proof,...row.proof]);
    const size=updated.reduce((sum,item)=>sum+item.end-item.offset,0);
    if (size>allowed) {
      bypass.push({scene:row.scene.index,why:"verified source range outside available capacity"});
      continue;
    }
    proof=updated;
    bytes=size;
    retained.push({scene:row.scene.index,time,end});
  }
  return {tour:input.tour,from,to,retained,bypass,allowance:allowed,bytes,proof};
}

export function sourceReferences(input:Input,venue:Venue,source:string,maximum:number) {
  whole(maximum,1,250,"rehearsal result limit");
  const full=plan(input,venue);
  const included=[];
  const held=[];
  const about=[...full.scenes];
  for (const row of about) {
    if (row.proof.some(item=>item.file===source)) included.push({scene:row.scene.index,stage:row.status,
      parts:row.proof.filter(item=>item.file===source)});
  }
  for (const issue of full.problems) {
    if (issue.proof.some(item=>item.file===source)) held.push({scene:issue.scene,reason:issue.why,
      parts:issue.proof.filter(item=>item.file===source)});
  }
  const parts=distinct([...included.flatMap(row=>row.parts),...held.flatMap(row=>row.parts)]);
  const bytes=parts.reduce((sum,item)=>sum+item.end-item.offset,0);
  return {tour:input.tour,source,bytes,used:included.slice(0,maximum),unavailable:held.slice(0,maximum),
    waiting:Math.max(0,included.length-maximum)+Math.max(0,held.length-maximum)};
}
