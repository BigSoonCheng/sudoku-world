import { compilePetRig, posePetRig, transformPoint } from './pet-rig-core.mjs';

// One offscreen GPU surface serves all yards/previews. The texture is skinned by
// separate head, jaw, limb, tail and wing bones; it is never rotated as one card.
const compiled = new Map();
let surface, gl, program, locations, unavailable = false, fallback;
const resources = new Map();
const VERTEX = 'precision highp float;\n' +
  'attribute vec2 a_position; attribute vec2 a_uv; attribute vec4 a_bones; attribute vec4 a_weights;\n' +
  'uniform mat3 u_bones[32]; uniform vec4 u_view; varying vec2 v_uv;\n' +
  'void main(){ vec3 p=vec3(a_position,1.0); vec3 q=' +
  '(u_bones[int(a_bones.x)]*p)*a_weights.x+(u_bones[int(a_bones.y)]*p)*a_weights.y+' +
  '(u_bones[int(a_bones.z)]*p)*a_weights.z+(u_bones[int(a_bones.w)]*p)*a_weights.w;' +
  'vec2 s=(q.xy-u_view.xy)/u_view.zw; gl_Position=vec4(s.x*2.0-1.0,1.0-s.y*2.0,0.0,1.0); v_uv=a_uv; }';
const FRAGMENT = 'precision mediump float;\n' +
  'uniform sampler2D u_image; uniform vec4 u_crop; uniform vec4 u_tile; uniform vec4 u_eyes[2]; uniform float u_close; uniform vec2 u_gaze; varying vec2 v_uv;\n' +
  'vec4 tex(vec2 p){return texture2D(u_image,u_tile.xy+clamp((p-u_crop.xy)/u_crop.zw,0.0,1.0)*u_tile.zw);}\n' +
  'vec4 eye(vec4 col, vec2 p, vec4 e){if(e.z<0.0001)return col;' +
  'vec2 q=(p-e.xy)/e.zw; float edge=1.0-smoothstep(0.9,1.08,length(q)); if(edge<0.001)return col;' +
  'vec4 look=tex(p+u_gaze*e.zw*(1.0-u_close)); col.rgb=mix(col.rgb,look.rgb,edge*0.65);' +
  'float curve=sqrt(max(0.0,1.0-q.x*q.x)); float slit=(1.0-u_close)*curve;' +
  'float covered=smoothstep(slit-0.06,slit+0.06,abs(q.y))*smoothstep(0.0,0.08,u_close)*edge;' +
  'vec2 fur=vec2(p.x,e.y+(q.y<0.0?-1.28:1.28)*e.w); vec4 skin=tex(fur);' +
  'col.rgb=mix(col.rgb,skin.rgb,covered);' +
  'float lid=(1.0-smoothstep(0.055,0.13,abs(q.y-(q.x*q.x*0.22-0.08))))*(1.0-smoothstep(0.75,1.0,abs(q.x)))*smoothstep(0.78,1.0,u_close);' +
  'col.rgb=mix(col.rgb,skin.rgb*0.24,lid*0.9);return col;}\n' +
  'void main(){vec2 p=u_crop.xy+v_uv*u_crop.zw;vec4 c=texture2D(u_image,u_tile.xy+v_uv*u_tile.zw);' +
  'c=eye(c,p,u_eyes[0]);c=eye(c,p,u_eyes[1]);gl_FragColor=vec4(c.rgb*c.a,c.a);}';

