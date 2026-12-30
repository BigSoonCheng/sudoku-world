'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('./helpers/server.cjs');
const artifacts = path.join(__dirname, '..', 'test-results');
const kinds = ['dog', 'cat', 'chick', 'horse', 'unicorn', 'phoenix', 'dragon'];

async function fixture(t, forceCanvas = false) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-pets-'));
  const service = await startServer(path.join(directory, 'pets.sqlite'));
  const executablePath = process.env.SUDOKU_BROWSER_PATH || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  ].find(filename => fs.existsSync(filename));
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport: { width: 393, height: 852 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().endsWith('.webp') && !response.ok()) errors.push('Image request failed: ' + response.url());
  });
  t.after(async () => {
    await browser.close(); await service.stop();
    fs.rmSync(directory, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  fs.mkdirSync(artifacts, { recursive: true });
  const created = await fetch(service.base + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '宠物图片测试', password: 'pet-images-test-pass' })
  }).then(response => response.json());
  const levels = [2, 5, 3, 7, 9, 7, 9];
  const pets = Object.fromEntries(kinds.map((kind, i) => [kind, { lv: levels[i], exp: kind === 'dog' ? 190 : 0, at: Date.now() }]));
  const seed = await fetch(service.base + '/api/me', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + created.token },
    body: JSON.stringify({ user: { ...created.user, expLevel: 1, coins: 20000, pets, petActive: 'dog', food: { biscuit: 2, meat: 1, fruit: 1 } } })
  });
  assert.equal(seed.status, 200);
  await page.addInitScript(({ token, forceCanvas }) => {
    localStorage.setItem('sudoku_world_session', token);
    if (forceCanvas) {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return String(type).startsWith('webgl') ? null : getContext.call(this, type, ...args);
      };
    }
    window.__petPoses = [];
    const uniform = WebGLRenderingContext.prototype.uniformMatrix3fv;
    WebGLRenderingContext.prototype.uniformMatrix3fv = function(location, transpose, data) {
      if (data.length === 288) { window.__petPoses.push([...data]); if (window.__petPoses.length > 80) window.__petPoses.shift(); }
      return uniform.call(this, location, transpose, data);
    };
    window.__petDraws = {};
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(image, ...args) {
      if (this.canvas.parentElement?.id && (image instanceof HTMLCanvasElement || image instanceof HTMLImageElement && image.src.includes('-motion-'))) {
        const [x,y,w,h]=args.slice(-4),m=this.getTransform(),dpr=window.devicePixelRatio||1;
        const point=m.transformPoint(new DOMPoint(x+w*.5,y+h*.5));
        window.__petDraws[this.canvas.parentElement.id] = { rendered: true, args, x:point.x/dpr, y:point.y/dpr };
      }
      return drawImage.call(this, image, ...args);
    };
  }, { token: created.token, forceCanvas });
  await page.goto(service.base);
  await page.locator('#page-me.active').waitFor();
  return { page, service, token: created.token, levels };
}

async function profile(page) {
  return page.evaluate(async () => {
    await window.SudokuApi.flushProfile();
    return (await fetch('/api/me', { headers: { Authorization: 'Bearer ' + localStorage.getItem('sudoku_world_session') } }).then(response => response.json())).user;
  });
}

async function assertYard(page, id, kind, stage) {
  await page.waitForFunction(({ id, kind, stage }) => {
    const draw = window.__petDraws[id];
    const canvas = document.querySelector('#' + id + ' canvas');
    return draw?.rendered && canvas?.dataset.petKind === kind && canvas?.dataset.petStage === String(stage) && (stage === 5 ? canvas.dataset.petRenderer === 'sprite-sequence' : Number(canvas.dataset.petBones) >= 13);
  }, { id, kind, stage });
  assert.equal(await page.locator('#' + id + ' canvas').getAttribute('data-pet-stage'), String(stage));
}

