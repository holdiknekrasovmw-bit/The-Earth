// One-time patcher for the prebuilt game bundle (there are no game sources).
// Every replacement must match exactly `count` times, otherwise nothing is written.
import fs from 'node:fs';
import crypto from 'node:crypto';
const root = new URL('../public/game/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, root), 'utf8');
const playName = fs.readdirSync(new URL('assets/', root)).find(f => /^play-.*\.js$/.test(f));
let play = read('assets/' + playName);
let html = read('index.html');
if (html.includes('mods/ete-controls.js')) throw Error('Already patched');
function sub(src, from, to, count = 1) {
  const n = src.split(from).length - 1;
  if (n !== count) throw Error(`Expected ${count} match(es), got ${n}: ${from}`);
  return src.split(from).join(to);
}
const P = (from, to, count) => { play = sub(play, from, to, count); };

// --- Voice lines: never rewind a clip that is already playing or already heard.
P('D=Math.min(E[0].length/Mc,Q??1/0),P,f,v,o;function s(){if(!f)return;let n=f.context.currentTime;',
  'D=Math.min(E[0].length/Mc,Q??1/0),P,f,v,o,heard=0,film=-1/0;function s(){if(!f)return;let n=f.context.currentTime;heard=Math.max(heard,Math.min(D,n-o));');
P('function i(n){let M=n-A,r=C?.context;if(',
  'function i(n){let M=n-A,r=C?.context;if(n<film-.05){s();heard=0}film=n;if(');
P('if(f){if(Math.abs(e-o-M)<.23||B==="garden")return;s()}if(D-M<.035)return;',
  'if(f){heard=Math.max(heard,Math.min(D,e-o));if(e-o-M>-.23||B==="garden")return;s()}M=Math.max(M,heard);if(D-M<.035)return;');

// --- Ending sound effects: same rule.
P('function w(){for(let{src:f,gain:v}of B.values()){let o=f.context.currentTime;',
  'let heard=new Map;function w(){for(let[key,{src:f,gain:v,start:at}]of B){let o=f.context.currentTime;heard.set(key,Math.max(heard.get(key)||0,o-at));');
P('if(o<0||o>.2){w();return}', 'if(o<0||o>.2){w();o<0&&heard.clear();return}');
P('else if(Math.abs(s-n.start-(f-i))>.17){w();break}', 'else if(f-i-(s-n.start)>.17){w();break}');
P('G=e?0:r;c.setValueAtTime', 'G=Math.max(e?0:r,heard.get(i)||0);if(G>=n-.03)continue;c.setValueAtTime');

// --- Scene clocks follow real time (they were capped at ~65 ms and fell behind the audio).
P('Math.min(.064,(R-H)/1e3)', 'Math.min(.19,(R-H)/1e3)');
P('MB.beforeStreet?.(gB)', 'MB.beforeStreet?.(Math.min(jB,.19))');
P('MB.story?.step(gB)}', 'MB.story?.step(Math.min(jB,.19))}');

// --- Analog on-screen joystick.
P('SA=cA("KeyD","KeyA")+(T?.u||0),CB=cA("KeyS","KeyW")+(T?.v||0),',
  'SA=cA("KeyD","KeyA")+(T?.u||0)+(globalThis.__etePad?.u||0),CB=cA("KeyS","KeyW")+(T?.v||0)+(globalThis.__etePad?.v||0),');

// --- Do not draw the 3D world while it is completely covered.
P('(W||!MB.menu?.open)&&SA()', '(W||!MB.menu?.open&&!globalThis.__eteSkipDraw?.())&&SA()');
P('canRise:!MB.intro?.playing', 'canRise:!MB.intro?.playing&&!globalThis.__eteCover');
P('(R<qe+.65||u)&&C.style.setProperty("--house"', 'globalThis.__eteCover=p&&R>2.45&&R<$7-.1;(R<qe+.65||u)&&C.style.setProperty("--house"');
P('C.classList.remove("playing","showFilm")', 'C.classList.remove("playing","showFilm"),globalThis.__eteCover=!1', 2);

// --- Language picker: in-game menu instead of the browser drop-down.
const a = html.indexOf('function wa(e){let t=document.createElement("label");t.className="localePicker"');
const b = html.indexOf('function ir(e,t){', a);
if (a < 0 || b < 0) throw Error('Language picker not found');
html = html.slice(0, a) +
  'function wa(e){return globalThis.__eteLanguage(e,ga,()=>Ne,c=>{let a=Kt(c);if(a){try{se.setItem(tr,a)}catch{}nr(a)}})}' +
  html.slice(b);
html = sub(html, 'for(let e of fa){let t=e[0];if(!t.includes("#")){jt.set(t,e)',
  'for(let e of fa.concat((globalThis.__eteRows||[]).filter(r=>!fa.some(f=>f[0]===r[0])))){let t=e[0];if(!t.includes("#")){jt.set(t,e)');

// --- While the world is still loading, the game swallows input outside its own menus.
html = sub(html, '"#mainMenu,#graphicsPanel,#timeBoard"', '"#mainMenu,#graphicsPanel,#timeBoard,.ete-modal"');

// --- Keyboard navigation of the title screen includes the new button.
html = sub(html, '[u,l("#menuLanguage"),d,l("#menuGraphics")]', '[u,l("#menuLanguage"),l("#ete-menuControls"),d,l("#menuGraphics")]');

// --- Load the add-ons before any game code so key translation runs first.
html = sub(html, '<title>Eat the Earth · True Scale</title>',
  '<title>Eat the Earth · True Scale</title>\n<link rel="stylesheet" href="mods/ete-ui.css">\n<script src="mods/ete-i18n.js"></script>\n<script src="mods/ete-controls.js"></script>');

const newName = 'play-' + crypto.createHash('sha256').update(play).digest('hex').slice(0, 20) + '.js';
html = html.split(playName).join(newName);
fs.writeFileSync(new URL('assets/' + newName, root), play);
fs.unlinkSync(new URL('assets/' + playName, root));
fs.writeFileSync(new URL('index.html', root), html);
console.log('patched →', newName);
