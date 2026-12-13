// Moonlit Tackle — an original, quiet fishing game.
// Hold Space / mouse to charge the cast, release to throw. Click (or Space) the
// moment a fish bites, then hold/release to keep line tension in the green zone
// while reeling. L = catch log, B = tackle shop, M = mute.
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720, WATER_Y = 430;

let scale = 1, offX = 0, offY = 0;
function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  scale = Math.min(canvas.width / W, canvas.height / H);
  offX = (canvas.width - W * scale) / 2;
  offY = (canvas.height - H * scale) / 2;
}
addEventListener('resize', resize); resize();

// Seeded RNG so ?shot= scenes are deterministic.
const params = new URLSearchParams(location.search);
let seed = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
const rr = (a, b) => a + rnd() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

const SPECIES = [
  { name: 'Silver Minnow',   rarity: 'Common',    color: '#c8d6e0', belly: '#eef4f8', size: 0.55, value: 4,   weight: 34, fight: 0.5, clue: 'Any time · shallows' },
  { name: 'Pond Perch',      rarity: 'Common',    color: '#7fae5a', belly: '#d8e6b0', size: 0.8,  value: 9,   weight: 26, fight: 0.8, clue: 'Daytime · near the reeds' },
  { name: 'Amber Carp',      rarity: 'Uncommon',  color: '#d99a3d', belly: '#f4d9a0', size: 1.05, value: 18,  weight: 17, fight: 1.1, clue: 'Dawn & dusk · warm water' },
  { name: 'River Trout',     rarity: 'Uncommon',  color: '#8a7f9e', belly: '#e8c8d8', size: 0.95, value: 24,  weight: 11, fight: 1.3, clue: 'Rainy days · mid-depth' },
  { name: 'Moon Koi',        rarity: 'Rare',      color: '#f2ede2', belly: '#ffffff', size: 1.15, value: 60,  weight: 6,  fight: 1.5, spot: '#d95f4b', clue: 'Night · moonlit surface' },
  { name: 'Golden Sturgeon', rarity: 'Epic',      color: '#e8c33c', belly: '#fbeec0', size: 1.45, value: 150, weight: 3.5, fight: 1.9, clue: 'Deep water · long casts' },
  { name: 'Starlight Eel',   rarity: 'Legendary', color: '#3c5a8a', belly: '#a8c8f0', size: 1.3,  value: 400, weight: 1.2, fight: 2.3, eel: true, clue: 'Deep night · rain+bait' },
];
const RARITY_COLOR = { Common: '#b8c8d4', Uncommon: '#7fd08a', Rare: '#5ab8f0', Epic: '#c88af0', Legendary: '#ffc83c' };

const state = {
  mode: 'title',           // title | idle | charging | flying | waiting | bite | reeling | caught | escaped
  time: 0, dayT: 0.32,     // day cycle 0..1 (0.25 sunrise, 0.75 sunset)
  weather: 'clear', weatherT: 40,
  power: 0, powerDir: 1,
  bobber: null,            // {x,y,vx,vy,landed}
  biteIn: 0, biteWindow: 0, hooked: null,
  tension: 0.5, reelProgress: 0, fishStamina: 1,
  coins: 0, catches: 0, log: [], lastCatch: null, catchCardT: 0,
  panel: null,             // 'log' | 'shop'
  rod: 0, line: 0, bait: 0,
  records: {},             // species name -> heaviest kg ever landed
  perfectCast: false, perfectT: 0, pendingSpecies: null,
  message: '', messageT: 0,
  fishes: [], ripples: [], particles: [], stars: [], clouds: [], reeds: [],
};
for (let i = 0; i < 90; i++) state.stars.push({ x: rnd() * W, y: rnd() * 300, r: rr(0.6, 1.8), tw: rr(0, 6.28) });
for (let i = 0; i < 7; i++) state.clouds.push({ x: rnd() * W, y: rr(30, 170), s: rr(0.7, 1.6), v: rr(3, 8) });
for (let i = 0; i < 26; i++) state.reeds.push({ x: rr(0, 300), h: rr(40, 95), ph: rr(0, 6.28) });
for (let i = 0; i < 14; i++) spawnFish(true);

// ---- Auto-save (localStorage): coins, gear, log & records survive a refresh ----
const SAVE_KEY = 'moonlit-tackle-save-v1';
function saveGame() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      coins: state.coins, catches: state.catches, log: state.log.slice(0, 60),
      rod: state.rod, line: state.line, bait: state.bait, records: state.records,
    }));
  } catch (e) { /* storage unavailable (private mode) — play on without saving */ }
}
function loadGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return;
    for (const k of ['coins', 'catches', 'rod', 'line', 'bait'])
      if (Number.isFinite(s[k])) state[k] = Math.max(0, Math.floor(s[k]));
    if (Array.isArray(s.log)) state.log = s.log.filter(e => e && e.name).slice(0, 60);
    if (s.records && typeof s.records === 'object') state.records = s.records;
    // Backfill records from older logs that predate record tracking.
    for (const e of state.log)
      if (Number.isFinite(e.kg)) state.records[e.name] = Math.max(state.records[e.name] || 0, e.kg);
  } catch (e) { /* corrupted save — start fresh */ }
}
loadGame();

function spawnFish(anywhere) {
  const dir = rnd() < 0.5 ? 1 : -1;
  state.fishes.push({
    x: anywhere ? rr(320, 1240) : (dir > 0 ? 300 : 1260),
    y: rr(WATER_Y + 45, H - 60), dir, speed: rr(14, 34),
    size: rr(0.5, 1.2), ph: rr(0, 6.28), depth: rnd(),
  });
}
function pickSpecies() {
  const luck = 1 + state.bait * 0.45 + (state.weather === 'rain' ? 0.25 : 0)
    + (isNight() ? 0.3 : 0) + (state.perfectCast ? 0.55 : 0);
  let total = 0;
  const weights = SPECIES.map(s => {
    const w = s.weight * (s.rarity === 'Common' ? 1 : Math.pow(luck, SPECIES.indexOf(s) * 0.55));
    total += w; return w;
  });
  let roll = rnd() * total;
  for (let i = 0; i < SPECIES.length; i++) { roll -= weights[i]; if (roll <= 0) return SPECIES[i]; }
  return SPECIES[0];
}
function isNight() { const t = state.dayT; return t < 0.22 || t > 0.8; }
function say(msg) { state.message = msg; state.messageT = 3.2; statusEl.textContent = msg; }

// ---- WebAudio synth sounds (no assets) ----
let audio = null, muted = false;
function beep(freq, dur, type = 'sine', gain = 0.12, slide = 0) {
  if (muted) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur);
  } catch (e) { /* audio unavailable */ }
}
const sfx = {
  cast: () => beep(700, 0.35, 'sine', 0.06, -450),
  splash: () => { beep(320, 0.18, 'triangle', 0.1, -180); beep(190, 0.25, 'sine', 0.08, -90); },
  bite: () => { beep(880, 0.09, 'square', 0.05); setTimeout(() => beep(1174, 0.12, 'square', 0.05), 90); },
  reel: () => beep(rr(500, 620), 0.05, 'triangle', 0.03),
  caught: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.22, 'triangle', 0.1), i * 110)),
  escape: () => beep(400, 0.4, 'sawtooth', 0.05, -260),
  coin: () => { beep(1318, 0.08, 'square', 0.04); setTimeout(() => beep(1760, 0.16, 'square', 0.04), 70); },
  buy: () => { beep(784, 0.1, 'triangle', 0.09); setTimeout(() => beep(1046, 0.18, 'triangle', 0.09), 90); },
  perfect: () => [784, 1046, 1568].forEach((f, i) => setTimeout(() => beep(f, 0.16, 'sine', 0.1), i * 70)),
  rareBite: () => [988, 1318, 1760, 2349].forEach((f, i) => setTimeout(() => beep(f, 0.2, 'triangle', 0.11), i * 85)),
};