function shader(type, source) {
  const result = gl.createShader(type);
  gl.shaderSource(result, source); gl.compileShader(result);
  if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(result));
  return result;
}
function initialize() {
  if (gl || unavailable) return;
  try {
    surface = document.createElement('canvas');
    gl = surface.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL unavailable');
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    locations = {};
    for (const name of ['a_position', 'a_uv', 'a_bones', 'a_weights']) locations[name] = gl.getAttribLocation(program, name);
    for (const name of ['u_bones', 'u_view', 'u_image', 'u_crop', 'u_tile', 'u_eyes', 'u_close', 'u_gaze']) locations[name] = gl.getUniformLocation(program, name);
    surface.addEventListener('webglcontextlost', event => { event.preventDefault(); gl = null; unavailable = true; resources.clear(); });
  } catch (error) {
    // The fallback uses the same articulated pose, including eye masks.
    console.warn('Pet GPU renderer unavailable; using articulated canvas:', String(error));
    gl = null; unavailable = true;
  }
}
function rigFor(art, coarse = false) {
  let rigs = compiled.get(art);
  if (!rigs) rigs = {};
  compiled.delete(art); compiled.set(art, rigs);
  if (compiled.size > 8) compiled.delete(compiled.keys().next().value);
  const key = coarse ? 'coarse' : 'full';
  if (!rigs[key]) {
    rigs[key] = compilePetRig(art, coarse ? 28 : 120);
    if (!art.layered) rigs[key].layers = [{ role: 'head', tile: [0,0,1,1], vertices: rigs[key].vertices, indices: rigs[key].indices }];
  }
  return rigs[key];
}
function gpuResource(art, image, rig) {
  let resource = resources.get(art);
  if (resource) { resources.delete(art); resources.set(art, resource); return resource; }
  const meshes = rig.layers.map(layer => {
    const vertices = gl.createBuffer(), indices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices); gl.bufferData(gl.ARRAY_BUFFER, layer.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, layer.indices, gl.STATIC_DRAW);
    return { vertices, indices, layer };
  });
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  resource = { meshes, texture }; resources.set(art, resource);
  if (resources.size > 8) {
    const oldest = resources.keys().next().value, old = resources.get(oldest);
    for (const mesh of old.meshes) { gl.deleteBuffer(mesh.vertices); gl.deleteBuffer(mesh.indices); }
    gl.deleteTexture(old.texture); resources.delete(oldest);
  }
  return resource;
}

function eyeTexture(image, art, pose, layer) {
  if (!fallback.eyes) fallback.eyes = document.createElement('canvas');
  const canvas = fallback.eyes;
  if (canvas.width !== art.width || canvas.height !== art.height) { canvas.width = art.width; canvas.height = art.height; }
  const ctx = canvas.getContext('2d'), tile = layer.tile;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, tile[0] * image.naturalWidth, tile[1] * image.naturalHeight, tile[2] * image.naturalWidth, tile[3] * image.naturalHeight, 0, 0, canvas.width, canvas.height);
  if (pose.eyeClose < 0.02 || !['head','bodyMesh'].includes(layer.role)) return canvas;
  const crop = art.crop, sx = canvas.width / crop.width, sy = canvas.height / crop.height;
  for (const [cx, cy, rx, ry] of pose.eyes) {
    if (!rx) continue;
    const x = (cx - crop.x) * sx, y = (cy - crop.y) * sy, w = rx * sx, h = ry * sy;
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2); ctx.clip();
    ctx.globalCompositeOperation = 'source-atop';
    const shut = pose.eyeClose;
    for (const side of [-1, 1]) {
      const top = side < 0 ? y - h : y + h * (1 - shut);
      const ax = tile[0] * image.naturalWidth, ay = tile[1] * image.naturalHeight;
      ctx.drawImage(image, ax + x - w, ay + y + side * h * 1.28, w * 2, 1, x - w, top, w * 2, h * shut + 0.5);
    }
    if (shut > 0.8) {
      ctx.globalAlpha = (shut - 0.8) * 5; ctx.strokeStyle = '#423128'; ctx.lineWidth = Math.max(1, h * 0.1);
      ctx.beginPath(); ctx.moveTo(x - w * 0.85, y + h * 0.12); ctx.quadraticCurveTo(x, y - h * 0.22, x + w * 0.85, y + h * 0.12); ctx.stroke();
    }
    ctx.restore();
  }
  return canvas;
}
function renderCanvas(art, image, rig, pose, view, width, height) {
  if (!fallback) fallback = { canvas: document.createElement('canvas') };
  const canvas = fallback.canvas;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, width, height);
  for (const layer of rig.layers) {
  const texture = eyeTexture(image, art, pose, layer), v = layer.vertices, source = [], target = [];
  for (let i = 0; i < v.length; i += 12) {
    const p = [v[i], v[i + 1]]; let x = 0, y = 0;
    for (let b = 0; b < 4; b++) {
      if (!v[i + 8 + b]) continue;
      const q = transformPoint(pose.boneMatrices[v[i + 4 + b]], p);
      x += q[0] * v[i + 8 + b]; y += q[1] * v[i + 8 + b];
    }
    source.push([v[i + 2] * texture.width, v[i + 3] * texture.height]);
    target.push([(x - view.x) / view.width * width, (y - view.y) / view.height * height]);
  }
  const ids = layer.indices;
  for (let i = 0; i < ids.length; i += 3) {
    const [a, b, c] = [source[ids[i]], source[ids[i + 1]], source[ids[i + 2]]];
    const [A, B, C] = [target[ids[i]], target[ids[i + 1]], target[ids[i + 2]]];
    const den = a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]);
    if (Math.abs(den) < 0.00001) continue;
    const affine = axis => [(A[axis] * (b[1] - c[1]) + B[axis] * (c[1] - a[1]) + C[axis] * (a[1] - b[1])) / den,
      (A[axis] * (c[0] - b[0]) + B[axis] * (a[0] - c[0]) + C[axis] * (b[0] - a[0])) / den,
      (A[axis] * (b[0] * c[1] - c[0] * b[1]) + B[axis] * (c[0] * a[1] - a[0] * c[1]) + C[axis] * (a[0] * b[1] - b[0] * a[1])) / den];
    const x = affine(0), y = affine(1);
    ctx.save(); ctx.beginPath(); ctx.moveTo(...A); ctx.lineTo(...B); ctx.lineTo(...C); ctx.closePath(); ctx.clip();
    ctx.setTransform(x[0], y[0], x[1], y[1], x[2], y[2]); ctx.drawImage(texture, 0, 0); ctx.restore();
  }
  }
  return canvas;
}

