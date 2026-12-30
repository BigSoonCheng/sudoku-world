'use strict';
// Capture the same deterministic frame function used by the in-game gallery.
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  const browser=await chromium.launch({executablePath,headless:true,args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:480,height:390},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const out=path.resolve('test-results/pet-motion/unicorn-frames');fs.mkdirSync(out,{recursive:true});
  const stage=Number(process.argv[3]??4);
  try {
    await page.route('**/__pet-motion-capture',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0;background:#edf6f2;font:17px sans-serif}canvas{width:480px;height:350px}#label{text-align:center;height:40px;color:#365548}</style><canvas></canvas><div id="label"></div>'}));
    await page.goto('http://127.0.0.1:5173/__pet-motion-capture');
    await page.evaluate(async(stage)=>{
      window.motion=await import('/src/legacy/pet-art.js');
      await window.motion.preparePetSprite('unicorn',stage);
    },stage);
    const actions=[['idle','待机'],['walk','走路'],['run','奔跑'],['fly','飞翔'],['feed','喂养'],['pet','抚摸互动'],['jump','跳跃'],['rest','休息'],['play','玩球'],['treasure','寻宝'],['battle','战斗'],['evolve','升级']];
    let n=0;
    for(const [action,label]of actions) {
      if(process.argv[2] && process.argv[2] !== action) { n += 25; continue; }
      for(let i=0;i<25;i++) {
      const data=await page.evaluate(({action,label,t,stage})=>{
        const canvas=document.querySelector('canvas');window.motion.drawPetMotionFrame(canvas,'unicorn',stage,action,t);
        const ctx=canvas.getContext('2d');ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#edf6f2';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.restore();
        document.querySelector('#label').textContent=label;
        return canvas.toDataURL('image/png').split(',')[1];
      },{action,label,t:i*.066,stage});
      fs.writeFileSync(path.join(out,String(n++).padStart(3,'0')+'.png'),Buffer.from(data,'base64'));
      }
    }
    const manifest={frames:n,fps:15,actions:actions.map(a=>a[1]),errors};
    fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
    console.log(JSON.stringify({directory:out,...manifest}));
    if(errors.length)process.exitCode=1;
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