test('all 35 new pet forms load, gallery previews preserve ownership and mobile layout fits', { timeout: 90000 }, async t => {
  const { page } = await fixture(t);
  await page.locator('.tab[data-tab="shop"]').click();
  assert.equal(await page.locator('[data-preview-pet]').count(), 7);
  const before = await profile(page);
  for (const kind of kinds) {
    await page.locator('[data-preview-pet="' + kind + '"]').click();
    for (let stage = 0; stage < 5; stage++) {
      await page.locator('#modal [data-preview-stage="' + stage + '"]').click();
      await page.waitForFunction(() => {
        const images = [...document.querySelectorAll('#modal img')];
        const canvas = document.querySelector('#modal .pet-art-preview canvas');
        return images.length === 5 && images.every(image => image.complete && image.naturalWidth > 0) && (canvas?.dataset.petStage === '5' ? canvas.dataset.petRenderer === 'sprite-sequence' : Number(canvas?.dataset.petBones) >= 13);
      });
      const image = page.locator('#modal .pet-art-preview canvas');
      assert.equal(await image.getAttribute('data-pet-kind'), kind);
      assert.equal(await image.getAttribute('data-pet-stage'), String(stage + 1));
      assert.match(await image.getAttribute('data-pet-renderer'), stage === 4 ? /^sprite-sequence$/ : /^(webgl|canvas)-skin$/);
    }
    if (kind === 'dragon') await page.screenshot({ path: path.join(artifacts, 'pet-dragon-preview-mobile.png'), animations: 'disabled' });
    await page.locator('#modal .modal-btns button').click();
  }
  const after = await profile(page);
  assert.deepEqual(after.pets, before.pets);
  assert.equal(after.coins, before.coins);
  assert.equal(after.petActive, before.petActive);
  await page.locator('[data-preview-pet="unicorn"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(artifacts, 'pet-shop-mobile.png'), animations: 'disabled' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.locator('.tab[data-tab="me"]').click();
  await page.locator('#mePets').click();
  for (const kind of kinds) {
    if (kind !== 'dog') await page.locator('[data-act-pet="' + kind + '"]').click();
    const user = await profile(page);
    await assertYard(page, 'homeYard', kind, Math.floor((user.pets[kind].lv - 1) / 2) + 1);
    assert.equal(await page.locator('#page-me [data-pet-preview]').count(), 5);
    assert.equal(await page.evaluate(() => document.querySelector('#page-me').scrollWidth > document.querySelector('#page-me').clientWidth), false);
  }
  await page.locator('#page-me').evaluate(element => element.scrollTop = 0);
  await page.screenshot({ path: path.join(artifacts, 'pet-home-dragon-mobile.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await assertYard(page, 'homeYard', 'dragon', 5);
  await page.screenshot({ path: path.join(artifacts, 'pet-home-desktop.png'), animations: 'disabled' });
});

test('feeding evolves the image, persists progress, and new pets appear in peak and world games', { timeout: 90000 }, async t => {
  const { page } = await fixture(t);
  await page.locator('#mePets').click();
  await assertYard(page, 'homeYard', 'dog', 1);
  await page.locator('[data-feed="biscuit"]').click();
  await page.waitForFunction(async () => {
    await window.SudokuApi.flushProfile();
    const data = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + localStorage.getItem('sudoku_world_session') } }).then(response => response.json());
    return data.user.pets.dog.lv === 3;
  }, null, { timeout: 20000, polling: 300 });
  await assertYard(page, 'homeYard', 'dog', 2);
  const fed = await profile(page);
  assert.equal(fed.food.biscuit, 1);
  assert.equal(fed.pets.dog.fed.n, 1);
  assert.equal(fed.coins, 20000);
  await page.locator('[data-pet-preview="4"]').click();
  assert.equal(await page.locator('#modal .pet-art-preview canvas').getAttribute('data-pet-stage'), '5');
  assert.match(await page.locator('.pet-preview-name').innerText(), /成长预览/);
  await page.locator('#modal .modal-btns button').click();
  assert.equal((await profile(page)).pets.dog.lv, 3);
  await page.locator('#homePet [data-yact="ball"]').click();
  await page.locator('#page-me').evaluate(element => element.scrollTop = 0);
  await page.screenshot({ path: path.join(artifacts, 'pet-evolved-home-mobile.png'), animations: 'disabled' });
  await page.reload();
  await page.locator('#page-me.active').waitFor();
  assert.equal((await profile(page)).pets.dog.lv, 3);
  await page.locator('.tab[data-tab="peak"]').click();
  await page.locator('#peakSelect [data-lv="0"]').click();
  await assertYard(page, 'peakYard', 'dog', 2);
  await page.screenshot({ path: path.join(artifacts, 'pet-peak-mobile.png'), animations: 'disabled' });
  await page.locator('.tab[data-tab="world"]').click();
  await page.locator('#lanLobby [data-vs="ai"]').click();
  await page.locator('#lanMatch').click();
  await page.locator('#lanConfirm').waitFor();
  await page.locator('#lanLobby .chip.lv[data-lv="0"]').click();
  await page.locator('#lanLobby .chip.room[data-room="1"]').click();
  await page.locator('#lanConfirm').click();
  await assertYard(page, 'lanYard', 'dog', 2);
  await page.screenshot({ path: path.join(artifacts, 'pet-world-mobile.png'), animations: 'disabled' });
  assert.equal((await profile(page)).pets.dog.lv, 3);
});

test('unicorn action previews use articulated limbs and eyelids without changing player data', { timeout: 90000 }, async t => {
  const {page}=await fixture(t);
  const before=await profile(page);
  await page.locator('.tab[data-tab="shop"]').click();
  await page.locator('[data-preview-pet="unicorn"]').click();
  await page.locator('#modal [data-preview-stage="0"]').click();
  const canvas=page.locator('#modal .pet-art-preview canvas');
  for(const action of ['idle','walk','feed','pet','jump','play','treasure','evolve']) {
    await page.locator('#modal [data-motion="'+action+'"]').click();
    await page.waitForFunction(action=>document.querySelector('#modal canvas')?.dataset.petAction===action,action);
    const frame=await canvas.evaluate(c=>c.toDataURL());
    await page.waitForFunction(frame=>document.querySelector('#modal canvas').toDataURL()!==frame,frame);
    if(action==='walk') {
      await page.waitForFunction(()=>window.__petPoses.length>=25);
      const poses=await page.evaluate(()=>window.__petPoses.slice(-20));
      const relative=poses.map(p=>p[3*9+1]-p[0*9+1]);
      assert.ok(Math.max(...relative)-Math.min(...relative)>.04,'leg rotates relative to body in the actual renderer');
    }
    if(action==='pet')await page.waitForFunction(()=>Number(document.querySelector('#modal canvas').dataset.petBlink)>.9);
    if(['walk','pet','feed','jump'].includes(action)) await canvas.screenshot({path:path.join(artifacts,'pet-unicorn-'+action+'.png')});
  }
  const after=await profile(page);
  assert.deepEqual(after.pets,before.pets);assert.equal(after.coins,before.coins);assert.deepEqual(after.food,before.food);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});

test('food is awarded after chewing and navigation cannot give experience to a different pet', { timeout: 90000 }, async t => {
  const {page}=await fixture(t);
  await page.locator('#mePets').click();
  const before=await profile(page);
  await page.locator('[data-feed="biscuit"]').click();
  await page.waitForFunction(()=>document.querySelector('#homeYard canvas')?.dataset.petAction==='feed');
  const chewing=await profile(page);
  assert.equal(chewing.pets.dog.lv,before.pets.dog.lv,'experience is not granted at first contact with food');
  await page.locator('[data-act-pet="cat"]').click();
  assert.equal((await profile(page)).petActive,'dog','cannot switch the pet mid-meal');
  await page.locator('.tab[data-tab="shop"]').click();
  await page.waitForFunction(async()=>{
    await window.SudokuApi.flushProfile();
    const data=await fetch('/api/me',{headers:{Authorization:'Bearer '+localStorage.getItem('sudoku_world_session')}}).then(r=>r.json());
    return data.user.pets.dog.lv===3;
  },null,{timeout:20000,polling:200});
  const after=await profile(page);assert.equal(after.food.biscuit,before.food.biscuit-1);assert.deepEqual(after.pets.cat,before.pets.cat);
});

test('browsers without WebGL retain articulated canvas animation', { timeout: 90000 },async t=>{
  const {page}=await fixture(t,true);
  await page.locator('.tab[data-tab="shop"]').click();
  await page.locator('[data-preview-pet="unicorn"]').click();
  await page.locator('#modal [data-preview-stage="0"]').click();
  await page.locator('#modal [data-motion="walk"]').click();
  await page.waitForFunction(()=>document.querySelector('#modal canvas')?.dataset.petRenderer==='canvas-skin');
  const first=await page.locator('#modal canvas').evaluate(c=>c.toDataURL());
  await page.waitForFunction(first=>document.querySelector('#modal canvas').toDataURL()!==first,first);
  await page.locator('#modal [data-motion="pet"]').click();
  await page.waitForFunction(()=>Number(document.querySelector('#modal canvas').dataset.petBlink)>.9);
  await page.locator('#modal canvas').screenshot({path:path.join(artifacts,'pet-canvas-fallback.png')});
});

test('all seven final forms play ten original action sequences, including without WebGL', { timeout: 180000 }, async t => {
  const {page}=await fixture(t,true);
  const before=await profile(page);
  await page.locator('.tab[data-tab="shop"]').click();
  const clips = {walk:'walk',run:'run',fly:'fly',jump:'jump',rest:'rest',play:'play',pet:'interact',feed:'feed',treasure:'treasure',battle:'fight'};
  for (const kind of kinds) {
    await page.locator('[data-preview-pet="'+kind+'"]').click();
    assert.equal(await page.locator('#modal canvas').getAttribute('data-pet-stage'),'5');
    for (const [action,clip] of Object.entries(clips)) {
      await page.locator('#modal [data-motion="'+action+'"]').click();
      await page.waitForFunction(({action,clip})=>{
        const c=document.querySelector('#modal canvas');
        return c?.dataset.petRenderer==='sprite-sequence' && c.dataset.petAction===action && c.dataset.petClip===clip && c.dataset.petLoading==='false';
      },{action,clip});
      const first=await page.locator('#modal canvas').evaluate(c=>({index:c.dataset.petFrame,pixels:c.toDataURL()}));
      await page.waitForFunction(first=>{
        const c=document.querySelector('#modal canvas');
        return c.dataset.petFrame!==first.index && c.toDataURL()!==first.pixels;
      },first);
      if(kind==='unicorn' && ['walk','run'].includes(action)) {
        const used=await page.evaluate(async()=>{
          const frames=[]; const start=performance.now();
          while(performance.now()-start<750) {frames.push(Number(document.querySelector('#modal canvas').dataset.petSourceFrame));await new Promise(r=>setTimeout(r,35));}
          return frames;
        });
        assert.ok(!used.includes(3),'wrong horse image never plays as unicorn');
        if(action==='run')assert.ok(!used.includes(2));
      }
    }
    await page.screenshot({path:path.join(artifacts,'pet-final-'+kind+'-mobile.png'),animations:'disabled'});
    await page.locator('#modal .modal-btns button').click();
  }
  const after=await profile(page);
  assert.deepEqual(after.pets,before.pets);assert.deepEqual(after.food,before.food);assert.equal(after.coins,before.coins);assert.equal(after.petActive,before.petActive);
});

test('final-form feeding and petting play the new clips in the yard and in both game modes', {timeout:90000}, async t=>{
  const {page}=await fixture(t);
  await page.locator('#mePets').click();
  await page.locator('[data-act-pet="unicorn"]').click();
  await assertYard(page,'homeYard','unicorn',5);
  const canvas=page.locator('#homeYard canvas');
  const petPosition=await page.evaluate(()=>({x:window.__petDraws.homeYard.x,y:window.__petDraws.homeYard.y}));
  await canvas.click({position:petPosition});
  await page.waitForFunction(()=>{
    const c=document.querySelector('#homeYard canvas');return c?.dataset.petClip==='interact'&&c.dataset.petAction==='pet';
  });
  await page.waitForFunction(()=>document.querySelector('#homeYard canvas')?.dataset.petAction!=='pet');
  const destination=await canvas.evaluate(c=>({x:window.__petDraws.homeYard.x<c.clientWidth/2?c.clientWidth-20:20,y:c.clientHeight-12}));
  await canvas.click({position:destination});
  await page.waitForFunction(()=>['run','fly'].includes(document.querySelector('#homeYard canvas')?.dataset.petAction));
  const before=await profile(page);
  await page.locator('[data-feed="biscuit"]').click();
  await page.waitForFunction(()=>document.querySelector('#homeYard canvas')?.dataset.petClip==='feed');
  assert.equal((await profile(page)).pets.unicorn.exp,before.pets.unicorn.exp);
  await page.waitForFunction(async()=>{
    await window.SudokuApi.flushProfile();
    const data=await fetch('/api/me',{headers:{Authorization:'Bearer '+localStorage.getItem('sudoku_world_session')}}).then(r=>r.json());
    return data.user.pets.unicorn.exp>0;
  },null,{timeout:20000,polling:200});
  await page.locator('#homePet [data-yact="ball"]').click();
  await page.waitForFunction(()=>document.querySelector('#homeYard canvas')?.dataset.petClip==='play',null,{timeout:20000});
  await page.locator('.tab[data-tab="peak"]').click();
  await page.locator('#peakSelect [data-lv="0"]').click();
  await assertYard(page,'peakYard','unicorn',5);
  await page.locator('.tab[data-tab="world"]').click();
  await page.locator('#lanLobby [data-vs="ai"]').click();
  await page.locator('#lanMatch').click();await page.locator('#lanConfirm').waitFor();
  await page.locator('#lanLobby .chip.lv[data-lv="0"]').click();await page.locator('#lanLobby .chip.room[data-room="1"]').click();await page.locator('#lanConfirm').click();
  await assertYard(page,'lanYard','unicorn',5);
});

test('dragon soars through three depth planes, lands for food, and preserves progress during preview', {timeout:90000},async t=>{
  const {page}=await fixture(t);
  await page.locator('#mePets').click();
  await page.locator('[data-act-pet="dragon"]').click();
  await assertYard(page,'homeYard','dragon',5);
  await page.locator('#homePet [data-yact="roam"]').click();
  const samples=await page.evaluate(async()=>{
    const samples=[],start=performance.now();
    while(performance.now()-start<24000){
      const canvas=document.querySelector('#homeYard canvas');
      samples.push({at:performance.now()-start,x:+canvas.dataset.petScreenX,y:+canvas.dataset.petScreenY,depth:+canvas.dataset.petDepth,altitude:+canvas.dataset.petAltitude,scale:+canvas.dataset.petScale,phase:canvas.dataset.petFlightPhase,action:canvas.dataset.petAction});
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    return samples;
  });
  assert.ok(Math.min(...samples.map(s=>s.depth))<.25);
  assert.ok(Math.max(...samples.map(s=>s.depth))>.8);
  assert.ok(Math.max(...samples.map(s=>s.scale))/Math.min(...samples.map(s=>s.scale))>1.55);
  assert.ok(Math.max(...samples.map(s=>s.altitude))>.8);
  assert.ok(samples.some(s=>s.phase==='takeoff')&&samples.some(s=>s.phase==='soaring')&&samples.some(s=>s.phase==='landing'));
  for(let i=1;i<samples.length;i++)if(samples[i].at-samples[i-1].at<100){
    assert.ok(Math.abs(samples[i].x-samples[i-1].x)<14,'no teleport at turns');
    assert.ok(Math.abs(samples[i].scale-samples[i-1].scale)<.025,'perspective size changes continuously');
  }
  const output=path.join(artifacts,'pet-spatial');fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'yard-flight-samples.json'),JSON.stringify(samples));
  await page.locator('#homePet [data-yact="roam"]').click();
  await page.waitForFunction(()=>+document.querySelector('#homeYard canvas').dataset.petAltitude>.55);
  await page.screenshot({path:path.join(output,'飞龙庭院-手机.png'),fullPage:true});
  const before=await profile(page);
  await page.locator('[data-feed="biscuit"]').click();
  await page.waitForFunction(()=>document.querySelector('#homeYard canvas')?.dataset.petAction==='feed',null,{timeout:20000});
  assert.ok(Number(await page.locator('#homeYard canvas').getAttribute('data-pet-altitude'))<.055,'pet lands before chewing');
  assert.equal((await profile(page)).pets.dragon.exp,before.pets.dragon.exp);
  await page.waitForFunction(async()=>{
    await window.SudokuApi.flushProfile();
    const data=await fetch('/api/me',{headers:{Authorization:'Bearer '+localStorage.getItem('sudoku_world_session')}}).then(r=>r.json());
    return data.user.pets.dragon.exp>0;
  },null,{timeout:15000,polling:200});
  const after=await profile(page);
  assert.equal(after.food.biscuit,before.food.biscuit-1);assert.deepEqual(after.pets.unicorn,before.pets.unicorn);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});
