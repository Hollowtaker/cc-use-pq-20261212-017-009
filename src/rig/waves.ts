import { whole, MAX_SECONDS } from "../cue-file/cues.js";
import type { Source, Venue } from "./plan.js";
import { distinct,plan } from "./plan.js";
import { cues } from "./crew.js";

type Input=Parameters<typeof plan>[0];
export function shifts(input:Input,venue:Venue,from:number,to:number,teams:number) {
  whole(from,0,MAX_SECONDS-1,"crew shift starts");
  whole(to,from+1,MAX_SECONDS,"crew shift ends");
  whole(teams,1,30,"crew count");
  const checked=plan(input,venue);
  const jobs=[];
  const unresolved=[];
  for (const row of checked.scenes) {
    const first=row.scene.start, end=first+row.scene.seconds;
    if (first>=to || end<=from) continue;
    if (row.status==="held" || first<from || end>to) {
      unresolved.push({scene:row.scene.index,reason:row.status==="held" ? "staging condition unresolved" : "scene crosses the shift boundary",proof:row.proof});
      continue;
    }
    const steps=cues(input,venue,row.scene.index);
    if (!steps.available) continue;
    const taskList=steps.timetable.map(item=>({time:item.when,what:item.what,object:item.asset,origin:item.proof}));
    jobs.push({start:first,end,scene:row.scene.index,taskList,proof:row.proof});
  }
  const chosen=[];
  const workers=Array.from({length:teams},(_,i)=>({id:i+1,until:from,minutes:0,scenes:[] as number[]}));
  for (const job of jobs) {
    const worker=workers.find(row=>row.until<=job.start);
    if (!worker) {
      unresolved.push({scene:job.scene,reason:"no crew has sufficient turnaround before this scene",proof:job.proof});
      continue;
    }
    worker.until=job.end+venue.turnaround;
    worker.scenes.push(job.scene);
    worker.minutes+=job.end-job.start;
    chosen.push({scene:job.scene,crew:worker.id,start:job.start,end:job.end,events:job.taskList});
  }
  return {tour:input.tour,from,to,chosen,unresolved,workers:workers.filter(x=>x.scenes.length).map(row=>({
    crew:row.id,seconds:row.minutes,scenes:row.scenes,
  }))};
}

export function blackout(input:Input,venue:Venue,start:number,end:number,areas:number[]) {
  whole(start,0,MAX_SECONDS-1,"closure start");
  whole(end,start+1,MAX_SECONDS,"closure end");
  whole(areas.length,1,15,"closure area count");
  const blocked=new Set(areas.map(value=>whole(value,1,15,"closure area number")));
  if (blocked.size!==areas.length) throw new RangeError("closure area repeated");
  const baseline=plan(input,venue);
  const choices=new Map<number,number>();
  for (const row of input.selected) {
    const records=row.part.rows;
    if (records.kind==="stations") for (const station of records.values) choices.set(station.id,station.area);
  }
  const related=[];
  for (const entry of baseline.scenes) {
    const window=entry.scene;
    if (entry.status!=="ready" || window.start>=end || window.start+window.seconds<=start) continue;
    const affected:{source:Source;asset:number;from:number;to:number;kind:string}[]=[];
    const overlap=(a:number,b:number)=>a<end && start<b;
    for (const {part,origin} of input.selected) {
      if (part.rows.kind==="lights") {
        for (const row of part.rows.values) {
          if (row.scene!==window.index || !blocked.has(choices.get(row.station)??0)) continue;
          const from=window.start+row.start, to=from+row.duration;
          if (overlap(from,to)) affected.push({source:origin,asset:row.station,from,to,kind:"light"});
        }
      }
      if (part.rows.kind==="props") {
        for (const row of part.rows.values) {
          if (row.scene!==window.index || !blocked.has(row.area)) continue;
          const from=window.start+row.load, to=window.start+row.release;
          if (overlap(from,to)) affected.push({source:origin,asset:row.asset,from,to,kind:"prop"});
        }
      }
    }
    if (affected.length) related.push({scene:window.index,affected,proof:distinct(affected.map(row=>row.source))});
  }
  return {tour:input.tour,start,end,areas,affected:related};
}
