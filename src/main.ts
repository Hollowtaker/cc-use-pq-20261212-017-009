import { substitute } from "./rig/substitute.js";
import { pathToFileURL } from "node:url";
import { PACKAGE_BYTES,openBundle } from "./cue-file/bundle.js";
import { recode,differences } from "./cue-file/recode.js";
import { file,json,limits,readVenue } from "./cue-file/sources.js";
import { plan } from "./rig/plan.js";
import { compareVenues,cueHistory,demands,missing,venueHours } from "./rig/review.js";
import { partIndex,removable,stagingBudget,workday } from "./rig/inventory.js";
import { cues,recoveryWindow,sourceReferences } from "./rig/crew.js";
import { confirm,ready } from "./dispatch/rehearsal.js";
import { checkArchives,distribute,proofOverlap } from "./dispatch/compare.js";
import { activeCut,auditAlternatives,effectOfCircuit } from "./rig/venue-options.js";
import { shifts,blackout } from "./rig/waves.js";
import { hierarchy } from "./cue-file/parts-review.js";
import { rehearsalChange } from "./dispatch/chronicle.js";
import { requests,save } from "./dispatch/io.js";

const DATA=12*1024*1024;
const scheduled=new Map([
 ["index",""],["history","SCENE"],["demand","SCENE"],["plan","VENUE"],["issues","VENUE LIMIT"],
 ["hours","VENUE START END"],["compare-venues","VENUE OTHER"],["substitute","VENUE REPLACEMENT_MANIFEST CAP"],
 ["remove-source","VENUE SOURCE"],["crew","VENUE SCENE"],["group","VENUE GROUP"],["budget","VENUE BYTES"],
 ["candidate-venues","VENUE CANDIDATES FROM TO"],
 ["shift-audit","VENUE FROM TO LIMIT"], ["circuit-review","VENUE CIRCUIT WATTS"],
 ["shifts","VENUE FROM TO TEAMS"], ["blackout","VENUE FROM TO AREAS"], ["change-receipt","VENUE RECEIPT BYTES"],
 ["recover","VENUE FROM TO BYTES"],["source","VENUE SOURCE LIMIT"],["export","REQUESTS BYTES OUTPUT"],
 ["distribute","REQUESTS BYTES OUTPUT"],["archive","REHEARSAL_RECEIPT"],
]);

const help=[...[...scheduled].map(([name,rest])=>"  "+name+" MANIFEST TOUR "+rest),
  "  decode SOURCE","  hierarchy SOURCE","  recode SOURCE EDITION OUTPUT","  differences FIRST SECOND","  receive REHEARSAL_RECEIPT",
  "  overlap FIRST_RECEIPT SECOND_RECEIPT"].join("\n");
type Receipt=Parameters<typeof confirm>[0];
function integer(raw:string) {
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new RangeError("expected a bounded whole number");
  return Number(raw);
}
function receipt(value:unknown) {
  if (!value || typeof value!=="object" || !("show" in value) || !Array.isArray(value.show)
      || !("payload" in value) || !Array.isArray(value.payload)) throw new RangeError("rehearsal receipt missing");
  return value as Receipt;
}