// ---- Input ----
let holding = false;
function press() {
  if (state.panel) return;
  holding = true;
  if (state.mode === 'title') { state.mode = 'idle'; say('Hold Space or mouse to charge your cast'); return; }
  if (state.mode === 'idle') { state.mode = 'charging'; state.power = 0; state.powerDir = 1; }
  else if (state.mode === 'bite') hookFish();
}
function release() {
  holding = false;
  if (state.mode === 'charging') castLine();
}
addEventListener('keydown', e => {
  if (e.repeat) return;
  if (e.code === 'Space') { e.preventDefault(); press(); }
  if (e.code === 'KeyL') state.panel = state.panel === 'log' ? null : 'log';
  if (e.code === 'KeyB') state.panel = state.panel === 'shop' ? null : 'shop';
  if (e.code === 'KeyM') { muted = !muted; say(muted ? 'Sound off' : 'Sound on'); }
  if (e.code === 'Escape') state.panel = null;
  if (state.panel === 'shop' && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) buy(+e.code.slice(-1) - 1);
});
addEventListener('keyup', e => { if (e.code === 'Space') release(); });
canvas.addEventListener('pointerdown', e => {
  const p = toGame(e);
  if (state.panel === 'shop') { shopClick(p); return; }
  if (state.panel) { state.panel = null; return; }
  if (p.y < 64 && p.x > W - 300) { // HUD buttons
    state.panel = p.x > W - 150 ? 'shop' : 'log'; return;
  }
  press();
});
addEventListener('pointerup', release);
function toGame(e) {
  return { x: (e.clientX * devicePixelRatio - offX) / scale, y: (e.clientY * devicePixelRatio - offY) / scale };
}

const ROD_TIP = { x: 268, y: 300 };
const PERFECT_AT = 0.86, PERFECT_HALF = 0.045; // sweet spot on the charge bar
function castLine() {
  const power = state.power;
  state.perfectCast = Math.abs(power - PERFECT_AT) <= PERFECT_HALF;
  state.perfectT = state.perfectCast ? 1.6 : 0;
  state.pendingSpecies = null;
  state.mode = 'flying';
  state.bobber = {
    x: ROD_TIP.x, y: ROD_TIP.y,
    vx: 260 + power * (520 + state.rod * 60) + (state.perfectCast ? 70 : 0),
    vy: -(240 + power * 260), landed: false,
  };
  if (state.perfectCast) { say('✨ PERFECT CAST! Extra distance + rare-fish luck'); sfx.perfect(); burst(ROD_TIP.x, ROD_TIP.y, '#ffd678', 18); }
  else sfx.cast();
}
function hookFish() {
  const sp = state.pendingSpecies || pickSpecies();
  state.pendingSpecies = null;
  state.hooked = { species: sp, kg: +(sp.size * rr(0.5, 1.9)).toFixed(2) };
  state.mode = 'reeling';
  state.tension = 0.45; state.reelProgress = 0; state.fishStamina = 1;
  say('Hooked a ' + sp.name + '! Hold to reel, ease off in the red!');
  sfx.bite();
}
function landCatch() {
  const { species, kg } = state.hooked;
  const value = Math.round(species.value * (0.7 + kg));
  state.coins += value; state.catches++;
  const prevBest = state.records[species.name] || 0;
  const isRecord = kg > prevBest;
  if (isRecord) state.records[species.name] = kg;
  state.lastCatch = { species, kg, value, isRecord, prevBest };
  state.log.unshift({ name: species.name, rarity: species.rarity, kg, value });
  state.catchCardT = 3.4; state.mode = 'idle'; state.bobber = null; state.hooked = null;
  state.perfectCast = false;
  saveGame();
  say('Caught a ' + species.name + ' (' + kg + ' kg) — sold for ' + value + ' coins'
    + (isRecord && prevBest ? ' · 🏆 New Record!' : ''));
  sfx.caught(); setTimeout(sfx.coin, 350);
  burst(ROD_TIP.x + 40, WATER_Y - 30, species.color, 26);
}
function loseFish(why) {
  state.mode = 'idle'; state.bobber = null; state.hooked = null;
  state.pendingSpecies = null; state.perfectCast = false;
  say(why); sfx.escape();
}
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) state.particles.push({
    x, y, vx: rr(-130, 130), vy: rr(-220, -30), life: rr(0.5, 1.1), color, r: rr(2, 4.5),
  });
}

const SHOP = [
  { key: 'rod',  name: 'Carbon Rod',   desc: 'Cast farther, reel faster', base: 60 },
  { key: 'line', name: 'Braided Line', desc: 'Wider safe tension zone',   base: 50 },
  { key: 'bait', name: 'Glow Bait',    desc: 'Rarer fish bite sooner',    base: 45 },
];
function shopPrice(i) { return Math.round(SHOP[i].base * Math.pow(1.9, state[SHOP[i].key])); }
function buy(i) {
  const item = SHOP[i], price = shopPrice(i);
  if (state[item.key] >= 5) { say(item.name + ' is maxed out'); return; }
  if (state.coins < price) { say('Not enough coins for ' + item.name); return; }
  state.coins -= price; state[item.key]++;
  saveGame();
  say(item.name + ' upgraded to Lv.' + state[item.key]); sfx.buy();
}
function shopClick(p) {
  for (let i = 0; i < 3; i++) {
    const y = 250 + i * 92;
    if (p.x > 840 && p.x < 1010 && p.y > y && p.y < y + 62) { buy(i); return; }
  }
  state.panel = null;
}

