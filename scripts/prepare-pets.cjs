'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { makePetLayers } = require('./pet-layers.cjs');
const { preparePetSequences } = require('./prepare-pet-sequences.cjs');

const root = path.join(__dirname, '..');
const sourceDir = path.join(root, 'pets');
const outputDir = path.join(root, 'frontend', 'src', 'generated', 'pets');
const kinds = ['dog', 'cat', 'chick', 'horse', 'unicorn', 'phoenix', 'dragon'];
const recipe = 'transparent-trim-webp-512-192-hybrid-rig-v5';

async function writeChanged(filename, contents) {
  const previous = await fs.readFile(filename).catch(() => null);
  if (!previous || !previous.equals(Buffer.from(contents))) await fs.writeFile(filename, contents);
}

async function preparePetAssets() {
  const rigFile = path.join(sourceDir, 'rigs.cjs');
  delete require.cache[require.resolve(rigFile)];
  const rigs = require(rigFile);
  // Validate originals first; never modify the artist's PNG files.
  const sources = [];
  for (const kind of kinds) for (let stage = 1; stage <= 5; stage++) {
    const key = kind + '-' + stage;
    const filename = path.join(sourceDir, kind, key + '.png');
    const data = await fs.readFile(filename).catch(() => { throw new Error('缺少宠物图片：' + filename); });
    const meta = await sharp(data).metadata();
    if (!meta.width || !meta.height) throw new Error('宠物图片无法读取：' + filename);
    const rig = rigs[kind]?.[stage - 1];
    if (!rig) throw new Error('缺少宠物动作配置：' + key);
    sources.push({ kind, stage, key, data, rig, meta, hash: crypto.createHash('sha256').update(recipe).update(data).update(JSON.stringify(rig)).digest('hex') });
  }
  await fs.mkdir(outputDir, { recursive: true });
  const cacheFile = path.join(outputDir, 'cache.json');
  const cache = await fs.readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => ({}));
  const next = {};
  const imports = [], entries = Object.fromEntries(kinds.map(kind => [kind, []]));
  let sourceBytes = 0, outputBytes = 0;
  for (const source of sources) {
    const { kind, stage, key, data, hash, rig, meta } = source;
    const imageFile = path.join(outputDir, key + '.webp');
    const thumbFile = path.join(outputDir, key + '-thumb.webp');
    const rigFile = path.join(outputDir, key + '-rig.webp');
    let record = cache[key];
    const exists = await Promise.all([imageFile, thumbFile, rigFile].map(file => fs.access(file).then(() => true, () => false)));
    if (record?.hash !== hash || !exists.every(Boolean)) {
      const trimmed = await sharp(data).rotate().trim({ background: '#00000000', threshold: 1 }).toBuffer({ resolveWithObject: true });
      const cropped = trimmed.data;
      const [image, thumb] = await Promise.all([
        sharp(cropped).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86, alphaQuality: 100 }).toBuffer({ resolveWithObject: true }),
        sharp(cropped).resize({ width: 192, height: 192, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86, alphaQuality: 100 }).toBuffer()
      ]);
      await Promise.all([writeChanged(imageFile, image.data), writeChanged(thumbFile, thumb)]);
      const crop = { x: -(trimmed.info.trimOffsetLeft || 0) / meta.width, y: -(trimmed.info.trimOffsetTop || 0) / meta.height, width: trimmed.info.width / meta.width, height: trimmed.info.height / meta.height };
      const layered = await makePetLayers(image.data, rig, crop);
      await writeChanged(rigFile, layered.atlas);
      record = { hash, width: image.info.width, height: image.info.height, crop, layers: layered.layers, bytes: image.data.length + thumb.length + layered.atlas.length };
    }
    next[key] = record;
    sourceBytes += data.length; outputBytes += record.bytes;
    const identifier = kind + stage;
    imports.push("import " + identifier + " from './" + key + ".webp';", "import " + identifier + "Thumb from './" + key + "-thumb.webp';");
    imports.push("import " + identifier + "Rig from './" + key + "-rig.webp';");
    entries[kind].push('{ layered: true, image: ' + identifier + ', thumb: ' + identifier + 'Thumb, atlas: ' + identifier + 'Rig, layers: ' + JSON.stringify(record.layers) + ', width: ' + record.width + ', height: ' + record.height + ', crop: ' + JSON.stringify(record.crop) + ', rig: ' + JSON.stringify(rig) + ", facing: '" + rig.facing + "' }");
  }
  const sequences = await preparePetSequences(sourceDir, outputDir, kinds, writeChanged);
  const moduleText = '// Generated from /pets. Edit the original PNG files.\nimport { PET_SEQUENCES } from \'./sequences.js\';\n' + imports.join('\n') + '\nexport const PET_ART = {\n' + kinds.map(kind => '  ' + kind + ': [' + entries[kind].map((entry,i)=>i===4 ? '{ ...'+entry+', ...PET_SEQUENCES.'+kind+' }' : entry).join(',\n    ') + ']').join(',\n') + '\n};\n';
  await writeChanged(path.join(outputDir, 'index.js'), moduleText);
  await writeChanged(cacheFile, JSON.stringify(next, null, 2) + '\n');
  return { count: sources.length, sourceBytes: sourceBytes + sequences.sourceBytes, outputBytes: outputBytes + sequences.outputBytes, sequences };
}

module.exports = { preparePetAssets, sourceDir };
if (require.main === module) preparePetAssets().then(info => {
  console.log('宠物图片已就绪：' + info.count + ' 个形态，网页资源 ' + (info.outputBytes / 1024 / 1024).toFixed(2) + ' MB（原图 ' + (info.sourceBytes / 1024 / 1024).toFixed(2) + ' MB）');
  console.log('最终形态：' + info.sequences.sourceFrames + ' 张动作原图，' + info.sequences.playableFrames + ' 张有效帧，' + info.sequences.parts + ' 张部位切图已保留。');
  for (const entry of info.sequences.excluded) console.warn('暂不播放 ' + entry.file + '：' + entry.reason + '（替换正确的同名图片后自动启用）');
}).catch(error => { console.error(error.message); process.exitCode = 1; });
