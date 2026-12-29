(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // G1273: HYDRA SOLENOID (Phase 2)
  // 960x540 logical playfield fitted strictly inside the reserved stage.
  // Pointer coordinates mapped directly through canvas.getBoundingClientRect().
  // One unified requestAnimationFrame loop handles simulation & rendering.
  // ---------------------------------------------------------------------------

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const playfieldStage = document.getElementById("playfield-stage");

  // Logical coordinate system (fixed 960x540 playfield)
  const CONFIG = Object.freeze({
    world: Object.freeze({ width: 960, height: 540, hubX: 480, hubY: 270, gridStep: 60 }),
    radii: Object.freeze({ solenoid: 32, solenoidHit: 44, hubCore: 24, hubOuter: 54, hubHit: 56, pinLock: 7, pinOrbit: 48 }),
    timing: Object.freeze({
      starterBeatPeriod: 1.15,
      baseBeatPeriod: 1.05,
      minBeatPeriod: 0.62,
      beatStepPerWave: 0.06,
      onBeatWindow: 0.24,
      maxDt: 0.05,
    }),
    hazards: Object.freeze({
      baseEmpPeriod: 8.5,
      minEmpPeriod: 4.8,
      empStepPerWave: 0.45,
      baseEmpLock: 3.2,
      maxEmpLock: 4.8,
      baseSiltCooldown: 4.4,
      minSiltCooldown: 2.2,
      siltDurationMin: 3.8,
      siltDurationSpan: 1.4,
      maxSiltedEarly: 1,
      maxSiltedLate: 2,
      lateSiltWave: 4,
    }),
    scoring: Object.freeze({ onBeatBase: 120, offBeatBase: 75, sequenceBonusPerWave: 250, maxCombo: 12, startingSeals: 3 }),
    palette: Object.freeze({
      bgInner: "#122b33",
      bgMid: "#0a1b22",
      bgOuter: "#061015",
      masonry: "#333f3b",
      waterDeep: "#0e3843",
      waterMid: "#155564",
      brass: "#e0b05e",
      brassBright: "#f6cf7f",
      teal: "#35d0c8",
      empCyan: "#72e6ff",
      empViolet: "#9e7bff",
      silt: "#c58a3b",
      danger: "#f06552",
      textMain: "#eef5f2",
      textMuted: "#9eb9be",
    }),
    storage: Object.freeze({
      bestScoreKey: "hydra_solenoid_best",
      statsKey: "hydra_solenoid_stats",
    }),
  });

  const WORLD_W = CONFIG.world.width;
  const WORLD_H = CONFIG.world.height;

  // UI elements
  const hudStageLabel = document.getElementById("hud-stage-label");
  const hudWave = document.getElementById("hud-wave");
  const hudScore = document.getElementById("hud-score");
  const hudCombo = document.getElementById("hud-combo");
  const hudSequence = document.getElementById("hud-sequence");
  const hudEmpPill = document.getElementById("hud-emp-pill");
  const hudEmpFill = document.getElementById("hud-emp-fill");
  const hudEmpTime = document.getElementById("hud-emp-time");
  const hudSeals = document.getElementById("hud-seals");
  const ptrReadout = document.getElementById("ptr-readout");
  const flushBtn = document.getElementById("flush-btn");
  const pauseBtn = document.getElementById("pause-btn");
  const muteBtn = document.getElementById("mute-btn");
  const retryBtn = document.getElementById("retry-btn");

  const startOverlay = document.getElementById("start-overlay");
  const startBtn = document.getElementById("start-btn");
  const gameoverOverlay = document.getElementById("gameover-overlay");
  const restartBtn = document.getElementById("restart-btn");
  const finalScore = document.getElementById("final-score");
  const finalBest = document.getElementById("final-best");
  const finalWave = document.getElementById("final-wave");
  const finalCombo = document.getElementById("final-combo");
  const finalBreakdown = document.getElementById("final-breakdown");

  // Safe localStorage helper
  function loadBestScore() {
    try {
      const val = parseInt(localStorage.getItem(CONFIG.storage.bestScoreKey) || "0", 10);
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }
  function saveBestScore(val) {
    try {
      localStorage.setItem(CONFIG.storage.bestScoreKey, String(val));
    } catch {
      // ignore storage errors
    }
  }
  function loadLifetimeStats() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CONFIG.storage.statsKey) || "{}");
      return {
        bestStage: Number.isFinite(parsed.bestStage) ? parsed.bestStage : 1,
        bestCombo: Number.isFinite(parsed.bestCombo) ? parsed.bestCombo : 1,
        totalPerfects: Number.isFinite(parsed.totalPerfects) ? parsed.totalPerfects : 0,
      };
    } catch {
      return { bestStage: 1, bestCombo: 1, totalPerfects: 0 };
    }
  }
  function saveLifetimeStats(st) {
    try {
      localStorage.setItem(CONFIG.storage.statsKey, JSON.stringify(st));
    } catch {
      // ignore storage errors
    }
  }

  // ---------------------------------------------------------------------------
  // Subtle Procedural Web Audio Synthesizer
  // ---------------------------------------------------------------------------
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
    }
    unlock() {
      if (this.muted) return;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }
    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }
    playTick(accent = false) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(accent ? 520 : 320, now);
      osc.frequency.exponentialRampToValueAtTime(accent ? 220 : 140, now + 0.045);
      gain.gain.setValueAtTime(accent ? 0.05 : 0.022, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    }
    playLockHit(stepIndex, onBeat) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const baseFreqs = [330, 392, 440, 523.25, 587.33, 659.25];
      const f = baseFreqs[stepIndex % baseFreqs.length] * (onBeat ? 1.0 : 0.94);

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.48, now + 0.08);
      gain.gain.setValueAtTime(onBeat ? 0.14 : 0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);

      const clack = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      clack.type = "square";
      clack.frequency.setValueAtTime(150, now);
      clack.frequency.exponentialRampToValueAtTime(55, now + 0.06);
      cg.gain.setValueAtTime(0.07, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      clack.connect(cg).connect(this.ctx.destination);
      clack.start(now);
      clack.stop(now + 0.07);
    }
    playSequenceClear() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.055);
        gain.gain.setValueAtTime(0.09, now + i * 0.055);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.3);
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(now + i * 0.055);
        osc.stop(now + i * 0.055 + 0.32);
      });
    }
    playEmp() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(760, now);
      osc.frequency.exponentialRampToValueAtTime(92, now + 0.42);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.46);
    }
    playSiltJam() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.linearRampToValueAtTime(64, now + 0.28);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    }
    playFlush() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(620, now + 0.28);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    }
    playOverdrive() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      [440, 554.37, 659.25, 880].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + i * 0.045);
        gain.gain.setValueAtTime(0.085, now + i * 0.045);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.35);
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(now + i * 0.045);
        osc.stop(now + i * 0.045 + 0.38);
      });
    }
    playWrong() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(195, now);
      osc.frequency.exponentialRampToValueAtTime(125, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  const sfx = new SoundEngine();

  // ---------------------------------------------------------------------------
  // 960x540 Braided Delta Aqueduct Topology
  // All coordinates are authored directly in 960x540 logical units.
  // ---------------------------------------------------------------------------
  const HUB_X = CONFIG.world.hubX;
  const HUB_Y = CONFIG.world.hubY;

  const NODE_LAYOUT = [
    { id: 0, key: "1", code: "N1", label: "North Weir",     x: 245, y: 138 },
    { id: 1, key: "2", code: "C1", label: "Mid Confluence", x: 225, y: 270 },
    { id: 2, key: "3", code: "S1", label: "South Weir",     x: 245, y: 402 },
    { id: 3, key: "4", code: "N2", label: "Upper Braid",    x: 715, y: 138 },
    { id: 4, key: "5", code: "C2", label: "Lower Lock",     x: 735, y: 270 },
    { id: 5, key: "6", code: "S2", label: "Estuary Gate",   x: 715, y: 402 },
  ];

  const CANALS = [
    // Upstream intake braids (left edge -> left solenoids)
    { id: "in-n", p0: [0, 118], c1: [96, 118], c2: [150, 138], p1: [245, 138], width: 40, node: 0 },
    { id: "in-c", p0: [0, 270], c1: [96, 270], c2: [145, 270], p1: [225, 270], width: 44, node: 1 },
    { id: "in-s", p0: [0, 422], c1: [96, 422], c2: [150, 402], p1: [245, 402], width: 40, node: 2 },

    // Left confluence -> central hub
    { id: "mid-n", p0: [245, 138], c1: [345, 138], c2: [380, 240], p1: [480, 246], width: 34, node: 0 },
    { id: "mid-c", p0: [225, 270], c1: [320, 270], c2: [385, 270], p1: [480, 270], width: 40, node: 1 },
    { id: "mid-s", p0: [245, 402], c1: [345, 402], c2: [380, 300], p1: [480, 294], width: 34, node: 2 },

    // Outer braided arcs linking upstream & downstream arrays
    { id: "arc-top", p0: [245, 138], c1: [380, 62],  c2: [580, 62],  p1: [715, 138], width: 26, node: null },
    { id: "arc-bot", p0: [245, 402], c1: [380, 478], c2: [580, 478], p1: [715, 402], width: 26, node: null },

    // Central hub -> right solenoids
    { id: "out-n", p0: [480, 246], c1: [580, 240], c2: [615, 138], p1: [715, 138], width: 34, node: 3 },
    { id: "out-c", p0: [480, 270], c1: [575, 270], c2: [640, 270], p1: [735, 270], width: 40, node: 4 },
    { id: "out-s", p0: [480, 294], c1: [580, 300], c2: [615, 402], p1: [715, 402], width: 34, node: 5 },

    // Downstream delta discharge (right solenoids -> right edge)
    { id: "dis-n", p0: [715, 138], c1: [810, 138], c2: [864, 118], p1: [960, 118], width: 40, node: 3 },
    { id: "dis-c", p0: [735, 270], c1: [815, 270], c2: [864, 270], p1: [960, 270], width: 44, node: 4 },
    { id: "dis-s", p0: [715, 402], c1: [810, 402], c2: [864, 422], p1: [960, 422], width: 40, node: 5 },
  ];

  const CROSS_CANALS = [
    { p0: [245, 138], c1: [195, 198], c2: [270, 212], p1: [225, 270], width: 16 },
    { p0: [225, 270], c1: [195, 328], c2: [270, 342], p1: [245, 402], width: 16 },
    { p0: [715, 138], c1: [765, 198], c2: [690, 212], p1: [735, 270], width: 16 },
    { p0: [735, 270], c1: [765, 328], c2: [690, 342], p1: [715, 402], width: 16 },
  ];

  function bezierPoint(canal, t) {
    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    const uuu = uu * u;
    const ttt = tt * t;
    return {
      x: uuu * canal.p0[0] + 3 * uu * t * canal.c1[0] + 3 * u * tt * canal.c2[0] + ttt * canal.p1[0],
      y: uuu * canal.p0[1] + 3 * uu * t * canal.c1[1] + 3 * u * tt * canal.c2[1] + ttt * canal.p1[1],
    };
  }

  // ---------------------------------------------------------------------------
  // Explicit Interactive Object Factory
  // Every interactive part carries: id, type, position, shape, state, resetValue
  // States: "idle" | "selected" | "completed" | "locked" | "silted"
  // ---------------------------------------------------------------------------
  function createSolenoidPart(n) {
    const resetValue = {
      x: n.x,
      y: n.y,
      state: "idle",
      plunger: 0,
      glow: 0,
      empLockTimer: 0,
      siltTimer: 0,
      siltLevel: 0,
      errorFlash: 0,
      completedInSeq: false,
    };
    return {
      ...n,
      type: "solenoid",
      position: { x: n.x, y: n.y },
      shape: { kind: "circle", radius: 32 },
      state: "idle",
      resetValue,
      plunger: 0,
      glow: 0,
      empLockTimer: 0,
      siltTimer: 0,
      siltLevel: 0,
      errorFlash: 0,
      completedInSeq: false,
    };
  }

  function createFloodgatePart(n) {
    const offsetX = n.x < HUB_X ? 54 : -54;
    const gx = n.x + offsetX;
    const gy = n.y;
    const resetValue = {
      x: gx,
      y: gy,
      state: "idle",
      openAmount: 1,
    };
    return {
      id: `gate-${n.id}`,
      nodeId: n.id,
      type: "floodgate",
      position: { x: gx, y: gy },
      shape: { kind: "rect", w: 14, h: 34 },
      state: "idle",
      resetValue,
      openAmount: 1,
    };
  }

  function createEmpEmitterPart() {
    const resetValue = {
      x: HUB_X,
      y: HUB_Y,
      state: "idle",
      timer: 8.5,
      period: 8.5,
      waveRadius: 0,
      waveActive: false,
    };
    return {
      id: "emp-emitter",
      type: "empEmitter",
      position: { x: HUB_X, y: HUB_Y },
      shape: { kind: "ring", innerRadius: 56, outerRadius: 65 },
      state: "idle",
      resetValue,
      timer: 8.5,
      period: 8.5,
      waveRadius: 0,
      waveActive: false,
    };
  }

  function buildPinLocksForSequence(sequence) {
    const total = sequence.length;
    const pinRadius = 48;
    return sequence.map((nodeId, idx) => {
      const ang = -Math.PI / 2 + (idx / Math.max(1, total)) * Math.PI * 2;
      const px = HUB_X + Math.cos(ang) * pinRadius;
      const py = HUB_Y + Math.sin(ang) * pinRadius;
      const resetValue = {
        x: px,
        y: py,
        state: idx === 0 ? "selected" : "idle",
        latchOffset: 0,
      };
      return {
        id: `pin-${idx}`,
        index: idx,
        nodeId,
        type: "pinLock",
        position: { x: px, y: py },
        shape: { kind: "circle", radius: 7 },
        state: idx === 0 ? "selected" : "idle",
        resetValue,
        latchOffset: 0,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Game State
  // ---------------------------------------------------------------------------
  const state = {
    mode: "title", // "title" | "playing" | "paused" | "gameover"
    paused: false,
    starterMode: true,     // Calm guided starter stage (hazards inactive)
    starterSeqDone: 0,     // Complete 2 calm sequences to unlock live hazards
    firstHintActive: true, // Short hint on very first interaction; removed on success
    time: 0,
    wave: 1,
    score: 0,
    bestScore: loadBestScore(),
    combo: 1,
    maxCombo: 1,
    flushCharge: 0, // 0..100 manual purge valve charge
    overdriveCharge: 0, // 0..100 pressure overdrive charge
    overdriveTimer: 0,  // >0 when 2x Flow Overdrive is active
    stats: { perfect: 0, good: 0, earlyLate: 0, misses: 0 },
    lastTiming: null,
    seals: 3,
    sequencesCleared: 0,
    waveGoal: 3,
    hoverNode: -1,
    pointer: { x: -1, y: -1, inside: false },

    nodes: NODE_LAYOUT.map(createSolenoidPart),
    floodgates: NODE_LAYOUT.map(createFloodgatePart),
    empEmitter: createEmpEmitterPart(),
    pinLocks: [],

    lastUsedNode: -1,

    sequence: [],
    seqIndex: 0,
    beatPeriod: 1.05,
    beatPhase: 0,
    beatCount: 0,
    beatPulse: 0,

    empPeriod: 8.5,
    empTimer: 8.5,
    empWaveRadius: 0,
    empWaveActive: false,

    siltCooldown: 2.2,

    shake: 0,
    hubPulse: 0,
    canalPulses: [], // Hydraulic energy beads traveling from solenoids into hub
    particles: [],
    ripples: [],
    floatTexts: [],
    flowDots: [],
    backgroundRocks: [],
  };

  function initEnvironment() {
    state.flowDots = [];
    for (let i = 0; i < CANALS.length; i++) {
      const count = CANALS[i].width >= 34 ? 7 : 4;
      for (let j = 0; j < count; j++) {
        state.flowDots.push({
          canalIndex: i,
          t: Math.random(),
          speed: 0.14 + Math.random() * 0.11,
          size: 1.3 + Math.random() * 1.8,
          offset: (Math.random() - 0.5) * 0.42,
          alpha: 0.28 + Math.random() * 0.38,
        });
      }
    }

    state.backgroundRocks = [];
    for (let i = 0; i < 36; i++) {
      state.backgroundRocks.push({
        x: Math.random() * WORLD_W,
        y: Math.random() * WORLD_H,
        r: 10 + Math.random() * 26,
        alpha: 0.03 + Math.random() * 0.05,
      });
    }
  }
  initEnvironment();

  // ---------------------------------------------------------------------------
  // Sequence & Gameplay Helpers
  // ---------------------------------------------------------------------------
  function getAvailableNodes(excludeId = -1) {
    return state.nodes.filter(
      (n) => n.id !== excludeId && n.empLockTimer <= 0 && n.siltTimer <= 0
    );
  }

  const STAGE_NAMES = [
    "CALM DELTA",
    "TWIN WEIR",
    "SILT SURGE",
    "EMP STORM",
    "HYDRA CONFLUENCE",
  ];
  function getStageName(wave) {
    return STAGE_NAMES[Math.min(STAGE_NAMES.length - 1, Math.max(0, wave - 1))];
  }

  const STARTER_SEQUENCES = [
    [0, 1, 3], // Gentle braided sweep across left weirs -> upper right (1 -> 2 -> 4)
    [2, 4, 5], // Calm south confluence sweep (3 -> 5 -> 6)
  ];

  function syncPartStates() {
    const activeTargetId = state.mode === "playing" ? state.sequence[state.seqIndex] : -1;

    for (const n of state.nodes) {
      if (n.empLockTimer > 0) n.state = "locked";
      else if (n.siltTimer > 0) n.state = "silted";
      else if (n.id === activeTargetId) n.state = "selected";
      else if (n.completedInSeq) n.state = "completed";
      else n.state = "idle";
    }

    for (const fg of state.floodgates) {
      const n = state.nodes[fg.nodeId];
      if (!n) continue;
      if (n.siltTimer > 0) {
        fg.state = "silted";
        fg.openAmount = 0;
      } else if (n.id === activeTargetId) {
        fg.state = "selected";
        fg.openAmount = 1;
      } else if (n.completedInSeq) {
        fg.state = "completed";
        fg.openAmount = 1;
      } else {
        fg.state = "idle";
        fg.openAmount = 1;
      }
    }

    for (const pl of state.pinLocks) {
      if (pl.index < state.seqIndex) {
        pl.state = "completed";
        pl.latchOffset = 1;
      } else if (pl.index === state.seqIndex && state.mode === "playing") {
        pl.state = "selected";
        pl.latchOffset = 0.25;
      } else {
        pl.state = "idle";
        pl.latchOffset = 0;
      }
    }

    state.empEmitter.timer = state.empTimer;
    state.empEmitter.period = state.empPeriod;
    state.empEmitter.waveActive = state.empWaveActive;
    state.empEmitter.waveRadius = state.empWaveRadius;
    if (state.starterMode) {
      state.empEmitter.state = "idle";
    } else if (state.empWaveActive) {
      state.empEmitter.state = "completed";
    } else if (state.empTimer / state.empPeriod < 0.25) {
      state.empEmitter.state = "selected";
    } else {
      state.empEmitter.state = "idle";
    }
  }

  function generateSequence() {
    for (const n of state.nodes) {
      n.completedInSeq = false;
    }
    if (state.starterMode && state.starterSeqDone < STARTER_SEQUENCES.length) {
      state.sequence = STARTER_SEQUENCES[state.starterSeqDone].slice();
      state.seqIndex = 0;
      state.pinLocks = buildPinLocksForSequence(state.sequence);
      syncPartStates();
      syncSequenceHud();
      return;
    }
    const len = Math.min(6, 3 + Math.floor((state.wave - 1) / 2));
    const seq = [];
    let prev = -1;
    for (let i = 0; i < len; i++) {
      const pool = NODE_LAYOUT.map((n) => n.id).filter((id) => id !== prev);
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      seq.push(chosen);
      prev = chosen;
    }
    state.sequence = seq;
    state.seqIndex = 0;
    state.pinLocks = buildPinLocksForSequence(state.sequence);
    syncPartStates();
    syncSequenceHud();
  }

  function resetGame() {
    state.starterMode = true;
    state.starterSeqDone = 0;
    state.firstHintActive = true;
    state.wave = 1;
    state.score = 0;
    state.combo = 1;
    state.maxCombo = 1;
    state.flushCharge = 0;
    state.overdriveCharge = 0;
    state.overdriveTimer = 0;
    state.stats = { perfect: 0, good: 0, earlyLate: 0, misses: 0 };
    state.lastTiming = null;
    state.seals = 3;
    state.sequencesCleared = 0;
    state.waveGoal = 3;
    state.lastUsedNode = -1;
    state.lastBank = null;
    state.beatPeriod = 1.15;
    state.beatPhase = 0;
    state.beatCount = 0;
    state.empPeriod = state.empEmitter.resetValue.period;
    state.empTimer = state.empEmitter.resetValue.timer;
    state.empWaveActive = state.empEmitter.resetValue.waveActive;
    state.empWaveRadius = state.empEmitter.resetValue.waveRadius;
    state.siltCooldown = 2.6;
    state.shake = 0;
    state.hubPulse = 0;
    state.canalPulses = [];
    state.particles = [];
    state.ripples = [];
    state.floatTexts = [];

    // Restore every interactive part strictly from its resetValue
    for (const n of state.nodes) {
      n.position.x = n.resetValue.x;
      n.position.y = n.resetValue.y;
      n.x = n.resetValue.x;
      n.y = n.resetValue.y;
      n.state = n.resetValue.state;
      n.plunger = n.resetValue.plunger;
      n.glow = n.resetValue.glow;
      n.empLockTimer = n.resetValue.empLockTimer;
      n.siltTimer = n.resetValue.siltTimer;
      n.siltLevel = n.resetValue.siltLevel;
      n.errorFlash = n.resetValue.errorFlash;
      n.completedInSeq = n.resetValue.completedInSeq;
    }

    for (const fg of state.floodgates) {
      fg.position.x = fg.resetValue.x;
      fg.position.y = fg.resetValue.y;
      fg.state = fg.resetValue.state;
      fg.openAmount = fg.resetValue.openAmount;
    }

    const er = state.empEmitter.resetValue;
    state.empEmitter.position.x = er.x;
    state.empEmitter.position.y = er.y;
    state.empEmitter.state = er.state;
    state.empEmitter.timer = er.timer;
    state.empEmitter.period = er.period;
    state.empEmitter.waveRadius = er.waveRadius;
    state.empEmitter.waveActive = er.waveActive;

    generateSequence();
    syncPartStates();
    syncHud();
  }

  function startGame() {
    sfx.unlock();
    resetGame();
    state.mode = "playing";
    state.paused = false;
    if (pauseBtn) pauseBtn.textContent = "PAUSE";
    startOverlay.classList.add("hidden");
    gameoverOverlay.classList.add("hidden");
    addFloatText(HUB_X, HUB_Y - 72, "CALM STARTER", "#35d0c8", 18);
  }

  function spawnCanalPulse(nodeId, color) {
    const canal = CANALS.find(
      (c) => (c.id.startsWith("mid-") || c.id.startsWith("out-")) && c.node === nodeId
    );
    if (!canal) return;
    const forward = canal.id.startsWith("mid-");
    state.canalPulses.push({
      canal,
      t: forward ? 0 : 1,
      dir: forward ? 1 : -1,
      speed: 2.6,
      color,
    });
  }

  function endGame() {
    state.mode = "gameover";
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      saveBestScore(state.bestScore);
    }
    const life = loadLifetimeStats();
    life.bestStage = Math.max(life.bestStage, state.wave);
    life.bestCombo = Math.max(life.bestCombo, state.maxCombo);
    life.totalPerfects += state.stats.perfect;
    saveLifetimeStats(life);
    finalScore.textContent = String(state.score);
    finalBest.textContent = String(state.bestScore);
    finalWave.textContent = String(state.wave);
    finalCombo.textContent = `x${state.maxCombo}`;
    if (finalBreakdown) {
      const totalHits = state.stats.perfect + state.stats.good + state.stats.earlyLate + state.stats.misses;
      const weighted = state.stats.perfect * 1 + state.stats.good * 0.75 + state.stats.earlyLate * 0.35;
      const acc = totalHits > 0 ? Math.round((weighted / totalHits) * 100) : 0;
      finalBreakdown.textContent = `ACC ${acc}% • P:${state.stats.perfect} G:${state.stats.good} E/L:${state.stats.earlyLate} M:${state.stats.misses}`;
    }
    gameoverOverlay.classList.remove("hidden");
  }

  function addFloatText(x, y, text, color = "#eef5f2", size = 14) {
    if (state.floatTexts.length > 24) state.floatTexts.shift();
    state.floatTexts.push({ x, y, text, color, size, life: 0, maxLife: 0.92 });
  }

  function spawnBurst(x, y, color, count = 12, speed = 105) {
    // Cap particle pool to preserve smooth 60fps even during rapid chains
    if (state.particles.length > 140) {
      state.particles.splice(0, Math.min(count, state.particles.length - 100));
    }
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = speed * (0.45 + Math.random() * 0.8);
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 1.8 + Math.random() * 2.8,
        color: i % 4 === 0 ? "#fff6dc" : color,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.28,
      });
    }
  }

  function spawnRipple(x, y, color, maxRadius = 72) {
    if (state.ripples.length > 28) state.ripples.shift();
    state.ripples.push({ x, y, r: 16, maxR: maxRadius, color, life: 0, maxLife: 0.48 });
  }

  function loseSeal(reason, x, y) {
    state.seals = Math.max(0, state.seals - 1);
    state.combo = 1;
    state.shake = 9;
    addFloatText(x, y - 34, reason, "#ff7c69", 15);
    spawnBurst(x, y, "#f06552", 16, 120);
    syncHud();
    if (state.seals <= 0) endGame();
  }

  function triggerEmpPulse() {
    state.empTimer = state.empPeriod;
    state.empWaveActive = true;
    state.empWaveRadius = 18;
    sfx.playEmp();

    let targetId = state.lastUsedNode;
    if (targetId < 0) {
      const nonTarget = state.nodes.find((n) => n.id !== state.sequence[state.seqIndex]);
      targetId = nonTarget ? nonTarget.id : 0;
    }

    const target = state.nodes[targetId];
    if (target) {
      target.empLockTimer = Math.min(4.8, 3.2 + (state.wave - 1) * 0.25);
      spawnRipple(target.x, target.y, "#72e6ff", 82);
      spawnBurst(target.x, target.y, "#72e6ff", 14, 110);
      addFloatText(target.x, target.y - 36, "EMP LOCKED", "#72e6ff", 13);

      if (state.sequence[state.seqIndex] === target.id) {
        const free = getAvailableNodes(target.id);
        if (free.length > 0) {
          state.sequence[state.seqIndex] = free[Math.floor(Math.random() * free.length)].id;
          syncSequenceHud();
        }
      }
    }
  }

  function spawnSiltHazard() {
    const maxSilted = state.wave >= 4 ? 2 : 1;
    if (state.nodes.filter((n) => n.siltTimer > 0).length >= maxSilted) return;
    const currentTarget = state.sequence[state.seqIndex];
    const candidates = state.nodes.filter(
      (n) => n.siltTimer <= 0 && n.empLockTimer <= 0 && n.id !== currentTarget
    );
    if (candidates.length === 0) return;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    pick.siltTimer = 3.8 + Math.random() * 1.4;
    addFloatText(pick.x, pick.y - 34, "SILT GATE", "#e6a64c", 12);
  }

  function pulseSolenoid(nodeId) {
    if (state.mode !== "playing") return;
    const node = state.nodes[nodeId];
    if (!node) return;

    sfx.unlock();
    node.plunger = 1;

    if (node.empLockTimer > 0) {
      node.errorFlash = 1;
      sfx.playWrong();
      state.shake = 4;
      addFloatText(node.x, node.y - 34, "EMP LOCKED", "#72e6ff", 12);
      spawnRipple(node.x, node.y, "#72e6ff", 54);
      return;
    }

    if (node.siltTimer > 0) {
      node.errorFlash = 1;
      sfx.playSiltJam();
      loseSeal("SILT JAM!", node.x, node.y);
      return;
    }

    state.lastUsedNode = node.id;
    const prevBank = state.lastBank || null;
    const currentBank = node.x < HUB_X ? "left" : "right";
    const crossedBraid = prevBank !== null && prevBank !== currentBank;

    const beatDist = Math.min(state.beatPhase, 1 - state.beatPhase);
    let timing;
    if (beatDist <= 0.13) {
      timing = { label: "PERFECT", base: 150, color: "#ffe08a", radius: 102, burst: 18, comboDelta: 1, onBeat: true };
    } else if (beatDist <= 0.25) {
      timing = { label: "GOOD", base: 110, color: "#35d0c8", radius: 82, burst: 13, comboDelta: 1, onBeat: true };
    } else if (state.beatPhase > 0.5) {
      timing = { label: "EARLY", base: 65, color: "#9eb9be", radius: 62, burst: 8, comboDelta: 0, onBeat: false };
    } else {
      timing = { label: "LATE", base: 65, color: "#9eb9be", radius: 62, burst: 8, comboDelta: 0, onBeat: false };
    }

    if (node.id === state.sequence[state.seqIndex]) {
      // Remove the first-interaction hint immediately upon success
      if (state.firstHintActive) {
        state.firstHintActive = false;
      }

      if (timing.label === "PERFECT") state.stats.perfect += 1;
      else if (timing.label === "GOOD") state.stats.good += 1;
      else state.stats.earlyLate += 1;
      state.lastTiming = timing.label;

      node.glow = 1;
      node.completedInSeq = true;
      state.hubPulse = 1;
      sfx.playLockHit(state.seqIndex, timing.onBeat);

      const pulseColor = timing.color;
      spawnCanalPulse(node.id, pulseColor);

      const braidBonus = crossedBraid ? 80 : 0;
      const odMult = state.overdriveTimer > 0 ? 2 : 1;
      const gained = (timing.base + braidBonus) * state.combo * odMult;
      state.lastBank = currentBank;
      state.score += gained;
      state.combo = Math.min(CONFIG.scoring.maxCombo, state.combo + timing.comboDelta);
      state.maxCombo = Math.max(state.maxCombo, state.combo);
      state.flushCharge = Math.min(100, state.flushCharge + (timing.label === "PERFECT" ? 28 : 16));
      if (timing.label === "PERFECT" && state.overdriveTimer <= 0) {
        state.overdriveCharge = Math.min(100, state.overdriveCharge + 25);
        if (state.overdriveCharge >= 100) {
          state.overdriveCharge = 0;
          state.overdriveTimer = 6.0;
          spawnRipple(HUB_X, HUB_Y, "#ffe08a", 220);
          sfx.playOverdrive();
          addFloatText(HUB_X, HUB_Y - 102, "FLOW OVERDRIVE x2!", "#ffe08a", 19);
        }
      }

      spawnRipple(node.x, node.y, pulseColor, timing.radius);
      spawnBurst(node.x, node.y, pulseColor, timing.burst, 128);
      addFloatText(
        node.x,
        node.y - 34,
        crossedBraid ? `BRAID ${timing.label} +${gained}` : `${timing.label} +${gained}`,
        pulseColor,
        timing.label === "PERFECT" ? 16 : 13
      );

      state.seqIndex += 1;

      if (state.seqIndex >= state.sequence.length) {
        sfx.playSequenceClear();
        const bonus = 250 * state.wave;
        state.score += bonus;
        spawnRipple(HUB_X, HUB_Y, "#35d0c8", 160);

        if (state.starterMode) {
          state.starterSeqDone += 1;
          if (state.starterSeqDone >= STARTER_SEQUENCES.length) {
            state.starterMode = false;
            state.wave = 2;
            state.sequencesCleared = 0;
            state.waveGoal = 4;
            state.beatPeriod = 0.98;
            state.empTimer = state.empPeriod;
            state.siltCooldown = 2.6;
            addFloatText(HUB_X, HUB_Y - 62, `STARTER CLEAR +${bonus}`, "#35d0c8", 17);
            addFloatText(HUB_X, HUB_Y - 92, `${getStageName(state.wave)} — LIVE`, "#f6cf7f", 19);
          } else {
            addFloatText(HUB_X, HUB_Y - 62, `NICE! +${bonus}`, "#35d0c8", 17);
          }
        } else {
          state.sequencesCleared += 1;
          addFloatText(HUB_X, HUB_Y - 58, `RELEASED +${bonus}`, "#35d0c8", 17);

          if (state.sequencesCleared >= state.waveGoal) {
            state.wave += 1;
            state.sequencesCleared = 0;
            state.waveGoal = 3 + Math.floor(state.wave / 2);
            state.beatPeriod = Math.max(0.62, 1.05 - (state.wave - 1) * 0.06);
            state.empPeriod = Math.max(4.8, 8.5 - (state.wave - 1) * 0.45);
            state.empTimer = Math.min(state.empTimer, state.empPeriod);
            addFloatText(HUB_X, HUB_Y - 88, `STAGE ${state.wave}: ${getStageName(state.wave)}`, "#f6cf7f", 19);
          }
        }

        generateSequence();
      } else {
        const nextNode = state.nodes[state.sequence[state.seqIndex]];
        if (nextNode && (nextNode.empLockTimer > 0 || nextNode.siltTimer > 0)) {
          const free = getAvailableNodes(node.id);
          if (free.length > 0) {
            state.sequence[state.seqIndex] = free[Math.floor(Math.random() * free.length)].id;
          }
        }
        syncSequenceHud();
      }
      syncHud();
    } else {
      node.errorFlash = 0.85;
      state.stats.misses += 1;
      sfx.playWrong();
      state.combo = 1;
      state.shake = 5;
      spawnRipple(node.x, node.y, "#f06552", 58);
      addFloatText(node.x, node.y - 32, "OUT OF SEQ", "#ff9c8e", 12);
      syncHud();
    }
  }

  // ---------------------------------------------------------------------------
  // HUD Sync
  // ---------------------------------------------------------------------------
  function triggerFlushValve() {
    if (state.mode !== "playing" || state.flushCharge < 100) return false;
    state.flushCharge = 0;
    let cleared = 0;
    for (const n of state.nodes) {
      if (n.siltTimer > 0) {
        n.siltTimer = 0;
        cleared += 1;
        spawnRipple(n.x, n.y, "#35d0c8", 84);
      }
      if (n.empLockTimer > 0) {
        n.empLockTimer = Math.max(0, n.empLockTimer - 2.5);
        cleared += 1;
        spawnRipple(n.x, n.y, "#72e6ff", 84);
      }
    }
    state.empTimer = Math.min(state.empPeriod, state.empTimer + 2.0);
    spawnRipple(HUB_X, HUB_Y, "#35d0c8", 210);
    sfx.playFlush();
    addFloatText(HUB_X, HUB_Y - 76, cleared > 0 ? "DELTA FLUSHED!" : "PRESSURE BOOST", "#35d0c8", 18);
    syncPartStates();
    syncHud();
    return true;
  }

  function syncHud() {
    if (hudStageLabel) {
      hudStageLabel.textContent = state.starterMode ? "CALM" : "STAGE";
    }
    hudWave.textContent = state.starterMode ? "1" : String(state.wave);
    hudScore.textContent = String(state.score);
    hudCombo.textContent = `x${state.combo}`;
    if (flushBtn) {
      const pct = Math.round(state.flushCharge);
      flushBtn.textContent = pct >= 100 ? "FLUSH [F]" : `FLUSH ${pct}%`;
      flushBtn.style.borderColor = pct >= 100 ? "#35d0c8" : "";
      flushBtn.style.color = pct >= 100 ? "#35d0c8" : "";
    }
    if (hudEmpPill) {
      hudEmpPill.classList.toggle("inactive", state.starterMode);
    }
    if (state.starterMode) {
      hudEmpFill.style.width = "0%";
      hudEmpTime.textContent = "OFF";
    }
    hudSeals.innerHTML = "";
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement("span");
      dot.className = "seal-dot" + (i >= state.seals ? " lost" : "");
      hudSeals.appendChild(dot);
    }
  }

  function syncSequenceHud() {
    hudSequence.innerHTML = "";
    state.sequence.forEach((nodeId, idx) => {
      const pip = document.createElement("span");
      pip.className = "seq-pip";
      if (idx < state.seqIndex) pip.classList.add("done");
      else if (idx === state.seqIndex) pip.classList.add("active");
      pip.textContent = NODE_LAYOUT[nodeId].key;
      hudSequence.appendChild(pip);
    });
  }

  // ---------------------------------------------------------------------------
  // 960x540 Canvas Fit & Bounding-Rectangle Pointer Mapping
  // ---------------------------------------------------------------------------
  function fitCanvasToStage() {
    const padX = 24;
    const padY = 24;
    const availW = Math.max(240, playfieldStage.clientWidth - padX);
    const availH = Math.max(135, playfieldStage.clientHeight - padY);
    const scale = Math.min(availW / WORLD_W, availH / WORLD_H);

    const cssW = Math.floor(WORLD_W * scale);
    const cssH = Math.floor(WORLD_H * scale);

    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    // Crisp DPR backing store while preserving 960x540 logical drawing coordinates
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(WORLD_W * dpr);
    const targetH = Math.round(WORLD_H * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Maps viewport client coordinates through the canvas bounding rectangle
   * directly into the 960x540 logical coordinate space.
   */
  function mapPointerToLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const rx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    const ry = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    return {
      x: Math.max(0, Math.min(WORLD_W, rx * WORLD_W)),
      y: Math.max(0, Math.min(WORLD_H, ry * WORLD_H)),
      rect,
    };
  }

  function findNodeAt(lx, ly, extraPad = 0) {
    const hitRadius = CONFIG.radii.solenoidHit + extraPad;
    for (const n of state.nodes) {
      const dx = lx - n.x;
      const dy = ly - n.y;
      if (dx * dx + dy * dy <= hitRadius * hitRadius) return n.id;
    }
    return -1;
  }

  // ---------------------------------------------------------------------------
  // Unified Input State & Action Dispatcher
  // Both keyboard and pointer inputs map to the exact same action handlers.
  // Held input is cleared automatically on window blur / visibility change.
  // ---------------------------------------------------------------------------
  const inputState = {
    heldKeys: new Set(),
    pointerDown: false,
    lastInputSource: "none", // "keyboard" | "pointer"
    lastAction: "none",
  };

  function clearHeldInput() {
    inputState.heldKeys.clear();
    inputState.pointerDown = false;
    state.hoverNode = -1;
  }

  function isInsideHub(lx, ly) {
    const dx = lx - HUB_X;
    const dy = ly - HUB_Y;
    return dx * dx + dy * dy <= 56 * 56;
  }

  function dispatchAction(action, payload = null, source = "pointer") {
    inputState.lastInputSource = source;
    inputState.lastAction = action;

    switch (action) {
      case "start":
      case "retry":
        startGame();
        return true;
      case "pulseHighlighted": {
        if (state.mode !== "playing") return false;
        const targetId = state.sequence[state.seqIndex];
        if (typeof targetId === "number") {
          pulseSolenoid(targetId);
          return true;
        }
        return false;
      }
      case "pulseCoil": {
        if (state.mode !== "playing") return false;
        if (typeof payload === "number" && payload >= 0 && payload < state.nodes.length) {
          pulseSolenoid(payload);
          return true;
        }
        return false;
      }
      case "toggleMute": {
        const muted = sfx.toggleMute();
        muteBtn.classList.toggle("muted", muted);
        muteBtn.textContent = muted ? "OFF" : "SFX";
        return true;
      }
      case "flush":
        return triggerFlushValve();
      case "togglePause": {
        if (state.mode !== "playing" && state.mode !== "paused") return false;
        state.paused = !state.paused;
        state.mode = state.paused ? "paused" : "playing";
        if (state.paused) clearHeldInput();
        if (pauseBtn) pauseBtn.textContent = state.paused ? "RESUME" : "PAUSE";
        return true;
      }
      default:
        return false;
    }
  }

  canvas.addEventListener("pointermove", (e) => {
    const p = mapPointerToLogical(e.clientX, e.clientY);
    state.pointer.x = p.x;
    state.pointer.y = p.y;
    state.pointer.inside = true;
    state.hoverNode = findNodeAt(p.x, p.y);
    ptrReadout.textContent = `PTR ${Math.round(p.x)}, ${Math.round(p.y)}`;
  });

  canvas.addEventListener("pointerleave", () => {
    state.pointer.inside = false;
    inputState.pointerDown = false;
    state.hoverNode = -1;
    ptrReadout.textContent = "PTR —, —";
  });

  canvas.addEventListener("pointerup", () => {
    inputState.pointerDown = false;
  });

  canvas.addEventListener("pointercancel", () => {
    clearHeldInput();
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    inputState.pointerDown = true;
    const p = mapPointerToLogical(e.clientX, e.clientY);
    state.pointer.x = p.x;
    state.pointer.y = p.y;
    ptrReadout.textContent = `PTR ${Math.round(p.x)}, ${Math.round(p.y)}`;
    if (state.mode !== "playing") return;

    // Clicking the central hub triggers the exact same action as pressing Space
    if (isInsideHub(p.x, p.y)) {
      dispatchAction("pulseHighlighted", null, "pointer");
      return;
    }

    const extraPad = e.pointerType === "touch" ? 8 : 0;
    const id = findNodeAt(p.x, p.y, extraPad);
    if (id >= 0) {
      dispatchAction("pulseCoil", id, "pointer");
    }
  });

  window.addEventListener("keydown", (e) => {
    const code = e.code || e.key;
    if (code === "Space" || e.key === " ") {
      e.preventDefault();
    }
    if (e.repeat || inputState.heldKeys.has(code)) return;
    inputState.heldKeys.add(code);

    if (code === "Space" || e.key === " ") {
      if (state.mode === "playing") {
        dispatchAction("pulseHighlighted", null, "keyboard");
      } else {
        dispatchAction("start", null, "keyboard");
      }
      return;
    }

    if (e.key === "Enter" && state.mode !== "playing") {
      dispatchAction("start", null, "keyboard");
      return;
    }

    if (e.key === "r" || e.key === "R") {
      dispatchAction("retry", null, "keyboard");
      return;
    }

    if (e.key === "m" || e.key === "M") {
      dispatchAction("toggleMute", null, "keyboard");
      return;
    }

    if (e.key === "f" || e.key === "F") {
      dispatchAction("flush", null, "keyboard");
      return;
    }

    if (e.key === "p" || e.key === "P" || e.key === "Escape") {
      dispatchAction("togglePause", null, "keyboard");
      return;
    }

    const idx = parseInt(e.key, 10) - 1;
    if (idx >= 0 && idx < state.nodes.length && state.mode === "playing") {
      dispatchAction("pulseCoil", idx, "keyboard");
    }
  });

  window.addEventListener("keyup", (e) => {
    const code = e.code || e.key;
    inputState.heldKeys.delete(code);
  });

  window.addEventListener("blur", clearHeldInput);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearHeldInput();
  });

  startBtn.addEventListener("click", () => dispatchAction("start", null, "pointer"));
  restartBtn.addEventListener("click", () => dispatchAction("retry", null, "pointer"));
  retryBtn.addEventListener("click", () => dispatchAction("retry", null, "pointer"));
  muteBtn.addEventListener("click", () => dispatchAction("toggleMute", null, "pointer"));
  if (flushBtn) flushBtn.addEventListener("click", () => dispatchAction("flush", null, "pointer"));
  if (pauseBtn) pauseBtn.addEventListener("click", () => dispatchAction("togglePause", null, "pointer"));

  window.addEventListener("resize", fitCanvasToStage);
  fitCanvasToStage();
  syncHud();
  syncSequenceHud();

  // Lightweight read-only debug handle for corner/viewport & reset verification
  window.HYDRA_PLAYFIELD = {
    config: CONFIG,
    logicalWidth: WORLD_W,
    logicalHeight: WORLD_H,
    mapPointerToLogical,
    dispatchAction,
    clearHeldInput,
    reset: resetGame,
    getInputState: () => ({
      heldKeys: Array.from(inputState.heldKeys),
      pointerDown: inputState.pointerDown,
      lastInputSource: inputState.lastInputSource,
      lastAction: inputState.lastAction,
    }),
    getNodes: () => state.nodes.map((n) => ({ id: n.id, key: n.key, x: n.x, y: n.y, state: n.state })),
    getParts: () => ({
      solenoids: state.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: { ...n.position },
        shape: { ...n.shape },
        state: n.state,
        resetValue: { ...n.resetValue },
      })),
      floodgates: state.floodgates.map((fg) => ({
        id: fg.id,
        type: fg.type,
        position: { ...fg.position },
        shape: { ...fg.shape },
        state: fg.state,
        resetValue: { ...fg.resetValue },
      })),
      pinLocks: state.pinLocks.map((pl) => ({
        id: pl.id,
        type: pl.type,
        position: { ...pl.position },
        shape: { ...pl.shape },
        state: pl.state,
        resetValue: { ...pl.resetValue },
      })),
      empEmitter: {
        id: state.empEmitter.id,
        type: state.empEmitter.type,
        position: { ...state.empEmitter.position },
        shape: { ...state.empEmitter.shape },
        state: state.empEmitter.state,
        resetValue: { ...state.empEmitter.resetValue },
      },
    }),
    getState: () => ({
      mode: state.mode,
      starterMode: state.starterMode,
      firstHintActive: state.firstHintActive,
      wave: state.wave,
      score: state.score,
      seals: state.seals,
      seqIndex: state.seqIndex,
    }),
  };

  // ---------------------------------------------------------------------------
  // Simulation Step
  // ---------------------------------------------------------------------------
  function update(dt) {
    state.time += dt;

    const flowBoost = state.mode === "playing" ? 1 + (state.wave - 1) * 0.12 : 0.72;
    for (const d of state.flowDots) {
      d.t += d.speed * flowBoost * dt;
      if (d.t > 1) d.t -= 1;
    }

    state.shake = Math.max(0, state.shake - dt * 24);
    state.hubPulse = Math.max(0, state.hubPulse - dt * 2.8);
    state.beatPulse = Math.max(0, state.beatPulse - dt * 3.5);
    if (state.overdriveTimer > 0 && state.mode === "playing") {
      state.overdriveTimer = Math.max(0, state.overdriveTimer - dt);
    }

    for (const n of state.nodes) {
      n.plunger = Math.max(0, n.plunger - dt * 5.2);
      n.glow = Math.max(0, n.glow - dt * 2.5);
      n.errorFlash = Math.max(0, n.errorFlash - dt * 3.2);
      if (n.empLockTimer > 0) n.empLockTimer = Math.max(0, n.empLockTimer - dt);
      if (n.siltTimer > 0) {
        const wasSilted = n.siltTimer > 0;
        n.siltTimer = Math.max(0, n.siltTimer - dt);
        if (wasSilted && n.siltTimer === 0) {
          spawnRipple(n.x, n.y, "#35d0c8", 68);
          addFloatText(n.x, n.y - 30, "GATE CLEAR", "#8ef2ec", 11);
        }
      }
      n.siltLevel += ((n.siltTimer > 0 ? 1 : 0) - n.siltLevel) * Math.min(1, dt * 7);
    }

    if (state.empWaveActive) {
      state.empWaveRadius += dt * 620;
      if (state.empWaveRadius > 620) state.empWaveActive = false;
    }

    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        state.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }

    for (let i = state.ripples.length - 1; i >= 0; i--) {
      const r = state.ripples[i];
      r.life += dt;
      if (r.life >= r.maxLife) {
        state.ripples.splice(i, 1);
        continue;
      }
      const p = r.life / r.maxLife;
      r.r = 16 + (r.maxR - 16) * (1 - Math.pow(1 - p, 2));
    }

    for (let i = state.floatTexts.length - 1; i >= 0; i--) {
      const f = state.floatTexts[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        state.floatTexts.splice(i, 1);
        continue;
      }
      f.y -= dt * 28;
    }

    if (state.mode === "paused") {
      return;
    }
    if (state.mode !== "playing") {
      state.beatPhase = (state.time * 0.65) % 1;
      hudEmpFill.style.width = "0%";
      hudEmpTime.textContent = "OFF";
      syncPartStates();
      return;
    }

    // Traveling hydraulic pulse beads along braided canals
    for (let i = state.canalPulses.length - 1; i >= 0; i--) {
      const cp = state.canalPulses[i];
      cp.t += cp.dir * cp.speed * dt;
      if (cp.t > 1 || cp.t < 0) {
        state.canalPulses.splice(i, 1);
      }
    }

    const totalBeatTime = state.beatPhase + dt / state.beatPeriod;
    if (totalBeatTime >= 1) {
      state.beatPhase = totalBeatTime - Math.floor(totalBeatTime);
      state.beatCount += 1;
      state.beatPulse = 1;
      sfx.playTick(state.beatCount % 4 === 0);
    } else {
      state.beatPhase = totalBeatTime;
    }

    // Keep later hazards (EMP pulses & Silted floodgates) inactive during the calm starter stage
    if (state.starterMode) {
      hudEmpFill.style.width = "0%";
      hudEmpTime.textContent = "OFF";
      syncPartStates();
      return;
    }

    state.empTimer -= dt;
    if (state.empTimer <= 0) triggerEmpPulse();
    const empPct = Math.max(0, Math.min(100, (1 - state.empTimer / state.empPeriod) * 100));
    hudEmpFill.style.width = `${empPct.toFixed(1)}%`;
    hudEmpTime.textContent = `${Math.max(0, state.empTimer).toFixed(1)}s`;

    state.siltCooldown -= dt;
    if (state.siltCooldown <= 0) {
      spawnSiltHazard();
      state.siltCooldown = Math.max(2.2, 4.4 - (state.wave - 1) * 0.28) + Math.random() * 1.1;
    }
    syncPartStates();
  }

  // ---------------------------------------------------------------------------
  // Rendering (strictly in 0..960 x 0..540)
  // ---------------------------------------------------------------------------
  function drawCanalPath(c) {
    ctx.beginPath();
    ctx.moveTo(c.p0[0], c.p0[1]);
    ctx.bezierCurveTo(c.c1[0], c.c1[1], c.c2[0], c.c2[1], c.p1[0], c.p1[1]);
  }

  function drawCornerFiducials() {
    const len = 18;
    const pad = 4;
    ctx.save();
    ctx.strokeStyle = "rgba(246, 207, 127, 0.55)";
    ctx.lineWidth = 2;

    // Top-left (0, 0)
    ctx.beginPath();
    ctx.moveTo(pad, pad + len); ctx.lineTo(pad, pad); ctx.lineTo(pad + len, pad);
    // Top-right (960, 0)
    ctx.moveTo(WORLD_W - pad - len, pad); ctx.lineTo(WORLD_W - pad, pad); ctx.lineTo(WORLD_W - pad, pad + len);
    // Bottom-left (0, 540)
    ctx.moveTo(pad, WORLD_H - pad - len); ctx.lineTo(pad, WORLD_H - pad); ctx.lineTo(pad + len, WORLD_H - pad);
    // Bottom-right (960, 540)
    ctx.moveTo(WORLD_W - pad - len, WORLD_H - pad); ctx.lineTo(WORLD_W - pad, WORLD_H - pad); ctx.lineTo(WORLD_W - pad, WORLD_H - pad - len);
    ctx.stroke();

    ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = "rgba(246, 207, 127, 0.55)";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("0,0", 8, 8);
    ctx.textAlign = "right";
    ctx.fillText("960,0", WORLD_W - 8, 8);
    ctx.textBaseline = "bottom";
    ctx.textAlign = "left";
    ctx.fillText("0,540", 8, WORLD_H - 7);
    ctx.textAlign = "right";
    ctx.fillText("960,540", WORLD_W - 8, WORLD_H - 7);
    ctx.restore();
  }

  // Offscreen cached sandstone delta terrain backdrop (single blit per frame)
  let backdropCanvas = null;
  function buildBackdropCanvas() {
    const off = document.createElement("canvas");
    off.width = WORLD_W;
    off.height = WORLD_H;
    const bctx = off.getContext("2d");

    // 1) Calm recessed alluvial gradient
    const bgGrad = bctx.createRadialGradient(HUB_X, HUB_Y, 40, HUB_X, HUB_Y, 620);
    bgGrad.addColorStop(0, CONFIG.palette.bgInner);
    bgGrad.addColorStop(0.68, CONFIG.palette.bgMid);
    bgGrad.addColorStop(1, CONFIG.palette.bgOuter);
    bctx.fillStyle = bgGrad;
    bctx.fillRect(0, 0, WORLD_W, WORLD_H);

    // 2) Topographic sandstone terrace contours flanking the delta
    bctx.save();
    for (let i = 0; i < 4; i++) {
      bctx.beginPath();
      bctx.ellipse(HUB_X, HUB_Y, 210 + i * 115, 115 + i * 68, 0, 0, Math.PI * 2);
      bctx.fillStyle = `rgba(176, 152, 108, ${0.022 - i * 0.003})`;
      bctx.fill();
      bctx.strokeStyle = `rgba(196, 173, 128, ${0.055 - i * 0.008})`;
      bctx.lineWidth = 1;
      bctx.stroke();
    }

    // 3) Quiet alluvial dry-bank shelves (north & south)
    const shelves = [
      { x: 110, y: 42, rx: 145, ry: 34 },
      { x: 850, y: 42, rx: 145, ry: 34 },
      { x: 110, y: 498, rx: 145, ry: 34 },
      { x: 850, y: 498, rx: 145, ry: 34 },
      { x: 480, y: 26, rx: 190, ry: 28 },
      { x: 480, y: 514, rx: 190, ry: 28 },
    ];
    for (const sh of shelves) {
      bctx.beginPath();
      bctx.ellipse(sh.x, sh.y, sh.rx, sh.ry, 0, 0, Math.PI * 2);
      bctx.fillStyle = "rgba(116, 104, 78, 0.14)";
      bctx.fill();
      bctx.strokeStyle = "rgba(196, 173, 128, 0.07)";
      bctx.lineWidth = 1;
      bctx.stroke();
    }
    bctx.restore();

    // 4) Soft pebble & sandstone scatter from pre-seeded environment rocks
    for (const r of state.backgroundRocks) {
      bctx.beginPath();
      bctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      bctx.fillStyle = `rgba(196, 173, 128, ${r.alpha})`;
      bctx.fill();
    }
    // Fine grain speckles for tactile stone feel
    let seed = 1273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    bctx.fillStyle = "rgba(218, 198, 152, 0.055)";
    for (let i = 0; i < 180; i++) {
      bctx.fillRect(rand() * WORLD_W, rand() * WORLD_H, 1.5, 1.5);
    }

    // 5) Engineering blueprint survey grid
    bctx.strokeStyle = "rgba(130, 188, 190, 0.045)";
    bctx.lineWidth = 1;
    const step = CONFIG.world.gridStep;
    for (let x = step; x < WORLD_W; x += step) {
      bctx.beginPath(); bctx.moveTo(x, 0); bctx.lineTo(x, WORLD_H); bctx.stroke();
    }
    for (let y = step; y < WORLD_H; y += step) {
      bctx.beginPath(); bctx.moveTo(0, y); bctx.lineTo(WORLD_W, y); bctx.stroke();
    }

    return off;
  }

  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function render() {
    ctx.save();

    if (!backdropCanvas) {
      backdropCanvas = buildBackdropCanvas();
    }

    // Subtle micro-shake (disabled automatically when reduced-motion is preferred)
    if (!reducedMotion && state.shake > 0) {
      ctx.fillStyle = CONFIG.palette.bgOuter;
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
    }

    // Single fast blit of the layered sandstone delta backdrop
    ctx.drawImage(backdropCanvas, 0, 0);

    // Cross-braid secondary stone channels
    ctx.lineCap = "round";
    for (const c of CROSS_CANALS) {
      drawCanalPath(c);
      ctx.strokeStyle = "#3c4b44";
      ctx.lineWidth = c.width + 10;
      ctx.stroke();

      drawCanalPath(c);
      ctx.strokeStyle = "#124956";
      ctx.lineWidth = c.width;
      ctx.stroke();
    }

    // Main braided aqueduct canals
    const activeTargetId = state.mode === "playing" ? state.sequence[state.seqIndex] : -1;
    for (const c of CANALS) {
      ctx.save();
      ctx.translate(0, 4);
      drawCanalPath(c);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.34)";
      ctx.lineWidth = c.width + 14;
      ctx.stroke();
      ctx.restore();

      drawCanalPath(c);
      ctx.strokeStyle = "#333f3b";
      ctx.lineWidth = c.width + 12;
      ctx.stroke();

      drawCanalPath(c);
      ctx.strokeStyle = "rgba(182, 162, 120, 0.16)";
      ctx.lineWidth = c.width + 7;
      ctx.stroke();

      drawCanalPath(c);
      ctx.strokeStyle = "#0e3843";
      ctx.lineWidth = c.width;
      ctx.stroke();

      drawCanalPath(c);
      ctx.strokeStyle = "#155564";
      ctx.lineWidth = c.width * 0.56;
      ctx.stroke();

      if (c.node !== null && state.nodes[c.node].siltLevel > 0.02) {
        drawCanalPath(c);
        ctx.strokeStyle = `rgba(186, 126, 48, ${state.nodes[c.node].siltLevel * 0.6})`;
        ctx.lineWidth = c.width * 0.85;
        ctx.stroke();
      }

      if (c.node !== null && c.node === activeTargetId) {
        drawCanalPath(c);
        ctx.strokeStyle = `rgba(246, 207, 127, ${0.15 + 0.14 * (1 - state.beatPhase)})`;
        ctx.lineWidth = c.width * 0.42;
        ctx.stroke();
      }
    }

    // Animated curved shimmer bands showing unmistakable left-to-right flow
    ctx.save();
    ctx.setLineDash([14, 28]);
    ctx.lineDashOffset = -(state.time * (state.mode === "playing" ? 46 : 24));
    ctx.lineCap = "round";
    for (const c of CANALS) {
      const isSilted = c.node !== null && state.nodes[c.node].siltLevel > 0.35;
      drawCanalPath(c);
      ctx.strokeStyle = isSilted
        ? "rgba(218, 162, 78, 0.24)"
        : "rgba(156, 236, 238, 0.16)";
      ctx.lineWidth = Math.max(2, c.width * 0.16);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // Animated water streamlines
    for (const d of state.flowDots) {
      const c = CANALS[d.canalIndex];
      const pt = bezierPoint(c, d.t);
      const isSilted = c.node !== null && state.nodes[c.node].siltLevel > 0.3;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y + d.offset * c.width, d.size, 0, Math.PI * 2);
      ctx.fillStyle = isSilted
        ? `rgba(222, 166, 84, ${d.alpha})`
        : `rgba(146, 239, 235, ${d.alpha})`;
      ctx.fill();
    }

    // Upstream intake weir spillways & animated foam crests
    const intakeYs = [118, 270, 422];
    ctx.save();
    for (let i = 0; i < intakeYs.length; i++) {
      const wy = intakeYs[i];
      // Stone weir lip
      ctx.fillStyle = "rgba(214, 180, 118, 0.28)";
      ctx.fillRect(10, wy - 19, 5, 38);
      // Oscillating foam arcs
      const waveOff = (state.time * 28 + i * 9) % 24;
      ctx.strokeStyle = "rgba(205, 248, 246, 0.32)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(18 + waveOff, wy - 12);
      ctx.quadraticCurveTo(25 + waveOff, wy, 18 + waveOff, wy + 12);
      ctx.stroke();
      ctx.strokeStyle = "rgba(170, 238, 236, 0.18)";
      ctx.beginPath();
      ctx.moveTo(18 + ((waveOff + 12) % 24), wy - 9);
      ctx.quadraticCurveTo(23 + ((waveOff + 12) % 24), wy, 18 + ((waveOff + 12) % 24), wy + 9);
      ctx.stroke();

      // Downstream estuary discharge ripples (right edge)
      const disPhase = (state.time * 0.9 + i * 0.33) % 1;
      const disR = 8 + disPhase * 22;
      ctx.strokeStyle = `rgba(146, 239, 235, ${(1 - disPhase) * 0.28})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(WORLD_W - 8, wy, disR, Math.PI * 0.65, Math.PI * 1.35);
      ctx.stroke();
    }
    ctx.restore();

    // Central manifold hub
    drawCentralHub();

    // Hydraulic pulse beads traveling from pulsed solenoids into hub
    for (const cp of state.canalPulses) {
      const pt = bezierPoint(cp.canal, cp.t);
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = cp.color;
      ctx.globalAlpha = 0.28;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#fff8e0";
      ctx.fill();
      ctx.restore();
    }

    // Ripples & EMP shockwave
    for (const r of state.ripples) {
      const p = 1 - r.life / r.maxLife;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = p * 0.85;
      ctx.lineWidth = 3 * p + 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (state.empWaveActive) {
      const alpha = Math.max(0, 1 - state.empWaveRadius / 620);
      ctx.beginPath();
      ctx.arc(HUB_X, HUB_Y, state.empWaveRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(114, 230, 255, ${alpha * 0.85})`;
      ctx.lineWidth = 5 * alpha + 1.5;
      ctx.stroke();
    }

    // Draw explicit Floodgate lock objects positioned across the confluent canals
    for (const fg of state.floodgates) {
      drawFloodgate(fg);
    }

    // 6 Solenoid Plunger Assemblies
    for (const n of state.nodes) {
      drawSolenoidNode(n, n.state === "selected", n.id === state.hoverNode);
    }

    // Progressive EMP telegraph on the most recently used switch before discharge
    if (
      state.mode === "playing" &&
      !state.starterMode &&
      state.empTimer <= 2.4 &&
      state.lastUsedNode >= 0
    ) {
      const target = state.nodes[state.lastUsedNode];
      if (target && target.empLockTimer <= 0) {
        const urgency = 1 - Math.max(0, state.empTimer / 2.4);
        const pulse = 0.55 + 0.45 * Math.sin(state.time * (10 + urgency * 12));
        ctx.save();
        ctx.translate(target.x, target.y);
        ctx.strokeStyle = `rgba(114, 230, 255, ${0.45 + urgency * 0.5 * pulse})`;
        ctx.lineWidth = 2.5 + urgency * 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, CONFIG.radii.solenoid + 11, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = "800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
        ctx.fillStyle = "#8df0ff";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(`EMP IN ${state.empTimer.toFixed(1)}s`, 0, -CONFIG.radii.solenoid - 13);
        ctx.restore();
      }
    }

    // Short first-interaction callout hint (removed immediately after first success)
    if (state.mode === "playing" && state.firstHintActive && activeTargetId >= 0) {
      drawFirstInteractionHint(state.nodes[activeTargetId]);
    }

    // Particles
    for (const p of state.particles) {
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * alpha + 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Floating texts
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const f of state.floatTexts) {
      const alpha = Math.max(0, 1 - f.life / f.maxLife);
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${f.size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
      ctx.fillText(f.text, f.x + 1, f.y + 1.5);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // Linear rhythmic metronome pulse gauge below the hub
    drawMetronomeGauge();

    // Subtle brass corner fiducial marks for 960x540 bounds verification
    drawCornerFiducials();

    if (state.mode === "paused") {
      ctx.fillStyle = "rgba(6, 16, 21, 0.58)";
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "800 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#f6cf7f";
      ctx.fillText("PAUSED", HUB_X, HUB_Y - 12);
      ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#eef5f2";
      ctx.fillText("Press P / Esc or click RESUME", HUB_X, HUB_Y + 22);
    }

    ctx.restore();
  }

  function drawFloodgate(fg) {
    const { x, y } = fg.position;
    const { w, h } = fg.shape;
    ctx.save();
    ctx.translate(x, y);

    if (fg.state === "silted") {
      ctx.fillStyle = "rgba(197, 138, 59, 0.88)";
      ctx.strokeStyle = "#5c3614";
      ctx.lineWidth = 2;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      // Rising ochre silt bubbles telegraphing active blockage
      ctx.fillStyle = "rgba(255, 224, 163, 0.72)";
      for (let i = 0; i < 3; i++) {
        const bx = -4 + i * 4;
        const by = h / 2 - 4 - ((state.time * 24 + i * 11) % (h - 6));
        ctx.beginPath();
        ctx.arc(bx, by, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (fg.state === "selected") {
      ctx.fillStyle = "rgba(246, 207, 127, 0.28)";
      ctx.strokeStyle = "#f6cf7f";
      ctx.lineWidth = 2;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.fillRect(-w / 2, -h / 2, w, h);
    } else if (fg.state === "completed") {
      ctx.fillStyle = "rgba(53, 208, 200, 0.25)";
      ctx.strokeStyle = "#35d0c8";
      ctx.lineWidth = 2;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.fillRect(-w / 2, -h / 2, w, h);
    } else {
      // Idle open gate rails
      ctx.strokeStyle = "rgba(158, 185, 190, 0.28)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
    }
    ctx.restore();
  }

  function drawMetronomeGauge() {
    const gw = 260;
    const gh = 10;
    const gx = HUB_X - gw / 2;
    const gy = 488;
    const half = gw / 2;
    const beatDist = Math.min(state.beatPhase, 1 - state.beatPhase);
    const inPerfect = beatDist <= 0.13;
    const inGood = beatDist <= 0.25;

    ctx.save();
    // Recessed brass trough
    ctx.fillStyle = "rgba(8, 22, 28, 0.85)";
    ctx.strokeStyle = "rgba(214, 169, 92, 0.35)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(gx, gy, gw, gh, 999);
    ctx.fill();
    ctx.stroke();

    // GOOD window band
    ctx.fillStyle = "rgba(53, 208, 200, 0.22)";
    ctx.fillRect(HUB_X - half * 0.25 * 2, gy + 1.5, half * 0.5 * 2, gh - 3);

    // PERFECT window band
    ctx.fillStyle = inPerfect ? "rgba(255, 224, 138, 0.6)" : "rgba(246, 207, 127, 0.34)";
    ctx.fillRect(HUB_X - half * 0.13 * 2, gy + 1.5, half * 0.26 * 2, gh - 3);

    // Symmetric gliding beat pips converging onto center sweet spot
    const travel = (1 - state.beatPhase) * half;
    const pipColor = inPerfect ? "#ffe08a" : inGood ? "#35d0c8" : "#9eb9be";
    ctx.fillStyle = pipColor;
    for (const dir of [-1, 1]) {
      const px = HUB_X + dir * travel;
      ctx.beginPath();
      ctx.roundRect(px - 3, gy - 3, 6, gh + 6, 3);
      ctx.fill();
    }

    // Center sweet-spot needle
    ctx.fillStyle = inPerfect ? "#fff7da" : "#f6cf7f";
    ctx.fillRect(HUB_X - 1.5, gy - 5, 3, gh + 10);

    // Compact label
    ctx.font = "700 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = "rgba(158, 185, 190, 0.68)";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(state.mode === "playing" ? "RHYTHM BEAT" : "BEAT PREVIEW", HUB_X, gy - 6);
    ctx.restore();
  }

  function drawFirstInteractionHint(node) {
    if (!node) return;
    const bob = Math.sin(state.time * 5.2) * 3.5;
    const placeRight = node.x < HUB_X;
    const boxW = 152;
    const boxH = 34;
    const bx = placeRight ? node.x + 50 : node.x - 50 - boxW;
    const by = node.y - boxH / 2 + bob;

    ctx.save();
    // Pointer arrow toward target solenoid
    ctx.fillStyle = "#f6cf7f";
    ctx.beginPath();
    if (placeRight) {
      ctx.moveTo(bx - 10, node.y + bob);
      ctx.lineTo(bx + 1, node.y + bob - 6);
      ctx.lineTo(bx + 1, node.y + bob + 6);
    } else {
      ctx.moveTo(bx + boxW + 10, node.y + bob);
      ctx.lineTo(bx + boxW - 1, node.y + bob - 6);
      ctx.lineTo(bx + boxW - 1, node.y + bob + 6);
    }
    ctx.closePath();
    ctx.fill();

    // High-contrast callout pill
    ctx.fillStyle = "#f6cf7f";
    ctx.strokeStyle = "#221605";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.font = "800 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = "#1b1204";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`CLICK OR PRESS [${node.key}]`, bx + boxW / 2, by + boxH / 2 + 0.5);
    ctx.restore();
  }

  function drawCentralHub() {
    const baseR = CONFIG.radii.hubOuter;
    const seqRatio =
      state.sequence.length > 0 ? Math.min(1, state.seqIndex / state.sequence.length) : 0;

    // Golden halo when Flow Overdrive is active
    if (state.overdriveTimer > 0) {
      ctx.beginPath();
      ctx.arc(HUB_X, HUB_Y, baseR + 18, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 224, 138, ${0.45 + 0.35 * Math.sin(state.time * 10)})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Rotating outer brass gear ticks
    ctx.save();
    ctx.translate(HUB_X, HUB_Y);
    ctx.rotate(state.time * (state.mode === "playing" ? 0.22 : 0.08));
    ctx.fillStyle = "rgba(214, 169, 92, 0.45)";
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillRect(baseR + 10, -2, 5, 4);
      ctx.restore();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(HUB_X, HUB_Y, baseR + 11, 0, Math.PI * 2);
    ctx.fillStyle = "#2d3d3c";
    ctx.fill();
    ctx.strokeStyle = "rgba(224, 176, 94, 0.55)";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const vGrad = ctx.createRadialGradient(HUB_X, HUB_Y, 5, HUB_X, HUB_Y, baseR + 5);
    vGrad.addColorStop(0, "#2aaab2");
    vGrad.addColorStop(0.55, "#114d5b");
    vGrad.addColorStop(1, "#0b2c35");
    ctx.beginPath();
    ctx.arc(HUB_X, HUB_Y, baseR + 3, 0, Math.PI * 2);
    ctx.fillStyle = vGrad;
    ctx.fill();

    // Pressurized sequence-fill ring showing live lock actuation progress
    if (state.mode === "playing" && seqRatio > 0) {
      ctx.beginPath();
      ctx.arc(HUB_X, HUB_Y, baseR - 1, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * seqRatio);
      ctx.strokeStyle = "rgba(53, 208, 200, 0.72)";
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    // 4 mechanical latch jaws that pinch inward as pin locks complete
    const jawDist = 36 - seqRatio * 6 - state.hubPulse * 3;
    ctx.save();
    ctx.translate(HUB_X, HUB_Y);
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate(Math.PI / 4 + i * (Math.PI / 2));
      ctx.fillStyle = seqRatio >= (i + 1) / 4 ? "#35d0c8" : "#8b7243";
      ctx.strokeStyle = "rgba(10, 22, 26, 0.75)";
      ctx.lineWidth = 1.2;
      ctx.fillRect(jawDist, -4, 7, 8);
      ctx.strokeRect(jawDist, -4, 7, 8);
      ctx.restore();
    }
    ctx.restore();

    // EMP radial progress ring (muted gray-blue while starter hazards are inactive)
    if (state.starterMode) {
      ctx.beginPath();
      ctx.arc(HUB_X, HUB_Y, baseR + 8, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(158, 185, 190, 0.22)";
      ctx.lineWidth = 2.2;
      ctx.stroke();
    } else {
      const empProg = 1 - Math.max(0, state.empTimer / state.empPeriod);
      ctx.beginPath();
      ctx.arc(HUB_X, HUB_Y, baseR + 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * empProg);
      ctx.strokeStyle = empProg > 0.78 ? "#9e7bff" : "#72e6ff";
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }

    // Pin-lock latch objects showing distinct idle / selected / completed states
    for (const pl of state.pinLocks) {
      const px = pl.position.x;
      const py = pl.position.y;
      const pr = pl.shape.radius;
      ctx.beginPath();
      ctx.arc(px, py, pl.state === "selected" ? pr + 1.5 : pr, 0, Math.PI * 2);
      if (pl.state === "completed") {
        ctx.fillStyle = "#35d0c8";
        ctx.strokeStyle = "#d9fffb";
        ctx.lineWidth = 1.8;
      } else if (pl.state === "selected") {
        ctx.fillStyle = "#f6cf7f";
        ctx.strokeStyle = "#fff5d6";
        ctx.lineWidth = 2;
      } else {
        ctx.fillStyle = "rgba(38, 60, 68, 0.9)";
        ctx.strokeStyle = "rgba(158, 185, 190, 0.4)";
        ctx.lineWidth = 1.2;
      }
      ctx.fill();
      ctx.stroke();

      if (pl.state === "completed") {
        ctx.strokeStyle = "#082927";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(px - 2.6, py + 0.2);
        ctx.lineTo(px - 0.6, py + 2.4);
        ctx.lineTo(px + 3, py - 2.2);
        ctx.stroke();
      }
    }

    // Contracting beat ring
    const beatR = 24 + (1 - state.beatPhase) * 34;
    ctx.beginPath();
    ctx.arc(HUB_X, HUB_Y, beatR, 0, Math.PI * 2);
    ctx.strokeStyle =
      state.beatPhase < 0.24 || state.beatPhase > 0.78
        ? "rgba(246, 207, 127, 0.92)"
        : "rgba(53, 208, 200, 0.45)";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Core pin-lock readout
    ctx.beginPath();
    ctx.arc(HUB_X, HUB_Y, 24, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(18, 42, 48, 0.9)";
    ctx.fill();
    ctx.strokeStyle = "#f6cf7f";
    ctx.lineWidth = 2 + state.hubPulse * 2.5;
    ctx.stroke();

    const targetId = state.mode === "playing" ? state.sequence[state.seqIndex] : -1;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (targetId >= 0) {
      ctx.font = "800 22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#fff4d6";
      ctx.fillText(NODE_LAYOUT[targetId].key, HUB_X, HUB_Y - 1);
      ctx.font = "700 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "rgba(246, 207, 127, 0.78)";
      ctx.fillText("SPACE", HUB_X, HUB_Y + 14);
    } else {
      ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#9eb9be";
      ctx.fillText("HUB", HUB_X, HUB_Y + 1);
    }
  }

  function drawSolenoidNode(n, isTarget, isHover) {
    const r = 32;
    ctx.save();
    ctx.translate(n.x, n.y);

    if (isTarget) {
      const beatR = r + 4 + (1 - state.beatPhase) * 24;
      ctx.beginPath();
      ctx.arc(0, 0, beatR, 0, Math.PI * 2);
      ctx.strokeStyle =
        state.beatPhase < 0.24 || state.beatPhase > 0.78
          ? "rgba(246, 207, 127, 0.95)"
          : "rgba(246, 207, 127, 0.45)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Shadow
    ctx.beginPath();
    ctx.arc(0, 4, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
    ctx.fill();

    // Housing
    ctx.beginPath();
    ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = isHover ? "#3b4e4c" : "#283839";
    ctx.fill();

    let rimColor = "rgba(214, 169, 92, 0.55)";
    if (n.state === "locked") rimColor = "#72e6ff";
    else if (n.state === "silted") rimColor = "#e09a3e";
    else if (n.state === "selected") rimColor = "#f6cf7f";
    else if (n.state === "completed") rimColor = "#35d0c8";
    else if (n.errorFlash > 0.1) rimColor = "#f06552";

    ctx.strokeStyle = rimColor;
    ctx.lineWidth = isTarget ? 3.5 : 2.5;
    ctx.stroke();

    // Coil dashes
    ctx.save();
    ctx.rotate(state.time * (isTarget ? 0.9 : 0.15) * (n.id % 2 === 0 ? 1 : -1));
    ctx.strokeStyle = isTarget ? "rgba(246, 207, 127, 0.65)" : "rgba(209, 134, 68, 0.42)";
    ctx.lineWidth = 2.4;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, r - 4.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Articulated plunger axis aimed directly at the central manifold hub
    const axisAng = Math.atan2(HUB_Y - n.y, HUB_X - n.x);
    const strokeExt = n.plunger * 11;

    // Brass mounting flange & sliding iron plunger rod
    ctx.save();
    ctx.rotate(axisAng);
    // Rear anchor cap
    ctx.fillStyle = "#5b4827";
    ctx.fillRect(-r - 7, -7, 8, 14);
    ctx.strokeStyle = "rgba(246, 207, 127, 0.45)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-r - 7, -7, 8, 14);

    // Front guide collar
    ctx.fillStyle = "#3c4b49";
    ctx.fillRect(r - 2, -9, 9, 18);
    ctx.strokeStyle = isTarget ? "#f6cf7f" : "rgba(214, 169, 92, 0.48)";
    ctx.strokeRect(r - 2, -9, 9, 18);

    // Sliding iron plunger rod extending toward hub
    ctx.fillStyle = n.plunger > 0.1 ? "#d9f4f2" : "#93a9ad";
    ctx.fillRect(r + 1, -4, 7 + strokeExt, 8);
    ctx.fillStyle = isTarget || n.plunger > 0.15 ? "#f6cf7f" : "#c79a4e";
    ctx.fillRect(r + 7 + strokeExt, -6.5, 4.5, 13);

    // Directional magnetic field arcs pulsing out from the coil when selected/actuated
    if (n.plunger > 0.06 || isTarget) {
      const arcAlpha = Math.max(n.plunger * 0.85, isTarget ? 0.35 * (1 - state.beatPhase) : 0);
      ctx.strokeStyle = n.plunger > 0.1 ? `rgba(114, 245, 236, ${arcAlpha})` : `rgba(246, 207, 127, ${arcAlpha})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 2; i++) {
        const arcR = r + 10 + i * 7 + strokeExt * 0.6;
        ctx.beginPath();
        ctx.arc(0, 0, arcR, -0.52, 0.52);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Plunger cap
    const dirToHub = n.x < HUB_X ? 1 : -1;
    const plungerOffset = n.plunger * 7 * dirToHub;

    // Warm copper coil heat glow ring
    if (n.glow > 0.05 || n.plunger > 0.05) {
      ctx.beginPath();
      ctx.arc(0, 0, r - 2, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(246, 207, 127, ${Math.min(0.75, n.glow * 0.55 + n.plunger * 0.35)})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(plungerOffset, 0, r - 9, 0, Math.PI * 2);
    const coreGrad = ctx.createRadialGradient(plungerOffset - 4, -6, 2, plungerOffset, 0, r - 9);
    if (n.state === "locked") {
      coreGrad.addColorStop(0, "#75e3ff");
      coreGrad.addColorStop(1, "#1e4b6b");
    } else if (n.state === "silted") {
      coreGrad.addColorStop(0, "#d49a4e");
      coreGrad.addColorStop(1, "#5c3917");
    } else if (n.state === "selected") {
      coreGrad.addColorStop(0, "#fff0bd");
      coreGrad.addColorStop(0.6, "#d99d3b");
      coreGrad.addColorStop(1, "#6b4818");
    } else if (n.state === "completed" || n.glow > 0.05) {
      coreGrad.addColorStop(0, "#99fff6");
      coreGrad.addColorStop(1, "#156d6b");
    } else {
      coreGrad.addColorStop(0, "#5e797d");
      coreGrad.addColorStop(1, "#1c2d31");
    }
    ctx.fillStyle = coreGrad;
    ctx.fill();

    // Key number or completed checkmark badge
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 17px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = n.state === "selected" ? "#231604" : n.state === "completed" ? "#062b2a" : "#eef7f5";
    ctx.fillText(n.key, plungerOffset, 1);

    if (n.state === "completed") {
      ctx.beginPath();
      ctx.arc(r - 4, -r + 5, 9, 0, Math.PI * 2);
      ctx.fillStyle = "#35d0c8";
      ctx.fill();
      ctx.strokeStyle = "#062020";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.font = "800 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#062020";
      ctx.fillText("✓", r - 4, -r + 5.5);
    }

    // Silt floodgate hazard bars
    if (n.siltLevel > 0.05) {
      ctx.save();
      ctx.globalAlpha = n.siltLevel * 0.9;
      ctx.strokeStyle = "#5c3614";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-20, -13); ctx.lineTo(20, -13);
      ctx.moveTo(-22, 0);   ctx.lineTo(22, 0);
      ctx.moveTo(-20, 13);  ctx.lineTo(20, 13);
      ctx.stroke();

      ctx.font = "800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#ffe0a3";
      ctx.fillText("SILT", 0, r + 14);
      ctx.restore();
    }

    if (n.empLockTimer > 0) {
      ctx.save();
      ctx.strokeStyle = "#8df0ff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + state.time * 4;
        const r1 = r + 3;
        const r2 = r + 9 + (i % 2) * 4;
        ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a + 0.16) * r2, Math.sin(a + 0.16) * r2);
      }
      ctx.stroke();

      ctx.font = "800 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#8df0ff";
      ctx.fillText(`EMP ${n.empLockTimer.toFixed(1)}s`, 0, r + 14);
      ctx.restore();
    } else if (n.siltLevel <= 0.05) {
      ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = isTarget ? "#f6cf7f" : "rgba(182, 206, 208, 0.72)";
      ctx.fillText(n.code, 0, r + 14);
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Single requestAnimationFrame Loop
  // ---------------------------------------------------------------------------
  let lastNow = performance.now();
  function frame(now) {
    const dt = Math.min(CONFIG.timing.maxDt, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
