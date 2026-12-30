// Shared skeletal mathematics. No DOM or rendering dependency: the same poses are
// used by the game, motion preview, WebGL renderer and animation regression tests.
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smooth = (lo, hi, x) => { x = clamp((x - lo) / (hi - lo)); return x * x * (3 - 2 * x); };
const point = p => [p[0] / 100, p[1] / 100];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function segment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], den = dx * dx + dy * dy || 1;
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / den);
  return { t, distance: Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t) };
}
function polygonWeight(p, poly, feather = 0.022) {
  let inside = false, edge = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    edge = Math.min(edge, segment(p, a, b).distance);
  }
  return smooth(-feather, feather, inside ? edge : -edge);
}
function ellipseWeight(p, cx, cy, rx, ry) {
  return 1 - smooth(0.72, 1, Math.hypot((p[0] - cx) / rx, (p[1] - cy) / ry));
}
function mixBindings(previous, next, amount) {
  if (amount <= 0.0001) return previous;
  const merged = new Map();
  for (const [index, weight] of previous) merged.set(index, weight * (1 - amount));
  for (const [index, weight] of next) merged.set(index, (merged.get(index) || 0) + weight * amount);
  const weights = [...merged].filter(([, w]) => w > 0.0001).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = weights.reduce((sum, item) => sum + item[1], 0);
  return weights.map(([index, weight]) => [index, weight / total]);
}