// ---- Simulation ----
function update(dt) {
  state.time += dt;
  state.dayT = (state.dayT + dt / 240) % 1; // full day in 4 minutes
  state.weatherT -= dt;
  if (state.weatherT <= 0) {
    state.weather = rnd() < 0.32 ? 'rain' : 'clear';
    state.weatherT = rr(35, 80);
    if (state.weather === 'rain') say('Rain rolls in — fish bite faster');
  }
  if (state.messageT > 0) state.messageT -= dt;
  if (state.catchCardT > 0) state.catchCardT -= dt;
  if (state.perfectT > 0) state.perfectT -= dt;

  for (const c of state.clouds) { c.x += c.v * dt; if (c.x > W + 220) c.x = -220; }
  for (const f of state.fishes) {
    f.x += f.dir * f.speed * dt;
    f.y += Math.sin(state.time * 1.4 + f.ph) * 6 * dt;
    if (f.x < 290 || f.x > 1270) { f.dir *= -1; f.x = clamp(f.x, 290, 1270); }
  }
  if (rnd() < dt * 0.25 && state.fishes.length < 20) spawnFish(false);
  state.ripples = state.ripples.filter(r => (r.r += dt * 42, r.a -= dt * 0.55, r.a > 0));
  state.particles = state.particles.filter(p => {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; p.life -= dt; return p.life > 0;
  });
  if (state.weather === 'rain' && rnd() < dt * 22)
    state.ripples.push({ x: rr(330, 1260), y: rr(WATER_Y + 8, H - 30), r: 2, a: 0.5 });

  const b = state.bobber;
  switch (state.mode) {
    case 'charging':
      state.power += state.powerDir * dt * 0.95;
      if (state.power >= 1) { state.power = 1; state.powerDir = -1; }
      if (state.power <= 0) { state.power = 0; state.powerDir = 1; }
      break;
    case 'flying':
      b.vy += 640 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.y >= WATER_Y + 6 && b.vy > 0) {
        b.y = WATER_Y + 6; b.landed = true; state.mode = 'waiting';
        const dist = clamp((b.x - 340) / 880, 0, 1);
        state.biteIn = rr(2.2, 6.5) * (1 - dist * 0.35) * (1 - state.bait * 0.09)
          * (state.weather === 'rain' ? 0.65 : 1);
        state.ripples.push({ x: b.x, y: b.y + 4, r: 4, a: 0.9 });
        burst(b.x, b.y, '#bfe4f4', 12); sfx.splash();
        say(dist > 0.72 ? 'A long cast! Deep water…' : 'Bobber down. Wait for a bite…');
      }
      if (b.x > W - 16) { b.x = W - 16; b.vx = 0; }
      break;
    case 'waiting':
      b.y = WATER_Y + 6 + Math.sin(state.time * 2.2) * 2.5;
      state.biteIn -= dt;
      if (rnd() < dt * 0.8) state.ripples.push({ x: b.x + rr(-26, 26), y: b.y + rr(2, 12), r: 2, a: 0.55 });
      if (state.biteIn <= 0) {
        state.mode = 'bite'; state.biteWindow = 0.85;
        // Decide the fish now so rare/legendary bites can telegraph themselves.
        state.pendingSpecies = pickSpecies();
        const rare = ['Rare', 'Epic', 'Legendary'].includes(state.pendingSpecies.rarity);
        if (rare) {
          say('✨ Something rare is biting — click or press Space!');
          sfx.rareBite(); burst(b.x, b.y - 8, '#ffd678', 22);
        } else { say('BITE! Click or press Space!'); sfx.bite(); }
        state.ripples.push({ x: b.x, y: b.y + 4, r: 5, a: 1 });
      }
      break;
    case 'bite':
      b.y = WATER_Y + 14 + Math.sin(state.time * 26) * 3;
      state.biteWindow -= dt;
      if (state.biteWindow <= 0) loseFish('Too slow — it slipped the hook…');
      break;
    case 'reeling': {
      const sp = state.hooked.species;
      const surge = Math.sin(state.time * (1.6 + sp.fight)) > 0.45 ? 1 : 0;
      state.tension += ((holding ? 0.62 : -0.5) + surge * 0.34 * sp.fight - 0.06) * dt;
      state.tension = clamp(state.tension, 0, 1.15);
      const safeHi = 0.78 + state.line * 0.035;
      if (holding && state.tension < safeHi) {
        state.reelProgress += dt * (0.16 + state.rod * 0.035) / sp.fight;
        if (rnd() < dt * 9) sfx.reel();
      }
      if (!holding) state.reelProgress = Math.max(0, state.reelProgress - dt * 0.05 * sp.fight);
      state.fishStamina -= dt * 0.05;
      b.x = lerp(b.x, 360, dt * (0.25 + state.reelProgress));
      b.y = WATER_Y + 10 + Math.sin(state.time * 9) * 5;
      if (rnd() < dt * 7) { state.ripples.push({ x: b.x, y: b.y + 6, r: 3, a: 0.8 }); burst(b.x, b.y, '#cfeaf8', 3); }
      if (state.tension >= 1.12) loseFish('The line snapped! Ease off when it surges.');
      else if (state.tension <= 0.01 && !holding) loseFish('Slack line — the fish shook free.');
      else if (state.reelProgress >= 1) landCatch();
      break;
    }
  }
}

// ---- Rendering ----
function skyPalette() {
  // keyframes: night, dawn, day, dusk, night
  const stops = [
    [0.0, '#0a1428', '#16263f', '#0e2a3d'], [0.22, '#0a1428', '#1a2c48', '#0e2a3d'],
    [0.3, '#f2a56b', '#f7c98b', '#3d6a7a'], [0.42, '#7ec8e8', '#c8ecf7', '#2e7a96'],
    [0.66, '#6fbde4', '#bfe6f2', '#2a7492'], [0.76, '#e87a5a', '#f4b183', '#33586e'],
    [0.86, '#101c38', '#1c2c4c', '#0e2a3d'], [1.0, '#0a1428', '#16263f', '#0e2a3d'],
  ];
  const t = state.dayT;
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, a0, b0, w0] = stops[i], [t1, a1, b1, w1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return { top: mix(a0, a1, k), horizon: mix(b0, b1, k), water: mix(w0, w1, k) };
    }
  }
  return { top: '#0a1428', horizon: '#16263f', water: '#0e2a3d' };
}
function mix(c1, c2, k) {
  const p = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const [a, b] = [p(c1), p(c2)];
  return 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], k))).join(',') + ')';
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', weight = '600') {
  ctx.font = weight + ' ' + size + 'px system-ui, sans-serif';
  ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(str, x, y);
}

