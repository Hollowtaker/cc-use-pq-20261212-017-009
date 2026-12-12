import { whole } from "../cue-file/cues.js";
import { plan, distinct, type Venue } from "./plan.js";

type Input=Parameters<typeof plan>[0];
function mark(outcome:ReturnType<typeof plan>) {
  return new Map(outcome.scenes.map(item=>[item.scene.index,item]));
}

export function substitute(input:Input, updated:Input, facility:Venue, capacity:number) {
  if (input.tour!==updated.tour) throw new RangeError("replacement is for another tour");
  whole(capacity,1,18*1024*1024,"venue material acceptance allowance");
  if (updated.bytes>capacity) return {valid:false as const,needed:updated.bytes};
  const all=plan(input,facility), now=plan(updated,facility);
  const previous=mark(all), current=mark(now);
  const ids=[...new Set([...previous.keys(),...current.keys()])].sort((a,b)=>a-b);
  const differences=[];
  for (const id of ids) {
    const before=previous.get(id), after=current.get(id);
    if (before?.status===after?.status && before?.scene.start===after?.scene.start && before?.scene.seconds===after?.scene.seconds
        && before?.lights===after?.lights && before?.props===after?.props) continue;
    differences.push({scene:id,prior:before?.status??null,now:after?.status??null,previousSeconds:before?.scene.seconds??null,
      currentSeconds:after?.scene.seconds??null,start:after?.scene.start??null,
      proof:distinct([...(before?.proof??[]),...(after?.proof??[])])});
  }
  return {valid:true as const,differences,previousDamage:all.damaged,newDamage:now.damaged,bytes:updated.bytes};
}
