/* Emberfall Isle — a tiny original survival game.
   Top-down 2D canvas. Gather wood, stone and berries by day, build a campfire
   and walls, keep hunger up, and survive the wolves that hunt after dark.
   No assets, no network: every pixel is drawn with canvas primitives and
   every sound is a tiny synthesised WebAudio blip. */
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280, H = 800;

/* ---------- deterministic random ---------- */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let seed = 1;
function rngFromQuery() {
  const q = new URLSearchParams(location.search);
  const s = parseInt(q.get('seed') || '1', 10);
  return Number.isFinite(s) ? s : 1;
}

/* ---------- world ---------- */
const WORLD = { w: 2400, h: 1800 };
const TILE = 80;
let trees = [], rocks = [], bushes = [], tufts = [], flowers = [], pond = null;
let fires = [], walls = [], wolves = [], floats = []; // floats: floating "+1 wood" texts
let pickups = []; // dropped meat / pelts lying on the ground

function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function genWorld(rnd) {
  trees = []; rocks = []; bushes = []; tufts = []; flowers = [];
  pond = { x: 1850, y: 420, rx: 230, ry: 150 };
  const spots = [];
  function far(x, y, r) {
    if (Math.hypot(x - pond.x, y - pond.y) < 300) return false;
    if (Math.hypot(x - 1200, y - 900) < 160) return false; // spawn clearing
    for (const s of spots) if (Math.hypot(x - s.x, y - s.y) < r) return false;
    return true;
  }
  for (let i = 0; i < 90; i++) {
    const x = 90 + rnd() * (WORLD.w - 180), y = 90 + rnd() * (WORLD.h - 180);
    if (!far(x, y, 95)) continue;
    spots.push({ x, y });
    trees.push({ x, y, hp: 3, s: 0.85 + rnd() * 0.4, sway: rnd() * 6.28, kind: rnd() < 0.25 ? 'pine' : 'oak' });
  }
  for (let i = 0; i < 34; i++) {
    const x = 90 + rnd() * (WORLD.w - 180), y = 90 + rnd() * (WORLD.h - 180);
    if (!far(x, y, 110)) continue;
    spots.push({ x, y });
    rocks.push({ x, y, hp: 4, s: 0.8 + rnd() * 0.5, rot: rnd() * 6.28 });
  }
  for (let i = 0; i < 26; i++) {
    const x = 90 + rnd() * (WORLD.w - 180), y = 90 + rnd() * (WORLD.h - 180);
    if (!far(x, y, 120)) continue;
    spots.push({ x, y });
    bushes.push({ x, y, berries: 3, s: 0.9 + rnd() * 0.3 });
  }
  for (let i = 0; i < 240; i++) {
    tufts.push({ x: rnd() * WORLD.w, y: rnd() * WORLD.h, s: 0.7 + rnd() * 0.7, ph: rnd() * 6.28 });
  }
  for (let i = 0; i < 70; i++) {
    flowers.push({ x: rnd() * WORLD.w, y: rnd() * WORLD.h, c: ['#ff8fb3', '#ffd166', '#c9a7ff', '#ffffff'][i % 4] });
  }
}

/* ---------- game state ---------- */
const DAY_LEN = 90; // seconds per full day
const game = {
  mode: 'title', // title | play | over
  day: 1,
  time: 0.12, // 0..1 through the day; 0 = dawn
  health: 100, hunger: 100,
  score: 0, kills: 0, gathered: 0, built: 0,
  inv: { wood: 0, stone: 0, berry: 0, meat: 0, pelt: 0 },
  player: { x: 1200, y: 900, r: 20, speed: 250, face: 1, swing: 0, swingCd: 0, hurt: 0 },
  cam: { x: 1200, y: 900 },
  msg: '',
  msgT: 0,
  paused: false,
};
const keys = {};
let mouse = { x: W / 2, y: H / 2, down: false };

function resetGame(rnd) {
  genWorld(rnd || mulberry32(seed));
  fires = []; walls = []; wolves = []; floats = []; pickups = [];
  game.mode = 'play';
  game.day = 1; game.time = 0.12;
  game.health = 100; game.hunger = 100;
  game.score = 0; game.kills = 0; game.gathered = 0; game.built = 0;
  game.inv = { wood: 0, stone: 0, berry: 0, meat: 0, pelt: 0 };
  game.player.x = 1200; game.player.y = 900;
  game.player.swing = 0; game.player.swingCd = 0; game.player.hurt = 0;
  game.cam.x = 1200; game.cam.y = 900;
}