export function compilePetRig(art, subdivisions = 88) {
  const definition = art.rig;
  if (!definition || !definition.head || !definition.eyes?.length || !definition.legs?.length) throw new Error('Pet anatomy is missing');
  const crop = art.crop || { x: 0, y: 0, width: 1, height: 1 };
  const bones = [], regions = [];
  const addBone = (name, parent, pivot, role, data = {}) => {
    const index = bones.length;
    bones.push({ name, parent, pivot: point(pivot), role, ...data });
    return index;
  };
  const root = addBone('body', -1, definition.body, 'body');
  const head = addBone('head', root, definition.head, 'head');
  const [mx, my, mrx, mry] = definition.jaw;
  const jaw = addBone('jaw', head, [mx, my - mry * 0.7], 'jaw');
  const legs = definition.legs.map((limb, i) => {
    const upper = addBone('leg-' + i + '-upper', root, limb.hip, 'upperLeg', { limb, order: i });
    const lower = addBone('leg-' + i + '-lower', upper, limb.knee, 'lowerLeg', { limb, order: i });
    const foot = addBone('leg-' + i + '-foot', lower, [limb.foot[0], limb.foot[1] - 2.3], 'foot', { limb, order: i });
    return { ...limb, upper, lower, footBone: foot, hip: point(limb.hip), knee: point(limb.knee), foot: point(limb.foot), radius: limb.radius / 100 };
  });
  const frontIndices = new Set(legs.map((limb,i) => [i,limb.hip[0]])
    .sort((a,b) => definition.facing === 'right' ? b[1]-a[1] : a[1]-b[1]).slice(0,2).map(item => item[0]));
  legs.forEach((limb,i) => limb.isFront = frontIndices.has(i));
  function appendChain(chain, role, order = 0, parent = root) {
    const points = chain.points ? chain.points : [chain.base, chain.wrist, chain.tip];
    const first = addBone(role + '-' + order + '-base', parent, points[0], role, { chain, order, part: 0 });
    const second = addBone(role + '-' + order + '-tip', first, points[1], role, { chain, order, part: 1 });
    regions.push({ ...chain, points: points.map(point), polygon: chain.polygon?.map(point), role, first, second });
  }
  if (definition.tail) appendChain(definition.tail, 'tail');
  (definition.wings || []).forEach((chain, i) => appendChain(chain, 'wing', i));
  (definition.arms || []).forEach((chain, i) => appendChain(chain, 'arm', i));
  const ears = (definition.ears || []).map((ear, i) => ({ ...ear, base: point(ear.base), tip: point(ear.tip), bone: addBone('ear-' + i, head, ear.base, 'ear', { order: i }) }));
  if (bones.length > 32) throw new Error('Pet exceeds the mobile skeletal bone limit');
  const headShape = definition.headShape.map(point);

  function bindings(p) {
    let result = [[root, 1]], nearest;
    for (const limb of legs) {
      const upper = segment(p, limb.hip, limb.knee), lower = segment(p, limb.knee, limb.foot);
      const d = Math.min(upper.distance, lower.distance);
      const progress = clamp((p[1] - limb.hip[1]) / Math.max(0.04, limb.foot[1] - limb.hip[1]));
      const weight = (1 - smooth(limb.radius * 1.8, limb.radius * 3.5, d)) * smooth(0.02, 0.38, progress);
      if (!nearest || d / limb.radius < nearest.score) nearest = { limb, weight, score: d / limb.radius, progress };
    }
    if (nearest?.weight > 0) {
      const { limb, weight, progress } = nearest;
      const knee = (limb.knee[1] - limb.hip[1]) / (limb.foot[1] - limb.hip[1]);
      const lower = smooth(knee - 0.12, knee + 0.12, progress), toe = smooth(0.83, 0.97, progress);
      result = mixBindings(result, [[limb.upper, 1 - lower], [limb.lower, lower * (1 - toe)], [limb.footBone, lower * toe]], weight);
    }
    for (const region of regions) {
      const [a, b, c] = region.points;
      const ab = segment(p, a, b), bc = segment(p, b, c);
      let weight = region.polygon ? polygonWeight(p, region.polygon, 0.07) : 1 - smooth(region.radius / 100, region.radius / 100 * 1.65, Math.min(ab.distance, bc.distance));
      const progress = clamp(((p[0] - a[0]) * (c[0] - a[0]) + (p[1] - a[1]) * (c[1] - a[1])) / (distance(a, c) ** 2 || 1));
      weight *= smooth(0, 0.18, progress);
      const tip = smooth(0.28, 0.72, progress);
      result = mixBindings(result, [[region.first, 1 - tip], [region.second, tip]], weight);
    }
    result = mixBindings(result, [[head, 1]], polygonWeight(p, headShape, 0.09));
    for (const ear of ears) {
      const s = segment(p, ear.base, ear.tip), radius = ear.radius / 100;
      const weight = (1 - smooth(radius * 0.8, radius, s.distance)) * smooth(0, 0.38, s.t);
      result = mixBindings(result, [[ear.bone, 1]], weight);
    }
    const mouth = ellipseWeight(p, mx / 100, my / 100, mrx / 100, mry / 100);
    result = mixBindings(result, [[jaw, 1]], mouth * 0.95);
    return result;
  }

  const nx = Math.max(20, Math.round(subdivisions * crop.width)), ny = Math.max(20, Math.round(subdivisions * crop.height));
  const vertices = new Float32Array((nx + 1) * (ny + 1) * 12);
  let offset = 0;
  for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) {
    const u = x / nx, v = y / ny;
    const p = [crop.x + u * crop.width, crop.y + v * crop.height];
    const skin = bindings(p);
    vertices[offset] = p[0]; vertices[offset + 1] = p[1];
    vertices[offset + 2] = u; vertices[offset + 3] = v;
    for (let k = 0; k < 4; k++) { vertices[offset + 4 + k] = skin[k]?.[0] || 0; vertices[offset + 8 + k] = skin[k]?.[1] || 0; }
    offset += 12;
  }
  const indices = new Uint16Array(nx * ny * 6);
  offset = 0;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const a = y * (nx + 1) + x, b = a + 1, c = a + nx + 1, d = c + 1;
    indices.set([a, c, b, b, c, d], offset); offset += 6;
  }
  function partBindings(part, p) {
    if (part.role === 'bodyMesh') return bindings(p);
    if (part.role === 'leg') {
      const limb = legs[part.index], progress = (p[1] - limb.hip[1]) / (limb.foot[1] - limb.hip[1]);
      const knee = (limb.knee[1] - limb.hip[1]) / (limb.foot[1] - limb.hip[1]);
      const lower = smooth(knee - 0.14, knee + 0.14, progress), toe = smooth(0.84, 0.97, progress);
      return [[limb.upper, 1 - lower], [limb.lower, lower * (1 - toe)], [limb.footBone, lower * toe]];
    }
    throw new Error('Unsupported pet layer: ' + part.role);
  }
  const layers = (art.layers || []).map(part => {
    const density = part.role === 'bodyMesh' ? subdivisions : Math.min(subdivisions, 56);
    const lx = Math.max(16, Math.round(density * crop.width)), ly = Math.max(16, Math.round(density * crop.height));
    const v = new Float32Array((lx + 1) * (ly + 1) * 12), ids = new Uint16Array(lx * ly * 6);
    let n = 0;
    for (let y = 0; y <= ly; y++) for (let x = 0; x <= lx; x++) {
      const u = x / lx, z = y / ly, p = [crop.x + u * crop.width, crop.y + z * crop.height], skin = partBindings(part, p);
      v[n] = p[0]; v[n + 1] = p[1]; v[n + 2] = u; v[n + 3] = z;
      for (let k = 0; k < 4; k++) { v[n + 4 + k] = skin[k]?.[0] || 0; v[n + 8 + k] = skin[k]?.[1] || 0; }
      n += 12;
    }
    n = 0;
    for (let y = 0; y < ly; y++) for (let x = 0; x < lx; x++) {
      const a = y * (lx + 1) + x, b = a + 1, c = a + lx + 1, d = c + 1;
      ids.set([a,c,b,b,c,d],n); n += 6;
    }
    return { ...part, vertices: v, indices: ids };
  });
  return { bones, legs, regions, ears, definition, crop, vertices, indices, bindings, nx, ny, layers };
}