function drawFishShape(x, y, s, dir, color, belly, spot, eel, ph) {
  ctx.save(); ctx.translate(x, y); ctx.scale(dir * s, s);
  const wag = Math.sin(state.time * 7 + ph) * 0.18;
  ctx.fillStyle = color;
  ctx.beginPath(); // tail
  ctx.moveTo(-34, 0); ctx.lineTo(-56, -16 + wag * 22); ctx.lineTo(-52, 0); ctx.lineTo(-56, 16 + wag * 22);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); // body
  if (eel) ctx.ellipse(0, 0, 52, 13, 0, 0, 6.29); else ctx.ellipse(0, 0, 42, 19, 0, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = belly;
  ctx.beginPath(); ctx.ellipse(4, 7, eel ? 44 : 34, eel ? 7 : 11, 0, 0, 3.15); ctx.fill();
  if (spot) { ctx.fillStyle = spot; ctx.beginPath(); ctx.ellipse(-8, -6, 13, 9, 0.4, 0, 6.29); ctx.fill(); }
  ctx.fillStyle = color; // dorsal fin
  ctx.beginPath(); ctx.moveTo(-16, -15); ctx.quadraticCurveTo(2, -30, 16, -14); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#10202e';
  ctx.beginPath(); ctx.arc(28, -4, 3.4, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(29.2, -5.2, 1.2, 0, 6.29); ctx.fill();
  ctx.restore();
}

function drawScene() {
  const pal = skyPalette();
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sky.addColorStop(0, pal.top); sky.addColorStop(1, pal.horizon);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, WATER_Y);

  const night = isNight() ? 1 : clamp(1 - Math.abs(state.dayT - 0.54) * 4, 0, 1);
  if (night > 0.05) for (const s of state.stars) {
    ctx.globalAlpha = night * (0.45 + 0.55 * Math.abs(Math.sin(state.time * 1.3 + s.tw)));
    ctx.fillStyle = '#e8f2ff'; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // sun / moon arc
  const sunT = clamp((state.dayT - 0.24) / 0.54, 0, 1);
  if (state.dayT > 0.22 && state.dayT < 0.82) {
    const sx = lerp(180, 1120, sunT), sy = 360 - Math.sin(sunT * Math.PI) * 270;
    const glow = ctx.createRadialGradient(sx, sy, 8, sx, sy, 110);
    glow.addColorStop(0, 'rgba(255,214,120,0.85)'); glow.addColorStop(1, 'rgba(255,214,120,0)');
    ctx.fillStyle = glow; ctx.fillRect(sx - 110, sy - 110, 220, 220);
    ctx.fillStyle = '#ffd678'; ctx.beginPath(); ctx.arc(sx, sy, 30, 0, 6.29); ctx.fill();
  } else {
    const mx = 1030, my = 105;
    const glow = ctx.createRadialGradient(mx, my, 8, mx, my, 90);
    glow.addColorStop(0, 'rgba(210,228,255,0.5)'); glow.addColorStop(1, 'rgba(210,228,255,0)');
    ctx.fillStyle = glow; ctx.fillRect(mx - 90, my - 90, 180, 180);
    ctx.fillStyle = '#eef4fc'; ctx.beginPath(); ctx.arc(mx, my, 26, 0, 6.29); ctx.fill();
    ctx.fillStyle = pal.top; ctx.beginPath(); ctx.arc(mx + 12, my - 6, 22, 0, 6.29); ctx.fill();
  }
  // clouds
  ctx.fillStyle = state.weather === 'rain' ? 'rgba(70,84,104,0.85)' : 'rgba(255,255,255,0.75)';
  for (const c of state.clouds) {
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 62 * c.s, 17 * c.s, 0, 0, 6.29);
    ctx.ellipse(c.x - 36 * c.s, c.y + 6, 40 * c.s, 13 * c.s, 0, 0, 6.29);
    ctx.ellipse(c.x + 40 * c.s, c.y + 5, 44 * c.s, 14 * c.s, 0, 0, 6.29);
    ctx.fill();
  }
  // distant hills + lighthouse
  ctx.fillStyle = 'rgba(24,48,64,0.55)';
  ctx.beginPath(); ctx.moveTo(300, WATER_Y);
  ctx.quadraticCurveTo(560, 300, 800, WATER_Y - 24);
  ctx.quadraticCurveTo(1020, 330, 1280, WATER_Y - 8);
  ctx.lineTo(1280, WATER_Y); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8e2d4'; ctx.fillRect(1146, 300, 22, 92);
  ctx.fillStyle = '#c84b3c'; ctx.fillRect(1146, 322, 22, 16); ctx.fillRect(1146, 354, 22, 16);
  ctx.fillStyle = '#2c3440'; ctx.fillRect(1142, 288, 30, 14);
  if (night > 0.3) {
    const beam = ctx.createLinearGradient(1157, 295, 820, 360);
    beam.addColorStop(0, 'rgba(255,240,180,' + 0.35 * night + ')'); beam.addColorStop(1, 'rgba(255,240,180,0)');
    ctx.fillStyle = beam;
    ctx.beginPath(); ctx.moveTo(1157, 292); ctx.lineTo(800, 330); ctx.lineTo(800, 396); ctx.closePath(); ctx.fill();
  }
  // water
  const wat = ctx.createLinearGradient(0, WATER_Y, 0, H);
  wat.addColorStop(0, pal.water); wat.addColorStop(1, '#081826');
  ctx.fillStyle = wat; ctx.fillRect(0, WATER_Y, W, H - WATER_Y);
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    const y = WATER_Y + 16 + i * 31, off = Math.sin(state.time * 0.9 + i * 1.7) * 26;
    ctx.beginPath();
    for (let x = 300; x <= W; x += 46) ctx.lineTo(x, y + Math.sin(x * 0.02 + state.time * 1.6 + i) * 2.4);
    ctx.globalAlpha = 0.5 - i * 0.04; ctx.stroke(); ctx.globalAlpha = 1;
    void off;
  }
  // fish shadows under the surface
  for (const f of state.fishes) {
    ctx.globalAlpha = 0.16 + f.depth * 0.2;
    drawFishShape(f.x, f.y, f.size * 0.8, f.dir, '#0a2436', '#0a2436', null, false, f.ph);
  }
  ctx.globalAlpha = 1;
  for (const r of state.ripples) {
    ctx.strokeStyle = 'rgba(210,240,255,' + clamp(r.a, 0, 1) * 0.7 + ')'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.32, 0, 0, 6.29); ctx.stroke();
  }
  if (state.weather === 'rain') {
    ctx.strokeStyle = 'rgba(190,220,245,0.5)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 90; i++) {
      const x = (i * 149 + state.time * 420) % (W + 60) - 30;
      const y = (i * 97 + state.time * 780) % H;
      ctx.moveTo(x, y); ctx.lineTo(x - 5, y + 17);
    }
    ctx.stroke();
  }
}

