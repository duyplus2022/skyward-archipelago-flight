// Skyward Archipelago — a chase-view flight game over floating sky islands.
// Thread golden rings, dodge rock spires and storm cells, keep your hull alive.
// Pure Canvas 2D, no assets, no network. Keyboard, mouse and touch steering.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ---------- deterministic RNG (seeded so screenshots are reproducible) ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // start | play | end  (screenshot staging)
let seed = parseInt(params.get('seed') || '0', 10);
if (!seed) seed = (Math.random() * 1e9) | 0;
let rng = mulberry32(seed);
const R = (a, b) => a + rng() * (b - a);
const RI = (a, b) => Math.floor(R(a, b + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- view ----------
let W = 1280, H = 800, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth, h = window.innerHeight;
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  canvas.width = Math.round(w * DPR); canvas.height = Math.round(h * DPR);
  W = w; H = h;
}
window.addEventListener('resize', resize);
resize();

// ---------- world constants ----------
const VIEW = 900;          // draw distance (world units ahead)
const FOCAL = 520;         // perspective focal length (px at 1280 wide)
const WORLD_W = 46;        // lateral flight corridor half-width
const WORLD_H = 30;        // vertical corridor height (altitude 0..30)
const RING_R = 6.2;        // ring radius (world units)
const SEG = 14;            // spawn segment length

// ---------- palettes (day phases cycle as levels rise) ----------
const PHASES = [
  { name: 'Dawn',   sky: ['#2b3a6b', '#7d5a8f', '#e88ca0', '#ffd9a0'], sun: '#ffe9b8', cloud: 'rgba(255,214,196,.85)', far: '#5d4a7a', grass: '#7fae5a', rock: '#6b5570', fog: 'rgba(232,140,160,' },
  { name: 'Morning',sky: ['#3a7bd5', '#6db3e8', '#a8d8f0', '#e8f6ff'], sun: '#fff6d8', cloud: 'rgba(255,255,255,.92)', far: '#7fa8c8', grass: '#6fbf5e', rock: '#7a6a72', fog: 'rgba(168,216,240,' },
  { name: 'Golden', sky: ['#2e4a8f', '#7a6bb0', '#e89a5a', '#ffd98a'], sun: '#ffdf9e', cloud: 'rgba(255,226,180,.88)', far: '#6a5a8a', grass: '#8fbf4e', rock: '#7a5a5e', fog: 'rgba(232,154,90,' },
  { name: 'Dusk',   sky: ['#1c2450', '#4a3a7a', '#b05a7a', '#f09a6a'], sun: '#ffb27a', cloud: 'rgba(240,180,180,.8)',  far: '#40355e', grass: '#5a9455', rock: '#55465e', fog: 'rgba(176,90,122,' },
  { name: 'Night',  sky: ['#060a24', '#101a3e', '#1c2c58', '#2c4470'], sun: '#e8eeff', cloud: 'rgba(160,180,220,.55)', far: '#141e3e', grass: '#3a7a4e', rock: '#2e2c44', fog: 'rgba(28,44,88,' },
];

// ---------- game state ----------
const G = {
  state: 'title', // title | play | over
  paused: false,
  t: 0,
  z: 0,                 // distance flown (world units)
  dist: 0,              // meters for HUD
  px: 0, py: 15,        // plane position (world x, altitude y)
  vx: 0, vy: 0,
  bank: 0, pitch: 0,
  heading: 42,          // degrees
  speed: 0,             // world units / s
  hull: 100,
  score: 0, rings: 0, combo: 0, bestCombo: 0,
  level: 1,
  invuln: 0, shake: 0, flash: 0,
  wind: 0, windT: 0,
  entities: [],         // rings, spires, storms, stars
  islands: [],
  clouds: [],
  particles: [],
  nextSpawnZ: 60,
  banner: '', bannerT: 0,
  best: +(localStorage.getItem('skyward-best') || 0),
  muted: false,
  overT: 0,
};

// ---------- input ----------
const keys = {};
let pointer = null; // {x,y} in canvas px
window.addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key === 'Enter') confirmAction();
  if (e.key.toLowerCase() === 'p' && G.state === 'play') G.paused = !G.paused;
  if (e.key.toLowerCase() === 'm') { G.muted = !G.muted; if (audio.master) audio.master.gain.value = G.muted ? 0 : 0.5; }
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerdown', (e) => { pointer = { x: e.clientX, y: e.clientY }; confirmAction(); });
canvas.addEventListener('pointerup', () => { /* keep last pointer for steering */ });
function confirmAction() {
  if (G.state === 'title') startGame();
  else if (G.state === 'over' && G.overT > 0.6) startGame();
  else if (G.paused) G.paused = false;
}

// ---------- audio (synthesized, no files) ----------
const audio = { ctx: null, master: null, engine: null, engineGain: null };
function initAudio() {
  if (audio.ctx) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
  try {
    audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
    audio.master = audio.ctx.createGain(); audio.master.gain.value = G.muted ? 0 : 0.5;
    audio.master.connect(audio.ctx.destination);
    const osc = audio.ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 55;
    const lp = audio.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
    audio.engineGain = audio.ctx.createGain(); audio.engineGain.gain.value = 0;
    osc.connect(lp); lp.connect(audio.engineGain); audio.engineGain.connect(audio.master);
    osc.start(); audio.engine = osc;
  } catch (e) { /* audio is optional */ }
}
function tone(freq, dur, type = 'sine', vol = 0.25, slide = 0, delay = 0) {
  if (!audio.ctx) return;
  const t0 = audio.ctx.currentTime + delay;
  const o = audio.ctx.createOscillator(); const g = audio.ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g); g.connect(audio.master); o.start(t0); o.stop(t0 + dur + 0.05);
}
function noiseBurst(dur, vol, freq) {
  if (!audio.ctx) return;
  const n = Math.floor(audio.ctx.sampleRate * dur);
  const buf = audio.ctx.createBuffer(1, n, audio.ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = audio.ctx.createBufferSource(); src.buffer = buf;
  const f = audio.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = audio.ctx.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(audio.master); src.start();
}
const sfx = {
  ring(combo) { tone(880 + combo * 40, 0.16, 'sine', 0.28); tone(1318 + combo * 40, 0.22, 'sine', 0.2, 0, 0.07); },
  near() { tone(660, 0.1, 'triangle', 0.12); },
  hit() { noiseBurst(0.25, 0.5, 700); tone(90, 0.3, 'sine', 0.4, -40); },
  storm() { noiseBurst(0.4, 0.3, 2400); tone(140, 0.35, 'sawtooth', 0.12, -60); },
  repair() { tone(523, 0.12, 'sine', 0.2); tone(659, 0.12, 'sine', 0.2, 0, 0.09); tone(784, 0.2, 'sine', 0.2, 0, 0.18); },
  level() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, 'triangle', 0.22, 0, i * 0.09)); },
  over() { tone(392, 0.5, 'sawtooth', 0.2, -200); noiseBurst(0.8, 0.5, 500); },
};

