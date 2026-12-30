'use strict';
// Development-only contact sheets. No game data/account is created or modified.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
(async () => {
  const kind = process.argv[2] || 'unicorn', action = process.argv[3] || 'walk';
  const stage = Number(process.argv[4] ?? 4), all = kind === 'all';
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: all ? 1400 : 810 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.text().includes('renderer unavailable')) errors.push(m.text()); });
  try {
    await page.route('**/__pet-motion-inspection',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Pet motion inspection</title>'}));
    await page.goto('http://127.0.0.1:5173/__pet-motion-inspection');
    await page.setContent('<style>body{margin:0;background:#f2f6fa;font:16px sans-serif}#s{display:grid;grid-template-columns:repeat(4,360px)}figure{margin:0;height:400px;text-align:center}canvas{width:360px;height:365px}figcaption{height:30px}</style><main id="s"></main>');
    const result = await page.evaluate(async ({kind, action, stage, all}) => {
      const { petArtwork, drawPetSprite, preparePetSprite } = await import('/src/legacy/pet-art.js');
      const { previewPetAnimation } = await import('/src/legacy/pet-rig-core.mjs');
      const scenes = all ? ['dog','cat','chick','horse','unicorn','phoenix','dragon'].flatMap(k => [0,1,2,3,4].map(s => [k,s])) : Array.from({length:8},(_,i) => [kind,stage,i]);
      for (const [k,s,i] of scenes) {
        const figure = document.createElement('figure'), canvas = document.createElement('canvas');
        canvas.width=720; canvas.height=730; const ctx=canvas.getContext('2d'); ctx.scale(2,2);
        const t = all ? .46 : i * .18;
        const art = petArtwork(k,s); await preparePetSprite(k,s);
        const ratio = art.motion ? art.motion.width/art.motion.height : art.width/art.height, h=Math.min(262,280/ratio), w=h*ratio, a=previewPetAnimation(action,t);
        ctx.fillStyle='#edf6ee'; ctx.fillRect(0,0,360,365);
        drawPetSprite(ctx,k,s,{x:180-w/2,y:333-h-a.lift*110,width:w,height:h,bottom:333-a.lift*110},{...a,ground:333});
        figure.append(canvas); const cap=document.createElement('figcaption'); cap.textContent=k+' '+(s+1)+' · '+action+' · '+t.toFixed(2)+'s'; figure.append(cap); document.querySelector('#s').append(figure);
      }
      return [...document.querySelectorAll('canvas')].map(c=>({renderer:c.dataset.petRenderer,bones:c.dataset.petBones}));
    },{kind,action,stage,all});
    const out=path.resolve('test-results/pet-motion'); fs.mkdirSync(out,{recursive:true});
    const filename=path.join(out,kind+'-'+(stage+1)+'-'+action+'.png');
    await page.screenshot({path:filename,fullPage:true});
    console.log(JSON.stringify({filename,forms:result.length,renderers:[...new Set(result.map(r=>r.renderer))],errors},null,2));
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
