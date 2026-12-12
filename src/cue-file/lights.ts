import { checkChange, whole, type Change } from "./cues.js";

const MAX_ROWS=4096;
const LEGACY=10;
const PACKED=12;

export function oldLights(rows:Change[]) {
  whole(rows.length,1,MAX_ROWS,"lighting sheet count is outside supported range");
  const output=Buffer.alloc(LEGACY*rows.length);
  for (const [i,value] of rows.entries()) {
    const row=checkChange(value);
    const pos=i*LEGACY;
    output.writeUInt16BE(row.station,pos);
    output.writeUInt16BE(row.scene,pos+2);
    output.writeUInt16BE(row.start,pos+4);
    output.writeUInt16BE(row.duration,pos+6);
    output.writeUInt16BE(row.level,pos+8);
  }
  return output;
}

export function readOld(bytes:Buffer) {
  if (!bytes.length || bytes.length%LEGACY || bytes.length>LEGACY*MAX_ROWS) throw new RangeError("legacy lighting record is incomplete");
  const rows=[];
  for (let pos=0;pos<bytes.length;pos+=LEGACY) {
    rows.push(checkChange({station:bytes.readUInt16BE(pos),scene:bytes.readUInt16BE(pos+2),start:bytes.readUInt16BE(pos+4),
      duration:bytes.readUInt16BE(pos+6),level:bytes.readUInt16BE(pos+8)}));
  }
  return rows;
}

export type Run={base:Change;count:number;stride:number};

function validate(run:Run) {
  checkChange(run.base);
  whole(run.count,1,512,"invalid lighting repetition count");
  const {start,duration}=run.base;
  whole(run.stride,1,255,"invalid lighting repetition interval");
  if (start+(run.count-1)*run.stride+duration>3600) throw new RangeError("lighting schedule exceeds rehearsal block");
  return run;
}

export function compactLights(runs:Run[]) {
  whole(runs.length,1,MAX_ROWS,"encoded lighting run count outside bounds");
  let total=0;
  const output=Buffer.alloc(PACKED*runs.length);
  for (const [i,value] of runs.entries()) {
    const {base,count,stride}=validate(value);
    total+=count;
    if (total>MAX_ROWS) throw new RangeError("expanded lighting sheet outside limits");
    const pos=i*PACKED;
    output.writeUInt16LE(base.station,pos);
    output.writeUInt16LE(base.scene,pos+2);
    output.writeUInt16LE(base.start,pos+4);
    output.writeUInt16LE(base.duration,pos+6);
    output[pos+8]=base.level;
    output[pos+9]=stride;
    output.writeUInt16LE(count,pos+10);
  }
  return output;
}

export function readCompact(bytes:Buffer) {
  if (!bytes.length || bytes.length%PACKED || bytes.length>MAX_ROWS*PACKED) throw new RangeError("compact lighting record is incomplete");
  const rows:Change[]=[];
  for (let pos=0;pos<bytes.length;pos+=PACKED) {
    const {base,count,stride}=validate({
      base:{station:bytes.readUInt16LE(pos),scene:bytes.readUInt16LE(pos+2),start:bytes.readUInt16LE(pos+4),
        duration:bytes.readUInt16LE(pos+6),level:bytes[pos+8]},stride:bytes[pos+9],count:bytes.readUInt16LE(pos+10),
    });
    if (rows.length+count>MAX_ROWS) throw new RangeError("expanded lighting sheet outside limits");
    for (let repeat=0;repeat<count;repeat++) {
      rows.push({...base,start:base.start+repeat*stride});
    }
  }
  return rows;
}
