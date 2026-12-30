'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const COUNTS = { walk: 6, run: 6, fly: 6, jump: 4, rest: 4, play: 4, interact: 4, feed: 4, treasure: 4, fight: 4 };
const recipe = 'registered-sequence-atlases-384-v2';
const digest = data => crypto.createHash('sha256').update(data).digest('hex');

async function alphaBounds(data) {
  const { data: alpha, info } = await sharp(data).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (alpha[y * info.width + x] < 16) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) throw new Error('宠物动作帧为空');
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

async function removeNeutralBackdrop(data) {
  const {data:pixels,info}=await sharp(data).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const total=info.width*info.height,eligible=new Uint8Array(total),seen=new Uint8Array(total),queue=new Int32Array(total);
  for(let i=0;i<total;i++) {
    const p=i*4,lo=Math.min(pixels[p],pixels[p+1],pixels[p+2]),hi=Math.max(pixels[p],pixels[p+1],pixels[p+2]);
    eligible[i]=pixels[p+3]<16 || lo>20&&hi-lo<18 ? 1:0;
  }
  let first=0,last=0;
  const add=i=>{if(i>=0&&i<total&&eligible[i]&&!seen[i]) {seen[i]=1;queue[last++]=i;}};
  for(let x=0;x<info.width;x++){add(x);add(total-info.width+x);}
  for(let y=0;y<info.height;y++){add(y*info.width);add(y*info.width+info.width-1);}
  while(first<last) {
    const i=queue[first++],x=i%info.width;
    pixels[i*4+3]=0;
    if(x>0)add(i-1);if(x<info.width-1)add(i+1);add(i-info.width);add(i+info.width);
  }
  return sharp(pixels,{raw:{width:info.width,height:info.height,channels:4}}).png().toBuffer();
}