function isNight() { return game.time > 0.55 && game.time < 0.97; }
function daylight() {
  // 1 = full day, 0 = deep night
  const t = game.time;
  if (t < 0.05) return 0.25 + t * 12;
  if (t < 0.5) return 1;
  if (t < 0.62) return 1 - (t - 0.5) / 0.12;
  if (t < 0.95) return 0;
  return (t - 0.95) / 0.05 * 0.5;
}
function timeLabel() {
  const t = game.time;
  if (t < 0.08) return 'Dawn';
  if (t < 0.3) return 'Morning';
  if (t < 0.5) return 'Afternoon';
  if (t < 0.62) return 'Dusk';
  if (t < 0.95) return 'Night';
  return 'Late night';
}

/* ---------- tiny sounds (synthesised, no files) ---------- */
let audioCtx = null;
function beep(freq, dur, type, vol) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.08, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* headless / no audio: stay silent */ }
}
const sfx = {
  chop: () => beep(160, 0.08, 'square', 0.05),
  mine: () => beep(320, 0.06, 'square', 0.05),
  pick: () => beep(660, 0.12, 'sine', 0.07),
  eat: () => { beep(520, 0.1, 'sine', 0.07); setTimeout(() => beep(780, 0.12, 'sine', 0.07), 90); },
  hurt: () => beep(110, 0.25, 'sawtooth', 0.09),
  build: () => { beep(220, 0.09, 'triangle', 0.08); setTimeout(() => beep(330, 0.12, 'triangle', 0.08), 100); },
  wolf: () => beep(90, 0.4, 'sawtooth', 0.06),
  die: () => beep(70, 0.6, 'sawtooth', 0.09),
};

/* ---------- input ---------- */
addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
  if (game.mode !== 'play') return;
  if (e.key.toLowerCase() === 'e') gatherNear();
  if (e.key.toLowerCase() === 'f') buildFire();
  if (e.key.toLowerCase() === 'g') buildWall();
  if (e.key === ' ') swingAxe();
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (W / r.width);
  mouse.y = (e.clientY - r.top) * (H / r.height);
});
canvas.addEventListener('mousedown', (e) => {
  if (game.mode !== 'play') return;
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (W / r.width);
  mouse.y = (e.clientY - r.top) * (H / r.height);
  swingAxe();
});
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.remove('hidden');
  game.msgT = 2.2;
}

/* ---------- actions ---------- */
function addFloat(x, y, text, color) {
  floats.push({ x, y, text, color: color || '#fff', t: 0 });
}
function nearest(list, maxD) {
  const p = game.player;
  let best = null, bd = maxD;
  for (const o of list) { const d = dist(p, o); if (d < bd) { bd = d; best = o; } }
  return best;
}

function swingAxe() {
  const p = game.player;
  if (p.swingCd > 0) return;
  p.swingCd = 0.38; p.swing = 0.28;
  const wx = p.x + (mouse.x - W / 2) * 0.9, wy = p.y + (mouse.y - H / 2) * 0.9;
  const aim = { x: wx, y: wy };
  // wolves first: fighting beats chopping
  let w = null, wd = 95;
  for (const wolf of wolves) { const d = dist(aim, wolf); if (d < wd) { wd = d; w = wolf; } }
  if (w) {
    w.hp -= 1; w.flash = 0.15; w.x += (w.x - p.x) / dist(w, p) * 26; w.y += (w.y - p.y) / dist(w, p) * 26;
    sfx.chop();
    if (w.hp <= 0) {
      wolves.splice(wolves.indexOf(w), 1);
      game.kills++; game.score += 25;
      game.inv.meat += 2; game.inv.pelt += 1;
      addFloat(w.x, w.y - 20, '+2 🍖 meat  +1 pelt', '#ffd166');
      toast('Wolf down! +2 meat, +1 pelt');
      sfx.die();
    }
    return;
  }
  const t = nearest(trees, 110);
  if (t && dist(aim, t) < 90) {
    t.hp -= 1; sfx.chop(); addFloat(t.x, t.y - 46, '🪵', '#c9f0a8');
    if (t.hp <= 0) {
      trees.splice(trees.indexOf(t), 1);
      game.inv.wood += 3; game.gathered += 3; game.score += 3;
      addFloat(t.x, t.y - 30, '+3 wood', '#c9f0a8'); sfx.pick();
    }
    return;
  }
  const r = nearest(rocks, 110);
  if (r && dist(aim, r) < 80) {
    r.hp -= 1; sfx.mine(); addFloat(r.x, r.y - 34, '🪨', '#dfe6ea');
    if (r.hp <= 0) {
      rocks.splice(rocks.indexOf(r), 1);
      game.inv.stone += 3; game.gathered += 3; game.score += 3;
      addFloat(r.x, r.y - 20, '+3 stone', '#dfe6ea'); sfx.pick();
    }
    return;
  }
  // whiff: small dust puff
  addFloat(p.x + (aim.x - p.x) * 0.3, p.y + (aim.y - p.y) * 0.3, '…', '#ffffff');
}

