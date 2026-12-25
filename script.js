'use strict';

/* ==========================================================================
   YULIPOP SNACK RUSH — Christmas Edition · Voice-Controlled Cyber Arcade
   Pure vanilla JavaScript (no frameworks, no external assets, single file).

   Code Map (easy to walk judges through):
     1. Config & LEVELS (JSON-style level definitions)
     2. State & Safe Local Storage
     3. Audio Synthesizer & Microphone Engine
     4. Level Builder (deterministic seeded RNG)
     5. Input, Physics & Scarf Simulation
     6. Procedural Cyberpunk Skyline Cache & Renderer
     7. World Entities (Runner, Platforms, Snacks, Drones, Holo-Tree)
     8. HUD, Equalizer & Event Handlers
   ========================================================================== */

// ===== 1. Config & LEVELS =====
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);
const PHYSICS = {
  GRAVITY: 1500,
  LIVES: 3,
  WALK_SPEED: 120,
  RUN_SPEED: 225,
  JUMP_SPEED: 245,
  LONG_SPEED: 315,
  JUMP_VEL: -565,
  LONG_JUMP_VEL: -685,
  COYOTE_TIME: 0.12,   // grace window to jump just after stepping off a ledge
  JUMP_BUFFER: 0.12,   // remember a jump press just before landing
  SHOUT_WINDOW: 0.20,  // let a voice shout upgrade a fresh normal jump
  FIZZ_DURATION: 5.0
};

// Level data (JSON-style inline so the project stays strictly 3 files)
const LEVELS = [
  {
    name: 'NEON ROOFTOPS',
    count: 9, gap: 78, width: 350, spikes: 0.15, drones: 0.00,
    skyTop: '#090b1a', skyMid: '#24134d', skyHorizon: '#8a237e', horizonGlow: '#ff6ec7'
  },
  {
    name: 'AURORA SKYWAY',
    count: 11, gap: 96, width: 315, spikes: 0.28, drones: 0.22,
    skyTop: '#070a1c', skyMid: '#1f1652', skyHorizon: '#6e289b', horizonGlow: '#b86bff'
  },
  {
    name: 'FIZZ DISTRICT',
    count: 13, gap: 112, width: 290, spikes: 0.36, drones: 0.32,
    skyTop: '#0b081b', skyMid: '#2d124a', skyHorizon: '#a82373', horizonGlow: '#ff6ec7'
  },
  {
    name: 'STARLIGHT SPIRES',
    count: 15, gap: 126, width: 265, spikes: 0.44, drones: 0.40,
    skyTop: '#070918', skyMid: '#192252', skyHorizon: '#562f8c', horizonGlow: '#40e8ff'
  },
  {
    name: 'SANTA SECTOR',
    count: 17, gap: 138, width: 245, spikes: 0.50, drones: 0.46,
    skyTop: '#0a081b', skyMid: '#2a124f', skyHorizon: '#b1286f', horizonGlow: '#ff8c2e'
  }
];

const REDUCED_MOTION = matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const IS_TOUCH = matchMedia && matchMedia('(pointer: coarse)').matches;

const HEART_SVG = '<svg class="heart-svg %CLS%" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<path d="M12 21s-7.3-4.6-9.5-9C.9 8.5 3 4.8 6.8 4.5c2-.2 3.7.9 5.2 2.7 1.5-1.8 3.2-2.9 5.2-2.7 3.8.3 5.9 4 4.3 7.5-2.2 4.4-9.5 9-9.5 9z"/></svg>';

// ===== 2. State & Safe Local Storage =====
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('yulipop_' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, val) {
    try { localStorage.setItem('yulipop_' + key, JSON.stringify(val)); } catch {}
  }
};

let prefs = {
  sens: Math.min(3, Math.max(0.5, +store.get('sens', 1.4) || 1.4)),
  sound: store.get('sound', true) !== false,
  mode: store.get('mode', 'voice') === 'keys' ? 'keys' : 'voice',
  gfx: store.get('gfx', 'high') === 'perf' ? 'perf' : 'high'
};
let bestScore = Math.max(0, +store.get('best', 0) || 0);

let state = 'menu', prevScreen = 'menu';
let level = 0, score = 0, snacks = 0, lives = PHYSICS.LIVES, combo = 0, maxCombo = 0;
let levelStartScore = 0, levelStartSnacks = 0;

let player, platforms = [], items = [], particles = [], speedLines = [], popups = [];
let camera = 0, camTargetX = 0, time = 0, last = 0, shake = 0, hitstop = 0;
let sectorBanner = 0, touchHintTimer = 0, lastScoreShown = -1, resetConfirm = false;
let view = { w: 800, h: 540, scale: 1 };

// Menu attract-mode runner state (so the landing screen feels alive!)
let attract = { x: 0, y: 392, vy: 0, ground: true, scarf: [], platforms: [], items: [], cam: 0 };

// Offscreen cached parallax layers (fast on phones!)
const cache = { far: null, mid: null, w: 1200, levelIdx: -1 };
const clouds = Array.from({ length: 8 }, (_, i) => ({
  x: i * 190, y: 78 + (i * 53) % 165, w: 96 + (i * 29) % 78, speed: 6 + (i % 4) * 3.2
}));
const islands = Array.from({ length: 4 }, (_, i) => ({
  x: i * 330 + 110, y: 165 + (i * 47) % 90, w: 68 + (i % 3) * 20, phase: i * 1.9
}));

// Audio / Microphone state
let audio = null, analyser = null, samples = null, micStream = null;
let noiseFloor = 0.01, voice = 0, voicePeak = 0;
let calInterval = null, calTimeout = null, calStart = 0;
let toastTimer = null;

// Inputs
const keys = {};
const touches = new Map();
let rightTouchDownAt = 0;

// ===== 3. Audio Synthesizer & Microphone Engine =====
function ensureAudio() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audio = new AC();
  }
  if (audio.state === 'suspended') audio.resume().catch(() => {});
  return audio;
}

async function setupMicrophone() {
  if (analyser) return true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }
    });
    const ac = ensureAudio();
    if (!ac) return false;
    analyser = ac.createAnalyser(); // strictly local, never connected to speakers
    analyser.fftSize = 1024;
    samples = new Float32Array(analyser.fftSize);
    ac.createMediaStreamSource(micStream).connect(analyser);
    updateMenuMicBadge();
    return true;
  } catch {
    updateMenuMicBadge();
    return false;
  }
}

