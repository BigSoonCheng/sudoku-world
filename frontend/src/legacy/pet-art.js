import { PET_ART } from '../generated/pets/index.js';
import { renderPetRig } from './pet-rig-renderer.js';
import { previewPetAnimation } from './pet-rig-core.mjs';
import { samplePetSequence } from './pet-sequence-core.mjs';
import { projectPetSpace, previewPetSpace, dampSpace, easeSpace } from './pet-space-core.mjs';
import { drawPetLandscape } from './pet-landscape.js';

const images = new Map();
const surfaces = new WeakMap();
const previewSpaces = new WeakMap();
const facingStates = new WeakMap();

function sequenceSurface(canvas, art, sheet, sample, animation) {
  const identity = art.image, clock = animation.clock ?? animation.t ?? 0;
  let state = surfaces.get(canvas);
  if (!state || state.identity !== identity) {
    const create = () => { const c = document.createElement('canvas'); c.width = art.motion.width; c.height = art.motion.height; return c; };
    state = { identity, frame: create(), view: create(), previous: create(), action: null, started: clock };
    surfaces.set(canvas, state);
  }
  if (!sheet.complete || !sheet.naturalWidth) return state.action ? state.view : null;
  const { width, height } = art.motion;
  if (state.action !== animation.action) {
    const previous = state.previous.getContext('2d');previous.clearRect(0,0,width,height);previous.drawImage(state.view,0,0);
    state.started = state.action ? clock : clock - 1; state.action = animation.action;
  }
  const frame = state.frame.getContext('2d');frame.clearRect(0,0,width,height);
  frame.globalCompositeOperation = 'source-over';frame.globalAlpha = 1 - sample.blend;
  frame.drawImage(sheet,sample.index*width,0,width,height,0,0,width,height);
  if(sample.blend>0 && sample.nextIndex!==sample.index) {
    frame.globalCompositeOperation = 'source-over';frame.globalAlpha = sample.blend;
    frame.drawImage(sheet,sample.nextIndex*width,0,width,height,0,0,width,height);
  } else if(sample.blend>0) {
    frame.globalCompositeOperation = 'source-over';frame.globalAlpha = sample.blend;
    frame.drawImage(sheet,sample.index*width,0,width,height,0,0,width,height);
  }
  frame.globalAlpha=1;frame.globalCompositeOperation='source-over';
  const view = state.view.getContext('2d'), mix = easeSpace((clock-state.started)/.22);
  view.clearRect(0,0,width,height);view.globalCompositeOperation='source-over';view.globalAlpha=1-mix;view.drawImage(state.previous,0,0);
  view.globalCompositeOperation='source-over';view.globalAlpha=mix;view.drawImage(state.frame,0,0);view.globalAlpha=1;view.globalCompositeOperation='source-over';
  return state.view;
}
export function petArtwork(kind, stage = 0) {
  return (PET_ART[kind] || PET_ART.dog)[Math.max(0, Math.min(4, stage | 0))];
}

export function petImageHTML(kind, stage, name, cls = '', full = false) {
  const art = petArtwork(kind, stage);
  // Names and classes come from the fixed game catalogue.
  return '<img class="pet-img ' + cls + '" src="' + (full ? art.image : art.thumb) + '" width="' + art.width + '" height="' + art.height + '" alt="' + name + '" title="' + name + '" decoding="async" data-pet-kind="' + kind + '" data-pet-stage="' + (stage + 1) + '">';
}

function cachedImage(source) {
  if (!images.has(source)) {
    const image = new Image();
    image.decoding = 'async';
    image.src = source;
    images.set(source, image);
    if (images.size > 24) images.delete(images.keys().next().value);
  } else {
    const image = images.get(source);
    images.delete(source); images.set(source, image);
  }
  return images.get(source);
}
function petImage(kind, stage) {
  const art = petArtwork(kind, stage);
  return cachedImage(art.motion ? art.image : art.layered ? art.atlas : art.image);
}
export async function preparePetSprite(kind, stage, action) {
  const art = petArtwork(kind, stage);
  const sources = art.motion ? (action ? [samplePetSequence(art.motion, action).clip.image] : Object.values(art.motion.clips).map(clip => clip.image)) : [];
  await Promise.all([petImage(kind, stage), ...sources.map(cachedImage)].map(image => image.decode()));
}

