import test from 'node:test';
import assert from 'node:assert/strict';
import {ReplayBuffer} from '../js/monitors/popup-review.js';
test('10초 순환과 애매함 전후 3초가 다른 사건과 섞이지 않는다',()=>{
  const ring=new ReplayBuffer();
  for(let i=0;i<=15000;i+=200)ring.push(i,'frame');
  assert.equal(ring.frames[0].at,5000);
  const first=ring.mark(15000,'one');
  for(let i=15200;i<=20000;i+=200)ring.push(i,'frame');
  assert.equal(first.frames[0].at,12000);
  assert.equal(first.frames.at(-1).at,18000);
  assert.equal(ring.mark(20000,'two').frames[0].at,17000);
  ring.reset();
  assert.equal(ring.event,null);
  assert.equal(ring.frames.length,0);
});