// ---------- world generation ----------
function phase() { return PHASES[(G.level - 1) % PHASES.length]; }
function spawnAhead() {
  while (G.nextSpawnZ < G.z + VIEW) {
    const z = G.nextSpawnZ;
    const lvl = G.level;
    // an island most segments
    if (rng() < 0.82) {
      G.islands.push({
        z, x: R(-WORLD_W - 14, WORLD_W + 14), y: R(0, 5.5),
        w: R(11, 22), h: R(5, 9), seed: rng() * 1000,
        tree: rng() < 0.7, fall: rng() < 0.3,
      });
    }
    // ring line: a ring every ~2 segments, sometimes a slalom pair
    if (rng() < 0.62) {
      const rx = R(-WORLD_W * 0.72, WORLD_W * 0.72), ry = R(6, WORLD_H - 4);
      G.entities.push({ kind: 'ring', z: z + SEG * 0.5, x: rx, y: ry, r: RING_R, done: false, spin: rng() * 6.28 });
      if (rng() < 0.3 + lvl * 0.02) {
        G.entities.push({ kind: 'ring', z: z + SEG * 1.4, x: clamp(rx + R(-16, 16), -WORLD_W, WORLD_W), y: clamp(ry + R(-8, 8), 4, WORLD_H - 3), r: RING_R, done: false, spin: rng() * 6.28 });
      }
    }
    // spires (rock obstacles rising from islands)
    const spireP = 0.16 + lvl * 0.028;
    if (rng() < spireP) {
      G.entities.push({ kind: 'spire', z: z + R(2, SEG), x: R(-WORLD_W, WORLD_W), y: R(4, WORLD_H - 6), r: R(2.2, 3.4), done: false, seed: rng() * 1000 });
    }
    // storm cells from level 2
    if (lvl >= 2 && rng() < 0.05 + lvl * 0.012) {
      G.entities.push({ kind: 'storm', z: z + R(2, SEG), x: R(-WORLD_W * 0.8, WORLD_W * 0.8), y: R(8, WORLD_H - 5), r: R(5, 7), done: false, seed: rng() * 1000 });
    }
    // repair stars, rare
    if (rng() < 0.055) {
      G.entities.push({ kind: 'star', z: z + R(2, SEG), x: R(-WORLD_W * 0.7, WORLD_W * 0.7), y: R(5, WORLD_H - 4), r: 2.6, done: false, spin: rng() * 6.28 });
    }
    G.nextSpawnZ += SEG;
  }
  // clouds drifting at many depths
  while (G.clouds.length < 46) {
    G.clouds.push({ z: G.z + R(10, VIEW), x: R(-140, 140), y: R(-4, WORLD_H + 16), s: R(6, 17), drift: R(0.2, 1.2), a: R(0.3, 0.75) });
  }
}
function prune() {
  G.entities = G.entities.filter((e) => e.z > G.z - 30);
  G.islands = G.islands.filter((i) => i.z > G.z - 60);
  G.clouds = G.clouds.filter((c) => c.z > G.z - 40);
}

// ---------- projection ----------
function project(x, y, z) {
  const dz = z - G.z;
  const s = FOCAL / Math.max(1, dz);
  const cx = W / 2 - G.px * s * 0.55;
  const cy = H * 0.52 + (G.py - 15) * s * 0.5;
  return { x: cx + x * s, y: cy - (y - 15) * s, s, dz };
}

// ---------- particles ----------
function burst(x, y, z, n, color, speed = 6, life = 0.7, size = 3) {
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.283, v = R(0.3, 1) * speed;
    G.particles.push({
      x, y, z, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: R(-3, 3),
      life: R(0.4, 1) * life, t: 0, color, size: R(1, size),
    });
  }
}