export function renderPetRig(art, image, animation, displayWidth, displayHeight) {
  initialize();
  const rig = rigFor(art, !gl), pose = posePetRig(rig, animation), crop = rig.crop;
  const margin = 0.19;
  const view = { x: crop.x - margin, y: crop.y - margin, width: crop.width + margin * 2, height: crop.height + margin * 2 };
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(64, Math.min(1024, Math.ceil(displayWidth * view.width / crop.width * dpr / 32) * 32));
  const height = Math.max(64, Math.min(1024, Math.ceil(displayHeight * view.height / crop.height * dpr / 32) * 32));
  let canvas;
  if (gl) {
    if (surface.width !== width || surface.height !== height) { surface.width = width; surface.height = height; }
    gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(program);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    const resource = gpuResource(art, image, rig);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, resource.texture); gl.uniform1i(locations.u_image, 0);
    gl.uniformMatrix3fv(locations.u_bones, false, pose.matrices);
    gl.uniform4f(locations.u_view, view.x, view.y, view.width, view.height);
    gl.uniform4f(locations.u_crop, crop.x, crop.y, crop.width, crop.height);
    gl.uniform2fv(locations.u_gaze, pose.gaze);
    for (const mesh of resource.meshes) {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vertices); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
      for (const [name, size, offset] of [['a_position', 2, 0], ['a_uv', 2, 8], ['a_bones', 4, 16], ['a_weights', 4, 32]]) {
        gl.enableVertexAttribArray(locations[name]); gl.vertexAttribPointer(locations[name], size, gl.FLOAT, false, 48, offset);
      }
      gl.uniform4fv(locations.u_tile, mesh.layer.tile);
      gl.uniform4fv(locations.u_eyes, new Float32Array(pose.eyes.flat()));
      gl.uniform1f(locations.u_close, ['head','bodyMesh'].includes(mesh.layer.role) ? pose.eyeClose : 0);
      gl.drawElements(gl.TRIANGLES, mesh.layer.indices.length, gl.UNSIGNED_SHORT, 0);
    }
    canvas = surface;
  } else canvas = renderCanvas(art, image, rig, pose, view, width, height);
  const mouth = transformPoint(pose.boneMatrices[2], rig.definition.jaw.slice(0, 2).map(v => v / 100));
  const feet = rig.legs.map(limb => transformPoint(pose.boneMatrices[limb.footBone], limb.foot));
  return { canvas, view, crop, mouth, feet, frontFoot: feet[rig.legs.findIndex(limb => limb.isFront)], bones: rig.bones.length, renderer: gl ? 'webgl-skin' : 'canvas-skin', eyeClose: pose.eyeClose };
}
