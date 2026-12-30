'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rigs = require('../pets/rigs.cjs');
const cache = JSON.parse(fs.readFileSync(path.join(__dirname,'../frontend/src/generated/pets/cache.json'),'utf8'));
const core = import('../frontend/src/legacy/pet-rig-core.mjs');
const actions = ['idle','walk','feed','pet','jump','play','treasure','evolve'];
const forms = Object.entries(rigs).flatMap(([kind,stages])=>stages.map((rig,i)=>({kind,stage:i+1,rig,...cache[kind+'-'+(i+1)]})));

test('all 35 pet rigs have valid anatomical skin weights and finite action poses',async()=>{
  const {compilePetRig,posePetRig,previewPetAnimation}=await core;
  assert.equal(forms.length,35);
  for(const art of forms) {
    const rig=compilePetRig(art,28),label=art.kind+'-'+art.stage;
    assert.ok(rig.bones.length>=13&&rig.bones.length<=32,label);
    assert.equal(rig.layers.length,rig.legs.length+1,label);
    for(const layer of rig.layers) {
      assert.ok(layer.vertices.length>0&&layer.indices.length>0,label);
      for(let i=0;i<layer.vertices.length;i+=12) {
        let total=0;
        for(let b=0;b<4;b++) {
          assert.ok(layer.vertices[i+4+b]>=0&&layer.vertices[i+4+b]<rig.bones.length,label);
          const weight=layer.vertices[i+8+b];assert.ok(Number.isFinite(weight)&&weight>=0,label);total+=weight;
        }
        assert.ok(Math.abs(total-1)<.00001,label+' normalized weights');
      }
    }
    for(const action of actions)for(const t of [0,.09,.32,.65,1.18,2.65]) {
      const pose=posePetRig(rig,previewPetAnimation(action,t));
      assert.ok([...pose.matrices].every(Number.isFinite),label+' '+action);
      assert.ok(pose.eyeClose>=0&&pose.eyeClose<=1);
    }
  }
});

test('walking moves alternating feet relative to the torso for every growth form',async()=>{
  const {compilePetRig,posePetRig,previewPetAnimation,samplePetJoints}=await core;
  for(const art of forms) {
    const rig=compilePetRig(art,20),label=art.kind+'-'+art.stage;
    const frames=[.05,.23,.42,.61].map(t=>samplePetJoints(rig,posePetRig(rig,previewPetAnimation('walk',t))));
    const motions=rig.legs.map((_,i)=>frames.map(frame=>frame.feet[i][0]-frame.body[0]));
    for(const foot of motions)assert.ok(Math.max(...foot)-Math.min(...foot)>.008,label+' independent foot movement');
    assert.ok(motions.some((foot,i)=>i>0&&foot.some((x,j)=>Math.abs((x-foot[0])-(motions[0][j]-motions[0][0]))>.007)),label+' opposing gait');
  }
});

test('feeding, petting, jumps, kicks, treasure and evolution use distinct body channels',async()=>{
  const {compilePetRig,posePetRig,previewPetAnimation,samplePetJoints}=await core;
  for(const art of forms) {
    const rig=compilePetRig(art,20),t=.64;
    const poses=Object.fromEntries(actions.map(action=>[action,posePetRig(rig,previewPetAnimation(action,t))]));
    const idle=samplePetJoints(rig,poses.idle),feed=samplePetJoints(rig,poses.feed);
    assert.ok(Math.hypot(feed.head[0]-idle.head[0],feed.head[1]-idle.head[1])>.01,art.kind+' lowers head');
    assert.ok(Math.abs(poses.feed.boneMatrices[2][4]-poses.idle.boneMatrices[2][4])>.01,art.kind+' chews');
    assert.ok(poses.pet.eyeClose>.9,art.kind+' closes eyelids');
    assert.notDeepEqual([...poses.jump.matrices],[...poses.idle.matrices]);
    assert.notDeepEqual([...poses.play.matrices],[...poses.walk.matrices]);
    assert.notDeepEqual([...poses.treasure.matrices],[...poses.feed.matrices]);
    assert.notDeepEqual([...poses.evolve.matrices],[...poses.jump.matrices]);
  }
  assert.ok(previewPetAnimation('jump',.12).jumpPrep>.5);
  assert.ok(previewPetAnimation('jump',.65).jumpAir>.9);
  assert.ok(previewPetAnimation('jump',1.25).land>.5);
  assert.ok(previewPetAnimation('idle',2.65).blink>.9);
});
