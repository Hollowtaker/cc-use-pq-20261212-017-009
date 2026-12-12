import { substitute } from "../src/rig/substitute.js";
import assert from "node:assert/strict";
import test from "node:test";
import { assemble,openBundle } from "../src/cue-file/bundle.js";
import { material,plan } from "../src/rig/plan.js";
import { workday,partIndex,removable,stagingBudget } from "../src/rig/inventory.js";
import { cueHistory,demands,compareVenues,missing,venueHours } from "../src/rig/review.js";
import { cues,recoveryWindow,sourceReferences } from "../src/rig/crew.js";
import { blackout,shifts } from "../src/rig/waves.js";
import { activeCut,auditAlternatives,effectOfCircuit,selection } from "../src/rig/venue-options.js";
import { inventory,lamps,normal,props,scenes,source,tour } from "../examples/tour.js";

const normalInput=()=>material(source(),tour);
const proven=[11,12,13];
function changedArea() { return {...normal,areas:[1]}; }
function changedPower(watts=399) { return {...normal,circuits:[{id:1,watts},normal.circuits[1]]}; }

test("staging joins independent register and lighting records into a fully justified rehearsal",()=>{
  const base=normalInput();
  const current=plan(base,normal);
  assert.equal(current.problems.length,0);
  assert.deepEqual(current.scenes.map(row=>row.scene.index),proven);
  assert.deepEqual(current.scenes.map(row=>row.status),["ready","ready","ready"]);
  assert.deepEqual(current.scenes.map(row=>[row.lights,row.props]),[[3,1],[1,1],[1,1]]);
  assert.deepEqual(current.scenes[0].proof.map(row=>row.file),["ACTS","ACTS","ROSTER","ROSTER"]);
  assert.deepEqual(plan(material(source().toReversed(),tour),normal),current);
});

test("missing prop segment withholds only the relevant scene while preserving valid stages",()=>{
  const [roster,acts]=source();
  const patched={id:acts.id,bytes:acts.bytes.subarray(0,-1)};
  const input=material([roster,patched],tour);
  const checked=plan(input,normal);
  assert.deepEqual(checked.scenes.map(row=>row.status),["ready","ready","held"]);
  assert.equal(checked.scenes[2].props,0);
  assert.deepEqual(checked.damaged.map(row=>[row.file,row.id]),[["ACTS",9]]);
  assert.match(checked.problems[0].why,/missing/);
  const tasks=missing(input,normal,1);
  assert.equal(tasks.complete,2);
  assert.equal(tasks.withheld,1);
  assert.equal(tasks.tasks[0].category,"binary part");
  assert.equal(tasks.remaining,1);
});

test("two simultaneous lighting fixtures at the exact capacity and one watt short differ",()=>{
  const input=normalInput();
  const tight=plan(input,changedPower(400));
  assert.deepEqual(tight.scenes.map(row=>row.status),["ready","ready","ready"]);
  const failed=plan(input,changedPower());
  assert.deepEqual(failed.scenes.map(row=>row.status),["held","ready","ready"]);
  const ready=activeCut(input,changedPower(),100,151,4);
  assert.equal(ready.ready,0);
  assert.equal(ready.counts["fixture circuit exceeds simultaneous power limit"],1);
  assert.equal(ready.findings[0].objects[0],1);
  assert.ok(ready.findings[0].proof.some(row=>row.file==="ROSTER"));
  const observed=effectOfCircuit(input,normal,1,399);
  assert.ok(observed.known);
  assert.deepEqual(observed.affected.map(row=>[row.scene,row.prior,row.updated]),[[11,"ready","held"]]);
  assert.equal(effectOfCircuit(input,normal,3,100).known,false);
});

test("changing stage access can remove staging without changing the declarations on the record",()=>{
  const input=normalInput();
  const checked=compareVenues(input,normal,changedArea());
  assert.deepEqual(checked.sharedReady,[11,13]);
  assert.deepEqual(checked.changed.map(row=>row.scene),[12]);
  assert.equal(checked.beforeHeld,0);
  assert.equal(checked.nextHeld,1);
  assert.ok(checked.changed[0].causes.includes("fixture cannot be used in this venue window"));
  assert.ok(checked.changed[0].causes.includes("prop lacks a verified scene or permitted area"));
  const ranges=venueHours(input,normal,100,220);
  assert.equal(ranges.running,50);
  assert.deepEqual(ranges.ready.map(row=>row.scene.index),[11]);
  assert.deepEqual(ranges.outside.map(row=>row.scene),[12]);
});

