import { assemble } from "../src/cue-file/bundle.js";
import type { Change,Prop,Scene,Station } from "../src/cue-file/cues.js";
import type { Source,Venue } from "../src/rig/plan.js";

export const tour=77;
export const inventory:Station[]=[
  {id:1,circuit:1,maximum:300,area:1},{id:2,circuit:1,maximum:200,area:1},{id:3,circuit:2,maximum:350,area:2},
];
export const scenes:Scene[]=[
  {index:11,group:1,start:100,seconds:50,lightingSlots:3,propSlots:1},
  {index:12,group:2,start:165,seconds:65,lightingSlots:1,propSlots:1},
  {index:13,group:1,start:250,seconds:50,lightingSlots:1,propSlots:1},
];
export const lamps:Change[]=[
  {scene:11,station:1,start:0,duration:8,level:80},
  {scene:11,station:1,start:12,duration:8,level:80},
  {scene:11,station:2,start:4,duration:16,level:80},
  {scene:12,station:3,start:0,duration:30,level:50},
  {scene:13,station:2,start:0,duration:20,level:70},
];
export const props:Prop[]=[
  {asset:4,scene:11,load:3,release:19,area:1},
  {asset:5,scene:12,load:8,release:40,area:2},
  {asset:4,scene:13,load:0,release:20,area:1},
];
export const normal:Venue={areas:[1,2],circuits:[{id:1,watts:410},{id:2,watts:220}],turnaround:10};
export function source() {
  return [
    {id:"ROSTER",bytes:assemble(tour,1,[{kind:"stations",id:1,rows:inventory},{kind:"scenes",id:2,rows:scenes}])},
    {id:"ACTS",bytes:assemble(tour,2,[
      {kind:"lights",id:4,rows:[{base:lamps[0],count:2,stride:12},{base:lamps[2],count:1,stride:1}]},
      {kind:"props",id:5,rows:[props[0]]},
      {kind:"lights",id:6,rows:[{base:lamps[3],count:1,stride:1}]},
      {kind:"props",id:7,rows:[props[1]]},
      {kind:"lights",id:8,rows:[{base:lamps[4],count:1,stride:1}]},
      {kind:"props",id:9,rows:[props[2]]},
    ])},
  ];
}
export function readMemory(input:{id:string;bytes:Buffer}[]) {
  return async (row:Source)=>{
    const found=input.find(x=>x.id===row.file);
    return found && row.end<=found.bytes.length ? found.bytes.subarray(row.offset,row.end) : null;
  };
}