function readRMS() {
  if (!analyser || !samples) return 0;
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

function calculateVolume(dt) {
  if (!analyser || prefs.mode !== 'voice') {
    voice += (0 - voice) * Math.min(1, dt * 8);
    voicePeak = Math.max(0, voicePeak - dt * 0.8);
    return;
  }
  const raw = readRMS();
  const target = Math.min(1, Math.max(0, raw - noiseFloor * 1.55) * prefs.sens * 5.2);
  // Fast attack so shouts jump immediately, smooth release for steady movement
  voice += (target - voice) * (target > voice ? Math.min(1, dt * 26) : Math.min(1, dt * 9));
  voicePeak = Math.max(voice, voicePeak - dt * 0.55);
}

function clearCalibrationTimers() {
  if (calInterval) { clearInterval(calInterval); calInterval = null; }
  if (calTimeout) { clearTimeout(calTimeout); calTimeout = null; }
}

function calibrate(startAfter = true) {
  clearCalibrationTimers();
  const readings = [];
  calStart = performance.now();
  const arc = $('calArc');
  const dur = 1200;

  calInterval = setInterval(() => {
    readings.push(readRMS());
    const p = Math.min(1, (performance.now() - calStart) / dur);
    if (arc) arc.style.strokeDashoffset = (301.6 * (1 - p)).toFixed(1);
  }, 50);

  calTimeout = setTimeout(() => {
    clearCalibrationTimers();
    let noisyRoom = false;
    if (readings.length) {
      // Trim top spikes so a stray cough doesn't skew noise floor, and cap max floor
      readings.sort((a, b) => a - b);
      const cut = Math.max(1, Math.floor(readings.length * 0.8));
      let sum = 0;
      for (let i = 0; i < cut; i++) sum += readings[i];
      const rawFloor = sum / cut;
      noisyRoom = rawFloor > 0.06;
      noiseFloor = Math.min(0.06, Math.max(0.002, rawFloor));
    }
    showToast(noisyRoom ? 'NOISY ROOM — LOWER SENS IF NEEDED' : 'MIC CALIBRATED');
    if (startAfter && state === 'calibrate') beginNewRun();
    else if (state === 'calibrate') showScreen(prevScreen === 'pause' ? 'pause' : 'settings');
  }, dur);
}

function playTone(freq, endFreq, dur, type = 'triangle', gain = 0.08, delay = 0) {
  if (!prefs.sound) return;
  try {
    const ac = ensureAudio();
    if (!ac) return;
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const vol = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq && endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
    vol.gain.setValueAtTime(0.0001, t0);
    vol.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    vol.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(vol).connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch {}
}

function playSfx(kind, extra = 0) {
  if (!prefs.sound) return;
  if (kind === 'jump') playTone(290, 560, 0.14, 'triangle', 0.075);
  else if (kind === 'longJump') {
    playTone(340, 820, 0.22, 'sawtooth', 0.055);
    playTone(520, 1040, 0.18, 'sine', 0.05, 0.03);
  } else if (kind === 'snack') {
    const pitch = 680 + Math.min(8, extra) * 58;
    playTone(pitch, pitch * 1.32, 0.11, 'sine', 0.07);
  } else if (kind === 'gift') {
    [784, 988, 1175].forEach((f, i) => playTone(f, f * 1.05, 0.16, 'triangle', 0.065, i * 0.055));
  } else if (kind === 'can') {
    [523, 659, 784, 1047, 1319].forEach((f, i) => playTone(f, f * 1.03, 0.22, 'triangle', 0.075, i * 0.05));
  } else if (kind === 'hit') {
    playTone(210, 68, 0.28, 'sawtooth', 0.09);
  } else if (kind === 'win') {
    // Festive bell chord arpeggio
    [523, 659, 784, 1047].forEach((f, i) => {
      playTone(f, f, 0.34, 'triangle', 0.08, i * 0.11);
      playTone(f * 2, f * 2, 0.24, 'sine', 0.03, i * 0.11);
    });
  } else if (kind === 'over') {
    [330, 262, 196, 138].forEach((f, i) => playTone(f, f * 0.94, 0.24, 'sawtooth', 0.06, i * 0.1));
  }
}

// ===== 4. Level Builder (deterministic seeded RNG) =====
function makeRng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function buildLevel(idx) {
  const cfg = LEVELS[idx];
  const rand = makeRng(137 + idx * 997);
  const builtPlatforms = [];
  const builtItems = [];
  let x = 0, y = 416;

  for (let i = 0; i < cfg.count; i++) {
    const isStart = i === 0;
    const isEnd = i === cfg.count - 1;
    const safe = isStart || isEnd;
    const w = safe ? (isEnd ? 460 : 410) : Math.round(cfg.width + rand() * 75);
    const theme = safe || (i % 3 === 1) ? 'cyan' : 'orange';
    const plat = { x, y, w, theme, spike: null, drone: false, dronePhase: rand() * Math.PI * 2, hasGrass: !safe && rand() > 0.25 };

    if (!safe && rand() < cfg.spikes) {
      // Keep spike safely clear of landing edge & takeoff edge
      plat.spike = Math.round(x + w * (0.44 + rand() * 0.2));
    } else if (!safe && rand() < cfg.drones) {
      plat.drone = true;
    }

    builtPlatforms.push(plat);

    // Inviting snack arcs leading across every gap
    if (!isEnd) {
      const hasCan = (i % 4 === 2);
      const hasGift = !safe && idx >= 1 && i % 5 === 3;
      const startX = x + w - 72;
      const span = cfg.gap + 92;

      for (let k = 0; k < 3; k++) {
        const ix = startX + (k / 2) * span;
        const arcBoost = k === 1 ? (hasGift ? 68 : 44) : 10;
        const iy = y - 62 - arcBoost;
        let type = k === 1 ? 'candy' : 'cookie';
        if (hasCan && k === 1) type = 'can';
        else if (hasGift && k === 1) type = 'gift';
        builtItems.push({ x: ix, y: iy, baseY: iy, type, phase: rand() * Math.PI * 2 });
      }
      // Bonus grounded cookies on wide safe platforms to reward running immediately!
      if (isStart) {
        builtItems.push({ x: 205, y: y - 42, baseY: y - 42, type: 'cookie', phase: 0.4 });
        builtItems.push({ x: 265, y: y - 42, baseY: y - 42, type: 'cookie', phase: 1.2 });
        builtItems.push({ x: 325, y: y - 42, baseY: y - 42, type: 'candy', phase: 2.0 });
      }
    }

    x += w + cfg.gap;
    // Cap height delta so every single jump is 100% fair and achievable
    const delta = Math.round((rand() - 0.5) * 116);
    y = Math.max(336, Math.min(436, y + Math.max(-64, Math.min(64, delta))));
  }

  return { platforms: builtPlatforms, items: builtItems };
}

function createScarf(x, y) {
  return Array.from({ length: 9 }, (_, i) => ({ x: x - i * 6, y: y - 34 }));
}

function initLevel() {
  const built = buildLevel(level);
  platforms = built.platforms;
  items = built.items;
  particles = [];
  speedLines = [];
  popups = [];
  levelStartScore = score;
  levelStartSnacks = snacks;

  const startPlat = platforms[0];
  player = {
    x: 92, y: startPlat.y, vx: 0, vy: 0,
    ground: true, air: 0, coyote: PHYSICS.COYOTE_TIME, jumpBuf: 0,
    long: false, power: 0, invuln: 0, runPhase: 0, squash: 0,
    voiceJumpCooldown: 0, lastJumpWasVoice: false,
    safe: startPlat, scarf: createScarf(92, startPlat.y)
  };
  camera = 0;
  camTargetX = 0;
  combo = 0;
  shake = 0;
  hitstop = 0;
  voice = 0;
  sectorBanner = 2.6;
  lastScoreShown = -1;
  touchHintTimer = IS_TOUCH ? 5.5 : 0;

  buildSkylineCache(level);
  updateHUD();
  showScreen('play');
}

function beginNewRun() {
  level = 0; score = 0; snacks = 0; lives = PHYSICS.LIVES; maxCombo = 0;
  initLevel();
}

function retryCurrentLevel() {
  score = levelStartScore;
  snacks = levelStartSnacks;
  lives = PHYSICS.LIVES;
  initLevel();
}

// ===== 5. Input, Physics & Scarf Simulation =====
function handleInput() {
  let speed = 0, jump = 0, voiceJump = false;

  // Voice tiers (when Voice mode is active & mic is live)
  if (prefs.mode === 'voice' && analyser) {
    if (voice >= 0.75) { speed = PHYSICS.LONG_SPEED; jump = 2; voiceJump = true; }
    else if (voice >= 0.50) { speed = PHYSICS.JUMP_SPEED; jump = 1; voiceJump = true; }
    else if (voice >= 0.25) { speed = PHYSICS.RUN_SPEED; }
    else if (voice >= 0.08) { speed = PHYSICS.WALK_SPEED; }
  }

  // Keyboard & Touch overrides (work alongside voice seamlessly!)
  const sides = [...touches.values()];
  const touchLeft = sides.includes('left');
  const touchRight = sides.includes('right');
  const holdLongTouch = touchRight && (performance.now() - rightTouchDownAt > 200);
  let manualJump = false;

  if (keys.ArrowRight || keys.KeyD || touchLeft) speed = Math.max(speed, PHYSICS.RUN_SPEED);
  if (keys.Space || keys.KeyW || touchRight) {
    speed = Math.max(speed, PHYSICS.JUMP_SPEED);
    jump = Math.max(jump, 1);
    manualJump = true;
  }
  if (keys.ArrowUp || keys.ShiftLeft || keys.ShiftRight || holdLongTouch) {
    speed = Math.max(speed, PHYSICS.LONG_SPEED);
    jump = 2;
    manualJump = true;
  }

  return { speed, jump, fromVoiceJump: voiceJump && !manualJump };
}

function updateScarf(entity, dt, vx, vy) {
  const scarf = entity.scarf;
  if (!scarf || !scarf.length) return;
  const anchorX = entity.x - 4;
  const anchorY = entity.y - 36 + (entity.ground ? Math.sin(time * 12) * 1.2 : 0);
  scarf[0].x = anchorX;
  scarf[0].y = anchorY;

  const wind = 140 + vx * 0.65;
  for (let i = 1; i < scarf.length; i++) {
    const prev = scarf[i - 1], cur = scarf[i];
    const wave = Math.sin(time * (10 + vx * 0.025) - i * 0.85) * (18 + i * 4.5 + voice * 16);
    cur.x -= wind * dt * 0.42;
    cur.y += (wave - vy * 0.08) * dt * 1.8;

    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    const dist = Math.hypot(dx, dy) || 1;
    const segLen = 5.8;
    cur.x = prev.x + (dx / dist) * segLen;
    cur.y = prev.y + (dy / dist) * segLen;
  }
}

function updatePlayer(dt) {
  const { speed, jump, fromVoiceJump } = handleInput();
  const p = player;

  // Tick voice landing cooldown so holding one shout doesn't endlessly bunny-hop
  if (p.voiceJumpCooldown > 0) p.voiceJumpCooldown = Math.max(0, p.voiceJumpCooldown - dt);

  // Coyote time & jump buffer make jumps feel crisp and forgiving
  if (p.ground) p.coyote = PHYSICS.COYOTE_TIME;
  else p.coyote = Math.max(0, p.coyote - dt);

  const allowJump = jump > 0 && (!fromVoiceJump || p.voiceJumpCooldown <= 0);
  if (allowJump) p.jumpBuf = PHYSICS.JUMP_BUFFER;
  else p.jumpBuf = Math.max(0, p.jumpBuf - dt);

  // Horizontal acceleration feels punchier than raw snapping
  const targetVx = speed * (p.power > 0 ? 1.08 : 1);
  if (p.ground) {
    p.vx += (targetVx - p.vx) * Math.min(1, dt * 14);
  } else {
    // Smooth air steering so mid-air corrections feel pro
    const airTarget = Math.max(targetVx, p.vx * 0.94);
    p.vx += (airTarget - p.vx) * Math.min(1, dt * 5);
  }

  // Trigger jump (from ground OR within coyote window)
  if (p.jumpBuf > 0 && p.coyote > 0) {
    p.long = jump === 2;
    p.vy = p.long ? PHYSICS.LONG_JUMP_VEL : PHYSICS.JUMP_VEL;
    p.vx = Math.max(p.vx, p.long ? PHYSICS.LONG_SPEED : PHYSICS.JUMP_SPEED);
    p.ground = false;
    p.air = 0;
    p.coyote = 0;
    p.jumpBuf = 0;
    p.lastJumpWasVoice = fromVoiceJump;
    p.squash = -0.22; // stretch vertically on takeoff
    burst(p.x, p.y - 4, p.long ? 12 : 7, p.long ? '#ff6ec7' : '#ff8c2e');
    playSfx(p.long ? 'longJump' : 'jump');
  } else if (!p.ground) {
    p.air += dt;
    // Let a rising voice shout upgrade an early normal jump into a long jump
    if (jump === 2 && !p.long && p.air < PHYSICS.SHOUT_WINDOW) {
      p.long = true;
      p.vy -= 125;
      p.vx = Math.max(p.vx, PHYSICS.LONG_SPEED);
      burst(p.x - 6, p.y - 18, 10, '#ff6ec7');
      playSfx('longJump');
    }
  }

  const prevY = p.y;
  const wasGround = p.ground;

  p.vy += PHYSICS.GRAVITY * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.ground = false;

  // One-way top landing check with forgiving sweep tolerance for low-FPS phones
  for (const f of platforms) {
    if (p.vy >= 0 && prevY <= f.y + 10 && p.y >= f.y && p.x + 15 > f.x && p.x - 15 < f.x + f.w) {
      if (!wasGround) {
        if (p.vy > 220) {
          p.squash = 0.24; // squash softly on landing
          burst(p.x, f.y - 2, 6, f.theme === 'cyan' ? '#40e8ff' : '#ff8c2e');
        }
        if (p.lastJumpWasVoice) {
          p.voiceJumpCooldown = 0.16;
          p.lastJumpWasVoice = false;
        }
      }
      p.y = f.y;
      p.vy = 0;
      p.ground = true;
      p.safe = f;
      break;
    }
  }

  // Prevent walking off left edge of level
  if (p.x < 28) { p.x = 28; p.vx = Math.max(0, p.vx); }

  // Animation counters & visual polish
  p.runPhase += dt * Math.max(0, p.vx) * 0.068;
  p.squash += (0 - p.squash) * Math.min(1, dt * 14);
  if (p.power > 0) p.power = Math.max(0, p.power - dt);
  if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);

  // Subtle footstep ember dust & magenta speed trails!
  const highQuality = prefs.gfx === 'high' && !REDUCED_MOTION;
  if (p.ground && p.vx > 180 && Math.random() < (highQuality ? 0.35 : 0.14)) {
    particles.push({
      x: p.x - 10, y: p.y - 2,
      vx: -40 - Math.random() * 50, vy: -15 - Math.random() * 40,
      life: 0.32, maxLife: 0.32, r: 2.6, color: p.power > 0 ? '#40e8ff' : '#ff8c2e'
    });
  }
  if ((p.vx >= PHYSICS.JUMP_SPEED || p.long || p.power > 0) && Math.random() < (highQuality ? 0.72 : 0.28)) {
    speedLines.push({
      x: p.x - 10 + (Math.random() - 0.5) * 16,
      y: p.y - 12 - Math.random() * 42,
      len: 28 + Math.random() * 42,
      life: 0.22,
      color: p.power > 0 ? '#40e8ff' : (Math.random() > 0.35 ? '#ff6ec7' : '#ff8c2e')
    });
  }

  updateScarf(p, dt, p.vx, p.vy);
}

const droneX = f => f.x + f.w * 0.52 + Math.sin(time * 1.65 + f.dronePhase) * Math.max(24, f.w * 0.24);

function loseLife() {
  lives--;
  combo = 0;
  shake = REDUCED_MOTION ? 0 : 12;
  hitstop = 0.08;
  burst(player.x, player.y - 28, 22, '#ff4e7a');
  playSfx('hit');

  if (lives <= 0) return triggerGameOver();

  const f = player.safe || platforms[0];
  player.x = f.x + 42;
  player.y = f.y;
  player.vx = 0;
  player.vy = 0;
  player.ground = true;
  player.invuln = 2.0;
  player.power = Math.max(player.power, 1.4);
  player.scarf = createScarf(player.x, player.y);
  voice = 0;
  addPopup(player.x, player.y - 68, 'SHIELDED', '#40e8ff');
}

function checkCollisions() {
  if (player.y > 650) return loseLife();

  // Slightly forgiving hurtboxes (classic indie-platformer fairness!)
  if (player.power <= 0 && player.invuln <= 0) {
    for (const f of platforms) {
      if (f.spike !== null) {
        if (Math.abs(player.x - f.spike) < 20 && player.y > f.y - 20 && player.y <= f.y + 4) {
          return loseLife();
        }
      }
      if (f.drone) {
        const dx = droneX(f);
        if (Math.abs(player.x - dx) < 23 && player.y > f.y - 28 && player.y <= f.y + 6) {
          return loseLife();
        }
      }
    }
  }

  const endPlat = platforms[platforms.length - 1];
  if (player.ground && player.x > endPlat.x + 250) {
    triggerLevelComplete();
  }
}

function collectItems(dt) {
  const magnetRange = player.power > 0 ? 185 : 0;
  items = items.filter(item => {
    const hoverY = item.baseY + Math.sin(time * 4.2 + item.phase) * 5;
    if (magnetRange > 0) {
      const dx = player.x - item.x;
      const dy = (player.y - 28) - item.y;
      const d = Math.hypot(dx, dy);
      if (d < magnetRange) {
        item.x += dx * Math.min(1, dt * 11);
        item.baseY += dy * Math.min(1, dt * 11);
      }
    }
    const dist = Math.hypot(player.x - item.x, (player.y - 28) - hoverY);
    if (dist > 38) {
      item.y = hoverY;
      return true;
    }

    snacks++;
    combo++;
    if (combo > maxCombo) maxCombo = combo;
    const mult = Math.min(5, 1 + Math.floor(combo / 5));

    if (item.type === 'can') {
      player.power = PHYSICS.FIZZ_DURATION;
      const pts = 40 * mult;
      score += pts;
      shake = REDUCED_MOTION ? 0 : 6;
      burst(item.x, hoverY, 22, '#40e8ff');
      burst(item.x, hoverY, 12, '#ff6ec7');
      addPopup(item.x, hoverY - 12, 'FIZZ POWER!', '#40e8ff');
      playSfx('can');
    } else if (item.type === 'gift') {
      const pts = 50 * mult;
      score += pts;
      burst(item.x, hoverY, 16, '#ffb347');
      addPopup(item.x, hoverY - 8, `+${pts}`, '#ffb347');
      playSfx('gift');
    } else {
      const base = item.type === 'candy' ? 15 : 10;
      const pts = base * mult;
      score += pts;
      burst(item.x, hoverY, 9, item.type === 'candy' ? '#ff6ec7' : '#ffb347');
      addPopup(item.x, hoverY - 6, mult > 1 ? `+${pts} ×${mult}` : `+${pts}`, item.type === 'candy' ? '#ff6ec7' : '#ffe27a');
      playSfx('snack', combo);
    }
    return false;
  });
}

function burst(x, y, n, forcedColor = null) {
  const palette = ['#40e8ff', '#ff6ec7', '#9b5cff', '#ff8c2e', '#ffe27a'];
  const count = prefs.gfx === 'perf' ? Math.max(3, Math.floor(n * 0.5)) : n;
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const spd = 70 + Math.random() * 240;
    const life = 0.45 + Math.random() * 0.45;
    particles.push({
      x, y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - 90,
      life, maxLife: life,
      r: 2 + Math.random() * 3,
      color: forcedColor || palette[i % palette.length]
    });
  }
}

