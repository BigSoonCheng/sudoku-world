'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const sharp=require('sharp');
const cache=require('../frontend/src/generated/pets/sequences-cache.json');
const report=require('../frontend/src/generated/pets/sequences-report.json');
const {COUNTS}=require('../scripts/prepare-pet-sequences.cjs');
const core=import('../frontend/src/legacy/pet-sequence-core.mjs');
const dir=path.join(__dirname,'../frontend/src/generated/pets');

test('all seven species provide registered transparent sheets for ten distinct actions',async()=>{
  assert.equal(Object.keys(cache).length,7);assert.equal(report.sourceFrames,322);assert.equal(report.parts,64);
  assert.equal(report.playableFrames,319);assert.equal(report.excluded.length,3);
  for(const [kind,motion] of Object.entries(cache))for(const [action,clip]of Object.entries(motion.clips)) {
    assert.equal(Object.keys(motion.clips).length,10);assert.ok(clip.count>=4&&clip.count<=COUNTS[action]);
    assert.deepEqual(clip.sourceFrames,[...new Set(clip.sourceFrames)].sort((a,b)=>a-b));
    const sheet=sharp(path.join(dir,kind+'-motion-'+action+'.webp')),meta=await sheet.metadata();
    assert.equal(meta.width,motion.width*clip.count);assert.equal(meta.height,motion.height);assert.equal(meta.hasAlpha,true);
    const frames=await Promise.all([0,1].map(i=>sheet.clone().extract({left:i*motion.width,top:0,width:motion.width,height:motion.height}).raw().toBuffer()));
    assert.notDeepEqual(frames[0],frames[1],kind+'/'+action+' must contain different artwork');
  }
  assert.deepEqual(cache.unicorn.clips.walk.sourceFrames,[1,2,4,5,6]);
  assert.deepEqual(cache.unicorn.clips.run.sourceFrames,[1,4,5,6]);
  assert.deepEqual(cache.dragon.flightPhases,{takeoff:[1,4,2],soaring:[2,3,6],distant:[5,6,2],landing:[6,3,1]});
});

test('frame playback wraps loops, completes one-shots and replays gallery previews',async()=>{
  const {samplePetSequence}=await core;
  for(const motion of Object.values(cache))for(const action of ['idle','walk','run','fly','jump','rest','play','pet','interact','feed','treasure','battle','evolve']) {
    const first=samplePetSequence(motion,action,0),seen=new Set();
    for(let t=0;t<8;t+=.037) {
      const s=samplePetSequence(motion,action,t,{preview:true});
      assert.ok(s.index>=0&&s.index<s.clip.count);seen.add(s.index);
      assert.ok(s.nextIndex>=0&&s.nextIndex<s.clip.count);assert.ok(s.blend>=0&&s.blend<=1);
    }
    assert.equal(seen.size,first.clip.count,action+' reaches every valid source frame');
  }
  const m=cache.dog;
  assert.equal(samplePetSequence(m,'walk',.9).index,0);
  assert.equal(samplePetSequence(m,'play',50).index,3);assert.equal(samplePetSequence(m,'play',50).done,true);
  assert.equal(samplePetSequence(m,'jump',0,{progress:.99}).index,3);
  assert.equal(samplePetSequence(m,'feed',NaN).index,0);
});

test('dragon flight uses takeoff, cruising, distant and landing frames without looping through ground poses',async()=>{
  const {samplePetSequence}=await core, motion=cache.dragon;
  const sample=(phase,progress)=>samplePetSequence(motion,'fly',0,{flightPhase:phase,flightProgress:progress});
  assert.equal(sample('takeoff',0).sourceFrame,1);
  assert.equal(sample('takeoff',.5).sourceFrame,4);
  assert.equal(sample('takeoff',.999).sourceFrame,2);
  assert.equal(sample('soaring',0).sourceFrame,2);
  assert.equal(sample('distant',0).sourceFrame,5);
  assert.equal(sample('landing',0).sourceFrame,6);
  assert.equal(sample('landing',.5).sourceFrame,3);
  assert.equal(sample('landing',1).sourceFrame,1);
  assert.equal(sample('landing',.9).blend,0);
  assert.equal(sample('soaring',1).sourceFrame,2);
});

test('actual yard actions distinguish locomotion, rest and every interaction priority',async()=>{
  const {yardPetAction:a}=await core;
  assert.equal(a({moving:1}),'walk');assert.equal(a({moving:1,running:true}),'run');assert.equal(a({moving:1,flying:true}),'fly');
  assert.equal(a({task:'sit',flying:true}),'rest');assert.equal(a({battleT:1}),'battle');
  assert.equal(a({moving:1,running:true,battleT:1}),'battle');
  assert.equal(a({task:'catch',moving:1,running:true}),'run');assert.equal(a({task:'retrieve'}),'treasure');
  assert.equal(a({task:'eat',moving:1,playT:1}),'feed');assert.equal(a({task:'pet',playT:1}),'pet');
  assert.equal(a({playT:1,jumping:true}),'play');assert.equal(a({jumping:true}),'jump');assert.equal(a({landT:.2}),'jump');
  assert.equal(a({task:'eat',evolveT:1}),'evolve');assert.equal(a({}),'idle');
});

test('backdrop cleanup removes exterior grey blocks while keeping coloured feathers and enclosed white eyes',async()=>{
  const {removeNeutralBackdrop}=require('../scripts/prepare-pet-sequences.cjs');
  const size=12,pixels=Buffer.alloc(size*size*4);
  for(let y=2;y<10;y++)for(let x=2;x<10;x++) {
    const p=(y*size+x)*4;pixels[p]=255;pixels[p+1]=100;pixels[p+2]=20;pixels[p+3]=255;
  }
  for(const [x,y,value]of [[0,5,160],[1,5,210],[5,5,255]]) {
    const p=(y*size+x)*4;pixels[p]=pixels[p+1]=pixels[p+2]=value;pixels[p+3]=255;
  }
  const input=await sharp(pixels,{raw:{width:size,height:size,channels:4}}).png().toBuffer();
  const output=await sharp(await removeNeutralBackdrop(input)).raw().toBuffer();
  assert.equal(output[(5*size+0)*4+3],0);assert.equal(output[(5*size+1)*4+3],0);
  assert.equal(output[(5*size+5)*4+3],255);assert.equal(output[(5*size+4)*4+3],255);
});