function gatherNear() {
  const b = nearest(bushes, 95);
  if (b && b.berries > 0) {
    b.berries -= 1; game.inv.berry += 2; game.gathered += 2; game.score += 2;
    addFloat(b.x, b.y - 30, '+2 🫐 berries', '#ff9ecf'); sfx.pick();
    if (b.berries === 0) toast('Bush picked clean — it will regrow');
    return;
  }
  const pk = nearest(pickups, 70);
  if (pk) {
    pickups.splice(pickups.indexOf(pk), 1);
    game.inv[pk.kind] += pk.n; game.score += 2;
    addFloat(pk.x, pk.y - 14, '+' + pk.n + ' ' + pk.kind, '#ffd166'); sfx.pick();
    return;
  }
  toast('Nothing to gather here — walk up to a berry bush');
}

function buildFire() {
  const p = game.player;
  if (game.inv.wood < 5 || game.inv.stone < 3) { toast('Campfire needs 5 wood and 3 stone'); return; }
  game.inv.wood -= 5; game.inv.stone -= 3;
  fires.push({ x: p.x + 46 * p.face, y: p.y + 30, r: 26, born: game.time });
  game.built++; game.score += 10;
  addFloat(p.x, p.y - 40, '🔥 campfire built!', '#ffb347'); sfx.build();
  toast('Campfire built — its light keeps wolves back');
}
function buildWall() {
  const p = game.player;
  if (game.inv.wood < 4) { toast('A wall needs 4 wood'); return; }
  game.inv.wood -= 4;
  walls.push({ x: p.x + 56 * p.face, y: p.y, hp: 5 });
  game.built++; game.score += 6;
  addFloat(p.x, p.y - 40, '🪵 wall raised', '#d8b078'); sfx.build();
}
function eat(kind) {
  if (kind === 'berry' && game.inv.berry > 0) {
    game.inv.berry -= 1; game.hunger = clamp(game.hunger + 25, 0, 100); sfx.eat();
    addFloat(game.player.x, game.player.y - 40, '+25 hunger', '#ff9ecf');
  } else if (kind === 'meat' && game.inv.meat > 0) {
    game.inv.meat -= 1; game.hunger = clamp(game.hunger + 45, 0, 100);
    game.health = clamp(game.health + 8, 0, 100); sfx.eat();
    addFloat(game.player.x, game.player.y - 40, '+45 hunger  +8 ❤', '#ffd166');
  } else {
    toast(kind === 'berry' ? 'No berries — pick some from a bush (E)' : 'No meat — hunt a wolf at night');
  }
  updateHUD();
}

