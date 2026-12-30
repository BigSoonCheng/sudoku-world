'use strict';
// Captures the actual renderer without creating users or touching the database.
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  const browser=await chromium.launch({executablePath,headless:true});
  const page=await browser.newPage({viewport:{width:1120,height:800},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const out=path.resolve('test-results/new-pet-assets');fs.mkdirSync(out,{recursive:true});
  try {
    await page.route('**/__pet-sequences',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px;background:#f3f7f8;font:15px sans-serif}h2{margin:0 0 12px;color:#365548}main{display:grid;grid-template-columns:repeat(4,264px);gap:8px}figure{margin:0;background:white;border-radius:12px;text-align:center}canvas{width:264px;height:206px}figcaption{height:28px;color:#365548}</style><h2></h2><main></main>'}));
    await page.goto('http://127.0.0.1:5173/__pet-sequences');
    await page.evaluate(async()=>{window.motion=await import('/src/legacy/pet-art.js');});
    const actions=[['idle','待机'],['walk','走路'],['run','奔跑'],['fly','飞翔'],['jump','跳跃'],['rest','休息'],['play','玩球'],['pet','抚摸互动'],['feed','喂养'],['treasure','寻宝'],['battle','战斗'],['evolve','升级']];
    const kinds={dog:'小狗',cat:'小猫',chick:'小鸡',horse:'小马',unicorn:'独角兽',phoenix:'凤凰',dragon:'飞龙'};
    for(const [kind,name]of Object.entries(kinds)) {
      await page.evaluate(async({kind,name,actions})=>{
        await window.motion.preparePetSprite(kind,4);document.querySelector('main').replaceChildren();
        document.querySelector('h2').textContent=name+' · Lv.9 新版动作';
        for(const [action,label]of actions) {
          const f=document.createElement('figure'),c=document.createElement('canvas'),caption=document.createElement('figcaption');
          f.append(c,caption);document.querySelector('main').append(f);caption.textContent=label;
          window.motion.drawPetMotionFrame(c,kind,4,action,action==='rest'?2.1:.42);
        }
      },{kind,name,actions});
      await page.screenshot({path:path.join(out,kind+'-game-actions.png'),fullPage:true});
    }
    // A short, reproducible motion sample to review actual frame playback.
    const frames=path.join(out,'unicorn-preview-frames');fs.mkdirSync(frames,{recursive:true});
    await page.evaluate(async()=>{await window.motion.preparePetSprite('unicorn',4);document.querySelector('main').replaceChildren();const f=document.createElement('figure'),c=document.createElement('canvas');f.append(c);document.querySelector('main').append(f);});
    let n=0;
    for(const [action,label]of actions.filter(a=>a[0]!=='idle')) for(let i=0;i<16;i++) {
      const data=await page.evaluate(({action,t})=>{
        const c=document.querySelector('canvas');window.motion.drawPetMotionFrame(c,'unicorn',4,action,t);
        const ctx=c.getContext('2d');ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#f3f7f8';ctx.fillRect(0,0,c.width,c.height);ctx.globalCompositeOperation='source-over';
        return c.toDataURL('image/png').split(',')[1];
      },{action,t:i*.1});
      fs.writeFileSync(path.join(frames,String(n++).padStart(3,'0')+'.png'),Buffer.from(data,'base64'));
    }
    fs.writeFileSync(path.join(frames,'manifest.json'),JSON.stringify({actions:actions.filter(a=>a[0]!=='idle'),framesPerAction:16,fps:10,errors},null,2));
    console.log(JSON.stringify({out,frames:n,errors}));if(errors.length)process.exitCode=1;
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