// ---------- gameplay ----------
function startGame() {
  initAudio();
  rng = mulberry32(seed);
  G.state = 'play'; G.paused = false; G.t = 0;
  G.z = 0; G.dist = 0; G.px = 0; G.py = 15; G.vx = 0; G.vy = 0;
  G.bank = 0; G.pitch = 0; G.heading = 42; G.speed = 26;
  G.hull = 100; G.score = 0; G.rings = 0; G.combo = 0; G.bestCombo = 0;
  G.level = 1; G.invuln = 0; G.shake = 0; G.flash = 0; G.wind = 0; G.windT = 0;
  G.entities = []; G.islands = []; G.clouds = []; G.particles = [];
  G.nextSpawnZ = 70; G.banner = 'LEVEL 1 — DAWN PATROL'; G.bannerT = 2.2; G.overT = 0;
  spawnAhead();
}
function gameOver() {
  G.state = 'over'; G.overT = 0;
  burst(G.px, G.py, G.z + 4, 60, '#ffb27a', 12, 1.2, 5);
  burst(G.px, G.py, G.z + 4, 40, '#ff6a5a', 8, 1.0, 4);
  sfx.over();
  if (audio.engineGain) audio.engineGain.gain.value = 0;
  if (G.score > G.best) { G.best = G.score; localStorage.setItem('skyward-best', String(G.best)); }
}
function damage(amount, kind) {
  if (G.invuln > 0) return;
  G.hull -= amount; G.invuln = 1.1; G.shake = 0.55; G.combo = 0;
  burst(G.px, G.py, G.z + 3, 22, '#ffd27a', 9, 0.6, 4);
  if (kind === 'storm') { G.flash = 0.25; sfx.storm(); } else sfx.hit();
  if (G.hull <= 0) { G.hull = 0; gameOver(); }
}
function update(dt) {
  G.t += dt;
  if (G.state === 'title') {
    // attract mode: gentle auto-flight
    G.z += 16 * dt; G.dist += 16 * dt * 12;
    G.px = Math.sin(G.t * 0.35) * 10; G.py = 15 + Math.sin(G.t * 0.5) * 3;
    G.bank = Math.cos(G.t * 0.35) * 0.35; G.pitch = Math.cos(G.t * 0.5) * 0.08;
    G.heading = (42 + Math.sin(G.t * 0.2) * 14 + 360) % 360;
    spawnAhead(); prune();
    updateParticles(dt);
    return;
  }
  if (G.state === 'over') { G.overT += dt; updateParticles(dt); G.shake = Math.max(0, G.shake - dt); return; }
  if (G.paused) return;

  // --- steering ---
  let ax = 0, ay = 0;
  if (keys['arrowleft'] || keys['a']) ax -= 1;
  if (keys['arrowright'] || keys['d']) ax += 1;
  if (keys['arrowup'] || keys['w']) ay += 1;
  if (keys['arrowdown'] || keys['s']) ay -= 1;
  if (pointer && (ax === 0 && ay === 0)) {
    const dx = (pointer.x - W / 2) / (W * 0.32);
    const dy = (H * 0.52 - pointer.y) / (H * 0.32);
    ax = clamp(dx, -1, 1); ay = clamp(dy, -1, 1);
  }
  // wind gusts from level 3
  G.windT -= dt;
  if (G.windT <= 0) { G.windT = R(2.5, 5); G.wind = G.level >= 3 ? R(-1, 1) * (G.level - 2) * 2.2 : 0; }
  const ACC = 62;
  G.vx += (ax * ACC + G.wind * 4) * dt;
  G.vy += ay * ACC * 0.82 * dt;
  G.vx *= Math.pow(0.12, dt); G.vy *= Math.pow(0.12, dt);
  G.vx = clamp(G.vx, -30, 30); G.vy = clamp(G.vy, -24, 24);
  G.px += G.vx * dt; G.py += G.vy * dt;
  if (G.px < -WORLD_W) { G.px = -WORLD_W; G.vx = Math.max(0, G.vx); }
  if (G.px > WORLD_W) { G.px = WORLD_W; G.vx = Math.min(0, G.vx); }
  if (G.py < 1.6) { G.py = 1.6; G.vy = Math.max(0, G.vy); }
  if (G.py > WORLD_H) { G.py = WORLD_H; G.vy = Math.min(0, G.vy); }
  G.bank = lerp(G.bank, clamp(-G.vx * 0.045, -1.05, 1.05), 1 - Math.pow(0.001, dt));
  G.pitch = lerp(G.pitch, clamp(G.vy * 0.02, -0.5, 0.5), 1 - Math.pow(0.001, dt));
  G.heading = (G.heading + G.vx * dt * 1.15 + 360) % 360;

  // --- speed ---
  const boost = keys['shift'] ? 1.55 : 1;
  const brake = keys[' '] ? 0.55 : 1;
  const target = (24 + G.level * 3.2) * boost * brake;
  G.speed = lerp(G.speed, target, 1 - Math.pow(0.05, dt));
  G.z += G.speed * dt;
  G.dist += G.speed * dt * 12;
  G.score += G.speed * dt * 0.6;

  // engine sound follows speed
  if (audio.engine) {
    audio.engine.frequency.value = 48 + G.speed * 1.7;
    audio.engineGain.gain.value = 0.05 + G.speed * 0.0016;
  }

  // --- entities crossing the plane's z ---
  for (const e of G.entities) {
    if (e.done) continue;
    if (e.z < G.z - 2) {
      e.done = true;
      if (e.kind === 'ring') { G.combo = 0; }
      continue;
    }
    if (Math.abs(e.z - G.z) < G.speed * dt * 0.75 + 0.4) {
      const dx = G.px - e.x, dy = G.py - e.y;
      const d = Math.hypot(dx, dy);
      if (e.kind === 'ring') {
        e.done = true;
        if (d < e.r) {
          G.rings++; G.combo++; G.bestCombo = Math.max(G.bestCombo, G.combo);
          const pts = 100 + (G.combo - 1) * 25;
          G.score += pts;
          burst(e.x, e.y, e.z, 26, '#ffd94d', 7, 0.8, 3.4);
          burst(e.x, e.y, e.z, 12, '#fff3b0', 4, 0.6, 2.4);
          sfx.ring(G.combo);
          G.banner = `+${pts}` + (G.combo > 1 ? `  COMBO x${G.combo}` : ''); G.bannerT = 0.9;
          if (G.rings % 6 === 0) {
            G.level++;
            G.banner = `LEVEL ${G.level} — ${phase().name.toUpperCase()}`; G.bannerT = 2.2;
            sfx.level();
          }
        } else if (d < e.r * 1.7) {
          G.score += 15; sfx.near();
          G.banner = 'NEAR MISS +15'; G.bannerT = 0.7;
        } else { G.combo = 0; }
      } else if (e.kind === 'spire') {
        e.done = true;
        if (d < e.r + 1.1) damage(18, 'spire');
      } else if (e.kind === 'storm') {
        e.done = true;
        if (d < e.r + 1.4) { damage(10, 'storm'); G.speed *= 0.6; }
      } else if (e.kind === 'star') {
        e.done = true;
        if (d < e.r + 1.6) {
          G.hull = Math.min(100, G.hull + 22); G.score += 50;
          burst(e.x, e.y, e.z, 20, '#8affc1', 6, 0.7, 3);
          G.banner = 'HULL +22'; G.bannerT = 1.0; sfx.repair();
        }
      }
    }
  }
  // island body collision (fly into the rock under an island top)
  for (const isl of G.islands) {
    if (Math.abs(isl.z - G.z) < 3 && Math.abs(G.px - isl.x) < isl.w * 0.42 && G.py < isl.y + isl.h * 0.55 && G.py > isl.y - isl.h) {
      damage(14, 'spire'); G.py = isl.y + isl.h * 0.6; G.vy = Math.abs(G.vy) + 4;
    }
  }

  G.invuln = Math.max(0, G.invuln - dt);
  G.shake = Math.max(0, G.shake - dt * 1.4);
  G.flash = Math.max(0, G.flash - dt * 2.2);
  G.bannerT = Math.max(0, G.bannerT - dt);
  spawnAhead(); prune();
  updateParticles(dt);
  for (const c of G.clouds) c.x += c.drift * dt * (c.x > 0 ? 1 : -1) * 0.4;
}
function updateParticles(dt) {
  for (const p of G.particles) {
    p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy -= 3.5 * dt;
  }
  G.particles = G.particles.filter((p) => p.t < p.life);
}