/* ---------- wolves ---------- */
function spawnWolf() {
  const p = game.player;
  const a = Math.random() * 6.283;
  const d = 520 + Math.random() * 160;
  wolves.push({ x: clamp(p.x + Math.cos(a) * d, 60, WORLD.w - 60), y: clamp(p.y + Math.sin(a) * d, 60, WORLD.h - 60), hp: 3, speed: 118 + Math.random() * 26, flash: 0, biteCd: 0, ph: Math.random() * 6.28 });
  sfx.wolf();
}
function updateWolves(dt) {
  const p = game.player;
  if (isNight() && wolves.length < 1 + Math.floor(game.day / 2) && Math.random() < dt * 0.25) spawnWolf();
  for (const w of [...wolves]) {
    w.flash = Math.max(0, w.flash - dt);
    w.biteCd = Math.max(0, w.biteCd - dt);
    // wolves keep away from campfire light
    let tx = p.x, ty = p.y;
    for (const f of fires) {
      if (dist(w, f) < 190) { tx = w.x + (w.x - f.x); ty = w.y + (w.y - f.y); break; }
    }
    const d = Math.hypot(tx - w.x, ty - w.y) || 1;
    const sp = w.speed * (isNight() ? 1 : 0.55);
    w.x += (tx - w.x) / d * sp * dt;
    w.y += (ty - w.y) / d * sp * dt;
    w.x = clamp(w.x, 40, WORLD.w - 40); w.y = clamp(w.y, 40, WORLD.h - 40);
    // bite
    if (dist(w, p) < 46 && w.biteCd <= 0) {
      w.biteCd = 1.1;
      game.health -= 9; p.hurt = 0.35; sfx.hurt();
      addFloat(p.x, p.y - 36, '-9 ❤', '#ff6b6b');
      if (game.health <= 0) return gameOver('A wolf got you on night ' + game.day + '.');
    }
    // walls block wolves
    for (const wall of [...walls]) {
      if (dist(w, wall) < 42) { wall.hp -= dt * 1.2; w.x -= (tx - w.x) / d * sp * dt * 2; w.y -= (ty - w.y) / d * sp * dt * 2; if (wall.hp <= 0) walls.splice(walls.indexOf(wall), 1); }
    }
  }
  // dawn: remaining wolves slink away
  if (!isNight() && game.time < 0.08) {
    if (wolves.length) toast('Dawn breaks — the wolves are gone');
    wolves = [];
  }
}

/* ---------- update ---------- */
function update(dt) {
  const p = game.player;
  p.swingCd = Math.max(0, p.swingCd - dt);
  p.swing = Math.max(0, p.swing - dt);
  p.hurt = Math.max(0, p.hurt - dt);
  game.msgT = Math.max(0, game.msgT - dt);
  if (game.msgT === 0) document.getElementById('toast').classList.add('hidden');

  // time of day
  game.time += dt / DAY_LEN;
  if (game.time >= 1) {
    game.time -= 1; game.day++;
    game.score += 20;
    toast('☀️ Day ' + game.day + ' — you survived the night! +20');
    for (const b of bushes) b.berries = 3;
  }
  // movement
  let mx = 0, my = 0;
  if (keys['w'] || keys['arrowup']) my -= 1;
  if (keys['s'] || keys['arrowdown']) my += 1;
  if (keys['a'] || keys['arrowleft']) mx -= 1;
  if (keys['d'] || keys['arrowright']) mx += 1;
  if (mx || my) {
    const l = Math.hypot(mx, my);
    p.x += mx / l * p.speed * dt;
    p.y += my / l * p.speed * dt;
    p.face = mx !== 0 ? Math.sign(mx) : p.face;
  }
  p.x = clamp(p.x, 50, WORLD.w - 50);
  p.y = clamp(p.y, 50, WORLD.h - 50);
  // camera
  game.cam.x += (p.x - game.cam.x) * Math.min(1, dt * 6);
  game.cam.y += (p.y - game.cam.y) * Math.min(1, dt * 6);

  // hunger & health
  game.hunger = Math.max(0, game.hunger - dt * (isNight() ? 0.55 : 0.4));
  if (game.hunger <= 0) {
    game.health -= dt * 2.2;
    if (game.health <= 0) return gameOver('Hunger got the better of you on day ' + game.day + '.');
  } else if (game.hunger > 60 && game.health < 100) {
    game.health = Math.min(100, game.health + dt * 1.5);
  }
  // score trickles with survival
  game.score += dt * 0.5;

  updateWolves(dt);
  for (const f of floats) f.t += dt;
  floats = floats.filter(f => f.t < 1.1);
  updateHUD();
}

function gameOver(why) {
  game.mode = 'over';
  document.getElementById('goTitle').textContent = why;
  document.getElementById('goStats').innerHTML =
    'Days survived: <b>' + game.day + '</b><br>Score: <b>' + Math.floor(game.score) +
    '</b> · gathered: <b>' + game.gathered + '</b> · built: <b>' + game.built +
    '</b> · wolves beaten: <b>' + game.kills + '</b>';
  document.getElementById('gameover').classList.remove('hidden');
  document.getElementById('banner').classList.add('hidden');
  sfx.die();
}

