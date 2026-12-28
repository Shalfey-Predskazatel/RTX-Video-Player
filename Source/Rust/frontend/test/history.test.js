import test from "node:test";
import assert from "node:assert/strict";
import {recordOutput} from "../src/lib/outputHistory.mjs";

test("output history counts generated frames, excludes holds and keeps brief dips",()=>{
  const a=recordOutput([],0,60,0);
  const b=recordOutput(a,100,60,48);
  assert.equal(recordOutput(b,499,60,1)[0].rate,12);
  assert.equal(a[0].rate,60);
  assert.deepEqual(recordOutput(b,1500,60,0).map(x=>x.slot),[0,3]);
  assert.equal(recordOutput(b,10000,120,0).length,1);
});
test("history resets on pause and inconsistent telemetry",()=>{
  let h=[];
  for(let i=0;i<60;i++) h=recordOutput(h,i*500,90,2);
  assert.equal(h.length,20);
  assert.deepEqual(recordOutput(h,30100,null,0),[]);
  assert.deepEqual(recordOutput(h,30100,22,25),[]);
  assert.deepEqual(recordOutput(h,30100,22,NaN),[]);
});
