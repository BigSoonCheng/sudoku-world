// Shared world coordinates: z=0 is the far meadow, z=1 the foreground.
// Artwork remains side-facing; perspective, curved routes and altitude give it depth.
export const clampSpace = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export const easeSpace = value => { const t = clampSpace(value); return t * t * (3 - 2 * t); };
export const dampSpace = (value, target, speed, dt) => value + (target - value) * (1 - Math.exp(-speed * Math.max(0, dt)));
export function petFlightProgress(phase, elapsed, duration = 23) {
  if (phase === 'takeoff') return clampSpace(elapsed / 3.5);
  if (phase === 'landing') return clampSpace((elapsed - (duration - 4)) / 4);
  return Math.max(0, (elapsed - 3.5) / 1.65);
}

export function projectPetSpace(x, z, altitude, width, height) {
  z = clampSpace(z);
  const scale = .46 + .54 * z;
  const spread = .56 + .44 * z;
  const ground = height * (.58 + .36 * z);
  return { x: width / 2 + (x - width / 2) * spread, y: ground - Math.max(0, altitude) * height * .29 * scale,
    ground, scale, spread, depth: z, zone: z < .32 ? 'far' : z < .69 ? 'middle' : 'near' };
}

export function unprojectPetSpace(x, y, width, height) {
  const z = clampSpace((y / Math.max(1, height) - .58) / .36);
  return { x: clampSpace(width / 2 + (x - width / 2) / (.56 + .44 * z), 22, Math.max(22, width - 22)), z };
}

export function createPetRoute(start, width, { flying = true, reverse = false } = {}) {
  const x = fraction => width * (reverse ? 1 - fraction : fraction);
  const origin = { x: start.x, z: start.z, altitude: start.altitude || 0 };
  const nodes = flying ? [origin,
    { x: x(.27), z: .59, altitude: .92 },
    { x: x(.74), z: .13, altitude: .82 },
    { x: x(.81), z: .43, altitude: .98 },
    { x: x(.31), z: .86, altitude: .72 },
    { x: x(.19), z: .26, altitude: .88 },
    { x: start.x, z: start.z, altitude: 0 }]
    : [origin, { x: x(.25), z: .23, altitude: 0 }, { x: x(.76), z: .19, altitude: 0 },
      { x: x(.77), z: .76, altitude: 0 }, { x: start.x, z: start.z, altitude: 0 }];
  return { nodes, duration: flying ? 23 : 19, flying };
}

function routePoint(route, seconds) {
  const at = clampSpace(seconds / route.duration) * (route.nodes.length - 1);
  const i = Math.min(route.nodes.length - 2, Math.floor(at)), t = at - i;
  const a = route.nodes[Math.max(0, i - 1)], b = route.nodes[i], c = route.nodes[i + 1], d = route.nodes[Math.min(route.nodes.length - 1, i + 2)];
  const point = {};
  for (const key of ['x', 'z', 'altitude']) {
    // Zero end tangents make takeoff and landing join a stationary pet without a snap.
    const m0 = i === 0 ? 0 : (c[key] - a[key]) * .5;
    const m1 = i === route.nodes.length - 2 ? 0 : (d[key] - b[key]) * .5;
    point[key] = (2*t*t*t-3*t*t+1)*b[key] + (t*t*t-2*t*t+t)*m0 + (-2*t*t*t+3*t*t)*c[key] + (t*t*t-t*t)*m1;
  }
  point.z = clampSpace(point.z, .08, .92);
  point.altitude = clampSpace(point.altitude, 0, 1.12);
  return point;
}

export function samplePetRoute(route, seconds) {
  const p = routePoint(route, seconds), before = routePoint(route, seconds - .025), after = routePoint(route, seconds + .025);
  const endpoint=seconds<=0 || seconds>=route.duration;
  const vx = endpoint?0:(after.x - before.x) / .05, vz = endpoint?0:(after.z - before.z) / .05;
  const va = endpoint?0:(after.altitude - before.altitude) / .05;
  const routePhase = !route.flying ? 'roaming' : seconds < 3.5 ? 'takeoff' : seconds > route.duration - 4 ? 'landing' : 'soaring';
  const phase = routePhase === 'soaring' && p.z < .3 ? 'distant' : routePhase;
  return { ...p, vx, vz, va, bank: clampSpace(-va * .28 + vz * .3, -.12, .12),
    direction: vx < -1 ? 'left' : vx > 1 ? 'right' : null, done: seconds >= route.duration, phase };
}

export function previewPetSpace(action, time, width, height) {
  const moving = ['walk', 'run', 'fly'].includes(action);
  let position = { x: width * .5, z: .78, altitude: 0, bank: 0, direction: 'left', phase: 'grounded' };
  let routeElapsed = 0, routeDuration = 0;
  if (moving) {
    const route = createPetRoute(position, width, { flying: action === 'fly' });
    const speed = action === 'run' ? 1.8 : 1;
    routeDuration = route.duration;
    routeElapsed = (Math.max(0, time) * speed) % route.duration;
    position = samplePetRoute(route, routeElapsed);
  }
  const flightProgress = action === 'fly' ? petFlightProgress(position.phase, routeElapsed, routeDuration) : 0;
  return { ...position, ...projectPetSpace(position.x, position.z, position.altitude, width, height), worldX: position.x, altitude: position.altitude, flightProgress };
}