/* ---------- HUD ---------- */
function updateHUD() {
  document.getElementById('healthFill').style.width = game.health + '%';
  document.getElementById('healthNum').textContent = Math.ceil(game.health);
  document.getElementById('hungerFill').style.width = game.hunger + '%';
  document.getElementById('hungerNum').textContent = Math.ceil(game.hunger);
  document.getElementById('dayLabel').textContent = 'Day ' + game.day;
  document.getElementById('timeIcon').textContent = isNight() ? '🌙' : '☀️';
  document.getElementById('timeLabel').textContent = timeLabel();
  document.getElementById('scoreNum').textContent = Math.floor(game.score);
  document.getElementById('nWood').textContent = game.inv.wood;
  document.getElementById('nStone').textContent = game.inv.stone;
  document.getElementById('nBerry').textContent = game.inv.berry;
  document.getElementById('nMeat').textContent = game.inv.meat;
  document.getElementById('nPelt').textContent = game.inv.pelt;
  document.getElementById('btnFire').disabled = game.inv.wood < 5 || game.inv.stone < 3;
  document.getElementById('btnWall').disabled = game.inv.wood < 4;
  document.getElementById('btnEat').disabled = game.inv.berry < 1;
  document.getElementById('btnMeat').disabled = game.inv.meat < 1;
  document.getElementById('banner').classList.toggle('hidden', !(isNight() && wolves.length > 0));
}

document.getElementById('btnStart').addEventListener('click', () => {
  document.getElementById('title').classList.add('hidden');
  resetGame(mulberry32(seed));
});
document.getElementById('btnAgain').addEventListener('click', () => {
  document.getElementById('gameover').classList.add('hidden');
  resetGame(mulberry32(seed));
});
document.getElementById('btnFire').addEventListener('click', buildFire);
document.getElementById('btnWall').addEventListener('click', buildWall);
document.getElementById('btnEat').addEventListener('click', () => eat('berry'));
document.getElementById('btnMeat').addEventListener('click', () => eat('meat'));

