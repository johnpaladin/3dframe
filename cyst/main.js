// 粉瘤摘除遊戲:開場動畫(囊腫長到最大) → 劃開 → 剝離囊壁 → 取出
import * as THREE from 'three';
import { Block, ease, lerp } from './skin.js';
import { createGame } from './game.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

/* ---------- HUD ---------- */
const hud = {
  mx: 0, my: 0,
  hint: (t) => ($('hint').textContent = t || ''),
  progress: (p) => { const el = $('prog'); el.style.display = p == null ? 'none' : 'block'; if (p != null) el.firstElementChild.style.width = (p * 100) + '%'; },
  integrity: (v) => { const el = $('integ'); el.style.display = v == null ? 'none' : 'block'; $('integL').style.display = el.style.display; if (v != null) el.firstElementChild.style.width = (v * 100) + '%'; },
};

/* ---------- 開場:皮膚切面動畫 ---------- */
const introScene = new THREE.Scene();
const introCam = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
introScene.add(new THREE.HemisphereLight(0xfff4e6, 0xd9b8a0, 1.1));
const k = new THREE.DirectionalLight(0xffffff, 1.6); k.position.set(-2, 4, 3); introScene.add(k);
const block = new Block(); introScene.add(block.group);
const INTRO_LEN = 10.5, HOLD = 1.0;

function introCamera(e) {
  const aspect = innerWidth / innerHeight;
  const dist = 6.9 * Math.max(1, 1.6 / aspect);
  const tgt = new THREE.Vector3(0, 0.98, -0.3);
  const az = lerp(0.42, 0.14, ease(Math.min(1, e / (INTRO_LEN + HOLD)))), el = 0.27;
  introCam.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(tgt);
  introCam.lookAt(tgt);
}

/* ---------- 遊戲 ---------- */
const game = createGame(renderer, hud);
game.onResult = (r) => {
  $('rTitle').textContent = r.ok ? (r.hp > 0.7 ? '完整摘除' : '摘除完成') : '囊壁破裂';
  $('stars').textContent = r.ok ? '★'.repeat(Math.max(1, Math.round(r.stars * (0.4 + 0.6 * r.hp)))) + '☆'.repeat(3 - Math.max(1, Math.round(r.stars * (0.4 + 0.6 * r.hp)))) : '';
  $('stats').innerHTML = r.ok
    ? `囊壁完整度 ${Math.round(r.hp * 100)}%<br>用時 ${r.time.toFixed(0)} 秒`
    : '角質外漏,殘留囊壁容易復發';
  $('result').style.display = 'flex';
};

/* ---------- 流程 ---------- */
let mode = 'intro', e0 = performance.now(), last = performance.now(), switching = false;

function toGame() {
  if (switching) return; switching = true;
  $('skip').style.display = 'none';
  $('fade').style.opacity = 1;
  setTimeout(() => { mode = 'game'; game.reset(); $('fade').style.opacity = 0; switching = false; }, 550);
}
function replay() {
  $('result').style.display = 'none';
  $('fade').style.opacity = 1;
  setTimeout(() => { game.reset(); $('fade').style.opacity = 0; }, 450);
}
$('skip').addEventListener('click', toGame);
$('again').addEventListener('click', replay);

const rect = () => canvas.getBoundingClientRect();
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => { if (mode !== 'game') return; canvas.setPointerCapture(e.pointerId); game.down(e, rect()); });
canvas.addEventListener('pointermove', (e) => {
  hud.mx = (e.clientX / innerWidth - 0.5) * 2; hud.my = (e.clientY / innerHeight - 0.5) * 2;
  if (mode === 'game') game.move(e, rect());
});
canvas.addEventListener('pointerup', () => { if (mode === 'game') game.up(); });
canvas.addEventListener('pointercancel', () => { if (mode === 'game') game.up(); });

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  introCam.aspect = innerWidth / innerHeight; introCam.updateProjectionMatrix();
  game.resize(innerWidth, innerHeight);
}
addEventListener('resize', resize);

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (mode === 'intro') {
    const e = (now - e0) / 1000;
    const p = Math.min(1, Math.max(0, (e - 0.4) / (INTRO_LEN - 0.4)));
    block.setT(4 * (p * p * (3 - 2 * p)));
    introCamera(e);
    renderer.render(introScene, introCam);
    if (e > INTRO_LEN + HOLD) toGame();
  } else {
    game.update(dt, now / 1000);
    renderer.render(game.scene, game.camera);
  }
  requestAnimationFrame(frame);
}
addEventListener('error', (e) => { $('err').textContent += e.message + '\n'; });
resize(); block.setT(0); requestAnimationFrame(frame);

window.__game = { game, toGame, get mode() { return mode; }, hud };