function addPopup(x, y, text, color) {
  popups.push({ x, y, text, color, life: 0.95, maxLife: 0.95 });
}

function saveBest(val) {
  if (val > bestScore) {
    bestScore = val;
    store.set('best', bestScore);
    return true;
  }
  return false;
}

function triggerGameOver() {
  const isNew = saveBest(score);
  $('overScore').textContent = score.toLocaleString();
  $('overSnacks').textContent = snacks;
  $('overLevel').textContent = `${level + 1}/${LEVELS.length}`;
  $('overBest').textContent = bestScore.toLocaleString();
  $('overNewBest').classList.toggle('hidden', !isNew);
  $('menuBest').textContent = bestScore.toLocaleString();
  showScreen('over');
  playSfx('over');
}

function triggerLevelComplete() {
  const bonus = 500 + lives * 120;
  score += bonus;
  const isNew = saveBest(score);
  const final = level === LEVELS.length - 1;

  $('winPill').textContent = final ? 'CAMPAIGN COMPLETE' : `SECTOR ${level + 1} CLEARED`;
  $('winTitle').textContent = final ? 'CHRISTMAS DELIVERED!' : `LEVEL ${level + 1} COMPLETE`;
  $('winText').textContent = final
    ? 'Every neon rooftop received its Yulipop holiday snack drop.'
    : `Next stop: ${LEVELS[level + 1].name}.`;
  $('winScore').textContent = score.toLocaleString();
  $('winSnacks').textContent = snacks;
  $('winBonus').textContent = `+${bonus}`;
  $('winBest').textContent = bestScore.toLocaleString();
  $('winNewBest').classList.toggle('hidden', !isNew);
  $('winNextBtn').classList.toggle('hidden', final);
  $('winPlayAgainBtn').classList.toggle('hidden', !final);
  $('menuBest').textContent = bestScore.toLocaleString();

  burst(player.x, player.y - 70, 55);
  burst(player.x + 30, player.y - 110, 40, '#ffe27a');
  showScreen('win');
  playSfx('win');
}

// ===== Menu Attract Mode (Live Animated Cyber-Runner Behind the Glass UI!) =====
function initAttract() {
  attract.platforms = [];
  let x = -100;
  for (let i = 0; i < 8; i++) {
    attract.platforms.push({ x, y: i % 2 === 0 ? 482 : 454, w: 220, theme: i % 2 === 0 ? 'orange' : 'cyan' });
    x += 300;
  }
  attract.x = 120;
  attract.y = 482;
  attract.vy = 0;
  attract.ground = true;
  attract.cam = 0;
  attract.scarf = createScarf(120, 482);
}

function updateAttract(dt) {
  attract.x += 235 * dt;
  attract.cam = attract.x - view.w * 0.25;

  // Recycle platforms smoothly forever
  const first = attract.platforms[0];
  if (first.x + first.w < attract.cam - 160) {
    attract.platforms.shift();
    const lastP = attract.platforms[attract.platforms.length - 1];
    attract.platforms.push({
      x: lastP.x + lastP.w + 96,
      y: lastP.y === 482 ? 454 : 482,
      w: 215,
      theme: lastP.theme === 'orange' ? 'cyan' : 'orange'
    });
  }

  // Trigger smart auto-jump right before each platform edge
  const cur = attract.platforms.find(f => attract.x >= f.x && attract.x <= f.x + f.w);
  if (attract.ground && cur && cur.x + cur.w - attract.x < 46) {
    attract.vy = -515;
    attract.ground = false;
  }

  const prevY = attract.y;
  attract.vy += PHYSICS.GRAVITY * dt;
  attract.y += attract.vy * dt;
  attract.ground = false;

  for (const f of attract.platforms) {
    if (attract.vy >= 0 && prevY <= f.y + 12 && attract.y >= f.y && attract.x + 14 > f.x && attract.x - 14 < f.x + f.w) {
      attract.y = f.y;
      attract.vy = 0;
      attract.ground = true;
      break;
    }
  }
  if (attract.y > 580) { attract.y = 420; attract.vy = 0; }

  updateScarf(attract, dt, 250, attract.vy);
  if (prefs.gfx === 'high' && Math.random() < 0.45) {
    speedLines.push({
      x: attract.x - 16,
      y: attract.y - 14 - Math.random() * 38,
      len: 30 + Math.random() * 44,
      life: 0.24,
      color: Math.random() > 0.35 ? '#ff6ec7' : '#40e8ff'
    });
  }
}