export async function run(argv:string[]) {
  const [cmd,manifest,...all]=argv;
  if (!cmd || cmd==="--help") return {usage:help};
  if (!manifest) throw new RangeError("input argument is missing");
  if (cmd==="hierarchy" && all.length===0) return hierarchy(await file(manifest,PACKAGE_BYTES));
  if (cmd==="decode" && all.length===0) return openBundle(await file(manifest,PACKAGE_BYTES));
  if (cmd==="differences" && all.length===1) return differences(await file(manifest,PACKAGE_BYTES),await file(all[0],PACKAGE_BYTES));
  if (cmd==="overlap" && all.length===1) return proofOverlap(receipt(await json(manifest,DATA)),receipt(await json(all[0],DATA)));
  if (cmd==="receive" && all.length===0) return confirm(receipt(await json(manifest,DATA)));
  if (cmd==="recode" && all.length===2) {
    const version=integer(all[0]);
    if (version!==1 && version!==2) throw new RangeError("unrecognized target edition");
    const result=recode(await file(manifest,PACKAGE_BYTES),version);
    if (!result.converted) return result;
    const bytes=await save(all[1],result.output);
    const {output:_used,...summary}=result;
    return {...summary,bytes};
  }
  const [tour,...tail]=all;
  const contract=scheduled.get(cmd);
  if (contract===undefined || !tour || tail.length!==(contract ? contract.split(" ").length : 0)) {
    throw new RangeError("unknown rehearsal action or wrong argument count\n"+help);
  }
  const {input,find}=await readVenue(manifest,integer(tour));
  if (cmd==="index") return partIndex(input);
  if (cmd==="history") return cueHistory(input,integer(tail[0]));
  if (cmd==="demand") return demands(input,integer(tail[0]));
  if (cmd==="archive") return checkArchives(receipt(await json(tail[0],DATA)),find);
  if (cmd==="export" || cmd==="distribute") {
    const jobs=requests(await json(tail[0],65536));
    if (cmd==="export") {
      if (jobs.length!==1) throw new RangeError("one venue needed to export a single rehearsal receipt");
      const result=await ready(input,jobs[0],integer(tail[1]),find);
      if (result.ready) await save(tail[2],result.sheet);
      return result;
    }
    const result=await distribute(input,jobs,integer(tail[1]),find);
    await save(tail[2],result);
    return {delivered:result.delivered.map(x=>x.venue),held:result.held,physical:result.physical};
  }
  const facility=limits(await json(tail[0],65536));
  if (cmd==="issues") return missing(input,facility,integer(tail[1]));
  if (cmd==="hours") return venueHours(input,facility,integer(tail[1]),integer(tail[2]));
  if (cmd==="compare-venues") return compareVenues(input,facility,limits(await json(tail[1],65536)));
  if (cmd==="substitute") return substitute(input,(await readVenue(tail[1],integer(tour))).input,facility,integer(tail[2]));
  if (cmd==="remove-source") return removable(input,facility,tail[1]);
  if (cmd==="crew") return cues(input,facility,integer(tail[1]));
  if (cmd==="group") return workday(input,facility,integer(tail[1]));
  if (cmd==="budget") return stagingBudget(input,facility,integer(tail[1]));
  if (cmd==="candidate-venues") {
    const inputRows=await json(tail[1],64*1024);
    if (!Array.isArray(inputRows)) throw new RangeError("venue candidate list is required");
    const prepared=inputRows.map(row=>({name:row?.name,capabilities:limits(row?.capabilities)}));
    return auditAlternatives(input,facility,prepared,integer(tail[2]),integer(tail[3]));
  }
  if (cmd==="shift-audit") return activeCut(input,facility,integer(tail[1]),integer(tail[2]),integer(tail[3]));
  if (cmd==="circuit-review") return effectOfCircuit(input,facility,integer(tail[1]),integer(tail[2]));
  if (cmd==="shifts") return shifts(input,facility,integer(tail[1]),integer(tail[2]),integer(tail[3]));
  if (cmd==="blackout") return blackout(input,facility,integer(tail[1]),integer(tail[2]),tail[3].split(",").map(integer));
  if (cmd==="change-receipt") return rehearsalChange(receipt(await json(tail[1],DATA)),input,facility,integer(tail[2]),find);
  if (cmd==="recover") return recoveryWindow(input,facility,integer(tail[1]),integer(tail[2]),integer(tail[3]));
  if (cmd==="source") return sourceReferences(input,facility,tail[1],integer(tail[2]));
  return plan(input,facility);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(data=>console.log(JSON.stringify(data))).catch((error:unknown)=>{
    console.error(error instanceof Error ? error.message : "could not inspect rehearsal materials");
    process.exitCode=1;
  });
}