function multiply(a, b) {
  const result = new Float32Array(9);
  for (let column = 0; column < 3; column++) for (let row = 0; row < 3; row++) {
    result[column * 3 + row] = a[row] * b[column * 3] + a[3 + row] * b[column * 3 + 1] + a[6 + row] * b[column * 3 + 2];
  }
  return result;
}
function localMatrix(pivot, angle = 0, sx = 1, sy = 1, tx = 0, ty = 0) {
  const c = Math.cos(angle), s = Math.sin(angle), x = pivot[0], y = pivot[1];
  return new Float32Array([c * sx, s * sx, 0, -s * sy, c * sy, 0, x - c * sx * x + s * sy * y + tx, y - s * sx * x - c * sy * y + ty, 1]);
}
export function transformPoint(matrix, p) { return [matrix[0] * p[0] + matrix[3] * p[1] + matrix[6], matrix[1] * p[0] + matrix[4] * p[1] + matrix[7]]; }

export function previewPetAnimation(action, time) {
  const t = Math.max(0, time), cycle = t % 1.65;
  const jump = action === 'jump' || action === 'evolve' || action === 'treasure';
  const airborne = jump && cycle > 0.18 && cycle < 1.13;
  const phase = airborne ? (cycle - 0.18) / 0.95 : 0;
  const blinkPhase = (t + 0.85) % 3.4;
  return {
    t, ph: t * (['play','run'].includes(action) ? 12 : 8.5), mv: ['walk', 'run', 'play'].includes(action) ? 1 : action === 'treasure' && cycle < 0.4 ? 0.65 : 0,
    blink: blinkPhase < 0.2 ? Math.sin(blinkPhase / 0.2 * Math.PI) : 0,
    eatMix: action === 'feed' ? 1 : 0, petMix: ['pet','interact'].includes(action) ? 1 : 0,
    playMix: ['play','battle'].includes(action) ? Math.max(0, Math.sin(t * 5)) : 0,
    searchMix: action === 'treasure' ? 1 : 0, evolveMix: action === 'evolve' ? 1 : 0,
    jumpPrep: jump && cycle < 0.18 ? Math.sin(cycle / 0.18 * Math.PI * 0.5) : 0,
    jumpAir: airborne ? Math.sin(phase * Math.PI) : 0,
    lift: airborne ? Math.sin(phase * Math.PI) * 0.4 : 0,
    land: jump && cycle >= 1.13 && cycle < 1.4 ? Math.sin((cycle - 1.13) / 0.27 * Math.PI) : 0,
    action, sit: action === 'rest' ? 1 : 0, flying: action === 'fly'
  };
}

