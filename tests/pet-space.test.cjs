'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const core=import('../frontend/src/legacy/pet-space-core.mjs');

test('far, middle and near positions project to different size and floor height; clicks round trip',async()=>{
  const {projectPetSpace:p,unprojectPetSpace:u}=await core;
  for(const [w,h]of [[350,280],[240,110],[740,300]]) {
    const points=[.12,.5,.86].map(z=>p(w*.23,z,0,w,h));
    assert.ok(points[2].scale/points[0].scale>1.6);
    assert.ok(points[2].ground-points[0].ground>h*.25);
    assert.deepEqual(points.map(p=>p.zone),['far','middle','near']);
    for(const z of [.1,.4,.8]) {
      const a=p(w*.4,z,.7,w,h),b=p(w*.4,z,0,w,h),original=u(b.x,b.y,w,h);
      assert.ok(a.y<b.y);assert.equal(a.ground,b.ground);
      assert.ok(Math.abs(original.x-w*.4)<.00001);assert.ok(Math.abs(original.z-z)<.00001);
    }
  }
});

test('soaring crosses all depth planes, takes off and lands with continuous position and velocity',async()=>{
  const {createPetRoute, samplePetRoute:s}=await core;
  for(const reverse of [true,false]) {
    const start={x:180,z:.78,altitude:0},route=createPetRoute(start,350,{reverse});
    const first=s(route,0),last=s(route,route.duration);
    assert.ok(Math.abs(first.x-start.x)<1e-8);assert.ok(Math.abs(last.x-start.x)<1e-8);
    assert.ok(Math.abs(last.z-start.z)<1e-8);assert.equal(last.altitude,0);assert.equal(last.phase,'landing');
    assert.ok(Math.abs(first.vx)<.15);assert.ok(Math.abs(last.vx)<.15);
    let previous=first;const depths=new Set();
    for(let t=1/60;t<route.duration;t+=1/60){
      const p=s(route,t);assert.ok(Object.values(p).filter(v=>typeof v==='number').every(Number.isFinite));
      assert.ok(Math.abs(p.x-previous.x)<3,'no horizontal teleport');assert.ok(Math.abs(p.altitude-previous.altitude)<.014);
      assert.ok(Math.abs(p.vx-previous.vx)<3,'velocity stays continuous through turns');
      assert.ok(p.x>25&&p.x<325);assert.ok(Math.abs(p.bank)<=.12);
      depths.add(p.z<.32?'far':p.z<.69?'middle':'near');previous=p;
    }
    assert.equal(depths.size,3);assert.ok(s(route,5).altitude>.5);
  }
});

test('ground roaming stays grounded and damping behaves equally across frame rates',async()=>{
  const {createPetRoute,samplePetRoute,dampSpace}=await core;
  const route=createPetRoute({x:180,z:.78},350,{flying:false});
  for(let t=0;t<=route.duration;t+=.07)assert.equal(samplePetRoute(route,t).altitude,0);
  const run=fps=>{let value=0;for(let i=0;i<fps;i++)value=dampSpace(value,1,4,1/fps);return value;};
  assert.ok(Math.abs(run(30)-run(120))<1e-10);assert.ok(run(60)>.98&&run(60)<1);
});