/* ---------- rendering ---------- */
function drawTree(x, y, s, kind, t) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = '#6b4a2f';
  ctx.fillRect(-5 * s, -6 * s, 10 * s, 26 * s);
  const sway = Math.sin(t * 0.7 + x * 0.01) * 2;
  ctx.fillStyle = kind === 'pine' ? '#2d6a35' : '#3f8f3a';
  if (kind === 'pine') {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo((-26 + i * 5) * s + sway, (6 - i * 16) * s);
      ctx.lineTo((26 - i * 5) * s + sway, (6 - i * 16) * s);
      ctx.lineTo(sway, (-34 - i * 14) * s);
      ctx.closePath(); ctx.fill();
    }
  } else {
    ctx.beginPath(); ctx.arc(-14 * s + sway, -22 * s, 20 * s, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(14 * s + sway, -22 * s, 20 * s, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(sway, -38 * s, 23 * s, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#57a84e';
    ctx.beginPath(); ctx.arc(-8 * s + sway, -30 * s, 12 * s, 0, 6.29); ctx.fill();
  }
  ctx.restore();
}
function drawRock(x, y, s, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.fillStyle = '#8b939c';
  ctx.beginPath(); ctx.moveTo(-22 * s, 8 * s); ctx.lineTo(-14 * s, -14 * s); ctx.lineTo(8 * s, -18 * s); ctx.lineTo(22 * s, 2 * s); ctx.lineTo(12 * s, 14 * s); ctx.lineTo(-12 * s, 14 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#aab3bd';
  ctx.beginPath(); ctx.moveTo(-14 * s, -14 * s); ctx.lineTo(8 * s, -18 * s); ctx.lineTo(14 * s, -4 * s); ctx.lineTo(-4 * s, -4 * s); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawBush(x, y, s, berries) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = '#2f7a33';
  ctx.beginPath(); ctx.arc(-12 * s, 0, 14 * s, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(12 * s, 0, 14 * s, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(0, -10 * s, 16 * s, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#ff5d8f';
  for (let i = 0; i < berries; i++) {
    ctx.beginPath(); ctx.arc([-14 + i * 13, -14, -4][i % 3] * s, (-4 - (i % 2) * 8) * s, 4.5 * s, 0, 6.29); ctx.fill();
  }
  ctx.restore();
}
function drawFire(f, t) {
  const flick = Math.sin(t * 9 + f.x) * 3;
  ctx.save(); ctx.translate(f.x, f.y);
  // glow
  const g = ctx.createRadialGradient(0, -8, 4, 0, -8, 150);
  g.addColorStop(0, 'rgba(255,170,60,0.5)'); g.addColorStop(1, 'rgba(255,170,60,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, -8, 150, 0, 6.29); ctx.fill();
  // stone ring
  ctx.fillStyle = '#7d838a';
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * 6.283;
    ctx.beginPath(); ctx.arc(Math.cos(a) * 24, Math.sin(a) * 14 + 4, 6, 0, 6.29); ctx.fill();
  }
  // logs
  ctx.strokeStyle = '#6b4a2f'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-14, 8); ctx.lineTo(14, -4); ctx.moveTo(14, 8); ctx.lineTo(-14, -4); ctx.stroke();
  // flame
  ctx.fillStyle = '#ff8c1a';
  ctx.beginPath(); ctx.moveTo(-13, 4); ctx.quadraticCurveTo(-16 + flick, -22, 0, -34 - flick); ctx.quadraticCurveTo(16 - flick, -22, 13, 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.moveTo(-7, 4); ctx.quadraticCurveTo(-8 + flick, -14, 0, -22 - flick); ctx.quadraticCurveTo(8 - flick, -14, 7, 4); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawPlayer(p, t) {
  ctx.save(); ctx.translate(p.x, p.y);
  if (p.hurt > 0) { ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 40); }
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 16, 18, 7, 0, 0, 6.29); ctx.fill();
  // body: green tunic
  ctx.fillStyle = '#4a7c3a';
  ctx.beginPath(); ctx.arc(0, 2, 17, 0, 6.29); ctx.fill();
  // belt + satchel
  ctx.fillStyle = '#6b4a2f'; ctx.fillRect(-17, 4, 34, 5);
  ctx.fillStyle = '#8a5a33'; ctx.fillRect(8 * p.face - 6, 2, 12, 12);
  // head + hood
  ctx.fillStyle = '#f2c79b';
  ctx.beginPath(); ctx.arc(0, -20, 11, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#3d6b32';
  ctx.beginPath(); ctx.arc(0, -22, 12.5, Math.PI, 0); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-12, -22); ctx.lineTo(-16, -8); ctx.lineTo(-6, -18); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(12, -22); ctx.lineTo(16, -8); ctx.lineTo(6, -18); ctx.closePath(); ctx.fill();
  // axe
  ctx.save();
  ctx.translate(16 * p.face, 0);
  ctx.rotate(p.swing > 0 ? -1.2 + (0.28 - p.swing) * 6 * p.face : -0.5 * p.face);
  ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -26); ctx.stroke();
  ctx.fillStyle = '#c7d0d8';
  ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(12 * p.face, -20); ctx.lineTo(0, -14); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
}
function drawWolf(w, t) {
  ctx.save(); ctx.translate(w.x, w.y);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 12, 20, 6, 0, 0, 6.29); ctx.fill();
  const bob = Math.sin(t * 8 + w.ph) * 2;
  ctx.fillStyle = w.flash > 0 ? '#e8e8e8' : '#6f7680';
  // body
  ctx.beginPath(); ctx.ellipse(0, bob, 22, 11, 0, 0, 6.29); ctx.fill();
  // head toward player
  const p = game.player, d = Math.hypot(p.x - w.x, p.y - w.y) || 1;
  const hx = (p.x - w.x) / d * 20, hy = (p.y - w.y) / d * 10 + bob;
  ctx.beginPath(); ctx.arc(hx, hy - 4, 10, 0, 6.29); ctx.fill();
  // snout + ears
  ctx.beginPath(); ctx.moveTo(hx + (p.x - w.x) / d * 9, hy - 4); ctx.lineTo(hx + (p.x - w.x) / d * 18, hy - 1); ctx.lineTo(hx + (p.x - w.x) / d * 9, hy + 2); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx - 6, hy - 11); ctx.lineTo(hx - 3, hy - 19); ctx.lineTo(hx, hy - 11); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx + 6, hy - 11); ctx.lineTo(hx + 9, hy - 19); ctx.lineTo(hx + 11, hy - 11); ctx.closePath(); ctx.fill();
  // tail
  ctx.strokeStyle = '#6f7680'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-20, bob - 2); ctx.quadraticCurveTo(-32, bob - 8, -30, bob + 4 + Math.sin(t * 5 + w.ph) * 4); ctx.stroke();
  // glowing eyes
  ctx.fillStyle = '#ff5d5d';
  ctx.beginPath(); ctx.arc(hx + 3, hy - 6, 2.2, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(hx + 8, hy - 5, 2.2, 0, 6.29); ctx.fill();
  // hp pips
  ctx.fillStyle = '#ff6b6b';
  for (let i = 0; i < w.hp; i++) ctx.fillRect(hx - 12 + i * 9, hy - 26, 7, 3);
  ctx.restore();
}

function render(t) {
  const camX = clamp(game.cam.x - W / 2, 0, WORLD.w - W);
  const camY = clamp(game.cam.y - H / 2, 0, WORLD.h - H);
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  // grass
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#79a85b'); g.addColorStop(1, '#5d8f45');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.translate(-camX, -camY);
  // ground patches
  for (let i = 0; i < 40; i++) {
    const px = ((i * 397) % WORLD.w), py = ((i * 251) % WORLD.h);
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
    ctx.beginPath(); ctx.ellipse(px, py, 120, 70, 0, 0, 6.29); ctx.fill();
  }
  // beach edge
  ctx.strokeStyle = '#e8d9a0'; ctx.lineWidth = 26;
  ctx.strokeRect(-13, -13, WORLD.w + 26, WORLD.h + 26);
  // pond
  ctx.fillStyle = '#4a90c2';
  ctx.beginPath(); ctx.ellipse(pond.x, pond.y, pond.rx, pond.ry, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath(); ctx.ellipse(pond.x - 40, pond.y - 30, 90, 22, -0.3, 0, 6.29); ctx.fill();
  // tufts & flowers
  ctx.strokeStyle = '#4c7a38'; ctx.lineWidth = 2;
  for (const tf of tufts) {
    if (tf.x < camX - 40 || tf.x > camX + W + 40 || tf.y < camY - 40 || tf.y > camY + H + 40) continue;
    ctx.beginPath();
    ctx.moveTo(tf.x, tf.y); ctx.lineTo(tf.x - 4 * tf.s, tf.y - 9 * tf.s);
    ctx.moveTo(tf.x, tf.y); ctx.lineTo(tf.x, tf.y - 11 * tf.s);
    ctx.moveTo(tf.x, tf.y); ctx.lineTo(tf.x + 4 * tf.s, tf.y - 9 * tf.s);
    ctx.stroke();
  }
  for (const fl of flowers) {
    if (fl.x < camX - 20 || fl.x > camX + W + 20 || fl.y < camY - 20 || fl.y > camY + H + 20) continue;
    ctx.fillStyle = fl.c;
    ctx.beginPath(); ctx.arc(fl.x, fl.y, 3.5, 0, 6.29); ctx.fill();
  }
  // walls, fires, pickups (sorted with the rest by y below)
  const drawables = [];
  for (const tr of trees) drawables.push({ y: tr.y, f: () => drawTree(tr.x, tr.y, tr.s, tr.kind, t) });
  for (const r of rocks) drawables.push({ y: r.y, f: () => drawRock(r.x, r.y, r.s, r.rot) });
  for (const b of bushes) drawables.push({ y: b.y, f: () => drawBush(b.x, b.y, b.s, b.berries) });
  for (const wl of walls) drawables.push({
    y: wl.y, f: () => {
      ctx.save(); ctx.translate(wl.x, wl.y);
      ctx.fillStyle = '#8a5a33'; ctx.fillRect(-24, -22, 48, 40);
      ctx.fillStyle = '#a9743f';
      for (let i = 0; i < 3; i++) ctx.fillRect(-24, -22 + i * 14, 48, 10);
      ctx.fillStyle = '#6b4a2f';
      ctx.fillRect(-24, -26, 48, 6);
      ctx.restore();
    },
  });
  for (const f of fires) drawables.push({ y: f.y, f: () => drawFire(f, t) });
  for (const pk of pickups) drawables.push({
    y: pk.y, f: () => {
      ctx.save(); ctx.translate(pk.x, pk.y);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath(); ctx.arc(0, 0, 10 + Math.sin(t * 4) * 1.5, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#7a4a12'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(pk.kind === 'meat' ? '🍖' : '🐺', 0, 5);
      ctx.restore();
    },
  });
  for (const w of wolves) drawables.push({ y: w.y, f: () => drawWolf(w, t) });
  drawables.push({ y: game.player.y, f: () => drawPlayer(game.player, t) });
  drawables.sort((a, b) => a.y - b.y);
  for (const d of drawables) d.f();
  // floating texts
  ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
  for (const f of floats) {
    ctx.globalAlpha = 1 - f.t / 1.1;
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y - f.t * 34);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // day / night tint: darkness on its own layer, with holes cut for firelight
  const dl = daylight();
  if (dl < 1) {
    const dark = document.createElement('canvas');
    dark.width = W; dark.height = H;
    const dctx = dark.getContext('2d');
    dctx.fillStyle = 'rgba(8,12,38,' + (0.62 * (1 - dl)).toFixed(3) + ')';
    dctx.fillRect(0, 0, W, H);
    if (isNight()) {
      dctx.globalCompositeOperation = 'destination-out';
      for (const f of fires) {
        const fx = f.x - camX, fy = f.y - camY;
        const gr = dctx.createRadialGradient(fx, fy, 10, fx, fy, 180);
        gr.addColorStop(0, 'rgba(0,0,0,0.95)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        dctx.fillStyle = gr;
        dctx.beginPath(); dctx.arc(fx, fy, 180, 0, 6.29); dctx.fill();
      }
      // a little light around the player too
      const px = game.player.x - camX, py = game.player.y - camY;
      const pr = dctx.createRadialGradient(px, py, 8, px, py, 130);
      pr.addColorStop(0, 'rgba(0,0,0,0.55)'); pr.addColorStop(1, 'rgba(0,0,0,0)');
      dctx.fillStyle = pr;
      dctx.beginPath(); dctx.arc(px, py, 130, 0, 6.29); dctx.fill();
      dctx.globalCompositeOperation = 'source-over';
    }
    ctx.drawImage(dark, 0, 0);
  }
  // vignette
  const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.85);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

/* ---------- screenshot staging (?shot=start|play|build|night) ---------- */
function stageShot(name) {
  const rnd = mulberry32(seed);
  resetGame(rnd);
  game.mode = 'play';
  document.getElementById('title').classList.add('hidden');
  const p = game.player;
  if (name === 'start') {
    game.mode = 'title';
    document.getElementById('title').classList.remove('hidden');
    game.time = 0.2;
  } else if (name === 'play') {
    game.time = 0.3;
    game.inv = { wood: 9, stone: 6, berry: 4, meat: 0, pelt: 0 };
    game.score = 47; game.gathered = 12;
    p.x = 1080; p.y = 820;
    const t = trees[3]; if (t) { t.x = p.x + 95; t.y = p.y - 55; }
    const b = bushes[1]; if (b) { b.x = p.x - 160; b.y = p.y + 90; }
  } else if (name === 'build') {
    game.time = 0.42;
    game.inv = { wood: 7, stone: 2, berry: 6, meat: 2, pelt: 1 };
    game.score = 132; game.gathered = 31; game.built = 3;
    p.x = 1180; p.y = 880;
    fires.push({ x: p.x + 90, y: p.y + 20, r: 26, born: 0.4 });
    walls.push({ x: p.x + 190, y: p.y - 60, hp: 5 });
    walls.push({ x: p.x + 190, y: p.y + 90, hp: 5 });
    const b = bushes[2]; if (b) { b.x = p.x - 200; b.y = p.y - 100; }
  } else if (name === 'night') {
    game.time = 0.72;
    game.day = 2;
    game.inv = { wood: 4, stone: 1, berry: 2, meat: 2, pelt: 2 };
    game.score = 210; game.gathered = 44; game.built = 4; game.kills = 2;
    game.hunger = 34; game.health = 72;
    p.x = 1180; p.y = 880;
    fires.push({ x: p.x + 80, y: p.y + 30, r: 26, born: 0.7 });
    walls.push({ x: p.x + 180, y: p.y - 70, hp: 5 });
    wolves.push({ x: p.x - 210, y: p.y - 120, hp: 3, speed: 120, flash: 0, biteCd: 0, ph: 1 });
    wolves.push({ x: p.x - 160, y: p.y + 170, hp: 2, speed: 130, flash: 0, biteCd: 0, ph: 3 });
    wolves.push({ x: p.x + 330, y: p.y + 120, hp: 3, speed: 118, flash: 0, biteCd: 0, ph: 5 });
  }
  game.cam.x = p.x; game.cam.y = p.y;
  updateHUD();
}

/* ---------- main loop ---------- */
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const t = now / 1000;
  if (game.mode === 'play') update(dt);
  render(t);
  requestAnimationFrame(frame);
}

seed = rngFromQuery();
{
  const q = new URLSearchParams(location.search);
  const shot = q.get('shot');
  if (shot) {
    stageShot(shot);
  } else {
    genWorld(mulberry32(seed));
    updateHUD();
  }
}
requestAnimationFrame(frame);