// ---------- drawing ----------
function drawSky() {
  const ph = phase();
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, ph.sky[0]); g.addColorStop(0.42, ph.sky[1]);
  g.addColorStop(0.72, ph.sky[2]); g.addColorStop(1, ph.sky[3]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // sun / moon
  const sx = W * 0.7, sy = H * 0.3, sr = H * 0.045;
  const sg = ctx.createRadialGradient(sx, sy, sr * 0.2, sx, sy, sr * 4.2);
  sg.addColorStop(0, ph.sun); sg.addColorStop(0.25, ph.sun + 'cc'); sg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, sr * 4.2, 0, 6.29); ctx.fill();
  ctx.fillStyle = ph.sun; ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 6.29); ctx.fill();
  // stars at night
  if (ph.name === 'Night') {
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    const srng = mulberry32(7);
    for (let i = 0; i < 90; i++) {
      const x = srng() * W, y = srng() * H * 0.55, s = srng() * 1.8 + 0.4;
      ctx.globalAlpha = 0.35 + srng() * 0.65; ctx.fillRect(x, y, s, s);
    }
    ctx.globalAlpha = 1;
  }
  // distant island silhouettes (parallax band)
  ctx.fillStyle = ph.far;
  const frng = mulberry32(11);
  for (let i = 0; i < 7; i++) {
    const bx = ((frng() * W * 1.4 - G.z * (2 + i)) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * 0.2;
    const by = H * (0.52 + frng() * 0.1), bw = 90 + frng() * 150, bh = 16 + frng() * 22;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(bx - bw / 2, by); ctx.lineTo(bx + bw / 2, by); ctx.lineTo(bx, by + bh * 2.2); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.ellipse(bx, by, bw / 2, bh * 0.5, 0, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // sea of clouds at the bottom
  const cg = ctx.createLinearGradient(0, H * 0.78, 0, H);
  cg.addColorStop(0, 'rgba(255,255,255,0)'); cg.addColorStop(1, ph.cloud);
  ctx.fillStyle = cg; ctx.fillRect(0, H * 0.78, W, H * 0.22);
}
function drawCloud(c) {
  const p = project(c.x, c.y, c.z);
  if (p.dz < 4 || p.dz > VIEW) return;
  const w = c.s * p.s * 2.2, h = w * 0.34;
  if (p.x < -w || p.x > W + w || p.y < -h || p.y > H + h) return;
  const fogA = clamp(1 - p.dz / VIEW, 0, 1);
  ctx.globalAlpha = c.a * fogA * 0.85;
  ctx.fillStyle = phase().cloud;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, w * 0.5, h * 0.5, 0, 0, 6.29);
  ctx.ellipse(p.x - w * 0.28, p.y + h * 0.12, w * 0.3, h * 0.36, 0, 0, 6.29);
  ctx.ellipse(p.x + w * 0.3, p.y + h * 0.1, w * 0.32, h * 0.38, 0, 0, 6.29);
  ctx.fill();
  ctx.globalAlpha = 1;
}
function drawIsland(isl) {
  const p = project(isl.x, isl.y + isl.h * 0.5, isl.z);
  if (p.dz < 26 || p.dz > VIEW) return;
  const w = isl.w * p.s, h = isl.h * p.s;
  if (p.x < -w || p.x > W + w) return;
  const ph = phase();
  const fog = clamp(p.dz / VIEW, 0, 1);
  const r2 = mulberry32((isl.seed * 997) | 0);
  // rock underside (tapered cone)
  ctx.beginPath();
  ctx.moveTo(p.x - w * 0.5, p.y);
  ctx.lineTo(p.x + w * 0.5, p.y);
  ctx.lineTo(p.x + w * 0.14, p.y + h * 1.15);
  ctx.lineTo(p.x, p.y + h * 1.55);
  ctx.lineTo(p.x - w * 0.18, p.y + h * 1.1);
  ctx.closePath();
  ctx.fillStyle = ph.rock; ctx.fill();
  // rock shading facets
  ctx.globalAlpha = 0.25; ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + w * 0.5, p.y); ctx.lineTo(p.x, p.y + h * 1.55); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
  // grass top
  ctx.beginPath(); ctx.ellipse(p.x, p.y, w * 0.5, h * 0.34, 0, 0, 6.29);
  ctx.fillStyle = ph.grass; ctx.fill();
  ctx.beginPath(); ctx.ellipse(p.x - w * 0.08, p.y - h * 0.05, w * 0.38, h * 0.24, 0, 0, 6.29);
  ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fill();
  // tree
  if (isl.tree && p.s > 1.2) {
    const tx = p.x + (r2() - 0.5) * w * 0.5, ty = p.y - h * 0.16, ts = h * 0.5;
    ctx.fillStyle = '#5a4230'; ctx.fillRect(tx - ts * 0.05, ty - ts * 0.5, ts * 0.1, ts * 0.5);
    ctx.fillStyle = ph.grass;
    ctx.beginPath(); ctx.arc(tx, ty - ts * 0.72, ts * 0.34, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(tx - ts * 0.22, ty - ts * 0.52, ts * 0.24, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(tx + ts * 0.22, ty - ts * 0.52, ts * 0.24, 0, 0, 6.29); ctx.fill();
  }
  // waterfall off the edge
  if (isl.fall && p.s > 1.6) {
    const fx = p.x + w * 0.3;
    ctx.strokeStyle = 'rgba(190,230,255,.75)'; ctx.lineWidth = Math.max(1.5, w * 0.02);
    ctx.beginPath(); ctx.moveTo(fx, p.y + h * 0.05); ctx.lineTo(fx + w * 0.02, p.y + h * 1.5); ctx.stroke();
  }
  // fog wash
  if (fog > 0.25) { ctx.fillStyle = ph.fog + (fog * 0.55).toFixed(2) + ')'; ctx.fillRect(p.x - w * 0.55, p.y - h * 0.6, w * 1.1, h * 2.3); }
}
function drawRing(e) {
  const p = project(e.x, e.y, e.z);
  if (p.dz < 3 || p.dz > VIEW) return;
  const r = e.r * p.s;
  const pulse = 1 + Math.sin(G.t * 3 + e.spin) * 0.045;
  // glow
  const g = ctx.createRadialGradient(p.x, p.y, r * 0.5, p.x, p.y, r * 1.7);
  g.addColorStop(0, 'rgba(255,217,77,0)'); g.addColorStop(0.75, 'rgba(255,217,77,.35)'); g.addColorStop(1, 'rgba(255,217,77,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r * 1.7, 0, 6.29); ctx.fill();
  // torus
  ctx.lineWidth = Math.max(2, r * 0.16 * pulse);
  ctx.strokeStyle = '#e8a81c'; ctx.beginPath(); ctx.arc(p.x, p.y, r * pulse, 0, 6.29); ctx.stroke();
  ctx.lineWidth = Math.max(1, r * 0.07);
  ctx.strokeStyle = '#ffe98a'; ctx.beginPath(); ctx.arc(p.x, p.y, r * pulse, 0, 6.29); ctx.stroke();
  // orbiting sparkles
  ctx.fillStyle = '#fff3b0';
  for (let i = 0; i < 3; i++) {
    const a = G.t * 2.2 + e.spin + i * 2.09;
    ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, Math.max(1.2, r * 0.05), 0, 6.29); ctx.fill();
  }
  // center marker (aim assist)
  ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2, r * 0.09), 0, 6.29); ctx.stroke();
}
function drawSpire(e) {
  const p = project(e.x, e.y, e.z);
  if (p.dz < 3 || p.dz > VIEW) return;
  const w = e.r * 2 * p.s, h = e.r * 3.4 * p.s;
  const r2 = mulberry32((e.seed * 613) | 0);
  ctx.beginPath();
  ctx.moveTo(p.x - w * 0.5, p.y + h * 0.5);
  ctx.lineTo(p.x - w * (0.18 + r2() * 0.1), p.y - h * 0.32);
  ctx.lineTo(p.x, p.y - h * 0.55);
  ctx.lineTo(p.x + w * (0.2 + r2() * 0.1), p.y - h * 0.3);
  ctx.lineTo(p.x + w * 0.5, p.y + h * 0.5);
  ctx.closePath();
  ctx.fillStyle = phase().rock; ctx.fill();
  ctx.globalAlpha = 0.3; ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.moveTo(p.x, p.y - h * 0.55); ctx.lineTo(p.x + w * 0.5, p.y + h * 0.5); ctx.lineTo(p.x, p.y + h * 0.5); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
  // warning tint on the tip
  ctx.fillStyle = 'rgba(255,90,80,.85)';
  ctx.beginPath(); ctx.moveTo(p.x - w * 0.1, p.y - h * 0.4); ctx.lineTo(p.x, p.y - h * 0.55); ctx.lineTo(p.x + w * 0.1, p.y - h * 0.4); ctx.closePath(); ctx.fill();
}
function drawStorm(e) {
  const p = project(e.x, e.y, e.z);
  if (p.dz < 3 || p.dz > VIEW) return;
  const w = e.r * 2.4 * p.s, h = w * 0.5;
  ctx.fillStyle = 'rgba(38,40,58,.92)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, w * 0.5, h * 0.5, 0, 0, 6.29);
  ctx.ellipse(p.x - w * 0.26, p.y + h * 0.14, w * 0.3, h * 0.36, 0, 0, 6.29);
  ctx.ellipse(p.x + w * 0.28, p.y + h * 0.12, w * 0.32, h * 0.38, 0, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = 'rgba(90,95,130,.8)';
  ctx.beginPath(); ctx.ellipse(p.x - w * 0.1, p.y - h * 0.18, w * 0.3, h * 0.3, 0, 0, 6.29); ctx.fill();
  // lightning flicker
  if (Math.sin(G.t * 7 + e.seed) > 0.72) {
    ctx.strokeStyle = '#ffe98a'; ctx.lineWidth = Math.max(1.4, w * 0.02);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + h * 0.3); ctx.lineTo(p.x - w * 0.06, p.y + h * 0.62); ctx.lineTo(p.x + w * 0.03, p.y + h * 0.62); ctx.lineTo(p.x - w * 0.04, p.y + h * 0.95);
    ctx.stroke();
  }
  // rain
  ctx.strokeStyle = 'rgba(170,200,240,.5)'; ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    const rx = p.x - w * 0.4 + (i / 7) * w * 0.8 + Math.sin(G.t * 9 + i * 2.3) * 3;
    ctx.beginPath(); ctx.moveTo(rx, p.y + h * 0.42); ctx.lineTo(rx - 3, p.y + h * 0.42 + h * 0.3); ctx.stroke();
  }
}
function drawStar(e) {
  const p = project(e.x, e.y, e.z);
  if (p.dz < 3 || p.dz > VIEW) return;
  const r = e.r * p.s * (1 + Math.sin(G.t * 4 + e.spin) * 0.12);
  const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r * 2);
  g.addColorStop(0, 'rgba(138,255,193,.5)'); g.addColorStop(1, 'rgba(138,255,193,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r * 2, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#8affc1';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5 + G.t * 1.5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    const x = p.x + Math.cos(a) * rr, y = p.y + Math.sin(a) * rr;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#eafff2';
  ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.22, 0, 6.29); ctx.fill();
}
function drawParticles() {
  for (const p of G.particles) {
    const pr = project(p.x, p.y, p.z);
    if (pr.dz < 1) continue;
    const a = 1 - p.t / p.life;
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(pr.x, pr.y, Math.max(1, p.size * pr.s * 0.14), 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawPlane() {
  if (G.state === 'over') return;
  const cx = W / 2 + G.vx * 1.4, cy = H * 0.58 - G.vy * 1.1;
  const s = Math.min(W, H) / 520;
  const blink = G.invuln > 0 && Math.sin(G.t * 30) > 0;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(G.bank * 0.55);
  ctx.scale(s, s * (1 - Math.abs(G.pitch) * 0.12));
  if (blink) ctx.globalAlpha = 0.45;
  // tail fin
  ctx.fillStyle = '#c23b2e';
  ctx.beginPath(); ctx.moveTo(-6, -34); ctx.lineTo(0, -62); ctx.lineTo(7, -34); ctx.closePath(); ctx.fill();
  // tail wings
  ctx.fillStyle = '#e8e4da';
  ctx.beginPath(); ctx.moveTo(-34, -26); ctx.lineTo(34, -26); ctx.lineTo(26, -16); ctx.lineTo(-26, -16); ctx.closePath(); ctx.fill();
  // main wings (behind fuselage, banked)
  ctx.fillStyle = '#f4f1e8';
  ctx.beginPath();
  ctx.moveTo(-118, 6); ctx.lineTo(-16, -8); ctx.lineTo(16, -8); ctx.lineTo(118, 6);
  ctx.lineTo(104, 16); ctx.lineTo(14, 8); ctx.lineTo(-14, 8); ctx.lineTo(-104, 16);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c23b2e';
  ctx.fillRect(-118, 4, 26, 9); ctx.fillRect(92, 4, 26, 9);
  // fuselage (seen from behind-above)
  const fg = ctx.createLinearGradient(0, -40, 0, 30);
  fg.addColorStop(0, '#fdfbf6'); fg.addColorStop(1, '#cfc9ba');
  ctx.fillStyle = fg;
  ctx.beginPath(); ctx.ellipse(0, -4, 17, 42, 0, 0, 6.29); ctx.fill();
  // red stripe
  ctx.fillStyle = '#c23b2e'; ctx.fillRect(-17, 2, 34, 6);
  // canopy
  const cg = ctx.createLinearGradient(0, -34, 0, -6);
  cg.addColorStop(0, '#bfe6ff'); cg.addColorStop(1, '#3a7bd5');
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.ellipse(0, -20, 10.5, 17, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.65)';
  ctx.beginPath(); ctx.ellipse(-3.5, -26, 3.4, 7, -0.3, 0, 6.29); ctx.fill();
  // nose + prop blur
  ctx.fillStyle = '#8a8578';
  ctx.beginPath(); ctx.ellipse(0, 34, 7, 9, 0, 0, 6.29); ctx.fill();
  ctx.globalAlpha = (blink ? 0.2 : 0.4);
  ctx.fillStyle = '#e8e4da';
  ctx.beginPath(); ctx.ellipse(0, 40, 30, 5.5, Math.sin(G.t * 40) * 0.16, 0, 6.29); ctx.fill();
  ctx.globalAlpha = blink ? 0.45 : 1;
  // wingtip lights
  ctx.fillStyle = '#ff5040'; ctx.beginPath(); ctx.arc(-112, 9, 3.4, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#40ff80'; ctx.beginPath(); ctx.arc(112, 9, 3.4, 0, 6.29); ctx.fill();
  ctx.restore();
  // boost speed lines
  if (keys['shift'] && G.state === 'play') {
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * 6.283 + G.t * 0.7;
      const r1 = Math.min(W, H) * 0.34, r2 = r1 + 40 + Math.sin(G.t * 9 + i) * 14;
      ctx.beginPath();
      ctx.moveTo(W / 2 + Math.cos(a) * r1, H / 2 + Math.sin(a) * r1);
      ctx.lineTo(W / 2 + Math.cos(a) * r2, H / 2 + Math.sin(a) * r2);
      ctx.stroke();
    }
  }
}

// ---------- HUD ----------
function panel(x, y, w, h, r = 10) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = 'rgba(8,14,32,.55)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,200,255,.35)'; ctx.lineWidth = 1; ctx.stroke();
}
function text(str, x, y, size, color = '#fff', align = 'left', weight = '600') {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}
function drawHUD() {
  if (G.state === 'title') return;
  const kmh = Math.round(G.speed * 12);
  const alt = Math.round(G.py * 42);
  // top-left: score block
  panel(16, 14, 218, 86);
  text('SCORE', 30, 34, 12, '#9fc4ff');
  text(String(Math.floor(G.score)).padStart(6, '0'), 30, 58, 26, '#fff', 'left', '800');
  text(`RINGS ${G.rings}`, 30, 84, 13, '#ffd94d');
  if (G.combo > 1) text(`COMBO x${G.combo}`, 128, 84, 13, '#ffb27a');
  // top-center: compass tape
  const cw = 300, cx0 = W / 2 - cw / 2;
  panel(cx0, 14, cw, 44);
  ctx.save(); ctx.beginPath(); ctx.rect(cx0 + 4, 16, cw - 8, 40); ctx.clip();
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const base = Math.round(G.heading / 15) * 15;
  for (let k = -4; k <= 4; k++) {
    const hdg = ((base + k * 15) % 360 + 360) % 360;
    const x = W / 2 + (base + k * 15 - G.heading) * 2.4;
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, 46); ctx.lineTo(x, hdg % 45 === 0 ? 34 : 40); ctx.stroke();
    if (hdg % 45 === 0) text(dirs[hdg / 45], x, 27, 11, '#cfe4ff', 'center', '700');
  }
  ctx.restore();
  ctx.fillStyle = '#ffd94d';
  ctx.beginPath(); ctx.moveTo(W / 2 - 6, 52); ctx.lineTo(W / 2 + 6, 52); ctx.lineTo(W / 2, 60); ctx.closePath(); ctx.fill();
  text(`${String(Math.round(G.heading)).padStart(3, '0')}°`, W / 2, 70, 13, '#fff', 'center', '700');
  // top-right: level + distance
  panel(W - 234, 14, 218, 86);
  text(`LEVEL ${G.level} · ${phase().name.toUpperCase()}`, W - 30, 34, 13, '#9fc4ff', 'right', '700');
  text(`${(G.dist / 1000).toFixed(2)} km`, W - 30, 58, 24, '#fff', 'right', '800');
  text(G.wind !== 0 && G.level >= 3 ? (G.wind > 0 ? 'WIND →' : '← WIND') : 'WIND CALM', W - 30, 84, 12, '#ffb27a', 'right');
  // bottom-left: hull
  panel(16, H - 92, 250, 78);
  text('HULL', 30, H - 74, 12, '#9fc4ff');
  ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.beginPath(); ctx.roundRect(30, H - 62, 222, 14, 7); ctx.fill();
  const hw = 222 * clamp(G.hull / 100, 0, 1);
  ctx.fillStyle = G.hull > 50 ? '#4ade80' : G.hull > 25 ? '#facc15' : '#f87171';
  ctx.beginPath(); ctx.roundRect(30, H - 62, hw, 14, 7); ctx.fill();
  text(`${Math.ceil(G.hull)}%`, 30, H - 32, 13, '#fff');
  if (G.hull <= 25 && Math.sin(G.t * 6) > 0) text('⚠ HULL CRITICAL', 130, H - 32, 12, '#f87171', 'left', '700');
  // bottom-center: speed + altitude instruments
  panel(W / 2 - 190, H - 92, 380, 78);
  text('SPEED', W / 2 - 96, H - 74, 11, '#9fc4ff', 'center');
  text(`${kmh}`, W / 2 - 96, H - 46, 28, '#fff', 'center', '800');
  text('km/h', W / 2 - 96, H - 24, 11, '#9fc4ff', 'center');
  text('ALTITUDE', W / 2 + 96, H - 74, 11, '#9fc4ff', 'center');
  text(`${alt}`, W / 2 + 96, H - 46, 28, '#fff', 'center', '800');
  text('meters', W / 2 + 96, H - 24, 11, '#9fc4ff', 'center');
  // mini artificial horizon between them
  ctx.save();
  ctx.beginPath(); ctx.arc(W / 2, H - 53, 26, 0, 6.29); ctx.clip();
  ctx.translate(W / 2, H - 53); ctx.rotate(-G.bank * 0.5);
  ctx.fillStyle = '#3a7bd5'; ctx.fillRect(-30, -30 + G.pitch * 22, 60, 30);
  ctx.fillStyle = '#8a6a42'; ctx.fillRect(-30, 0 + G.pitch * 22, 60, 30);
  ctx.restore();
  ctx.strokeStyle = 'rgba(160,200,255,.5)'; ctx.beginPath(); ctx.arc(W / 2, H - 53, 26, 0, 6.29); ctx.stroke();
  ctx.strokeStyle = '#ffd94d'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W / 2 - 12, H - 53); ctx.lineTo(W / 2 - 3, H - 53); ctx.moveTo(W / 2 + 3, H - 53); ctx.lineTo(W / 2 + 12, H - 53); ctx.stroke();
  // next-ring direction arrow
  const next = G.entities.filter((e) => e.kind === 'ring' && !e.done && e.z > G.z).sort((a, b) => a.z - b.z)[0];
  if (next && G.state === 'play') {
    const p = project(next.x, next.y, next.z);
    const ax = clamp(p.x, 40, W - 40), ay = clamp(p.y, 90, H - 120);
    if (p.x < 0 || p.x > W || p.y < 80 || p.y > H - 110) {
      const ang = Math.atan2(p.y - ay, p.x - ax);
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang);
      ctx.fillStyle = '#ffd94d';
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -7); ctx.lineTo(-4, 0); ctx.lineTo(-8, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    text(`NEXT RING ${Math.max(0, Math.round((next.z - G.z) * 12))} m`, W / 2, 96, 12, '#ffd94d', 'center', '700');
  }
  // banner
  if (G.bannerT > 0 && G.state === 'play') {
    const a = clamp(G.bannerT, 0, 1);
    ctx.globalAlpha = a;
    text(G.banner, W / 2, H * 0.3, 30, '#ffd94d', 'center', '800');
    ctx.globalAlpha = 1;
  }
  if (G.paused) {
    ctx.fillStyle = 'rgba(4,8,20,.55)'; ctx.fillRect(0, 0, W, H);
    text('PAUSED', W / 2, H / 2 - 14, 40, '#fff', 'center', '800');
    text('Press P or Enter to resume', W / 2, H / 2 + 26, 16, '#cfe4ff', 'center');
  }
}
function drawTitle() {
  ctx.fillStyle = 'rgba(4,8,20,.28)'; ctx.fillRect(0, 0, W, H);
  const cy = H * 0.22;
  text('SKYWARD', W / 2, cy, 64, '#fff', 'center', '900');
  text('ARCHIPELAGO', W / 2, cy + 62, 64, '#ffd94d', 'center', '900');
  text('Thread the golden rings over the floating isles. Dodge the spires. Mind your hull.', W / 2, cy + 112, 17, '#e8f2ff', 'center');
  const bw = 340, bh = 150, bx = W / 2 - bw / 2, by = cy + 140;
  panel(bx, by, bw, bh, 14);
  text('HOW TO FLY', W / 2, by + 24, 14, '#9fc4ff', 'center', '800');
  text('← → ↑ ↓ or WASD — steer', W / 2, by + 52, 15, '#fff', 'center');
  text('Mouse / touch — steer toward pointer', W / 2, by + 76, 15, '#fff', 'center');
  text('Shift — boost · Space — brake', W / 2, by + 100, 15, '#fff', 'center');
  text('P — pause · M — mute', W / 2, by + 124, 15, '#fff', 'center');
  const pulse = 0.75 + Math.sin(G.t * 3.2) * 0.25;
  ctx.globalAlpha = pulse;
  text('PRESS ENTER OR TAP TO FLY', W / 2, by + bh + 44, 22, '#ffd94d', 'center', '800');
  ctx.globalAlpha = 1;
  if (G.best > 0) text(`BEST SCORE ${G.best}`, W / 2, by + bh + 78, 15, '#cfe4ff', 'center', '700');
}
function drawOver() {
  ctx.fillStyle = 'rgba(4,8,20,.5)'; ctx.fillRect(0, 0, W, H);
  text('FLIGHT ENDED', W / 2, H * 0.3, 48, '#ff8a7a', 'center', '900');
  const bw = 380, bh = 196, bx = W / 2 - bw / 2, by = H * 0.3 + 44;
  panel(bx, by, bw, bh, 14);
  const rows = [
    ['Final score', String(Math.floor(G.score))],
    ['Rings threaded', String(G.rings)],
    ['Best combo', 'x' + Math.max(1, G.bestCombo)],
    ['Distance', (G.dist / 1000).toFixed(2) + ' km'],
    ['Level reached', String(G.level)],
    ['Best score', String(G.best)],
  ];
  rows.forEach((r, i) => {
    text(r[0], bx + 26, by + 30 + i * 28, 15, '#cfe4ff');
    text(r[1], bx + bw - 26, by + 30 + i * 28, 15, '#fff', 'right', '700');
  });
  if (G.overT > 0.6) {
    const pulse = 0.75 + Math.sin(G.t * 3.2) * 0.25;
    ctx.globalAlpha = pulse;
    text('PRESS ENTER OR TAP TO FLY AGAIN', W / 2, by + bh + 42, 20, '#ffd94d', 'center', '800');
    ctx.globalAlpha = 1;
  }
}
function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (G.shake > 0) {
    ctx.translate((rng() - 0.5) * G.shake * 22, (rng() - 0.5) * G.shake * 22);
  }
  drawSky();
  const sortedClouds = [...G.clouds].sort((a, b) => b.z - a.z);
  const farClouds = sortedClouds.filter((c) => c.z - G.z > 220);
  const nearClouds = sortedClouds.filter((c) => c.z - G.z <= 220);
  for (const c of farClouds) drawCloud(c);
  const items = [
    ...G.islands.map((i) => ({ z: i.z, f: () => drawIsland(i) })),
    ...G.entities.filter((e) => !e.done).map((e) => ({
      z: e.z,
      f: () => e.kind === 'ring' ? drawRing(e) : e.kind === 'spire' ? drawSpire(e) : e.kind === 'storm' ? drawStorm(e) : drawStar(e),
    })),
  ].sort((a, b) => b.z - a.z);
  for (const it of items) it.f();
  drawParticles();
  drawPlane();
  for (const c of nearClouds) drawCloud(c);
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,255,240,${(G.flash * 0.7).toFixed(2)})`; ctx.fillRect(0, 0, W, H); }
  drawHUD();
  if (G.state === 'title') drawTitle();
  if (G.state === 'over') drawOver();
}

// ---------- screenshot staging ----------
function stageShot(kind) {
  rng = mulberry32(seed);
  if (kind === 'start') {
    G.state = 'title'; G.t = 2.4; G.z = 240; G.px = 4; G.py = 16; G.bank = 0.22;
    G.nextSpawnZ = 70; spawnAhead();
    // advance the world a little so islands fill the frame
    for (let i = 0; i < 40; i++) { G.z += 6; spawnAhead(); prune(); }
  } else if (kind === 'play') {
    startGame();
    G.score = 1240; G.rings = 9; G.combo = 3; G.bestCombo = 3; G.level = 2; G.hull = 76;
    G.dist = 8420; G.speed = 31; G.heading = 63;
    // fly forward to a rich mid-action moment
    for (let i = 0; i < 130; i++) { G.z += 3.4; G.dist += 41; spawnAhead(); prune(); }
    G.px = 3; G.py = 16; G.vx = 5; G.bank = -0.3; G.pitch = 0.08;
    // guarantee a hero ring dead ahead
    G.entities.push({ kind: 'ring', z: G.z + 58, x: 2, y: 16, r: RING_R, done: false, spin: 1.2 });
    G.entities.push({ kind: 'ring', z: G.z + 150, x: -9, y: 19, r: RING_R, done: false, spin: 3.4 });
    G.entities.push({ kind: 'spire', z: G.z + 120, x: 14, y: 12, r: 3, done: false, seed: 5 });
    G.banner = ''; G.bannerT = 0;
  } else if (kind === 'end') {
    startGame();
    G.score = 2680; G.rings = 17; G.combo = 0; G.bestCombo = 5; G.level = 3; G.hull = 0;
    G.dist = 15930; G.best = Math.max(G.best, 2680);
    for (let i = 0; i < 90; i++) { G.z += 3.4; spawnAhead(); prune(); }
    G.state = 'over'; G.overT = 2;
  }
  render();
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) { update(dt); render(); }
  requestAnimationFrame(frame);
}
if (SHOT) stageShot(SHOT);
else { G.state = 'title'; spawnAhead(); }
requestAnimationFrame(frame);
