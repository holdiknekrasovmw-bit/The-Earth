// Runs the game's real voice scheduler against a fake AudioContext while the film clock lags.
// Usage: node tools/voice-check.mjs [path/to/play-*.js]
import fs from 'node:fs';
const dir = new URL('../public/game/assets/', import.meta.url);
const file = process.argv[2] || new URL(fs.readdirSync(dir).find(f => /^play-.*\.js$/.test(f)), dir);
const src = fs.readFileSync(file, 'utf8');
const a = src.indexOf('function pW('), b = src.indexOf('function Eh(', a);
const pW = new Function('Mc', 'KW', 'Yy', 'uW', 'qW', 'document', src.slice(a, b) + ';return pW')(
  1000, {}, null, () => new Float32Array(3400), {}, { hidden: false });
let now = 0;
const plays = [];
const gain = () => ({ connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} } });
const context = {
  get currentTime() { return now; },
  createBuffer: () => ({ copyToChannel() {} }),
  createGain: gain,
  createBufferSource: () => {
    const node = {
      context,
      connect() {},
      start(_, off, len) { node.p = { at: now, off, end: off + len }; plays.push(node.p); },
      stop() { node.p.end = Math.min(node.p.end, node.p.off + now - node.p.at); },
    };
    return node;
  },
};
function run(label, frames, sound = { context, output: {}, muted: false }, muteAt) {
  now = 0; plays.length = 0;
  const line = pW(sound, [1, 'job', 1]);
  let film = 0;
  frames.forEach(([real, step], i) => {
    now += real; film += step;
    if (muteAt) sound.muted = i >= muteAt[0] && i < muteAt[1];
    line.sync(film);
  });
  let heard = 0, repeated = 0;
  for (const p of plays) { repeated += Math.max(0, Math.min(heard, p.end) - p.off); heard = Math.max(heard, p.end); }
  console.log(label.padEnd(28), 'starts:', plays.length, ' repeated seconds:', repeated.toFixed(2));
}
const steady = n => Array(n).fill([1 / 60, 1 / 60]);
run('smooth 60 fps', steady(400));
run('slow device 8 fps', Array(80).fill([0.125, 0.065]));
run('one 0.5 s hitch mid-line', [...steady(150), [0.5, 0.065], ...steady(250)]);
run('hitches every second', [...Array(8).fill([...steady(50), [0.4, 0.065]]).flat(), ...steady(200)]);
run('lag then mute/unmute', [...steady(100), [0.6, 0.065], ...steady(300)], undefined, [150, 170]);
