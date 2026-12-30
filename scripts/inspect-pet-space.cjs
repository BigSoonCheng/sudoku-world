'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/pet-spatial');
(async()=>{
  fs.mkdirSync(out,{recursive:true});
  const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  const browser=await chromium.launch({headless:true,executablePath});
  try {
    const page=await browser.newPage({viewport:{width:1150,height:780}});
    await page.route('**/__pet-space',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:20px;background:#f3f5ee;font:15px sans-serif;color:#34533e}h2{margin:0 0 16px}main{display:grid;grid-template-columns:repeat(3,350px);gap:16px}figure{margin:0}canvas{display:block;width:350px;height:280px;border-radius:16px}figcaption{padding:8px;text-align:center}</style><h2>宠物庭院 · 远中近景与空中漫游</h2><main></main>'}));
    await page.goto('http://127.0.0.1:5173/__pet-space');
    await page.evaluate(async()=>{window.motion=await import('/src/legacy/pet-art.js');});
    const shots=[['dragon','飞龙 · 起飞',1.5],['dragon','飞龙 · 远景巡航',8],['dragon','飞龙 · 中景翱翔',14],['dragon','飞龙 · 降落',21.5],['phoenix','凤凰 · 起飞',3],['phoenix','凤凰 · 中景转弯',12.5]];
    for(const [kind,label,t]of shots) await page.evaluate(async({kind,label,t})=>{
      await window.motion.preparePetSprite(kind,4);
      const figure=document.createElement('figure'),canvas=document.createElement('canvas'),caption=document.createElement('figcaption');
      caption.textContent=label;figure.append(canvas,caption);document.querySelector('main').append(figure);window.motion.drawPetMotionFrame(canvas,kind,4,'fly',t);
    },{kind,label,t});
    await page.screenshot({path:path.join(out,'飞行远中近景.png'),fullPage:true});
    await page.evaluate(()=>{document.querySelector('main').replaceChildren();const c=document.createElement('canvas');c.id='flight';document.querySelector('main').append(c);});
    await page.evaluate(async()=>window.motion.preparePetSprite('dragon',4));
    const frames=path.join(out,'flight-frames');fs.mkdirSync(frames,{recursive:true});
    for(let i=0;i<138;i++) {
      const data=await page.evaluate(t=>{const c=document.querySelector('canvas');window.motion.drawPetMotionFrame(c,'dragon',4,'fly',t);return c.toDataURL().split(',')[1];},i/6);
      fs.writeFileSync(path.join(frames,String(i).padStart(3,'0')+'.png'),Buffer.from(data,'base64'));
    }
    console.log(JSON.stringify({out,frames:138}));
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