async function preparePetSequences(sourceDir, outputDir, kinds, writeChanged) {
  const config = JSON.parse(await fs.readFile(path.join(sourceDir, 'animations.json'), 'utf8'));
  const cacheFile = path.join(outputDir, 'sequences-cache.json');
  const cache = await fs.readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => ({}));
  const next = {}, entries = [], imports = [], report = { sourceFrames: 0, playableFrames: 0, parts: 0, excluded: [], cleanedBackdrops: [], kinds: {} };
  let sourceBytes = 0, outputBytes = 0;
  for (const kind of kinds) {
    const frames = [], parts = await fs.readdir(path.join(sourceDir, kind, 'parts'));
    if (!parts.includes('head.png') || !parts.includes('body.png')) throw new Error('缺少宠物头部或身体切图：' + kind);
    report.parts += parts.filter(file => file.endsWith('.png')).length;
    for (const [action, count] of Object.entries(COUNTS)) for (let n = 1; n <= count; n++) {
      const relative = kind + '/' + action + '/' + action + '-' + n + '.png';
      const data = await fs.readFile(path.join(sourceDir, relative)).catch(() => { throw new Error('缺少宠物动作帧：' + relative); });
      const meta = await sharp(data).metadata();
      if (meta.width !== 1024 || meta.height !== 1024 || !meta.hasAlpha) throw new Error('宠物动作帧需要透明底 1024×1024：' + relative);
      const hash = digest(data), excluded = config.excludedFrames?.[relative];
      report.sourceFrames++; sourceBytes += data.length;
      if (excluded?.sha256 === hash) { report.excluded.push({ file: relative, reason: excluded.reason }); continue; }
      const cleanBackdrop = config.neutralBackdropFrames?.[relative] === hash;
      if(cleanBackdrop)report.cleanedBackdrops.push(relative);
      frames.push({ action, n, relative, data, hash, cleanBackdrop, flip: (config.facingRight[kind] || []).includes(action + '-' + n) });
    }
    const flightPhases = config.flightPhases?.[kind] || null;
    if (flightPhases) {
      const playableFlyFrames = new Set(frames.filter(frame => frame.action === 'fly').map(frame => frame.n));
      for (const [phase, sourceFrames] of Object.entries(flightPhases)) {
        if (!Array.isArray(sourceFrames) || sourceFrames.length < 2 || sourceFrames.some(n => !playableFlyFrames.has(n))) {
          throw new Error('飞行动作阶段引用了无效帧：' + kind + '/' + phase);
        }
      }
    }
    const hash = digest(recipe + JSON.stringify(frames.map(({relative,hash,flip,cleanBackdrop}) => ({relative,hash,flip,cleanBackdrop}))) + (flightPhases ? JSON.stringify(flightPhases) : ''));
    const filenames = [...Object.keys(COUNTS).map(a => kind + '-motion-' + a + '.webp'), kind + '-final.webp', kind + '-final-thumb.webp'];
    let record = cache[kind];
    const exists = await Promise.all(filenames.map(file => fs.access(path.join(outputDir,file)).then(() => true, () => false)));
    if (record?.hash !== hash || !exists.every(Boolean)) {
      // One scale for ALL actions of a species. Only translation registers each
      // silhouette to a shared centre/floor; a sleeping pose is never enlarged.
      for (const frame of frames) {
        if(frame.cleanBackdrop)frame.data=await removeNeutralBackdrop(frame.data);
        frame.box = await alphaBounds(frame.data);
      }
      const maxW = Math.max(...frames.map(f => f.box.width)), maxH = Math.max(...frames.map(f => f.box.height));
      const scale = 372 / Math.max(maxW,maxH), width = Math.ceil(maxW * scale) + 12, height = Math.ceil(maxH * scale) + 12;
      const clips = {}; let bytes = 0;
      for (const action of Object.keys(COUNTS)) {
        const selected = frames.filter(frame => frame.action === action);
        if (selected.length < 2) throw new Error('宠物动作的有效帧不足：' + kind + '/' + action);
        const composites = [];
        for (let i = 0; i < selected.length; i++) {
          const frame = selected[i], b = frame.box;
          let pipeline = sharp(frame.data).extract(b);
          if (frame.flip) pipeline = pipeline.flop();
          const input = await pipeline.resize(Math.max(1,Math.round(b.width*scale)), Math.max(1,Math.round(b.height*scale))).png().toBuffer({resolveWithObject:true});
          composites.push({ input: input.data, left: i * width + Math.floor((width-input.info.width)/2), top: height - 6 - input.info.height });
        }
        const sheet = await sharp({create:{width:width*selected.length,height,channels:4,background:'#00000000'}}).composite(composites).webp({quality:87,alphaQuality:100}).toBuffer();
        await writeChanged(path.join(outputDir,kind+'-motion-'+action+'.webp'),sheet); bytes += sheet.length;
        clips[action] = { count: selected.length, sourceFrames: selected.map(f=>f.n) };
      }
      const stand = frames.find(f=>f.action==='interact'&&f.n===1);
      let standImage = sharp(stand.data); if(stand.flip) standImage=standImage.flop();
      const normalized = await standImage.trim({background:'#00000000',threshold:1}).png().toBuffer();
      const full = await sharp(normalized).resize({width:512,height:512,fit:'inside'}).webp({quality:87,alphaQuality:100}).toBuffer({resolveWithObject:true});
      const thumb = await sharp(normalized).resize({width:192,height:192,fit:'inside'}).webp({quality:87,alphaQuality:100}).toBuffer();
      await writeChanged(path.join(outputDir,kind+'-final.webp'),full.data);
      await writeChanged(path.join(outputDir,kind+'-final-thumb.webp'),thumb);
      record = {hash,width,height,staticWidth:full.info.width,staticHeight:full.info.height,clips,...(flightPhases ? {flightPhases} : {}),bytes:bytes+full.data.length+thumb.length};
    }
    next[kind]=record; outputBytes += record.bytes; report.playableFrames += frames.length;
    const clipEntries=[];
    for(const action of Object.keys(COUNTS)) {
      const id=kind+'Motion'+action; imports.push('import '+id+" from './"+kind+'-motion-'+action+".webp';");
      clipEntries.push(action+': { image: '+id+', ...'+JSON.stringify(record.clips[action])+' }');
    }
    imports.push('import '+kind+"Final from './"+kind+"-final.webp';",'import '+kind+"FinalThumb from './"+kind+"-final-thumb.webp';");
    const phaseEntry = record.flightPhases ? ', flightPhases: '+JSON.stringify(record.flightPhases) : '';
    entries.push(kind+': { image: '+kind+'Final, thumb: '+kind+'FinalThumb, width: '+record.staticWidth+', height: '+record.staticHeight+', facing: "left", motion: { width: '+record.width+', height: '+record.height+', clips: { '+clipEntries.join(', ')+' }'+phaseEntry+' } }');
    report.kinds[kind]={playableFrames:frames.length,parts:parts.filter(f=>f.endsWith('.png')).length,width:record.width,height:record.height,clips:record.clips,...(record.flightPhases ? {flightPhases:record.flightPhases} : {})};
  }
  await writeChanged(path.join(outputDir,'sequences.js'),'// Generated from original action frames; never edit generated files.\n'+imports.join('\n')+'\nexport const PET_SEQUENCES = {\n'+entries.join(',\n')+'\n};\n');
  await writeChanged(cacheFile,JSON.stringify(next,null,2)+'\n');
  await writeChanged(path.join(outputDir,'sequences-report.json'),JSON.stringify(report,null,2)+'\n');
  return {...report,sourceBytes,outputBytes};
}
module.exports = {preparePetSequences,COUNTS,removeNeutralBackdrop};
