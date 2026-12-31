// Second patch of the prebuilt game (run once, after patch-game.mjs).
// Every replacement must match exactly `count` times, otherwise nothing is written.
import fs from 'node:fs';
import crypto from 'node:crypto';
const root = new URL('../public/game/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, root), 'utf8');
const playName = fs.readdirSync(new URL('assets/', root)).find(f => /^play-.*\.js$/.test(f));
let play = read('assets/' + playName);
let html = read('index.html');
if (html.includes('mods/ete-assets.js')) throw Error('Already patched');
function sub(src, from, to, count = 1) {
  const n = src.split(from).length - 1;
  if (n !== count) throw Error(`Expected ${count} match(es), got ${n}: ${from}`);
  return src.split(from).join(to);
}
const P = (from, to, count) => { play = sub(play, from, to, count); };
const H = (from, to, count) => { html = sub(html, from, to, count); };

// --- One joystick: the game's touch input now draws on the biscuit stick.
P('e=document.getElementById("stick"),', '');
P('v&&(e.style.display="none",A.classList.remove("looking"))', 'v&&(globalThis.__eteStick?.up(),A.classList.remove("looking"))');
P('e.style.cssText="display:none;transform:translate("+(CB-52)+"px,"+(nB-52)+"px)",e.firstElementChild.style.transform="none"', 'globalThis.__eteStick?.down(CB,nB)');
P('T.u=T.v=0,e.style.display="none";return}T.tap=!1,e.style.display="block";', 'T.u=T.v=0,globalThis.__eteStick?.move(0,0);return}T.tap=!1;');
P('e.firstElementChild.style.transform="translate("+31*T.u+"px,"+31*T.v+"px)"', 'globalThis.__eteStick?.move(T.u,T.v)');
P('T=null,e.style.display="none",', 'T=null,globalThis.__eteStick?.up(),');
P('(T?.u||0)+(globalThis.__etePad?.u||0)', '(T?.u||0)');
P('(T?.v||0)+(globalThis.__etePad?.v||0)', '(T?.v||0)');
H('<div id="stick" aria-hidden="true"><i></i></div>', '');
html = html.replace(/#stick\{[^}]*\}\s*#stick i\{[^}]*\}\s*/, '');
H(',.quiet #stick{', '{');
H(':is(#guide,#play,#stick)', ':is(#guide,#play)');

// --- Automatic quality: more steps down, lower floor, faster reaction.
P('{name:"Light",values:{...SF,scale:50},lawn:.4}]', '{name:"Light",values:{...SF,scale:50},lawn:.4},{name:"Lighter",values:{...SF,scale:40},lawn:.3},{name:"Lightest",values:{...SF,scale:32},lawn:.2}]');
P('{name:"Light",values:{...SF,scale:55},lawn:.6}]', '{name:"Light",values:{...SF,scale:55},lawn:.5},{name:"Lighter",values:{...SF,scale:45},lawn:.35},{name:"Lightest",values:{...SF,scale:35},lawn:.2}]');
P('{name:"Light world, 60%",values:{...SF,scale:60},lawn:.4}]', '{name:"Light world, 60%",values:{...SF,scale:60},lawn:.4},{name:"Light world, 45%",values:{...SF,scale:45},lawn:.25}]');
P('gu=1200;', 'gu=900;');
P('Cu=C=>C?25e4:48e4', 'Cu=C=>C?12e4:22e4');
P('maxPixels:g?7e5:Gg.has("full")?18e6:D?9e5:M?11e5:214e4', 'maxPixels:g?5e5:Gg.has("full")?18e6:D?65e4:M?8e5:16e5');
P('Gg.get("shadow"))||(D?2048:M?3584:6656)', 'Gg.get("shadow"))||(D?1536:M?2560:4096)');

// --- The animated title globe is a second canvas: cap its size.
H('Math.min(1600,Math.round(a.clientWidth*Math.min(devicePixelRatio,2)))', 'Math.min(matchMedia("(pointer:coarse)").matches?560:1e3,Math.round(a.clientWidth*Math.min(devicePixelRatio,1.5)))');

// --- Resilient loading first.
H('<link rel="stylesheet" href="mods/ete-ui.css">', '<script src="mods/ete-assets.js"></script>\n<link rel="stylesheet" href="mods/ete-ui.css">');

const newName = 'play-' + crypto.createHash('sha256').update(play).digest('hex').slice(0, 20) + '.js';
html = html.split(playName).join(newName);
fs.writeFileSync(new URL('assets/' + newName, root), play);
fs.unlinkSync(new URL('assets/' + playName, root));
fs.writeFileSync(new URL('index.html', root), html);
console.log('patched →', newName);
