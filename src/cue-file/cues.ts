export type Station = { id: number; circuit: number; maximum: number; area: number };
export type Scene = { index: number; group: number; start: number; seconds: number; lightingSlots: number; propSlots: number };
export type Change = { station: number; scene: number; start: number; duration: number; level: number };
export type Prop = { asset: number; scene: number; load: number; release: number; area: number };
export type Show = { stations: Station[]; scenes: Scene[]; changes: Change[]; props: Prop[] };
export const MAX_SECONDS=12*60*60;

export function whole(value:number,min:number,max:number,reason:string) {
  if (!Number.isSafeInteger(value) || value<min || value>max) throw new RangeError(reason);
  return value;
}

export function stations(input:Station[]) {
  const map=new Map<number,Station>();
  for (const row of input) {
    const id=whole(row.id,1,1023,"fixture identity outside inventory bounds");
    whole(row.circuit,1,100,"unassigned circuit");
    whole(row.maximum,1,1000,"fixture power outside declared range");
    whole(row.area,1,15,"unassigned rehearsal area");
    if (map.has(id)) throw new RangeError("fixture identity is duplicated");
    map.set(id,row);
  }
  return map;
}

export function schedule(input:Scene[]) {
  const ordered=[...input].sort((a,b)=>a.start-b.start || a.index-b.index);
  const lookup=new Map<number,Scene>();
  let previous=0;
  for (const scene of ordered) {
    whole(scene.index,1,65535,"invalid scene number");
    whole(scene.group,1,500,"scene lacks a touring group");
    whole(scene.start,previous,MAX_SECONDS-1,"two scenes overlap or start beyond rehearsal hours");
    whole(scene.seconds,1,Math.min(3600,MAX_SECONDS-scene.start),"scene duration outside rehearsal hours");
    whole(scene.lightingSlots,0,4096,"declared lighting slot count");
    whole(scene.propSlots,0,4096,"declared prop slot count");
    if (lookup.has(scene.index)) throw new RangeError("scene number was assigned twice");
    previous=scene.start+scene.seconds;
    lookup.set(scene.index,scene);
  }
  return lookup;
}

export function checkChange(change:Change) {
  whole(change.station,1,1023,"invalid lighting fixture");
  whole(change.scene,1,65535,"lighting cue has no scene");
  whole(change.start,0,3599,"cue time outside scene");
  whole(change.duration,1,3600-change.start,"lighting hold exceeds allowed time");
  whole(change.level,0,100,"intensity outside console range");
  return change;
}

export function checkProp(prop:Prop) {
  whole(prop.asset,1,65535,"prop number missing");
  whole(prop.scene,1,65535,"prop cue has no scene");
  whole(prop.load,0,3599,"prop loading time undefined");
  whole(prop.release,prop.load+1,3600,"prop never released within scene");
  whole(prop.area,1,15,"prop has no rehearsal area");
  return prop;
}
