import { type Venue, type Source, plan } from "../rig/plan.js";
import { whole } from "../cue-file/cues.js";
import { checkArchives } from "./compare.js";
import { ready } from "./rehearsal.js";

type Input=Parameters<typeof plan>[0];
type Receipt=Parameters<typeof checkArchives>[0];
type Find=(position:Source)=>Promise<Buffer|null>;

export async function rehearsalChange(prior:Receipt,current:Input,facility:Venue,capacity:number,locate:Find) {
  if (prior.tour!==current.tour) throw new RangeError("file is from another tour");
  whole(capacity,1,3*1024*1024,"rehearsal update budget");
  const historic=await checkArchives(prior,locate);
  const updated=plan(current,facility);
  const wanted=new Set(prior.show.map(row=>row.scene));
  const live=updated.scenes.filter(row=>wanted.has(row.scene.index));
  const deliverable=live.filter(row=>row.status==="ready").map(row=>row.scene.index);
  const readyNow=new Set(deliverable);
  const blocked=prior.show.filter(row=>!readyNow.has(row.scene)).map(row=>({
    scene:row.scene,wasStart:row.start,reason:updated.problems.filter(problem=>problem.scene===row.scene).map(x=>x.why),
  }));
  const changed=live.flatMap(row=>{
    const previous=prior.show.find(x=>x.scene===row.scene.index)!;
    const state={start:row.scene.start,finish:row.scene.start+row.scene.seconds,lighting:row.lights,props:row.props};
    if (previous.start===state.start && previous.finish===state.finish && previous.lighting===state.lighting
        && previous.props===state.props && row.status==="ready") return [];
    return [{scene:previous.scene,previous,state,status:row.status}];
  });
  const next=deliverable.length ? await ready(current,{venue:prior.venue,scenes:deliverable,facility},capacity,locate) : null;
  return {tour:prior.tour,venue:prior.venue,historic,blocked,changed,next};
}

export async function rehearsalAudit(requests:{receipt:Receipt;venue:Venue}[], current:Input, capacity:number,locate:Find) {
  whole(requests.length,1,15,"audit ticket count");
  const ids=new Set<string>();
  const outcomes=[];
  for (const row of requests) {
    const key=row.receipt.venue;
    if (ids.has(key)) throw new RangeError("rehearsal receipt repeated");
    ids.add(key);
    outcomes.push(await rehearsalChange(row.receipt,current,row.venue,capacity,locate));
  }
  return {tour:current.tour,outcomes,held:outcomes.filter(row=>row.blocked.length>0).length,
    newReceipts:outcomes.filter(row=>row.next?.ready===true).length};
}