test("competing declarations of the same hardware and timed scene are not silently accepted",()=>{
  const original=source();
  const other=assemble(tour,1,[{kind:"stations",id:1,rows:[{...inventory[0],maximum:320}]},
    {kind:"scenes",id:2,rows:[{...scenes[2],start:265}]}]);
  const together=material([...original,{id:"UPDATE",bytes:other}],tour);
  const checked=plan(together,normal);
  assert.deepEqual(checked.scenes.map(row=>row.scene.index),[11,12]);
  assert.deepEqual(checked.scenes.map(row=>row.status),["held","ready"]);
  assert.ok(checked.problems.some(row=>row.scene===13 && row.why.includes("competing")));
  assert.ok(checked.problems.some(row=>row.scene===11 && row.why.includes("unique")));
  assert.ok(checked.problems.some(row=>row.proof.some(x=>x.file==="UPDATE")));
});

test("an identical receipt neither adds a cue nor consumes duplicate power",()=>{
  const data=source();
  const identical=plan(material([...data,{...data[1],id:"COPY"}],tour),normal);
  assert.deepEqual(identical.scenes.map(row=>row.status),["ready","ready","ready"]);
  assert.equal(identical.scenes[0].lights,3);
  assert.equal(identical.scenes[0].props,1);
  assert.ok(identical.scenes[0].proof.some(row=>row.file==="COPY"));
  assert.ok(identical.scenes[0].proof.some(row=>row.file==="ACTS"));
});

test("a separate overlapping cue leaves the lighting schedule uncertain",()=>{
  const sample=assemble(tour,1,[{id:122,kind:"lights",rows:[{base:{...lamps[0],start:4},count:1,stride:1}]}]);
  const affected=plan(material([...source(),{id:"LATE",bytes:sample}],tour),normal);
  assert.equal(affected.scenes[0].status,"held");
  assert.ok(affected.problems.some(row=>row.why==="fixture has overlapping commands"));
  assert.equal(affected.scenes[1].status,"ready");
  assert.ok(affected.problems[0].proof.some(row=>row.file==="LATE"));
});

test("turnaround and prop contention are detected across independent schedule parts",()=>{
  const input=source();
  const late=assemble(tour,1,[{kind:"scenes",id:88,rows:[{...scenes[0],index:38,start:110,lightingSlots:0}]},
    {kind:"props",id:89,rows:[{...props[0],scene:38,load:0,release:20}]}]);
  const report=plan(material([...input,{id:"OTHER",bytes:late}],tour),normal);
  assert.equal(report.scenes.find(row=>row.scene.index===38)?.status,"held");
  const conflicts=report.problems.filter(row=>row.why==="same prop is booked twice");
  assert.deepEqual(conflicts.map(row=>row.scene),[38,11]);
  assert.ok(conflicts.every(row=>row.proof.length===2));
  assert.equal(report.scenes.find(row=>row.scene.index===13)?.status,"ready");
});

test("proof budgeting gives complete scenes only and reports unique consumed bytes",()=>{
  const input=normalInput();
  const all=stagingBudget(input,normal,10000);
  assert.deepEqual(all.chosen.map(row=>row.scene),proven);
  assert.equal(all.charged,all.chosen.reduce((sum,x)=>sum+x.additional,0));
  const short=stagingBudget(input,normal,all.charged-1);
  assert.deepEqual(short.chosen.map(row=>row.scene),[11,12]);
  assert.deepEqual(short.rejected.map(row=>row.scene),[13]);
  const windows=recoveryWindow(input,normal,100,230,10000);
  assert.deepEqual(windows.retained.map(row=>row.scene),[11,12]);
  assert.equal(windows.bytes,short.charged);
  assert.equal(sourceReferences(input,normal,"ROSTER",2).waiting,1);
});