export function petSpriteBounds(kind, stage, options) {
  const art = petArtwork(kind, stage), ratio = art.motion ? art.motion.width / art.motion.height : art.width / art.height;
  const maxWidth = Math.min(options.size * 1.9, options.maxWidth);
  const maxHeight = Math.min(options.size * 1.7, options.maxHeight);
  const width = Math.min(maxWidth, maxHeight * ratio), height = width / ratio;
  const hover = options.altitudePixels ?? (options.fly ? options.size * (0.17 + Math.sin(options.t * 2.4) * 0.035) : 0);
  const bottom = options.y - options.lift * options.size - hover;
  return { x: options.x - width / 2, y: bottom - height, width, height, bottom };
}

export function drawPetSprite(ctx, kind, stage, bounds, animation) {
  const image = petImage(kind, stage);
  const art = petArtwork(kind, stage), { width, height, bottom } = bounds;
  const center = bounds.x + width / 2;
  const flip = animation.direction && animation.direction !== art.facing ? -1 : 1;
  const clock=animation.clock ?? animation.t ?? 0;
  let facing=facingStates.get(ctx.canvas);
  if(!facing || facing.identity!==art.image){facing={identity:art.image,flip,previous:flip,at:clock-1};facingStates.set(ctx.canvas,facing);}
  if(facing.flip!==flip){facing.previous=facing.flip;facing.flip=flip;facing.at=clock;}
  const turn=easeSpace((clock-facing.at)/.26);
  let attachments = null;
  ctx.save();
  const altitude = Math.max(0, animation.altitude || 0), shadowWidth = width * (.27 + altitude*.045);
  const shadow = ctx.createRadialGradient(center,animation.ground,0,center,animation.ground,Math.max(1,shadowWidth));
  shadow.addColorStop(0,'rgba(47,72,48,'+(.22/(1+altitude*2))+')');shadow.addColorStop(1,'rgba(47,72,48,0)');
  ctx.save();ctx.translate(center,animation.ground);ctx.scale(1,.17);ctx.translate(-center,-animation.ground);ctx.fillStyle=shadow;
  ctx.beginPath();ctx.arc(center,animation.ground,shadowWidth,0,Math.PI*2);ctx.fill();ctx.restore();
  if (art.motion) {
    const sample = samplePetSequence(art.motion, animation.action, animation.actionTime ?? animation.t, { preview: animation.preview, progress: animation.sequenceProgress, flightPhase: animation.flightPhase, flightProgress: animation.flightProgress });
    const sheet = cachedImage(sample.clip.image);
    ctx.translate(center, bottom-height*.46); ctx.rotate(animation.bank || 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    if (sheet.complete && sheet.naturalWidth) {
      const surface = sequenceSurface(ctx.canvas,art,sheet,sample,animation);
      const breath = animation.action==='idle' || animation.action==='rest' ? Math.sin((animation.clock ?? animation.t)*2.2)*.005 : 0;
      const paint=(direction,alpha)=>{if(alpha<=0)return;ctx.save();ctx.scale(direction,1);ctx.globalAlpha*=alpha;ctx.drawImage(surface,-width/2,-height*(.54+breath),width,height*(1+breath));ctx.restore();};
      paint(facing.previous,1-turn);paint(flip,turn);
      Object.assign(ctx.canvas.dataset, {petRenderer: 'sprite-sequence', petBones: '0', petBlink: '0', petAction: animation.action || 'idle', petClip: sample.clipName, petFlightPose: sample.flightPhase || '', petFrame: String(sample.index), petSourceFrame: String(sample.sourceFrame), petLoading: 'false'});
    } else if (image.complete && image.naturalWidth) {
      const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      ctx.save();ctx.scale(flip,1);ctx.drawImage(image, -image.naturalWidth*fit/2, height*.46-image.naturalHeight*fit, image.naturalWidth*fit, image.naturalHeight*fit);ctx.restore();
      ctx.canvas.dataset.petLoading = 'true';
    }
    ctx.restore();
    const frontX = center + (animation.direction==='right' || !animation.direction && art.facing==='right' ? 1 : -1) * width * .22;
    return { bakedProps: true, mouth: {x: frontX, y: bottom-height*.5}, feet: [], frontFoot: {x: frontX, y: bottom-4} };
  }
  if (image.complete && image.naturalWidth) {
    const rendered = renderPetRig(art, image, animation, width, height);
    const { crop, view } = rendered;
    const toScreen = p => ({ x: center + flip * ((p[0] - crop.x) / crop.width * width - width / 2), y: bottom - height + (p[1] - crop.y) / crop.height * height });
    attachments = { mouth: toScreen(rendered.mouth), feet: rendered.feet.map(toScreen), frontFoot: toScreen(rendered.frontFoot) };
    ctx.translate(center, bottom);
    ctx.rotate(animation.bank || 0);
    ctx.scale(flip, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(rendered.canvas, -width / 2 + (view.x - crop.x) / crop.width * width,
      -height + (view.y - crop.y) / crop.height * height, view.width / crop.width * width, view.height / crop.height * height);
    ctx.canvas.dataset.petRenderer = rendered.renderer;
    ctx.canvas.dataset.petBones = rendered.bones;
    ctx.canvas.dataset.petBlink = rendered.eyeClose.toFixed(3);
    ctx.canvas.dataset.petAction = animation.action || 'idle';
    delete ctx.canvas.dataset.petClip; delete ctx.canvas.dataset.petFrame; delete ctx.canvas.dataset.petSourceFrame;
  }
  ctx.restore();
  return attachments;
}

// The gallery uses the exact game renderer. Its action buttons never alter pets,
// inventory or experience and also make every growth form's movements inspectable.
let previewFrame = 0;
export function mountPetMotionPreview(canvas, kind, stage, controls) {
  cancelAnimationFrame(previewFrame);
  preparePetSprite(kind, stage).catch(() => { canvas.dataset.petLoadError = 'true'; });
  let action = 'idle', started = performance.now();
  controls.querySelectorAll('[data-motion]').forEach(button => button.onclick = () => {
    action = button.dataset.motion; started = performance.now();
    controls.querySelectorAll('[data-motion]').forEach(item => item.classList.toggle('active', item === button));
  });
  const frame = now => {
    if (!canvas.isConnected || canvas.offsetParent === null) { previewFrame = 0; return; }
    drawPetMotionFrame(canvas, kind, stage, action, (now - started) / 1000, { smooth: true, clock: now / 1000 });
    previewFrame = requestAnimationFrame(frame);
  };
  previewFrame = requestAnimationFrame(frame);
}
export function drawPetMotionFrame(canvas, kind, stage, action, t, options = {}) {
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = canvas.clientWidth, H = canvas.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const art = petArtwork(kind, stage), target = previewPetSpace(action,t,W,H);
    let space = target;
    if(options.smooth) {
      let state = previewSpaces.get(canvas);
      if(!state) { state={x:target.worldX,z:target.depth,altitude:target.altitude,bank:target.bank,last:options.clock,direction:target.direction};previewSpaces.set(canvas,state); }
      const dt=Math.min(.05,Math.max(.001,options.clock-state.last));state.last=options.clock;
      for(const [key,value]of Object.entries({x:target.worldX,z:target.depth,altitude:target.altitude,bank:target.bank}))state[key]=dampSpace(state[key],value,5,dt);
      if(target.direction)state.direction=target.direction;
      space={...target,...projectPetSpace(state.x,state.z,state.altitude,W,H),altitude:state.altitude,bank:state.bank,direction:state.direction};
    }
    const animation = previewPetAnimation(action, t), ground = space.ground;
    drawPetLandscape(ctx,W,H,options.clock ?? t,{focus:(space.x/W-.5)*.35});
    if (art.motion) {
      animation.preview = true; animation.actionTime = t;
      if (action === 'fly') { animation.flightPhase = space.phase; animation.flightProgress = space.flightProgress; }
      if (!['jump','evolve'].includes(action)) animation.lift = 0;
      else {
        const sample = samplePetSequence(art.motion, action, t, {preview:true});
        const progress = (t % (sample.duration + .55)) / sample.duration;
        animation.lift = progress > .18 && progress < .78 ? Math.sin((progress-.18)/.6*Math.PI)*.35 : 0;
      }
    }
    const b = petSpriteBounds(kind, stage, { x: space.x, y: ground, size: H * .38 * space.scale, lift: animation.lift, altitudePixels: ground-space.y, fly: false, t, maxWidth: W * 0.6, maxHeight: H * .62 });
    const altitudePixels=Math.min(ground-space.y,Math.max(0,ground-b.height-8));b.bottom=ground-altitudePixels-animation.lift*H*.38*space.scale;b.y=b.bottom-b.height;
    const attachments = drawPetSprite(ctx, kind, stage, b, { ...animation, ground, altitude:space.altitude, bank:space.bank, direction:space.direction, clock:options.clock ?? t });
    Object.assign(canvas.dataset,{petDepth:space.depth.toFixed(3),petAltitude:space.altitude.toFixed(3),petScreenX:space.x.toFixed(2),petScreenY:b.y.toFixed(2),petScale:space.scale.toFixed(3),petZone:space.zone,petFlightPhase:space.phase,petBank:space.bank.toFixed(3)});
    const facing = space.direction==='right' ? 1 : -1;
    const propX = space.x + facing * b.width * 0.28;
    ctx.font = '24px sans-serif'; ctx.textAlign = 'center';
    if (action === 'feed' && !art.motion) {
      ctx.fillText('🥣', propX, ground + 1);
      if (attachments) { ctx.font = '15px sans-serif'; ctx.fillText('🍪', attachments.mouth.x + facing * 4, attachments.mouth.y + 8 + Math.sin(t * 13) * 2); }
    }
    if (action === 'play') {
      const foot = attachments?.frontFoot || { x: propX, y: ground };
      const x = foot.x + facing * (12 + Math.abs(Math.sin(t * 5)) * 24), y = Math.min(ground, foot.y + 8) - Math.abs(Math.sin(t * 5)) * 12 - 8;
      ctx.save(); ctx.translate(x, y); ctx.rotate(t * 4);
      const color = ctx.createRadialGradient(-3, -3, 1, 0, 0, 9);
      color.addColorStop(0, '#fef9c3'); color.addColorStop(1, '#84cc16');
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(-9, 0, 8, -0.9, 0.9); ctx.stroke();
      ctx.beginPath(); ctx.arc(9, 0, 8, Math.PI - 0.9, Math.PI + 0.9); ctx.stroke(); ctx.restore();
    }
    if (action === 'treasure' && !art.motion) ctx.fillText('🎁', propX, ground - animation.lift * 60);
    if (action === 'pet' || action === 'interact') ctx.fillText('💕', space.x, Math.max(24, b.y - 4));
    if (action === 'evolve') {
      ctx.fillStyle = '#b794f4';
      for (let i = 0; i < 6; i++) ctx.fillText('✦', space.x + Math.cos(t * 2 + i) * b.width * 0.55, ground - b.height * 0.5 + Math.sin(t * 2 + i) * b.height * 0.45);
    }
    drawPetLandscape(ctx,W,H,options.clock ?? t,{focus:(space.x/W-.5)*.35},true);
}