// ===== 6. Procedural Cyberpunk Skyline Cache & Renderer =====
function roundBox(x, y, w, h, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  ctx.fill();
}

function circle(x, y, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function makeOffscreen(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Pre-render the detailed pixel-art cyberpunk city strips once per level for blazing 60fps!
function buildSkylineCache(lvlIdx) {
  if (cache.levelIdx === lvlIdx && cache.far && cache.mid) return;
  cache.levelIdx = lvlIdx;
  const W = cache.w;
  const H = 380;
  const rand = makeRng(420 + lvlIdx * 71);

  // Far silhouette layer (megatowers, lattice cranes, skybridges)
  const far = makeOffscreen(W, H);
  const fc = far.getContext('2d');
  let fx = 0;
  while (fx < W) {
    const bw = 46 + Math.floor(rand() * 58);
    const bh = 110 + Math.floor(rand() * 195);
    const by = H - bh;

    fc.fillStyle = rand() > 0.5 ? '#16113b' : '#1d144a';
    fc.fillRect(fx, by, bw, bh);
    // Subtle pink/cyan rim on rooftop
    fc.fillStyle = rand() > 0.5 ? 'rgba(255,110,199,0.22)' : 'rgba(64,232,255,0.2)';
    fc.fillRect(fx, by, bw, 2);

    // Occasional lattice crane / radio spire (matching Reference Image 1 left panel!)
    if (rand() < 0.22) {
      const tx = fx + Math.floor(bw * 0.45);
      const th = 70 + Math.floor(rand() * 55);
      fc.strokeStyle = 'rgba(130, 145, 220, 0.28)';
      fc.lineWidth = 2;
      fc.beginPath();
      fc.moveTo(tx - 10, by); fc.lineTo(tx - 6, by - th);
      fc.moveTo(tx + 10, by); fc.lineTo(tx + 6, by - th);
      for (let ry = by; ry > by - th; ry -= 16) {
        fc.moveTo(tx - 8, ry); fc.lineTo(tx + 8, ry - 12);
        fc.moveTo(tx + 8, ry); fc.lineTo(tx - 8, ry - 12);
      }
      fc.stroke();
      fc.fillStyle = '#ff6ec7';
      fc.fillRect(tx - 2, by - th - 4, 4, 4);
    }

    // Soft distant window flecks
    fc.fillStyle = rand() > 0.45 ? 'rgba(64,232,255,0.28)' : 'rgba(255,110,199,0.26)';
    for (let wy = by + 16; wy < H - 30; wy += 18) {
      if (rand() < 0.55) continue;
      for (let wx = fx + 8; wx < fx + bw - 10; wx += 12) {
        if (rand() > 0.5) fc.fillRect(wx, wy, 4, 6);
      }
    }
    fx += bw + Math.floor(rand() * 14);
  }
  cache.far = far;

  // Midground cyberpunk skyscrapers (glowing neon signs, window grids, rooftops, holo-trees)
  const mid = makeOffscreen(W, H);
  const mc = mid.getContext('2d');
  const neonColors = ['#40e8ff', '#ff6ec7', '#9b5cff', '#ff8c2e'];
  let mx = 0;
  while (mx < W) {
    const bw = 58 + Math.floor(rand() * 70);
    const bh = 95 + Math.floor(rand() * 165);
    const by = H - bh;
    const accent = neonColors[Math.floor(rand() * neonColors.length)];

    // Building shell with vertical neon edge strip
    const grad = mc.createLinearGradient(mx, by, mx, H);
    grad.addColorStop(0, '#141136');
    grad.addColorStop(1, '#0b0a22');
    mc.fillStyle = grad;
    mc.fillRect(mx, by, bw, bh);

    // Side shadow & crisp glowing rim
    mc.fillStyle = 'rgba(0,0,0,0.32)';
    mc.fillRect(mx + bw - 12, by, 12, bh);
    mc.fillStyle = accent;
    mc.globalAlpha = 0.65;
    mc.fillRect(mx, by, bw, 3);
    mc.fillRect(mx, by, 2, Math.min(bh, 80 + rand() * 80));
    mc.globalAlpha = 1;

    // Rooftop details: water tower, antenna, OR tiny cyber Christmas tree silhouette!
    const roofRoll = rand();
    if (roofRoll < 0.25) {
      // Water tower
      const wx = mx + 14;
      mc.fillStyle = '#0e0c2a';
      mc.fillRect(wx + 4, by - 14, 3, 14);
      mc.fillRect(wx + 23, by - 14, 3, 14);
      mc.fillRect(wx, by - 32, 30, 18);
      mc.beginPath();
      mc.moveTo(wx - 2, by - 32); mc.lineTo(wx + 15, by - 44); mc.lineTo(wx + 32, by - 32);
      mc.fill();
      mc.fillStyle = '#40e8ff';
      mc.fillRect(wx + 3, by - 26, 24, 2);
    } else if (roofRoll < 0.5) {
      // Rooftop Christmas holo-pine!
      const tx = mx + bw / 2;
      mc.fillStyle = 'rgba(64,232,255,0.22)';
      mc.beginPath(); mc.moveTo(tx - 14, by); mc.lineTo(tx, by - 34); mc.lineTo(tx + 14, by); mc.fill();
      mc.fillStyle = '#ffe27a';
      mc.fillRect(tx - 2, by - 38, 4, 4);
      mc.fillStyle = '#ff6ec7';
      mc.fillRect(tx - 5, by - 14, 3, 3);
      mc.fillStyle = '#40e8ff';
      mc.fillRect(tx + 4, by - 20, 3, 3);
    } else {
      // Spire antenna
      const ax = mx + Math.floor(bw * 0.65);
      mc.fillStyle = '#251c52';
      mc.fillRect(ax, by - 34, 3, 34);
      mc.fillStyle = rand() > 0.5 ? '#ff6ec7' : '#40e8ff';
      mc.fillRect(ax - 1, by - 38, 5, 5);
    }

    // Crisp pixel-art window grid
    const cols = Math.floor((bw - 20) / 11);
    for (let r = by + 16; r < H - 18; r += 15) {
      for (let c = 0; c < cols; c++) {
        if (rand() < 0.36) continue;
        const winCol = rand() < 0.72 ? accent : neonColors[Math.floor(rand() * neonColors.length)];
        mc.fillStyle = winCol;
        mc.globalAlpha = 0.25 + rand() * 0.58;
        mc.fillRect(mx + 10 + c * 11, r, 6, 8);
      }
    }
    mc.globalAlpha = 1;

    // Vertical abstract neon signboard (no real brand text!)
    if (bw > 74 && bh > 120 && rand() < 0.48) {
      const sx = mx + bw - 22;
      const sy = by + 22;
      const sh = 46 + Math.floor(rand() * 34);
      const sCol = rand() > 0.5 ? '#ff6ec7' : '#40e8ff';
      mc.fillStyle = '#0c0b24';
      mc.fillRect(sx - 2, sy - 2, 16, sh + 4);
      mc.fillStyle = sCol;
      mc.fillRect(sx, sy, 12, sh);
      mc.fillStyle = 'rgba(9,11,26,0.55)';
      for (let gy = sy + 6; gy < sy + sh - 6; gy += 10) mc.fillRect(sx + 2, gy, 8, 4);
    }

    mx += bw + 6 + Math.floor(rand() * 20);
  }
  cache.mid = mid;
}

function drawMoon(cx, cy, r) {
  ctx.save();
  // Atmospheric outer bloom halo
  const halo = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 2.8);
  halo.addColorStop(0, 'rgba(130, 240, 255, 0.55)');
  halo.addColorStop(0.32, 'rgba(155, 92, 255, 0.22)');
  halo.addColorStop(1, 'rgba(9, 11, 26, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 2.8, 0, Math.PI * 2);
  ctx.fill();

  // Crisp glowing lunar disc
  const disc = ctx.createRadialGradient(cx - r * 0.26, cy - r * 0.24, r * 0.08, cx, cy, r);
  disc.addColorStop(0, '#ffffff');
  disc.addColorStop(0.58, '#c9f7ff');
  disc.addColorStop(0.88, '#66d6ff');
  disc.addColorStop(1, '#3ca8f0');
  circle(cx, cy, r, disc);

  // Delicate pixel-art lunar shading & subtle craters (ethereal, never heavy!)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = 'rgba(70, 150, 225, 0.12)';
  [[-0.3, -0.14, 0.24], [0.22, 0.2, 0.2], [0.06, -0.44, 0.14], [-0.14, 0.38, 0.22], [0.42, -0.12, 0.13]].forEach(([ox, oy, sr]) => {
    ctx.beginPath();
    ctx.arc(cx + ox * r, cy + oy * r, sr * r, 0, Math.PI * 2);
    ctx.fill();
  });
  // Soft inner rim sheen
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.beginPath();
  ctx.arc(cx - r * 0.28, cy - r * 0.28, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.restore();
}

function drawBackground(lift, camX) {
  const cfg = LEVELS[level] || LEVELS[0];
  const W = view.w, H = view.h;

  // 1. Rich midnight purple → electric pink-violet horizon gradient sky
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, cfg.skyTop);
  sky.addColorStop(0.46, cfg.skyMid);
  sky.addColorStop(0.76, cfg.skyHorizon);
  sky.addColorStop(1, '#1a0f3b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Pink-purple horizon glow band behind the city
  const horizY = Math.min(H - 120, 390 + lift * 0.7);
  const glow = ctx.createLinearGradient(0, horizY - 170, 0, horizY + 70);
  glow.addColorStop(0, 'rgba(255, 110, 199, 0)');
  glow.addColorStop(0.55, cfg.horizonGlow + '44');
  glow.addColorStop(1, 'rgba(255, 110, 199, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, horizY - 170, W, 240);

  // 2. Twinkling neon stars & cross-sparkles
  const starCount = prefs.gfx === 'high' ? 54 : 26;
  for (let i = 0; i < starCount; i++) {
    const sx = ((i * 173.3 - camX * 0.03) % W + W) % W;
    const sy = 18 + (i * 97.1) % (Math.max(200, H * 0.56));
    const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(time * (1.2 + (i % 4) * 0.45) + i));
    ctx.globalAlpha = twinkle;
    const col = i % 5 === 0 ? '#40e8ff' : i % 7 === 0 ? '#ff6ec7' : '#ffffff';
    ctx.fillStyle = col;
    const s = 1.4 + (i % 3) * 0.7;
    if (i % 9 === 0 && prefs.gfx === 'high') {
      ctx.fillRect(sx - s * 2, sy - 0.8, s * 4, 1.6);
      ctx.fillRect(sx - 0.8, sy - s * 2, 1.6, s * 4);
    } else {
      ctx.fillRect(sx, sy, s, s);
    }
  }
  ctx.globalAlpha = 1;

  // 3. Giant glowing moon + twin companion moons (framed cleanly away from UI docks!)
  const isPortrait = H > W * 1.15;
  const moonX = state === 'menu' ? (isPortrait ? W * 0.66 : W * 0.42) : W * 0.68;
  const moonY = isPortrait ? Math.max(82, H * 0.13) : Math.max(88, Math.min(148, H * 0.24));
  const moonR = isPortrait ? Math.max(44, W * 0.082) : Math.max(46, Math.min(64, W * 0.068));
  drawMoon(moonX, moonY, moonR);
  drawMoon(moonX + moonR * 1.56, moonY - moonR * 0.34, moonR * 0.32);
  drawMoon(moonX + moonR * 2.1, moonY + moonR * 0.06, moonR * 0.16);

  // 4. Diagonal atmospheric searchlight beams (subtle!)
  if (prefs.gfx === 'high') {
    ctx.save();
    ctx.globalAlpha = 0.07;
    for (let i = 0; i < 2; i++) {
      const bx = W * (0.22 + i * 0.48) + Math.sin(time * 0.25 + i * 2) * 80;
      const beam = ctx.createLinearGradient(bx, H, bx + 90, 0);
      beam.addColorStop(0, i === 0 ? '#40e8ff' : '#ff6ec7');
      beam.addColorStop(1, 'transparent');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(bx - 22, H); ctx.lineTo(bx + 22, H);
      ctx.lineTo(bx + 150, 0); ctx.lineTo(bx + 50, 0);
      ctx.fill();
    }
    ctx.restore();
  }

  // 5. Glowing drifting clouds
  for (const cl of clouds) {
    const cx = (((cl.x - camX * 0.06 + time * cl.speed) % (W + 260)) + (W + 260)) % (W + 260) - 130;
    const cy = cl.y + Math.min(40, lift * 0.25);
    ctx.fillStyle = 'rgba(155, 92, 255, 0.12)';
    roundBox(cx, cy, cl.w, 16, 8, 'rgba(155, 92, 255, 0.13)');
    roundBox(cx + 16, cy - 9, cl.w * 0.62, 14, 7, 'rgba(255, 110, 199, 0.12)');
    roundBox(cx + 8, cy + 12, cl.w * 0.78, 3, 2, 'rgba(64, 232, 255, 0.22)');
  }

  // 6. Glowing floating cyber-islands bobbing gently in the sky
  for (const isl of islands) {
    const ix = (((isl.x - camX * 0.11) % (W + 320)) + (W + 320)) % (W + 320) - 120;
    const iy = isl.y + Math.sin(time * 0.9 + isl.phase) * 7 + lift * 0.22;
    const iw = isl.w;
    // Cyan crystal underglow cone
    ctx.fillStyle = 'rgba(64, 232, 255, 0.14)';
    ctx.beginPath();
    ctx.moveTo(ix + iw * 0.18, iy + 8);
    ctx.lineTo(ix + iw * 0.82, iy + 8);
    ctx.lineTo(ix + iw * 0.5, iy + 36);
    ctx.fill();
    // Floating rock slab
    ctx.fillStyle = '#1b1442';
    ctx.beginPath();
    ctx.moveTo(ix, iy); ctx.lineTo(ix + iw, iy);
    ctx.lineTo(ix + iw * 0.76, iy + 18); ctx.lineTo(ix + iw * 0.45, iy + 28);
    ctx.lineTo(ix + iw * 0.2, iy + 15);
    ctx.closePath();
    ctx.fill();
    // Glowing cyan/pink top rim + miniature pine
    ctx.fillStyle = '#40e8ff';
    ctx.fillRect(ix + 2, iy, iw - 4, 2.5);
    ctx.fillStyle = '#0f2342';
    ctx.beginPath();
    ctx.moveTo(ix + iw * 0.34, iy); ctx.lineTo(ix + iw * 0.42, iy - 18); ctx.lineTo(ix + iw * 0.5, iy);
    ctx.fill();
    circle(ix + iw * 0.42, iy - 20, 2, '#ffe27a');
  }

  // 7. Cached parallax cyberpunk skyline layers
  const skyY = H - 378;
  if (cache.far) {
    const shift = ((camX * 0.10) % cache.w + cache.w) % cache.w;
    for (let x = -shift; x < W; x += cache.w) ctx.drawImage(cache.far, Math.round(x), skyY + 12);
  }
  if (cache.mid) {
    const shift = ((camX * 0.24) % cache.w + cache.w) % cache.w;
    for (let x = -shift; x < W; x += cache.w) ctx.drawImage(cache.mid, Math.round(x), skyY + 26);
  }

  // Ground mist glow right beneath platforms
  const mist = ctx.createLinearGradient(0, H - 110, 0, H);
  mist.addColorStop(0, 'rgba(9, 11, 26, 0)');
  mist.addColorStop(1, 'rgba(9, 11, 26, 0.88)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, H - 110, W, 110);
}

// ===== 7. World Entities =====
function drawPlatform(f) {
  const isCyan = f.theme === 'cyan';
  const topCol = isCyan ? '#40e8ff' : '#ff8c2e';
  const hotCol = isCyan ? '#d8fbff' : '#ffe082';
  const bodyTop = isCyan ? '#141f46' : '#1b1636';
  const bodyBot = '#090b1a';

  // Vertical fading energy pillar under platform (dramatically grounds it in sky!)
  const colGrad = ctx.createLinearGradient(0, f.y + 18, 0, f.y + 220);
  colGrad.addColorStop(0, isCyan ? 'rgba(64, 232, 255, 0.16)' : 'rgba(255, 140, 46, 0.13)');
  colGrad.addColorStop(1, 'rgba(9, 11, 26, 0)');
  ctx.fillStyle = colGrad;
  ctx.fillRect(f.x + 12, f.y + 18, Math.max(0, f.w - 24), 200);

  // Dark cyber tech body
  const slab = ctx.createLinearGradient(0, f.y, 0, f.y + 38);
  slab.addColorStop(0, bodyTop);
  slab.addColorStop(1, bodyBot);
  roundBox(f.x, f.y, f.w, 38, 8, slab);

  // Crisp glowing inner circuit notches
  ctx.fillStyle = isCyan ? 'rgba(64, 232, 255, 0.25)' : 'rgba(255, 140, 46, 0.22)';
  for (let px = f.x + 18; px < f.x + f.w - 24; px += 44) {
    ctx.fillRect(px, f.y + 14, 18, 3);
    ctx.fillRect(px + 22, f.y + 14, 4, 3);
    ctx.fillRect(px + 8, f.y + 24, 12, 2);
  }

  // Outer glowing neon rim top cap (Ref Image 1 signature!)
  ctx.save();
  ctx.fillStyle = isCyan ? 'rgba(64,232,255,0.34)' : 'rgba(255,140,46,0.34)';
  ctx.fillRect(f.x - 2, f.y - 6, f.w + 4, 12);
  roundBox(f.x, f.y - 3, f.w, 8, 4, topCol);
  roundBox(f.x + 4, f.y - 2, f.w - 8, 3, 2, hotCol);
  ctx.restore();

  // Cute tiny neon grass / frost tufts on top edge (Ref Image 1 left panel!)
  if (f.hasGrass) {
    ctx.fillStyle = isCyan ? '#9efaff' : '#ffb86b';
    for (let gx = f.x + 28; gx < f.x + f.w - 40; gx += 76) {
      ctx.fillRect(gx, f.y - 7, 3, 4);
      ctx.fillRect(gx + 5, f.y - 9, 3, 6);
      ctx.fillRect(gx + 10, f.y - 6, 3, 3);
    }
  }

  // Thin crisp outline
  ctx.strokeStyle = isCyan ? 'rgba(64, 232, 255, 0.55)' : 'rgba(255, 140, 46, 0.52)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(f.x + 0.75, f.y + 0.75, f.w - 1.5, 36.5);

  // Hazard 1: Plasma Spikes
  if (f.spike !== null) {
    const pulse = 0.78 + 0.22 * Math.sin(time * 7);
    ctx.save();
    ctx.globalAlpha = pulse;
    [-13, 0, 13].forEach(o => {
      const sx = f.spike + o;
      ctx.fillStyle = '#40e8ff';
      ctx.beginPath();
      ctx.moveTo(sx - 7, f.y - 3);
      ctx.lineTo(sx, f.y - 26);
      ctx.lineTo(sx + 7, f.y - 3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ff6ec7';
      ctx.beginPath();
      ctx.moveTo(sx - 3, f.y - 3);
      ctx.lineTo(sx, f.y - 22);
      ctx.lineTo(sx + 3, f.y - 3);
      ctx.closePath();
      ctx.fill();
    });
    ctx.restore();
  }

  // Hazard 2: Glowing Purple-Orange Cyber Slime-Bot Drone (echoing Ref Image 1 left!)
  if (f.drone) {
    const dx = droneX(f);
    const dy = f.y - 4;
    const bounce = Math.abs(Math.sin(time * 5.2 + f.dronePhase)) * 4;
    ctx.save();
    // Soft glow
    circle(dx, dy - 13 - bounce, 22, 'rgba(255, 110, 199, 0.22)');
    // Purple armored dome body
    const dg = ctx.createRadialGradient(dx - 5, dy - 18 - bounce, 2, dx, dy - 12 - bounce, 18);
    dg.addColorStop(0, '#ff8c2e');
    dg.addColorStop(0.55, '#c84dff');
    dg.addColorStop(1, '#36136b');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.arc(dx, dy - 11 - bounce, 16, Math.PI, 0, false);
    ctx.lineTo(dx + 18, dy - bounce);
    ctx.lineTo(dx - 18, dy - bounce);
    ctx.closePath();
    ctx.fill();
    // Glowing orange spots & eyes
    circle(dx - 7, dy - 19 - bounce, 3, '#ffe27a');
    circle(dx + 4, dy - 22 - bounce, 2.5, '#ff8c2e');
    circle(dx - 5, dy - 10 - bounce, 2.4, '#40e8ff');
    circle(dx + 6, dy - 10 - bounce, 2.4, '#40e8ff');
    ctx.restore();
  }
}

function drawSnack(item) {
  const x = item.x, y = item.y;
  const pulse = 0.8 + 0.2 * Math.sin(time * 5 + item.phase);

  if (item.type === 'cookie') {
    circle(x, y, 18 * pulse, 'rgba(255, 179, 71, 0.2)');
    circle(x, y, 12, '#e39c4c');
    circle(x - 1, y - 1, 9, '#f2b869');
    [[-4, -3], [5, 0], [-1, 5], [3, -5]].forEach(([a, b]) => circle(x + a, y + b, 2, '#5a2d12'));
  } else if (item.type === 'candy') {
    circle(x, y + 2, 19 * pulse, 'rgba(255, 110, 199, 0.22)');
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(x + 6, y + 13); ctx.lineTo(x + 6, y - 6);
    ctx.arc(x, y - 6, 6, 0, Math.PI, true); ctx.stroke();
    ctx.strokeStyle = '#ff4f9e';
    ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.moveTo(x + 6, y + 13); ctx.lineTo(x + 6, y - 6);
    ctx.arc(x, y - 6, 6, 0, Math.PI, true); ctx.stroke();
    ctx.setLineDash([]);
  } else if (item.type === 'gift') {
    circle(x, y, 22 * pulse, 'rgba(64, 232, 255, 0.24)');
    roundBox(x - 12, y - 12, 24, 24, 5, '#40e8ff');
    roundBox(x - 10, y - 10, 20, 20, 4, '#1b265c');
    ctx.fillStyle = '#ff6ec7';
    ctx.fillRect(x - 2.5, y - 12, 5, 24);
    ctx.fillRect(x - 12, y - 2.5, 24, 5);
    circle(x - 4, y - 14, 3.5, '#ff6ec7');
    circle(x + 4, y - 14, 3.5, '#ff6ec7');
  } else {
    // Yulipop Energy Can (Shield + Magnet!)
    circle(x, y, 28 * pulse, 'rgba(155, 92, 255, 0.28)');
    ctx.strokeStyle = 'rgba(64, 232, 255, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y, 18, 8, Math.sin(time * 2 + item.phase) * 0.4, 0, Math.PI * 2);
    ctx.stroke();

    const cg = ctx.createLinearGradient(x - 11, y - 18, x + 11, y + 18);
    cg.addColorStop(0, '#ff6ec7');
    cg.addColorStop(0.55, '#9b5cff');
    cg.addColorStop(1, '#29c4ff');
    roundBox(x - 11, y - 18, 22, 36, 5, cg);
    roundBox(x - 9, y - 20, 18, 4, 2, '#dfe8ff');
    roundBox(x - 9, y + 16, 18, 4, 2, '#dfe8ff');
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 17px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Y', x, y + 6);
  }
}

// Dark futuristic cyberpunk runner with orange armor highlights & flowing scarf!
function drawRunner(entity, isAttract = false) {
  const { x, y, ground, scarf } = entity;
  const vx = isAttract ? 245 : entity.vx;
  const vy = entity.vy || 0;
  const power = isAttract ? 0 : entity.power;
  const invuln = isAttract ? 0 : entity.invuln;
  const squash = isAttract ? 0 : entity.squash;

  // Blink softly while post-hit invulnerable
  if (invuln > 0 && Math.floor(time * 16) % 2 === 0 && power <= 0) return;

  // 1. Physics-driven flowing neon orange → pink scarf (behind runner!)
  if (scarf && scarf.length > 1) {
    ctx.save();
    for (let i = 0; i < scarf.length - 1; i++) {
      const a = scarf[i], b = scarf[i + 1];
      const t = i / (scarf.length - 1);
      ctx.strokeStyle = t < 0.45 ? '#ff8c2e' : (t < 0.78 ? '#ff5d8f' : '#ff6ec7');
      ctx.lineWidth = Math.max(2, (1 - t * 0.65) * 9.5);
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.95 - t * 0.45;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Fizz Power Shield Orb + Voice Shout Ring
  if (power > 0) {
    ctx.save();
    const sg = ctx.createRadialGradient(x, y - 28, 12, x, y - 28, 42);
    sg.addColorStop(0, 'rgba(64, 232, 255, 0.05)');
    sg.addColorStop(0.8, 'rgba(64, 232, 255, 0.24)');
    sg.addColorStop(1, 'rgba(255, 110, 199, 0.35)');
    circle(x, y - 28, 42, sg);
    ctx.strokeStyle = 'rgba(64, 232, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(x, y - 28, 42, time * 2.5, time * 2.5 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Voice energy halo underfoot when speaking loudly!
  if (!isAttract && voice > 0.22 && ground) {
    ctx.save();
    ctx.strokeStyle = voice > 0.72 ? '#ff8c2e' : '#40e8ff';
    ctx.globalAlpha = Math.min(0.8, voice);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, y - 1, 14 + voice * 18, 4 + voice * 3, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Articulated futuristic body
  const phase = isAttract ? time * 15 : entity.runPhase;
  const moving = vx > 25;
  const stride = ground && moving ? Math.sin(phase) : (ground ? 0 : (vy < 0 ? 0.85 : -0.45));
  const lean = ground ? Math.min(0.32, vx / 920) : (vy < 0 ? 0.24 : 0.08);
  const bob = ground && moving ? Math.abs(Math.cos(phase)) * -3.5 : (ground ? Math.sin(time * 4) * 1.4 : 0);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1 + squash * 0.65, 1 - squash * 0.65);
  ctx.translate(0, bob);
  ctx.rotate(lean);

  // Legs (back leg darker for depth, front leg rim-lit!)
  const drawLeg = (ang, isFront) => {
    ctx.save();
    ctx.translate(0, -18);
    ctx.rotate(ang);
    roundBox(-4.5, 0, 9, 13, 4, isFront ? '#192045' : '#0f122c');
    // Orange knee node
    ctx.fillStyle = isFront ? '#ff8c2e' : '#9b5cff';
    ctx.fillRect(-3.5, 9, 7, 2.5);
    // Lower shin & cyber boot
    ctx.translate(0, 11);
    ctx.rotate(ang > 0 ? 0.35 : -0.2);
    roundBox(-4, -1, 8, 11, 3.5, isFront ? '#141838' : '#0c0f24');
    // Glowing orange thruster sole
    roundBox(-4.5, 7, 13, 4.5, 2, isFront ? '#ff8c2e' : '#d65e2d');
    ctx.restore();
  };
  drawLeg(-stride * 0.72, false);
  drawLeg(stride * 0.72, true);

  // Back arm
  ctx.save();
  ctx.translate(-2, -32);
  ctx.rotate(stride * 0.62);
  roundBox(-3.5, 0, 7, 14, 3, '#101430');
  ctx.fillStyle = '#ff6ec7';
  ctx.fillRect(-2.5, 10, 5, 2.5);
  ctx.restore();

  // Yulipop Cyber Delivery Pack on back (subtle brand tie-in!)
  roundBox(-15, -36, 9, 18, 3, '#1c1842');
  ctx.fillStyle = power > 0 ? '#40e8ff' : '#ff6ec7';
  ctx.fillRect(-13.5, -32, 3, 10);
  ctx.fillStyle = '#ffe27a';
  ctx.fillRect(-13.5, -20, 3, 2);

  // Armored Torso (dark obsidian + cool rim + orange chest core!)
  roundBox(-9, -37, 18, 22, 6, '#151b3d');
  // Rim light along back
  ctx.fillStyle = 'rgba(155, 92, 255, 0.72)';
  ctx.fillRect(-9, -34, 2.2, 16);
  // Diagonal orange chest armor accent
  ctx.fillStyle = '#ff8c2e';
  ctx.beginPath();
  ctx.moveTo(-2, -35); ctx.lineTo(7, -33); ctx.lineTo(6, -24); ctx.lineTo(-1, -26);
  ctx.closePath();
  ctx.fill();
  // Voice-reactive chest core glow!
  const coreCol = (!isAttract && voice > 0.5) ? '#ffe27a' : '#40e8ff';
  ctx.fillStyle = coreCol;
  ctx.fillRect(1, -31, 4.5, 4.5);

  // Sleek Helmet / Head
  circle(2, -45, 11.2, '#131838');
  // Cyan/violet rim on helmet crown
  ctx.strokeStyle = 'rgba(64, 232, 255, 0.65)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(2, -45, 10.6, Math.PI * 1.1, Math.PI * 1.85);
  ctx.stroke();

  // Signature Glowing Orange Cyberpunk Visor!
  const visorGlow = 0.8 + (!isAttract ? voice * 0.25 : 0.15);
  roundBox(1, -49, 13, 6.5, 3, '#ff6e20');
  roundBox(3, -48, 9.5, 3.2, 1.5, visorGlow > 0.95 ? '#fff6b8' : '#ffb347');
  // Tiny ear-comms node
  circle(-6, -45, 2.6, '#40e8ff');

  // Front arm swinging dynamically
  ctx.save();
  ctx.translate(3, -32);
  ctx.rotate(-stride * 0.68 - 0.15);
  roundBox(-3.5, 0, 7, 13, 3, '#1c234d');
  // Glowing orange gauntlet cuff
  roundBox(-3.5, 8, 7.5, 4, 2, '#ff8c2e');
  ctx.restore();

  ctx.restore();
}

// Cyber-Christmas Holo-Tree Goal Landmark
function drawGoalTree(endPlat) {
  const tx = endPlat.x + 310;
  const baseY = endPlat.y;
  const pulse = 0.85 + 0.15 * Math.sin(time * 4);

  // Tall cyan finish beacon beam
  const beam = ctx.createLinearGradient(tx, baseY - 380, tx, baseY);
  beam.addColorStop(0, 'rgba(64, 232, 255, 0)');
  beam.addColorStop(1, 'rgba(64, 232, 255, 0.28)');
  ctx.fillStyle = beam;
  ctx.fillRect(tx - 38, baseY - 380, 76, 380);

  // Holographic Christmas tree tiers
  [[112, 86, 62], [88, 76, 108], [64, 66, 148]].forEach(([w, h, up], idx) => {
    ctx.fillStyle = idx === 0 ? 'rgba(20, 128, 120, 0.82)' : (idx === 1 ? 'rgba(32, 178, 152, 0.86)' : 'rgba(64, 232, 208, 0.92)');
    ctx.beginPath();
    ctx.moveTo(tx - w / 2, baseY - up + 52);
    ctx.lineTo(tx, baseY - up - h + 52);
    ctx.lineTo(tx + w / 2, baseY - up + 52);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#40e8ff';
    ctx.lineWidth = 2;
    ctx.stroke();
  });

  // Glowing pixel ornaments
  [[-26, -34, '#ff6ec7'], [24, -46, '#ff8c2e'], [-16, -86, '#ffe27a'], [18, -94, '#ff6ec7'], [-6, -124, '#40e8ff']].forEach(([ox, oy, c]) => {
    circle(tx + ox, baseY + oy, 4.5, c);
  });

  // Crown Star
  circle(tx, baseY - 170, 18 * pulse, 'rgba(255, 226, 122, 0.32)');
  circle(tx, baseY - 170, 8, '#ffe27a');

  // Floating GOAL label
  ctx.fillStyle = '#40e8ff';
  ctx.font = '900 12px "SF Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('DELIVERY ZONE', tx, baseY - 196);
}

function drawSpeedLines() {
  for (const s of speedLines) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, s.life * 3.8);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x - s.len, s.y);
    ctx.stroke();
    ctx.restore();
  }
}

function drawSnowMotes() {
  const count = prefs.gfx === 'high' ? 48 : 22;
  for (let i = 0; i < count; i++) {
    const sx = ((i * 113 + time * (16 + (i % 3) * 8)) % (view.w + 20)) - 10;
    const sy = ((i * 67 + time * (26 + (i % 4) * 11)) % (view.h + 20)) - 10;
    const r = 1 + (i % 3) * 0.65;
    ctx.fillStyle = i % 6 === 0 ? 'rgba(64,232,255,0.58)' : (i % 9 === 0 ? 'rgba(255,110,199,0.5)' : 'rgba(255,255,255,0.55)');
    ctx.fillRect(sx, sy, r * 1.4, r * 1.4);
  }
}

function drawGame() {
  ctx.setTransform(view.scale, 0, 0, view.scale, 0, 0);
  const isInPlay = state === 'play' || state === 'pause' || state === 'over' || state === 'win';
  // On tall portrait phones, lift platforms clearly above the bottom microphone dock!
  const mobileLift = isInPlay && view.h > view.w * 1.15 ? 148 : 0;
  const lift = view.h - 540 - mobileLift;
  const activeCam = (state === 'menu' || state === 'help' || state === 'settings' || state === 'calibrate') && !platforms.length
    ? attract.cam
    : camera;

  // Background skyline
  drawBackground(lift, activeCam);

  // Subtle camera shake
  const sx = shake > 0 ? (Math.random() - 0.5) * shake : 0;
  const sy = shake > 0 ? (Math.random() - 0.5) * shake : 0;

  if (platforms.length && (state === 'play' || state === 'pause' || state === 'over' || state === 'win')) {
    ctx.save();
    ctx.translate(Math.round(-camera + sx), Math.round(lift + sy));

    // Offscreen-culled platforms
    for (const f of platforms) {
      if (f.x > camera + view.w + 40 || f.x + f.w < camera - 40) continue;
      drawPlatform(f);
    }

    drawGoalTree(platforms[platforms.length - 1]);

    for (const item of items) {
      if (item.x > camera + view.w + 30 || item.x < camera - 30) continue;
      drawSnack(item);
    }

    drawSpeedLines();
    if (player) drawRunner(player, false);

    // Particles
    for (const q of particles) {
      ctx.globalAlpha = Math.max(0, q.life / q.maxLife);
      circle(q.x, q.y, q.r * (q.life / q.maxLife + 0.3), q.color);
    }
    ctx.globalAlpha = 1;

    // Floating Score / Power Popups
    ctx.textAlign = 'center';
    ctx.font = '900 15px "SF Mono", ui-monospace, monospace';
    for (const pop of popups) {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // Sector entrance title flash
    if (sectorBanner > 0 && state === 'play') {
      const a = Math.min(1, sectorBanner * 1.4, (2.6 - sectorBanner) * 3.5);
      ctx.save();
      ctx.globalAlpha = Math.max(0, a);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#40e8ff';
      ctx.font = '800 11px "SF Mono", ui-monospace, monospace';
      ctx.fillText(`SECTOR ${level + 1} / ${LEVELS.length}`, view.w / 2, view.h * 0.28);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 28px "SF Pro Display", system-ui, sans-serif';
      ctx.fillText(LEVELS[level].name, view.w / 2, view.h * 0.28 + 30);
      ctx.restore();
    }
  } else {
    // Live animated menu attract mode (sprints cleanly beneath hero text!)
    ctx.save();
    ctx.translate(Math.round(-attract.cam), Math.round(view.h - 540));
    for (const f of attract.platforms) {
      if (f.x > attract.cam + view.w + 40 || f.x + f.w < attract.cam - 40) continue;
      drawPlatform(f);
    }
    drawSpeedLines();
    drawRunner(attract, true);
    ctx.restore();
  }

  drawSnowMotes();
}

// ===== 8. Update Loop, HUD, Equalizer & Events =====
function updateGame(dt) {
  time += dt;
  calculateVolume(dt);

  // Decay trails, particles & popups even on transitions
  particles = particles.filter(q => {
    q.life -= dt;
    q.vy += 580 * dt;
    q.x += q.vx * dt;
    q.y += q.vy * dt;
    return q.life > 0;
  });
  speedLines = speedLines.filter(s => {
    s.life -= dt;
    s.x -= 160 * dt;
    return s.life > 0;
  });
  popups = popups.filter(p => {
    p.life -= dt;
    p.y -= 44 * dt;
    return p.life > 0;
  });
  if (shake > 0) shake = Math.max(0, shake - dt * 42);

  // Update preview equalizer bars inside Settings / Calibration
  if (state === 'settings') renderEqualizer($('settingsMeter'), prefs.mode === 'voice' && analyser ? voice : (0.28 + Math.sin(time * 3) * 0.2));
  if (state === 'calibrate') renderEqualizer($('calMeter'), analyser ? Math.min(1, readRMS() * prefs.sens * 8) : 0);

  if (state !== 'play') {
    if (!platforms.length || state === 'menu' || state === 'help' || state === 'settings') {
      updateAttract(dt);
    }
    return;
  }

  if (hitstop > 0) { hitstop -= dt; return; }
  if (sectorBanner > 0) sectorBanner -= dt;

  if (touchHintTimer > 0) {
    touchHintTimer -= dt;
    if (touchHintTimer <= 1.0) $('touchHints').classList.add('fade-out');
    if (touchHintTimer <= 0) $('touchHints').classList.add('hidden');
  }

  updatePlayer(dt);
  collectItems(dt);
  checkCollisions();

  // Look-ahead smooth camera
  const lead = view.w * (view.w < 700 ? 0.24 : 0.30);
  camTargetX = Math.max(0, player.x - lead);
  camera += (camTargetX - camera) * Math.min(1, dt * 6.5);

  updateHUD();
}

function renderEqualizer(container, levelVal, peakVal = 0) {
  if (!container) return;
  const kids = container.children;
  const count = kids.length;
  const peakIdx = peakVal > levelVal + 0.04 ? Math.min(count - 1, Math.floor(peakVal * count)) : -1;
  for (let i = 0; i < count; i++) {
    const threshold = (i + 0.5) / count;
    const el = kids[i];
    if (i === peakIdx) {
      el.className = 'peak';
    } else if (levelVal >= threshold) {
      if (threshold > 0.74) el.className = 'on-shout';
      else if (threshold > 0.50) el.className = 'on-high';
      else if (threshold > 0.26) el.className = 'on-mid';
      else el.className = 'on-low';
    } else {
      el.className = '';
    }
  }
}

function updateMicDockUI(fizzActive = false) {
  renderEqualizer($('meter'), voice, voicePeak);
  $('meter').setAttribute('aria-valuenow', Math.round(voice * 100));
  const ms = $('micStatus');
  if (fizzActive) {
    ms.textContent = 'FIZZ POWER';
    ms.className = 'status-pill fizz';
  } else if (prefs.mode === 'voice' && analyser) {
    ms.textContent = voice > 0.72 ? 'SHOUT!' : voice > 0.48 ? 'JUMP!' : 'LISTENING';
    ms.className = 'status-pill listening';
  } else {
    ms.textContent = 'KEYS / TOUCH';
    ms.className = 'status-pill idle';
  }
}

function updateHUD() {
  if (!platforms.length || !player) return;
  const endX = platforms[platforms.length - 1].x + 250;
  const pct = Math.max(0, Math.min(100, (player.x / endX) * 100));

  // Hearts SVG row
  let hearts = '';
  for (let i = 0; i < PHYSICS.LIVES; i++) {
    hearts += HEART_SVG.replace('%CLS%', i < lives ? 'full' : 'empty');
  }
  $('lives').innerHTML = hearts;
  $('levelText').textContent = `LVL ${level + 1}/${LEVELS.length}`;

  if (score !== lastScoreShown) {
    const el = $('score');
    el.textContent = score.toLocaleString();
    if (lastScoreShown !== -1) {
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
    lastScoreShown = score;
  }

  $('snacks').textContent = snacks;
  $('distance').textContent = `${Math.floor(player.x / 20)} m`;
  $('progressBar').style.width = `${pct.toFixed(1)}%`;
  $('progressDot').style.left = `${pct.toFixed(1)}%`;

  // Combo & Fizz Power badges
  const mult = Math.min(5, 1 + Math.floor(combo / 5));
  $('comboBadge').classList.toggle('hidden', mult <= 1);
  $('comboBadge').textContent = `×${mult}`;

  const fizzActive = player.power > 0;
  $('fizzBadge').classList.toggle('hidden', !fizzActive);
  if (fizzActive) {
    $('fizzFill').style.width = `${Math.min(100, (player.power / PHYSICS.FIZZ_DURATION) * 100).toFixed(0)}%`;
  }

  // Mic Visualizer Dock
  updateMicDockUI(fizzActive);
}

function showScreen(name) {
  if (name === 'settings' && state !== 'settings') prevScreen = state;
  state = name;
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('hidden', s.id !== name));
  const inPlay = name === 'play' || name === 'pause';
  $('hud').classList.toggle('hidden', !inPlay);
  $('micDock').classList.toggle('hidden', !inPlay);

  if (name === 'play' && touchHintTimer > 0) {
    $('touchHints').classList.remove('hidden', 'fade-out');
  } else {
    $('touchHints').classList.add('hidden');
  }

  if (name === 'menu') {
    clearCalibrationTimers();
    $('menuBest').textContent = bestScore.toLocaleString();
    updateMenuMicBadge();
  }
  if (name === 'settings') {
    resetConfirm = false;
    $('resetBestBtn').textContent = 'RESET BEST';
  }
}

function updateMenuMicBadge() {
  const dot = $('menuMicDot'), txt = $('menuMicText');
  if (!dot || !txt) return;
  if (prefs.mode === 'keys') {
    dot.className = 'pulse-dot off';
    txt.textContent = 'KEYS / TOUCH';
  } else if (analyser) {
    dot.className = 'pulse-dot';
    txt.textContent = 'MIC LIVE';
  } else {
    dot.className = 'pulse-dot';
    txt.textContent = 'VOICE READY';
  }
}

function applyPrefsUI() {
  document.body.classList.toggle('perf-mode', prefs.gfx === 'perf');
  $('sens').value = prefs.sens;
  $('sensQuick').value = prefs.sens;
  $('sensVal').textContent = `${prefs.sens.toFixed(1)}×`;
  $('sensQuickVal').textContent = `${prefs.sens.toFixed(1)}×`;

  $('modeVoiceBtn').classList.toggle('active', prefs.mode === 'voice');
  $('modeKeysBtn').classList.toggle('active', prefs.mode === 'keys');
  $('gfxHighBtn').classList.toggle('active', prefs.gfx === 'high');
  $('gfxPerfBtn').classList.toggle('active', prefs.gfx === 'perf');

  document.querySelectorAll('.soundLabel').forEach(el => el.textContent = prefs.sound ? 'SOUND: ON' : 'SOUND: OFF');
  document.querySelectorAll('.ico-on').forEach(el => el.classList.toggle('hidden', !prefs.sound));
  document.querySelectorAll('.ico-off').forEach(el => el.classList.toggle('hidden', prefs.sound));
  updateMenuMicBadge();
}

function setSensitivity(val) {
  prefs.sens = Math.min(3, Math.max(0.5, +val || 1.4));
  store.set('sens', prefs.sens);
  applyPrefsUI();
}

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 1800);
}

async function startPlayFlow() {
  ensureAudio();
  if (prefs.mode === 'keys' || analyser) {
    beginNewRun();
    return;
  }
  showScreen('calibrate');
  $('calTitle').textContent = 'STAY QUIET…';
  $('calText').textContent = 'Allow microphone access. Calibrating room noise for 1 second.';
  $('calArc').style.strokeDashoffset = '301.6';
  const ok = await setupMicrophone();
  if (state !== 'calibrate') return;
  if (ok) {
    calibrate(true);
  } else {
    $('calTitle').textContent = 'MIC UNAVAILABLE';
    $('calText').textContent = 'Allow the microphone in browser settings, or jump right in with keys or touch.';
  }
}

function togglePause() {
  if (state === 'play') showScreen('pause');
  else if (state === 'pause') showScreen('play');
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.floor(innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(innerHeight * dpr));
  view.scale = Math.min(canvas.height / 540, canvas.width / 580);
  view.w = canvas.width / view.scale;
  view.h = canvas.height / view.scale;
}

const actions = {
  play: startPlayFlow,
  keys: () => {
    clearCalibrationTimers();
    prefs.mode = 'keys';
    store.set('mode', 'keys');
    applyPrefsUI();
    beginNewRun();
  },
  menu: () => showScreen('menu'),
  help: () => showScreen('help'),
  settings: () => showScreen('settings'),
  backFromSettings: () => showScreen(prevScreen === 'pause' ? 'pause' : 'menu'),
  resume: () => showScreen('play'),
  retryLevel: retryCurrentLevel,
  newRun: beginNewRun,
  next: () => { level = Math.min(LEVELS.length - 1, level + 1); initLevel(); },
  sound: () => {
    prefs.sound = !prefs.sound;
    store.set('sound', prefs.sound);
    applyPrefsUI();
    showToast(prefs.sound ? 'SOUND ON' : 'SOUND MUTED');
  },
  modeVoice: async () => {
    prefs.mode = 'voice';
    store.set('mode', 'voice');
    applyPrefsUI();
    const ok = await setupMicrophone();
    showToast(ok ? 'VOICE MODE ENABLED' : 'MIC BLOCKED — KEYS ACTIVE');
  },
  modeKeys: () => {
    prefs.mode = 'keys';
    store.set('mode', 'keys');
    applyPrefsUI();
    showToast('KEYS / TOUCH MODE');
  },
  gfxHigh: () => {
    prefs.gfx = 'high';
    store.set('gfx', 'high');
    applyPrefsUI();
    showToast('HIGH GLOW MODE');
  },
  gfxPerf: () => {
    prefs.gfx = 'perf';
    store.set('gfx', 'perf');
    applyPrefsUI();
    showToast('PERFORMANCE MODE');
  },
  recalibrate: async () => {
    showScreen('calibrate');
    $('calTitle').textContent = 'STAY QUIET…';
    $('calText').textContent = 'Measuring ambient noise for 1 second.';
    $('calArc').style.strokeDashoffset = '301.6';
    if (await setupMicrophone()) calibrate(false);
    else {
      $('calTitle').textContent = 'MIC UNAVAILABLE';
      $('calText').textContent = 'Check browser mic permissions or switch to Keys / Touch mode.';
    }
  },
  resetBest: () => {
    if (!resetConfirm) {
      resetConfirm = true;
      $('resetBestBtn').textContent = 'TAP TO CONFIRM';
      return;
    }
    bestScore = 0;
    store.set('best', 0);
    resetConfirm = false;
    $('resetBestBtn').textContent = 'RESET BEST';
    $('menuBest').textContent = '0';
    showToast('HIGH SCORE RESET');
  }
};

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const act = btn.dataset.action;
  if (actions[act]) actions[act]();
});

$('pauseBtn').onclick = togglePause;
$('restartBtn').onclick = retryCurrentLevel;
$('sens').addEventListener('input', e => setSensitivity(e.target.value));
$('sensQuick').addEventListener('input', e => setSensitivity(e.target.value));

addEventListener('keydown', e => {
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (state === 'play' || state === 'pause') togglePause();
    else if (state === 'settings' || state === 'help') showScreen(state === 'settings' && prevScreen === 'pause' ? 'pause' : 'menu');
    return;
  }
  if (e.code === 'KeyM') { actions.sound(); return; }
  if (e.code === 'KeyR' && state === 'play') { retryCurrentLevel(); return; }
  if (state === 'play' && ['Space', 'ArrowUp', 'ArrowRight', 'KeyW', 'KeyD'].includes(e.code)) {
    e.preventDefault();
  }
  keys[e.code] = true;
});
addEventListener('keyup', e => { keys[e.code] = false; });

canvas.addEventListener('pointerdown', e => {
  ensureAudio();
  const side = e.clientX < innerWidth / 2 ? 'left' : 'right';
  if (side === 'right') rightTouchDownAt = performance.now();
  touches.set(e.pointerId, side);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => {
  addEventListener(ev, e => touches.delete(e.pointerId));
});
addEventListener('blur', () => {
  Object.keys(keys).forEach(k => { keys[k] = false; });
  touches.clear();
});
addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'play') togglePause();
});

function buildBars(id, count) {
  const el = $(id);
  if (!el) return;
  el.innerHTML = '';
  for (let i = 0; i < count; i++) el.appendChild(document.createElement('i'));
}

function loop(now) {
  const dt = Math.min((now - last) / 1000 || 0, 0.033);
  last = now;
  if (state !== 'pause') {
    updateGame(dt);
  } else {
    // Keep mic preview bars responsive while tuning sensitivity in Pause
    calculateVolume(dt);
    updateMicDockUI(player ? player.power > 0 : false);
  }
  drawGame();
  requestAnimationFrame(loop);
}

// ===== Boot =====
buildBars('meter', 18);
buildBars('settingsMeter', 12);
buildBars('calMeter', 12);
applyPrefsUI();
buildSkylineCache(0);
initAttract();
resize();
$('menuBest').textContent = bestScore.toLocaleString();
requestAnimationFrame(loop);