test("planned cues maintain priority at equivalent times and briefing shows exact original material",()=>{
  const inventory=normalInput();
  const minutes=cues(inventory,normal,11);
  assert.ok(minutes.available);
  assert.equal(minutes.timetable.length,8);
  assert.deepEqual(minutes.timetable.map(row=>row.when),[100,103,104,108,112,119,120,120]);
  assert.equal(minutes.timetable[0].what,"lights on");
  assert.equal(minutes.timetable.at(-1)?.what,"lights end");
  const information=demands(inventory,11);
  assert.deepEqual(information.fixtures.map(row=>[row.station,row.uses,row.min,row.max]),[[1,2,80,80],[2,1,80,80]]);
  assert.deepEqual(information.props.map(row=>[row.asset,row.seconds,row.locations]),[[4,16,[1]]]);
  assert.equal(cueHistory(inventory,11).window.length,1);
});

test("source removal and full substitute explain real losses, not filename changes",()=>{
  const base=normalInput();
  const all=source();
  const shortened=material([all[0],{...all[1],bytes:all[1].bytes.subarray(0,-2)}],tour);
  const restored=substitute(shortened,base,normal,10000);
  assert.ok(restored.valid);
  assert.deepEqual(restored.differences.map(row=>[row.scene,row.prior,row.now]),[[13,"held","ready"]]);
  assert.deepEqual(restored.newDamage,[]);
  assert.equal(substitute(shortened,base,normal,1).valid,false);
  const missing=removable(base,normal,"ACTS");
  assert.ok(missing.known);
  assert.deepEqual(missing.impacted.map(row=>row.scene),proven);
  assert.equal(removable(base,normal,"NONE").known,false);
  assert.equal(partIndex(base).copies.length,2);
});

test("closure and crew reports show an independently verified usage event",()=>{
  const inputs=normalInput();
  const closure=blackout(inputs,normal,103,105,[1]);
  assert.deepEqual(closure.affected.map(row=>row.scene),[11]);
  assert.equal(closure.affected[0].affected.length,3);
  assert.equal(blackout(inputs,normal,103,105,[2]).affected.length,0);
  assert.equal(shifts(inputs,normal,100,230,1).chosen.length,2);
  assert.equal(shifts(inputs,normal,108,230,1).unresolved[0].scene,11);
  const group=workday(inputs,normal,1);
  assert.deepEqual(group.usable,[11,13]);
  assert.ok(group.origins.length>=4);
  assert.throws(()=>blackout(inputs,normal,103,105,[1,1]),/repeated/);
});

test("two proposed venues retain actual evidence for only the scenes they can perform",()=>{
  const input=normalInput();
  const two=[{name:"EAST",capabilities:changedPower()},{name:"WEST",capabilities:changedArea()}];
  const compared=selection(input,two,proven);
  assert.deepEqual(compared.chosen.map(row=>row.eligible.map(option=>option.venue)),[["WEST"],["EAST"],["EAST","WEST"]]);
  assert.equal(compared.unplaced.length,0);
  const reduced=selection(input,[two[0]],[11]);
  assert.deepEqual(reduced.unplaced,[11]);
  const audit=auditAlternatives(input,normal,[two[0]],100,300);
  assert.ok(audit.compared);
  assert.deepEqual(audit.lost,[11]);
  assert.deepEqual(audit.restored,[]);
  assert.equal(auditAlternatives(input,normal,two,102,104).compared,false);
});

test("unknown tour and unexpected inventory cannot create operational authority",()=>{
  const rejected=material(source(),40);
  assert.equal(rejected.record.length,2);
  assert.equal(rejected.selected.length,0);
  assert.equal(plan(rejected,normal).scenes.length,0);
  const sourceData=source();
  assert.throws(()=>material([sourceData[0],sourceData[0]],tour),/repeated/);
  assert.throws(()=>plan(normalInput(),{...normal,circuits:[normal.circuits[0],normal.circuits[0]]}),/duplicate/);
  assert.equal(openBundle(sourceData[1].bytes).defects.length,0);
});
