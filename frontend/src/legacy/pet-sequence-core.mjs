// Frame selection is independent of rendering and never changes player data.
const aliases = { idle: 'interact', pet: 'interact', battle: 'fight', evolve: 'jump' };
const durations = { idle: 6, walk: .9, run: .6, fly: .8, jump: .95, rest: 3.6, play: .7, pet: 1.4, interact: 1.4, feed: 1.1, treasure: .9, battle: 1.1, fight: 1.1, evolve: 1.8 };
const continuous = new Set(['walk', 'run', 'fly', 'feed', 'idle']);
export function samplePetSequence(motion, action = 'idle', time = 0, options = {}) {
  const clipName = aliases[action] || action;
  const clip = motion.clips[clipName];
  if (!clip) throw new Error('Missing pet sequence: ' + clipName);
  const duration = durations[action] || 1.2;
  let elapsed = Math.max(0, Number.isFinite(time) ? time : 0);
  if (continuous.has(action)) elapsed %= duration;
  else if (options.preview) elapsed %= duration + .55;
  let progress = elapsed / duration;
  if (action === 'idle') progress = elapsed < 4.5 ? 0 : (elapsed - 4.5) / 1.5;
  if (Number.isFinite(options.progress)) progress = options.progress;
  if (action === 'fly' && motion.flightPhases?.[options.flightPhase]) {
    const loop = options.flightPhase === 'soaring' || options.flightPhase === 'distant';
    const frameIndices = motion.flightPhases[options.flightPhase]
      .map(sourceFrame => clip.sourceFrames.indexOf(sourceFrame)).filter(index => index >= 0);
    if (frameIndices.length) {
      let phaseProgress = Number.isFinite(options.flightProgress) ? options.flightProgress : elapsed / duration;
      phaseProgress = loop ? ((phaseProgress % 1) + 1) % 1 : Math.max(0, Math.min(.999999, phaseProgress));
      const phaseFrame = phaseProgress * frameIndices.length, phaseIndex = Math.min(frameIndices.length - 1, Math.floor(phaseFrame));
      const fraction = phaseFrame - phaseIndex;
      const fade = Math.max(0, Math.min(1, (fraction - .92) / .08));
      const blend = fade * fade * (3 - 2 * fade);
      const index = frameIndices[phaseIndex];
      const nextIndex = frameIndices[loop ? (phaseIndex + 1) % frameIndices.length : Math.min(phaseIndex + 1, frameIndices.length - 1)];
      return { clip, clipName, index, nextIndex, blend,
        sourceFrame: clip.sourceFrames[index], duration: loop ? 1.65 : duration, done: !loop && phaseProgress >= 1, flightPhase: options.flightPhase };
    }
  }
  const frame = Math.max(0, progress * clip.count);
  const index = Math.max(0, Math.min(clip.count - 1, Math.floor(frame)));
  const nextIndex = index + 1 < clip.count ? index + 1 : continuous.has(action) && action !== 'idle' ? 0 : index;
  const fraction = Math.max(0, Math.min(1, ((frame % 1) - .84) / .16));
  const blend = fraction * fraction * (3 - 2 * fraction);
  return { clip, clipName, index, nextIndex, blend, sourceFrame: clip.sourceFrames[index], duration, done: !continuous.has(action) && elapsed >= duration };
}

export function yardPetAction(state) {
  if (state.evolveT > 0) return 'evolve';
  if (state.task === 'eat') return 'feed';
  if (state.task === 'pet') return 'pet';
  if (state.playT > 0) return 'play';
  if (state.battleT > 0) return 'battle';
  if (state.jumping || state.lift > 0 || state.landT > 0) return 'jump';
  if (state.searchT > 0 || state.task === 'retrieve') return 'treasure';
  if (state.moving > .1) return state.flying ? 'fly' : state.running ? 'run' : 'walk';
  if (state.task === 'sit') return 'rest';
  return state.flying ? 'fly' : 'idle';
}