function drawDockAndAngler() {
  // shore + dock
  ctx.fillStyle = '#274b3a';
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, 470);
  ctx.quadraticCurveTo(180, 430, 330, WATER_Y + 26); ctx.lineTo(330, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#1d3a2c';
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, 560);
  ctx.quadraticCurveTo(170, 520, 330, 560); ctx.lineTo(330, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#7a5a3a';
  for (let i = 0; i < 6; i++) ctx.fillRect(96 + i * 42, 452, 38, 12);
  ctx.fillStyle = '#5d4429';
  ctx.fillRect(120, 464, 12, 66); ctx.fillRect(300, 464, 12, 66);
  // reeds
  ctx.strokeStyle = '#3d7a52'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (const r of state.reeds) {
    const sway = Math.sin(state.time * 1.2 + r.ph) * 6;
    ctx.beginPath(); ctx.moveTo(r.x, 512);
    ctx.quadraticCurveTo(r.x + sway * 0.4, 512 - r.h * 0.6, r.x + sway, 512 - r.h); ctx.stroke();
  }
  // lantern
  const lx = 118, ly = 402;
  ctx.strokeStyle = '#3a2c1c'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(lx, 452); ctx.lineTo(lx, ly); ctx.stroke();
  const lg = ctx.createRadialGradient(lx, ly - 8, 4, lx, ly - 8, 74);
  lg.addColorStop(0, 'rgba(255,196,96,0.75)'); lg.addColorStop(1, 'rgba(255,196,96,0)');
  ctx.fillStyle = lg; ctx.fillRect(lx - 74, ly - 82, 148, 148);
  ctx.fillStyle = '#ffcf7a'; roundRect(lx - 11, ly - 24, 22, 30, 5); ctx.fill();
  ctx.strokeStyle = '#4a3620'; ctx.lineWidth = 2.5; roundRect(lx - 11, ly - 24, 22, 30, 5); ctx.stroke();

  // angler (original little fisher in a yellow raincoat)
  const ax = 216, ay = 452, bob = Math.sin(state.time * 1.8) * 1.6;
  ctx.fillStyle = '#33404f'; ctx.fillRect(ax - 13, ay - 44, 11, 44); ctx.fillRect(ax + 4, ay - 44, 11, 44); // legs
  ctx.fillStyle = '#222a34'; ctx.fillRect(ax - 16, ay - 7, 16, 7); ctx.fillRect(ax + 2, ay - 7, 16, 7);   // boots
  ctx.fillStyle = '#e8b93c'; // coat
  ctx.beginPath(); ctx.moveTo(ax - 20, ay - 40); ctx.quadraticCurveTo(ax - 22, ay - 96, ax, ay - 100);
  ctx.quadraticCurveTo(ax + 22, ay - 96, ax + 20, ay - 40); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f2c894'; ctx.beginPath(); ctx.arc(ax + 2, ay - 112 + bob, 15, 0, 6.29); ctx.fill(); // head
  ctx.fillStyle = '#d9a52e'; // hat
  ctx.beginPath(); ctx.ellipse(ax + 2, ay - 122 + bob, 24, 7, 0, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(ax + 2, ay - 124 + bob, 14, 3.14, 0); ctx.fill();
  ctx.fillStyle = '#20303e'; ctx.beginPath(); ctx.arc(ax + 10, ay - 112 + bob, 2.2, 0, 6.29); ctx.fill();
  // arm + rod
  const bend = state.mode === 'charging' ? state.power * 26
    : state.mode === 'reeling' ? 14 + state.tension * 30
    : state.mode === 'bite' ? 18 : 6;
  ctx.strokeStyle = '#e8b93c'; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(ax + 14, ay - 84); ctx.lineTo(ax + 40, ay - 70); ctx.stroke();
  ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 4.5;
  ctx.beginPath(); ctx.moveTo(ax + 30, ay - 62);
  ctx.quadraticCurveTo(ROD_TIP.x - 18, ROD_TIP.y + bend * 0.4, ROD_TIP.x, ROD_TIP.y + bend);
  ctx.stroke();
  ctx.fillStyle = '#8a929c'; ctx.beginPath(); ctx.arc(ax + 38, ay - 64, 7, 0, 6.29); ctx.fill();

  // line + bobber
  const b = state.bobber;
  if (b) {
    ctx.strokeStyle = 'rgba(240,248,255,0.85)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(ROD_TIP.x, ROD_TIP.y + bend);
    const sag = state.mode === 'flying' ? 8 : 46;
    ctx.quadraticCurveTo((ROD_TIP.x + b.x) / 2, Math.max(ROD_TIP.y, b.y) + sag, b.x, b.y);
    ctx.stroke();
    ctx.fillStyle = '#e84b3c'; ctx.beginPath(); ctx.arc(b.x, b.y - 3, 7, 3.14, 0); ctx.fill();
    ctx.fillStyle = '#f6f2e8'; ctx.beginPath(); ctx.arc(b.x, b.y - 3, 7, 0, 3.14); ctx.fill();
    if (state.mode === 'bite') {
      const rare = state.pendingSpecies
        && ['Rare', 'Epic', 'Legendary'].includes(state.pendingSpecies.rarity);
      const s = (rare ? 1.45 : 1) + Math.sin(state.time * 18) * 0.18;
      ctx.save(); ctx.translate(b.x, b.y - 58); ctx.scale(s, s);
      if (rare) { // golden halo so a Starlight Eel bite is unmistakable
        const halo = ctx.createRadialGradient(0, -6, 4, 0, -6, 52);
        halo.addColorStop(0, 'rgba(255,200,60,0.75)'); halo.addColorStop(1, 'rgba(255,200,60,0)');
        ctx.fillStyle = halo; ctx.fillRect(-52, -58, 104, 104);
      }
      ctx.fillStyle = rare ? '#ffd700' : '#ffc83c'; roundRect(-17, -26, 34, 40, 9); ctx.fill();
      if (rare) { ctx.strokeStyle = '#fff3b0'; ctx.lineWidth = 2.5; roundRect(-17, -26, 34, 40, 9); ctx.stroke(); }
      text('!', 0, 6, 34, '#5a3a08', 'center', '800');
      ctx.restore();
    }
    if (state.mode === 'reeling' && state.hooked) {
      const sp = state.hooked.species;
      const jump = Math.max(0, Math.sin(state.time * 2.6)) ** 3;
      drawFishShape(b.x + 26, b.y + 16 - jump * 66, sp.size * 0.85, -1,
        sp.color, sp.belly, sp.spot, sp.eel, 0);
    }
  }
  for (const p of state.particles) {
    ctx.globalAlpha = clamp(p.life, 0, 1); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHUD() {
  ctx.fillStyle = 'rgba(8,20,32,0.62)'; roundRect(18, 16, 430, 52, 14); ctx.fill();
  text('🪙 ' + state.coins, 38, 51, 25, '#ffd678');
  text('🎣 ' + state.catches + ' caught', 168, 51, 22, '#e8f2fa');
  const clock = ['🌙 Night', '🌅 Dawn', '☀️ Day', '🌇 Dusk'][state.dayT < 0.22 || state.dayT > 0.82 ? 0 : state.dayT < 0.38 ? 1 : state.dayT < 0.7 ? 2 : 3];
  text(clock + (state.weather === 'rain' ? '  🌧 Rain' : ''), 318, 51, 20, '#bcd8ea');
  for (const [label, x] of [['📖 Log [L]', W - 292], ['🛒 Shop [B]', W - 142]]) {
    ctx.fillStyle = 'rgba(8,20,32,0.62)'; roundRect(x, 16, 134, 52, 14); ctx.fill();
    text(label, x + 67, 50, 20, '#e8f2fa', 'center');
  }
  if (state.messageT > 0) {
    ctx.globalAlpha = clamp(state.messageT, 0, 1);
    ctx.fillStyle = 'rgba(8,20,32,0.72)';
    const w = Math.max(360, state.message.length * 11.5);
    roundRect(W / 2 - w / 2, 84, w, 46, 14); ctx.fill();
    text(state.message, W / 2, 114, 22, '#fff4d8', 'center');
    ctx.globalAlpha = 1;
  }
  // cast power
  if (state.mode === 'charging') {
    ctx.fillStyle = 'rgba(8,20,32,0.7)'; roundRect(430, 636, 420, 34, 12); ctx.fill();
    const grad = ctx.createLinearGradient(442, 0, 838, 0);
    grad.addColorStop(0, '#5ac86e'); grad.addColorStop(0.7, '#ffc83c'); grad.addColorStop(1, '#e84b3c');
    ctx.fillStyle = grad; roundRect(442, 644, 396 * state.power, 18, 8); ctx.fill();
    // Perfect-cast sweet spot
    const px = 442 + 396 * PERFECT_AT, pw = 396 * PERFECT_HALF * 2;
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(px - pw / 2, 640, pw, 26);
    ctx.fillStyle = '#ffd700'; ctx.fillRect(px - 1.5, 638, 3, 30);
    text('✨', px, 634, 16, '#ffd700', 'center');
    text('CAST POWER — release in the ✨ zone for a PERFECT cast!', W / 2, 626, 19, '#fff', 'center', '700');
  }
  if (state.perfectT > 0) {
    ctx.globalAlpha = clamp(state.perfectT, 0, 1);
    text('✨ PERFECT! ✨', W / 2, 190, 44, '#ffd700', 'center', '800');
    ctx.globalAlpha = 1;
  }
  // tension meter
  if (state.mode === 'reeling') {
    const safeHi = 0.78 + state.line * 0.035;
    ctx.fillStyle = 'rgba(8,20,32,0.75)'; roundRect(390, 596, 500, 74, 14); ctx.fill();
    text('LINE TENSION — hold to reel, ease off in the red', W / 2, 622, 18, '#fff', 'center', '700');
    ctx.fillStyle = '#3a4a58'; roundRect(412, 634, 456, 20, 9); ctx.fill();
    ctx.fillStyle = '#5ac86e'; roundRect(412 + 456 * 0.18, 634, 456 * (safeHi - 0.18), 20, 9); ctx.fill();
    ctx.fillStyle = '#e84b3c'; roundRect(412 + 456 * safeHi, 634, 456 * (1 - safeHi), 20, 9); ctx.fill();
    const tx = 412 + 456 * clamp(state.tension, 0, 1);
    ctx.fillStyle = '#fff'; ctx.beginPath();
    ctx.moveTo(tx, 628); ctx.lineTo(tx - 8, 612); ctx.lineTo(tx + 8, 612); ctx.closePath(); ctx.fill();
    ctx.fillRect(tx - 2, 630, 4, 28);
    ctx.fillStyle = '#ffd678'; roundRect(412, 660, 456 * clamp(state.reelProgress, 0, 1), 6, 3); ctx.fill();
  }
  if (state.mode === 'idle' && !state.panel)
    text('Hold Space / mouse to cast', W / 2, H - 22, 19, 'rgba(232,242,250,0.85)', 'center');
  if (state.mode === 'waiting')
    text('Waiting for a bite…' + (state.perfectCast ? '  ✨ Perfect-cast luck active' : ''),
      W / 2, H - 22, 19, 'rgba(232,242,250,0.85)', 'center');
  // Persistent key hints, bottom-right corner
  ctx.fillStyle = 'rgba(8,20,32,0.62)'; roundRect(W - 252, H - 46, 234, 34, 10); ctx.fill();
  text('[B] Shop   [L] Log   [M] ' + (muted ? 'Unmute' : 'Mute'), W - 135, H - 23, 17, '#cfe4f2', 'center', '700');
}

function drawCatchCard() {
  if (state.catchCardT <= 0 || !state.lastCatch) return;
  const { species, kg, value, isRecord, prevBest } = state.lastCatch;
  const pop = 1 + Math.max(0, state.catchCardT - 3.1) * 0.9;
  ctx.save(); ctx.translate(W / 2, 268); ctx.scale(pop, pop);
  ctx.fillStyle = 'rgba(10,26,40,0.92)'; roundRect(-250, -118, 500, 236, 22); ctx.fill();
  ctx.strokeStyle = RARITY_COLOR[species.rarity]; ctx.lineWidth = 3.5; roundRect(-250, -118, 500, 236, 22); ctx.stroke();
  text(species.rarity.toUpperCase() + ' CATCH!', 0, -78, 24, RARITY_COLOR[species.rarity], 'center', '800');
  drawFishShape(0, -18, species.size * 1.25, 1, species.color, species.belly, species.spot, species.eel, 1);
  text(species.name, 0, 52, 34, '#ffffff', 'center', '800');
  text(kg + ' kg  ·  sold for 🪙 ' + value, 0, 84, 23, '#ffd678', 'center');
  if (isRecord) text(prevBest ? '🏆 NEW RECORD! (was ' + prevBest + ' kg)' : '🏆 First catch — record set!',
    0, 110, 20, '#ffd700', 'center', '800');
  ctx.restore();
}

function drawPanel() {
  if (!state.panel) return;
  ctx.fillStyle = 'rgba(4,12,20,0.55)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(12,30,46,0.97)'; roundRect(240, 92, 800, 536, 24); ctx.fill();
  ctx.strokeStyle = 'rgba(140,200,235,0.5)'; ctx.lineWidth = 2.5; roundRect(240, 92, 800, 536, 24); ctx.stroke();
  if (state.panel === 'log') {
    text('📖 Catch Log', 290, 152, 36, '#ffffff', 'left', '800');
    text(state.catches + ' fish · 🪙 ' + state.coins + ' earned so far', 990, 152, 21, '#ffd678', 'right');
    // species collection
    SPECIES.forEach((sp, i) => {
      const x = 300 + (i % 4) * 196, y = 196 + Math.floor(i / 4) * 118;
      const got = state.log.some(e => e.name === sp.name);
      ctx.fillStyle = 'rgba(255,255,255,0.06)'; roundRect(x - 86, y - 44, 172, 104, 14); ctx.fill();
      if (got) {
        drawFishShape(x, y - 12, sp.size * 0.72, 1, sp.color, sp.belly, sp.spot, sp.eel, i);
      } else { // locked: dark silhouette only, no colour/eye detail
        ctx.globalAlpha = 0.85;
        drawFishShape(x, y - 12, sp.size * 0.72, 1, '#16242f', '#16242f', null, sp.eel, i);
        ctx.globalAlpha = 1;
      }
      text(got ? sp.name : '???', x, y + 30, 17, got ? '#e8f2fa' : '#7a8a98', 'center', '700');
      text(got ? ('🏆 best ' + (state.records[sp.name] || 0) + ' kg') : sp.clue,
        x, y + 52, 13.5, got ? '#ffd678' : '#8fb8cc', 'center');
    });
    text('Recent catches', 290, 478, 24, '#bcd8ea', 'left', '700');
    if (!state.log.length) text('Nothing yet — cast your line!', 290, 516, 21, '#8aa4b8');
    state.log.slice(0, 3).forEach((e, i) => {
      const y = 514 + i * 34;
      text(e.name, 300, y, 21, RARITY_COLOR[e.rarity], 'left', '700');
      text(e.kg + ' kg', 640, y, 20, '#c8dcea');
      text('🪙 ' + e.value, 960, y, 20, '#ffd678', 'right');
    });
  } else {
    text('🛒 Tackle Shop', 290, 152, 36, '#ffffff', 'left', '800');
    text('🪙 ' + state.coins, 990, 152, 26, '#ffd678', 'right', '800');
    SHOP.forEach((item, i) => {
      const y = 196 + i * 92, lvl = state[item.key], price = shopPrice(i);
      ctx.fillStyle = 'rgba(255,255,255,0.06)'; roundRect(280, y, 720, 78, 16); ctx.fill();
      text(['🎣', '🧵', '✨'][i] + ' ' + item.name, 308, y + 36, 26, '#ffffff', 'left', '700');
      text(item.desc, 308, y + 64, 19, '#9fc0d8');
      for (let s = 0; s < 5; s++) {
        ctx.fillStyle = s < lvl ? '#ffc83c' : 'rgba(255,255,255,0.18)';
        ctx.beginPath(); ctx.arc(660 + s * 26, y + 40, 9, 0, 6.29); ctx.fill();
      }
      const afford = state.coins >= price && lvl < 5;
      ctx.fillStyle = afford ? '#2e9e5b' : 'rgba(255,255,255,0.14)';
      roundRect(840, y + 8, 140, 62, 14); ctx.fill();
      text(lvl >= 5 ? 'MAX' : '🪙 ' + price, 910, y + 48, 24, afford ? '#ffffff' : '#8aa4b8', 'center', '800');
      text('[' + (i + 1) + ']', 1014, y + 48, 18, '#7a94a8', 'center');
    });
    text('Sell fish to earn coins. Better gear = rarer, richer catches.', 640, 516, 21, '#bcd8ea', 'center');
    text('Today\'s haul: ' + state.catches + ' fish caught', 640, 556, 21, '#ffd678', 'center', '700');
  }
  text('Click outside or press Esc to close', W / 2, 606, 18, '#7a94a8', 'center');
}

function drawTitle() {
  if (state.mode !== 'title') return;
  ctx.fillStyle = 'rgba(6,16,28,0.45)'; ctx.fillRect(0, 0, W, H);
  text('🌙 Moonlit Tackle', W / 2, 216, 84, '#ffffff', 'center', '800');
  text('a quiet fishing game', W / 2, 268, 30, '#bcd8ea', 'center');
  const lines = [
    'Hold Space / mouse to charge your cast — release to throw',
    'Click the instant a fish bites, then work the tension meter',
    'Sell your catch, upgrade your gear, chase the Starlight Eel',
  ];
  lines.forEach((l, i) => text(l, W / 2, 344 + i * 40, 24, '#e8f2fa', 'center'));
  const pulse = 0.75 + Math.sin(state.time * 3.4) * 0.25;
  ctx.globalAlpha = pulse;
  text('▶  Click or press Space to start fishing', W / 2, 512, 30, '#ffd678', 'center', '800');
  ctx.globalAlpha = 1;
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b1622'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, offX, offY);
  drawScene();
  drawDockAndAngler();
  drawHUD();
  drawCatchCard();
  drawPanel();
  drawTitle();
}

// ---- Achievements, lifetime stats and session goals ----
// A small progression layer on top of the core loop: lifetime counters are
// kept in their own localStorage slot so they survive alongside the main
// save, milestones pop a toast in the corner, and the log panel footer
// summarises the angler's career so far.
const STATS_KEY = 'moonlit-tackle-stats-v1';
const stats = {
  casts: 0, perfectCasts: 0, bites: 0, escapes: 0,
  rareCatches: 0, legendaryCatches: 0, coinsEarned: 0,
  heaviestKg: 0, heaviestName: '', nightCatches: 0, rainCatches: 0,
  upgradesBought: 0, unlocked: {},
};
function saveStats() {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (e) { /* private mode */ }
}
function loadStats() {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return;
    for (const k of Object.keys(stats)) {
      if (k === 'unlocked') {
        if (s.unlocked && typeof s.unlocked === 'object') stats.unlocked = s.unlocked;
      } else if (typeof stats[k] === 'number' && Number.isFinite(s[k])) {
        stats[k] = Math.max(0, s[k]);
      } else if (typeof stats[k] === 'string' && typeof s[k] === 'string') {
        stats[k] = s[k];
      }
    }
  } catch (e) { /* corrupted stats — start fresh */ }
}
loadStats();

const ACHIEVEMENTS = [
  { id: 'first-cast', icon: '🎣', name: 'First Cast', hint: 'Throw your first line',
    test: () => stats.casts >= 1 },
  { id: 'perfect-1', icon: '✨', name: 'Sweet Spot', hint: 'Land a Perfect cast',
    test: () => stats.perfectCasts >= 1 },
  { id: 'perfect-10', icon: '🌟', name: 'Sharpshooter', hint: 'Land 10 Perfect casts',
    test: () => stats.perfectCasts >= 10 },
  { id: 'catch-10', icon: '🐟', name: 'Getting the Hang of It', hint: 'Catch 10 fish',
    test: () => state.catches >= 10 },
  { id: 'catch-50', icon: '🐠', name: 'Dock Regular', hint: 'Catch 50 fish',
    test: () => state.catches >= 50 },
  { id: 'rare-1', icon: '💎', name: 'Something Shiny', hint: 'Catch a Rare-or-better fish',
    test: () => stats.rareCatches >= 1 },
  { id: 'legendary-1', icon: '👑', name: 'Starlight Legend', hint: 'Catch the Starlight Eel',
    test: () => stats.legendaryCatches >= 1 },
  { id: 'collector', icon: '📖', name: 'Full Logbook', hint: 'Catch every species once',
    test: () => SPECIES.every(sp => (state.records[sp.name] || 0) > 0) },
  { id: 'heavy-2kg', icon: '⚖️', name: 'Two-Kilo Club', hint: 'Land a fish over 2 kg',
    test: () => stats.heaviestKg >= 2 },
  { id: 'rich-1000', icon: '🪙', name: 'Coin Counter', hint: 'Earn 1,000 coins in total',
    test: () => stats.coinsEarned >= 1000 },
  { id: 'night-owl', icon: '🦉', name: 'Night Owl', hint: 'Catch 5 fish after dark',
    test: () => stats.nightCatches >= 5 },
  { id: 'rain-fisher', icon: '🌧️', name: 'Rain Fisher', hint: 'Catch 5 fish in the rain',
    test: () => stats.rainCatches >= 5 },
  { id: 'geared-up', icon: '🛒', name: 'Geared Up', hint: 'Buy 5 tackle upgrades',
    test: () => stats.upgradesBought >= 5 },
];
const toasts = []; // {icon, name, t}
function checkAchievements() {
  for (const a of ACHIEVEMENTS) {
    if (stats.unlocked[a.id]) continue;
    let done = false;
    try { done = !!a.test(); } catch (e) { done = false; }
    if (done) {
      stats.unlocked[a.id] = Date.now();
      toasts.push({ icon: a.icon, name: a.name, t: 4.2 });
      beep(1046, 0.14, 'triangle', 0.09);
      setTimeout(() => beep(1568, 0.2, 'triangle', 0.09), 110);
    }
  }
  saveStats();
}
function achievementCount() {
  return ACHIEVEMENTS.filter(a => stats.unlocked[a.id]).length;
}
function nextAchievement() {
  return ACHIEVEMENTS.find(a => !stats.unlocked[a.id]) || null;
}

// Wrap the core actions so the counters stay truthful without scattering
// bookkeeping through the simulation code above.
const coreCastLine = castLine;
castLine = function () {
  coreCastLine();
  stats.casts++;
  if (state.perfectCast) stats.perfectCasts++;
  checkAchievements();
};
const coreHookFish = hookFish;
hookFish = function () {
  stats.bites++;
  coreHookFish();
  saveStats();
};
const coreLandCatch = landCatch;
landCatch = function () {
  const before = state.lastCatch;
  coreLandCatch();
  const c = state.lastCatch;
  if (c && c !== before) {
    stats.coinsEarned += c.value;
    if (['Rare', 'Epic', 'Legendary'].includes(c.species.rarity)) stats.rareCatches++;
    if (c.species.rarity === 'Legendary') stats.legendaryCatches++;
    if (c.kg > stats.heaviestKg) { stats.heaviestKg = c.kg; stats.heaviestName = c.species.name; }
    if (isNight()) stats.nightCatches++;
    if (state.weather === 'rain') stats.rainCatches++;
  }
  checkAchievements();
};
const coreLoseFish = loseFish;
loseFish = function (why) {
  stats.escapes++;
  coreLoseFish(why);
  saveStats();
};
const coreBuy = buy;
buy = function (i) {
  const levelBefore = state[SHOP[i].key];
  coreBuy(i);
  if (state[SHOP[i].key] > levelBefore) stats.upgradesBought++;
  checkAchievements();
};

// Toasts slide in at the top-right, under the Log/Shop buttons, and the
// career summary rides along the bottom of the catch-log panel.
function drawToasts(dt) {
  for (let i = toasts.length - 1; i >= 0; i--) {
    toasts[i].t -= dt;
    if (toasts[i].t <= 0) toasts.splice(i, 1);
  }
  toasts.slice(0, 3).forEach((toast, i) => {
    const slide = clamp((4.2 - toast.t) * 3, 0, 1);
    const fade = clamp(toast.t, 0, 1);
    const x = W - 18 - 300 * slide, y = 82 + i * 64;
    ctx.globalAlpha = fade;
    ctx.fillStyle = 'rgba(24,36,18,0.92)';
    roundRect(x, y, 300, 54, 13); ctx.fill();
    ctx.strokeStyle = '#ffc83c'; ctx.lineWidth = 2;
    roundRect(x, y, 300, 54, 13); ctx.stroke();
    text(toast.icon, x + 16, y + 37, 26, '#ffffff');
    text('Achievement unlocked', x + 54, y + 22, 14, '#ffd678', 'left', '700');
    text(toast.name, x + 54, y + 44, 19, '#ffffff', 'left', '800');
    ctx.globalAlpha = 1;
  });
}
function careerLine() {
  const parts = [
    '🏆 ' + achievementCount() + '/' + ACHIEVEMENTS.length + ' achievements',
    '✨ ' + stats.perfectCasts + ' perfect casts',
    '🪙 ' + stats.coinsEarned + ' earned all-time',
  ];
  if (stats.heaviestName)
    parts.push('⚖️ heaviest: ' + stats.heaviestName + ' ' + stats.heaviestKg + ' kg');
  return parts.join('   ·   ');
}
const coreDrawHUD = drawHUD;
let lastToastTick = performance.now();
drawHUD = function () {
  coreDrawHUD();
  const now = performance.now();
  drawToasts(Math.min(0.1, (now - lastToastTick) / 1000));
  lastToastTick = now;
  if (state.panel === 'log') {
    const next = nextAchievement();
    text(careerLine(), W / 2, 648, 17, 'rgba(255,214,120,0.92)', 'center', '700');
    if (next) text('Next: ' + next.icon + ' ' + next.name + ' — ' + next.hint,
      W / 2, 674, 16, 'rgba(188,216,234,0.85)', 'center');
  }
};

// ---- Tide table and dockside forecast ----
// The tide runs on its own slow cycle, offset from the day/night clock, so
// the best fishing windows drift from one in-game day to the next. The badge
// in the bottom-left corner tells the angler where the tide stands and what
// the next change of weather is likely to bring, which pairs with the
// habitat clues in the catch log: rain plus a rising tide at night is the
// Starlight Eel's favourite combination.
const TIDE_PERIOD = 360; // seconds for a full ebb-and-flood cycle
const TIDE_PHASES = [
  { until: 0.18, icon: '🌊', label: 'High tide', note: 'deep-water fish move in close' },
  { until: 0.42, icon: '↘️', label: 'Ebbing', note: 'bait drifts out with the current' },
  { until: 0.58, icon: '🏖️', label: 'Low tide', note: 'shallows warm up, minnows gather' },
  { until: 0.82, icon: '↗️', label: 'Flooding', note: 'fresh water, hungry fish' },
  { until: 1.01, icon: '🌊', label: 'High tide', note: 'deep-water fish move in close' },
];
function tidePhase() {
  const t = (state.time % TIDE_PERIOD) / TIDE_PERIOD;
  return TIDE_PHASES.find(p => t < p.until) || TIDE_PHASES[0];
}
function tideHeight() {
  // Smooth 0..1 height for the little gauge, peaking at high tide.
  const t = (state.time % TIDE_PERIOD) / TIDE_PERIOD;
  return 0.5 + 0.5 * Math.cos(t * Math.PI * 2);
}
function forecastLine() {
  const mins = Math.max(1, Math.round(state.weatherT / 6));
  if (state.weather === 'rain')
    return '🌧️ Rain easing in ~' + mins + ' min — trout and eels feed now';
  return '☀️ Clear for ~' + mins + ' min — rain may follow';
}
function biteOutlook() {
  // One-word summary of how promising the current conditions are, folding
  // together weather, darkness, tide and the glow bait upgrade.
  let score = 0;
  if (state.weather === 'rain') score += 2;
  if (isNight()) score += 2;
  if (tidePhase().label === 'Flooding' || tidePhase().label === 'High tide') score += 1;
  score += Math.min(2, state.bait);
  if (state.perfectCast) score += 1;
  if (score >= 6) return { word: 'Legendary', color: '#ffd700' };
  if (score >= 4) return { word: 'Excellent', color: '#7fd08a' };
  if (score >= 2) return { word: 'Fair', color: '#bcd8ea' };
  return { word: 'Quiet', color: '#8aa4b8' };
}
function drawTideBadge() {
  if (state.mode === 'title' || state.panel) return;
  const phase = tidePhase();
  const outlook = biteOutlook();
  const x = 18, y = H - 118, w = 322, h = 100;
  ctx.fillStyle = 'rgba(8,20,32,0.62)';
  roundRect(x, y, w, h, 14); ctx.fill();
  text(phase.icon + ' ' + phase.label, x + 16, y + 30, 20, '#e8f2fa', 'left', '800');
  text('bite outlook: ' + outlook.word, x + w - 16, y + 30, 17, outlook.color, 'right', '700');
  // tide gauge
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(x + 16, y + 42, w - 32, 10, 5); ctx.fill();
  const grad = ctx.createLinearGradient(x + 16, 0, x + w - 16, 0);
  grad.addColorStop(0, '#2e7a96'); grad.addColorStop(1, '#5ab8f0');
  ctx.fillStyle = grad;
  roundRect(x + 16, y + 42, (w - 32) * tideHeight(), 10, 5); ctx.fill();
  text(phase.note, x + 16, y + 72, 15.5, '#9fc0d8');
  text(forecastLine(), x + 16, y + 92, 15.5, '#bcd8ea');
}
const coreDrawHUD2 = drawHUD;
drawHUD = function () {
  coreDrawHUD2();
  drawTideBadge();
};

// ---- Screenshot staging (?shot=title|cast|reel|log) ----
function stageShot(name) {
  state.coins = 186; state.catches = 7;
  state.records = { 'Moon Koi': 1.84, 'Amber Carp': 1.22, 'River Trout': 0.96, 'Pond Perch': 0.71 };
  state.log = [
    { name: 'Moon Koi', rarity: 'Rare', kg: 1.84, value: 161 },
    { name: 'Amber Carp', rarity: 'Uncommon', kg: 1.22, value: 35 },
    { name: 'River Trout', rarity: 'Uncommon', kg: 0.96, value: 40 },
    { name: 'Pond Perch', rarity: 'Common', kg: 0.71, value: 15 },
  ];
  if (name === 'title') { state.dayT = 0.88; state.mode = 'title'; }
  else if (name === 'cast') {
    state.dayT = 0.34; state.mode = 'waiting';
    state.bobber = { x: 900, y: WATER_Y + 6, vx: 0, vy: 0, landed: true };
    say('A long cast! Deep water…');
    state.ripples.push({ x: 900, y: WATER_Y + 10, r: 26, a: 0.8 }, { x: 900, y: WATER_Y + 10, r: 12, a: 0.9 });
  } else if (name === 'reel') {
    state.dayT = 0.74; state.mode = 'reeling'; state.weather = 'clear';
    state.bobber = { x: 760, y: WATER_Y + 10, vx: 0, vy: 0, landed: true };
    state.hooked = { species: SPECIES[4], kg: 1.84 };
    state.tension = 0.58; state.reelProgress = 0.55;
    say('Hooked a Moon Koi! Hold to reel, ease off in the red!');
  } else if (name === 'log') {
    state.dayT = 0.5; state.mode = 'idle'; state.panel = 'log';
    state.lastCatch = { species: SPECIES[4], kg: 1.84, value: 161 };
  }
  for (let i = 0; i < 90; i++) update(1 / 60);
  if (name === 'reel') { state.tension = 0.58; state.reelProgress = 0.55; state.mode = 'reeling'; }
  if (name === 'cast') state.mode = 'waiting';
  draw();
}
const shot = params.get('shot');
if (shot) stageShot(shot);
else {
  let last = performance.now();
  (function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    update(dt); draw();
    requestAnimationFrame(frame);
  })(last);
}