export function posePetRig(rig, a) {
  const t = a.t || 0, ph = a.ph || 0, mv = clamp(a.mv || 0);
  const eat = clamp(a.eatMix || 0), pet = clamp(a.petMix || 0), play = clamp(a.playMix || 0);
  const search = clamp(a.searchMix || 0), evolve = clamp(a.evolveMix || 0);
  const prep = clamp(a.jumpPrep || 0), air = clamp(a.jumpAir || (a.lift > 0 ? a.lift * 2 : 0));
  const land = clamp(a.land || 0), sit = clamp(a.sit || 0), side = rig.definition.facing === 'right' ? 1 : -1;
  const matrices = new Float32Array(32 * 9), boneMatrices = [], angles = [];
  for (let i = 0; i < rig.bones.length; i++) {
    const bone = rig.bones[i];
    let angle = 0, sx = 1, sy = 1, tx = 0, ty = 0;
    switch (bone.role) {
      case 'body': {
        const breath = Math.sin(t * 2.4) * 0.007;
        sx = 1 + breath + (prep + land) * 0.035;
        sy = 1 - breath - (prep + land) * 0.07;
        ty = (prep + land) * 0.025 - Math.abs(Math.sin(ph * 2)) * mv * 0.012;
        angle = Math.sin(ph) * 0.012 * mv;
        break;
      }
      case 'head':
        angle = side * (eat * (0.3 + Math.sin(t * 10) * 0.024) + search * (0.12 + Math.sin(t * 3.3) * 0.05) - pet * (0.08 + Math.sin(t * 4) * 0.05) - air * 0.09 + Math.sin(ph) * mv * 0.025);
        tx = side * eat * 0.003; ty = eat * 0.004 + Math.sin(t * 4.5) * pet * 0.003;
        break;
      case 'jaw':
        sy = 1 + eat * (0.1 + Math.sin(t * 13) * 0.28);
        ty = eat * (0.0025 + Math.sin(t * 13) * 0.0025);
        angle = side * eat * Math.sin(t * 13) * 0.04;
        break;
      case 'upperLeg': {
        const gait = ph + bone.limb.phase * Math.PI;
        angle = Math.sin(gait) * 0.24 * mv;
        const front = rig.legs[bone.order].isFront;
        angle += side * (front ? -1 : 1) * (air * 0.25 + prep * 0.12 + land * 0.16);
        if (front) angle += side * play * (bone.order === rig.legs.findIndex(limb => limb.isFront) ? -0.3 : 0.1);
        angle += side * sit * (front ? 0.1 : 0.6);
        break;
      }
      case 'lowerLeg': {
        const gait = ph + bone.limb.phase * Math.PI;
        angle = -side * Math.max(0, Math.cos(gait)) * 0.3 * mv;
        angle += -side * (air * 0.4 + prep * 0.18 + land * 0.25 + sit * 0.2);
        break;
      }
      case 'foot': {
        const upper = angles[bone.parent - 1] || 0, lower = angles[bone.parent] || 0;
        angle = -(upper + lower) * (air > 0.1 ? 0.28 : 0.8);
        break;
      }
      case 'tail':
        angle = Math.sin(t * (pet > 0.1 || play > 0.1 ? 9 : 3.7) - bone.part * 0.9) * (0.025 + pet * 0.08 + play * 0.07 + mv * 0.04 + evolve * 0.08) * (bone.part ? 1.2 : 1);
        break;
      case 'ear':
        angle = Math.sin(t * 3.6 + bone.order * 1.9) * 0.035 + pet * Math.sin(t * 7 + bone.order) * 0.12 - side * air * 0.13;
        break;
      case 'wing': {
        const wingSide = bone.chain.tip[0] > bone.chain.base[0] ? 1 : -1;
        const activity = Math.max(air, play, evolve, a.flying ? 0.7 : 0, mv * 0.35);
        const flap = Math.sin(t * (activity > 0.4 ? 8 : 3.2) - bone.part * 0.45);
        angle = wingSide * flap * (0.015 + activity * 0.12) * (bone.part ? 0.6 : 1);
        sy = 1 - activity * (0.1 + flap * 0.08);
        break;
      }
      case 'arm':
        angle = Math.sin(ph + bone.order * Math.PI) * mv * 0.22 - side * (pet * 0.18 + play * 0.45 + air * 0.3);
        break;
    }
    const local = localMatrix(bone.pivot, angle, sx, sy, tx, ty);
    const world = bone.parent < 0 ? local : multiply(boneMatrices[bone.parent], local);
    boneMatrices.push(world); angles.push(angle); matrices.set(world, i * 9);
  }
  const eyes = rig.definition.eyes.map(e => e.map(value => value / 100));
  while (eyes.length < 2) eyes.push([0, 0, 0, 0]);
  return { matrices, boneMatrices, eyes, eyeClose: clamp(Math.max(Number(a.blink || 0), pet * 0.96)), gaze: [Math.sin(t * 0.8) * 0.1, Math.cos(t * 0.64) * 0.04], angles };
}

export function deformRigPoint(rig, pose, p) {
  let x = 0, y = 0;
  for (const [bone, weight] of rig.bindings(p)) {
    const next = transformPoint(pose.boneMatrices[bone], p);
    x += next[0] * weight; y += next[1] * weight;
  }
  return [x, y];
}

export function samplePetJoints(rig, pose) {
  return {
    body: transformPoint(pose.boneMatrices[0], point(rig.definition.body)),
    head: transformPoint(pose.boneMatrices[1], point(rig.definition.eyes[0])),
    feet: rig.legs.map(limb => transformPoint(pose.boneMatrices[limb.footBone], limb.foot)),
    tail: rig.definition.tail ? deformRigPoint(rig, pose, point(rig.definition.tail.points[2])) : null,
    wings: (rig.definition.wings || []).map(wing => deformRigPoint(rig, pose, point(wing.tip)))
  };
}
