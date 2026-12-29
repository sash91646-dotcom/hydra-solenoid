(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // G1273: HYDRA SOLENOID
  // Single-screen 2D strategy game set inside braided delta aqueducts.
  // One unified requestAnimationFrame loop handles simulation & rendering.
  // ---------------------------------------------------------------------------

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  // UI elements
  const hud = document.getElementById("hud");
  const hudWave = document.getElementById("hud-wave");
  const hudScore = document.getElementById("hud-score");
  const hudCombo = document.getElementById("hud-combo");
  const hudSequence = document.getElementById("hud-sequence");
  const hudEmpFill = document.getElementById("hud-emp-fill");
  const hudEmpTime = document.getElementById("hud-emp-time");
  const hudSeals = document.getElementById("hud-seals");
  const hintBar = document.getElementById("hint-bar");
  const muteBtn = document.getElementById("mute-btn");

  const startOverlay = document.getElementById("start-overlay");
  const startBtn = document.getElementById("start-btn");
  const gameoverOverlay = document.getElementById("gameover-overlay");
  const restartBtn = document.getElementById("restart-btn");
  const finalScore = document.getElementById("final-score");
  const finalBest = document.getElementById("final-best");
  const finalWave = document.getElementById("final-wave");
  const finalCombo = document.getElementById("final-combo");

  // Logical coordinate system (aspect 16:9 centered neatly in any viewport)
  const WORLD_W = 1280;
  const WORLD_H = 720;

  // Viewport transform computed on resize
  const view = {
    width: 1280,
    height: 720,
    dpr: 1,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  // Safe localStorage helper
  function loadBestScore() {
    try {
      const val = parseInt(localStorage.getItem("hydra_solenoid_best") || "0", 10);
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }
  function saveBestScore(val) {
    try {
      localStorage.setItem("hydra_solenoid_best", String(val));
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
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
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
      gain.gain.setValueAtTime(accent ? 0.055 : 0.025, now);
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

      // Brass pin chime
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

      // Magnetic solenoid clack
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
  // Braided Delta Aqueduct Topology
  // 6 solenoid switches arranged across 3 braided confluence channels.
  // ---------------------------------------------------------------------------
  const NODE_LAYOUT = [
    { id: 0, key: "1", code: "N1", label: "North Weir", x: 350, y: 205, angle: 0.25 },
    { id: 1, key: "2", code: "C1", label: "Mid Confluence", x: 350, y: 365, angle: 0.0 },
    { id: 2, key: "3", code: "S1", label: "South Weir", x: 350, y: 525, angle: -0.25 },
    { id: 3, key: "4", code: "N2", label: "Upper Braid", x: 930, y: 205, angle: -0.25 },
    { id: 4, key: "5", code: "C2", label: "Lower Lock", x: 930, y: 365, angle: 0.0 },
    { id: 5, key: "6", code: "S2", label: "Estuary Gate", x: 930, y: 525, angle: 0.25 },
  ];

  // Curved braided canal paths connecting source basin -> solenoids -> central pin hub -> discharge
  // Each canal has control points for cubic Bezier rendering and animated flow particles.
  const CANALS = [
    // Upstream intake braids (left)
    { id: "in-n", p0: [0, 175], c1: [140, 175], c2: [210, 205], p1: [350, 205], width: 52, node: 0 },
    { id: "in-c", p0: [0, 365], c1: [140, 365], c2: [220, 365], p1: [350, 365], width: 58, node: 1 },
    { id: "in-s", p0: [0, 555], c1: [140, 555], c2: [210, 525], p1: [350, 525], width: 52, node: 2 },

    // Braided cross-confluences (left -> central manifold)
    { id: "mid-n", p0: [350, 205], c1: [470, 205], c2: [510, 330], p1: [640, 335], width: 46, node: 0 },
    { id: "mid-c", p0: [350, 365], c1: [470, 365], c2: [520, 365], p1: [640, 365], width: 54, node: 1 },
    { id: "mid-s", p0: [350, 525], c1: [470, 525], c2: [510, 400], p1: [640, 395], width: 46, node: 2 },

    // Outer braided arcs wrapping around the hub
    { id: "arc-top", p0: [350, 205], c1: [530, 125], c2: [750, 125], p1: [930, 205], width: 34, node: null },
    { id: "arc-bot", p0: [350, 525], c1: [530, 605], c2: [750, 605], p1: [930, 525], width: 34, node: null },

    // Right confluence (central manifold -> right solenoids)
    { id: "out-n", p0: [640, 335], c1: [770, 330], c2: [810, 205], p1: [930, 205], width: 46, node: 3 },
    { id: "out-c", p0: [640, 365], c1: [760, 365], c2: [810, 365], p1: [930, 365], width: 54, node: 4 },
    { id: "out-s", p0: [640, 395], c1: [770, 400], c2: [810, 525], p1: [930, 525], width: 46, node: 5 },

    // Downstream delta discharge (right)
    { id: "dis-n", p0: [930, 205], c1: [1070, 205], c2: [1140, 175], p1: [1280, 175], width: 52, node: 3 },
    { id: "dis-c", p0: [930, 365], c1: [1060, 365], c2: [1140, 365], p1: [1280, 365], width: 58, node: 4 },
    { id: "dis-s", p0: [930, 525], c1: [1070, 525], c2: [1140, 555], p1: [1280, 555], width: 52, node: 5 },
  ];

  // Cross-braid decorative secondary channels connecting vertically on each side
  const CROSS_CANALS = [
    { p0: [350, 205], c1: [295, 275], c2: [405, 295], p1: [350, 365], width: 22 },
    { p0: [350, 365], c1: [295, 435], c2: [405, 455], p1: [350, 525], width: 22 },
    { p0: [930, 205], c1: [875, 275], c2: [985, 295], p1: [930, 365], width: 22 },
    { p0: [930, 365], c1: [875, 435], c2: [985, 455], p1: [930, 525], width: 22 },
  ];

  // Cubic bezier evaluator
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
  // Game State
  // ---------------------------------------------------------------------------
  const state = {
    mode: "title", // "title" | "playing" | "gameover"
    time: 0,
    wave: 1,
    score: 0,
    bestScore: loadBestScore(),
    combo: 1,
    maxCombo: 1,
    seals: 3,
    sequencesCleared: 0,
    waveGoal: 3,
    hoverNode: -1,

    // Solenoid runtime state
    nodes: NODE_LAYOUT.map((n) => ({
      ...n,
      plunger: 0,       // 0..1 actuation offset
      glow: 0,          // flash intensity
      empLockTimer: 0,  // >0 when locked by EMP
      siltTimer: 0,     // >0 when floodgate is silted
      siltLevel: 0,     // smooth visual 0..1
      errorFlash: 0,    // red flash on wrong/jam
    })),

    lastUsedNode: -1,

    // Rhythmic sequence state
    sequence: [],
    seqIndex: 0,
    beatPeriod: 1.05,   // seconds per beat
    beatPhase: 0,       // 0..1
    beatCount: 0,
    beatPulse: 0,       // visual decay on beat
    lastBeatIndex: -1,

    // Periodic EMP Pulse state
    empPeriod: 8.5,
    empTimer: 8.5,
    empWaveRadius: 0,
    empWaveActive: false,
    empWaveOrigin: { x: 640, y: 365 },

    // Silt floodgate scheduler
    siltCooldown: 2.2,

    // Feedback & juice
    shake: 0,
    hubPulse: 0,
    particles: [],
    ripples: [],
    floatTexts: [],
    flowDots: [],
    backgroundRocks: [],
  };

  // Pre-seed ambient water flow particles and alluvial delta stones
  function initEnvironment() {
    state.flowDots = [];
    for (let i = 0; i < CANALS.length; i++) {
      const count = CANALS[i].width >= 46 ? 8 : 5;
      for (let j = 0; j < count; j++) {
        state.flowDots.push({
          canalIndex: i,
          t: Math.random(),
          speed: 0.14 + Math.random() * 0.11,
          size: 1.6 + Math.random() * 2.2,
          offset: (Math.random() - 0.5) * 0.45,
          alpha: 0.25 + Math.random() * 0.4,
        });
      }
    }

    state.backgroundRocks = [];
    for (let i = 0; i < 42; i++) {
      state.backgroundRocks.push({
        x: Math.random() * WORLD_W,
        y: Math.random() * WORLD_H,
        r: 12 + Math.random() * 34,
        alpha: 0.03 + Math.random() * 0.055,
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

  function generateSequence() {
    const len = Math.min(6, 3 + Math.floor((state.wave - 1) / 2));
    const seq = [];
    let prev = -1;
    for (let i = 0; i < len; i++) {
      // Pick any node except immediately repeating the exact same one twice in a row
      const pool = NODE_LAYOUT.map((n) => n.id).filter((id) => id !== prev);
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      seq.push(chosen);
      prev = chosen;
    }
    state.sequence = seq;
    state.seqIndex = 0;
    syncSequenceHud();
  }

  function resetGame() {
    state.wave = 1;
    state.score = 0;
    state.combo = 1;
    state.maxCombo = 1;
    state.seals = 3;
    state.sequencesCleared = 0;
    state.waveGoal = 3;
    state.lastUsedNode = -1;
    state.beatPeriod = 1.05;
    state.beatPhase = 0;
    state.beatCount = 0;
    state.lastBeatIndex = -1;
    state.empPeriod = 8.5;
    state.empTimer = 8.5;
    state.empWaveActive = false;
    state.siltCooldown = 2.1;
    state.shake = 0;
    state.hubPulse = 0;
    state.particles = [];
    state.ripples = [];
    state.floatTexts = [];

    for (const n of state.nodes) {
      n.plunger = 0;
      n.glow = 0;
      n.empLockTimer = 0;
      n.siltTimer = 0;
      n.siltLevel = 0;
      n.errorFlash = 0;
    }

    generateSequence();
    syncHud();
  }

  function startGame() {
    sfx.unlock();
    resetGame();
    state.mode = "playing";
    startOverlay.classList.add("hidden");
    gameoverOverlay.classList.add("hidden");
    hud.classList.remove("hidden");
    hintBar.classList.remove("hidden");
    addFloatText(640, 290, "WAVE 1", "#f6cf7f", 26);
  }

  function endGame() {
    state.mode = "gameover";
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      saveBestScore(state.bestScore);
    }
    finalScore.textContent = String(state.score);
    finalBest.textContent = String(state.bestScore);
    finalWave.textContent = String(state.wave);
    finalCombo.textContent = `x${state.maxCombo}`;
    hud.classList.add("hidden");
    hintBar.classList.add("hidden");
    gameoverOverlay.classList.remove("hidden");
  }

  function addFloatText(x, y, text, color = "#eef5f2", size = 18) {
    state.floatTexts.push({
      x,
      y,
      text,
      color,
      size,
      life: 0,
      maxLife: 0.95,
    });
  }

  function spawnBurst(x, y, color, count = 14, speed = 130) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = speed * (0.45 + Math.random() * 0.8);
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.2 + Math.random() * 3.4,
        color,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.32,
      });
    }
  }

  function spawnRipple(x, y, color, maxRadius = 92) {
    state.ripples.push({
      x,
      y,
      r: 22,
      maxR: maxRadius,
      color,
      life: 0,
      maxLife: 0.5,
    });
  }

  function loseSeal(reason, x, y) {
    state.seals = Math.max(0, state.seals - 1);
    state.combo = 1;
    state.shake = 12;
    addFloatText(x, y - 42, reason, "#ff7c69", 18);
    spawnBurst(x, y, "#f06552", 18, 150);
    syncHud();
    if (state.seals <= 0) {
      endGame();
    }
  }

  // Trigger a periodic EMP pulse that temporarily locks the most recently used switch
  function triggerEmpPulse() {
    state.empTimer = state.empPeriod;
    state.empWaveActive = true;
    state.empWaveRadius = 20;
    state.empWaveOrigin = { x: 640, y: 365 };
    sfx.playEmp();

    let targetId = state.lastUsedNode;
    if (targetId < 0) {
      // If player hasn't actuated any switch yet, lock the current sequence node? Better: skip or lock a non-target.
      const nonTarget = state.nodes.find((n) => n.id !== state.sequence[state.seqIndex]);
      targetId = nonTarget ? nonTarget.id : 0;
    }

    const target = state.nodes[targetId];
    if (target) {
      const lockDuration = Math.min(4.8, 3.2 + (state.wave - 1) * 0.25);
      target.empLockTimer = lockDuration;
      spawnRipple(target.x, target.y, "#72e6ff", 105);
      spawnBurst(target.x, target.y, "#72e6ff", 16, 140);
      addFloatText(target.x, target.y - 46, "EMP LOCKED", "#72e6ff", 16);

      // If the currently queued pin lock just got EMP-locked, smoothly skip/reroll that step
      // so the player is never permanently stuck!
      if (state.sequence[state.seqIndex] === target.id) {
        const free = getAvailableNodes(target.id);
        if (free.length > 0) {
          state.sequence[state.seqIndex] = free[Math.floor(Math.random() * free.length)].id;
          syncSequenceHud();
        }
      }
    }
  }

  // Schedule silted floodgate hazards across the braided delta
  function spawnSiltHazard() {
    const maxSilted = state.wave >= 4 ? 2 : 1;
    const activeCount = state.nodes.filter((n) => n.siltTimer > 0).length;
    if (activeCount >= maxSilted) return;

    const currentTarget = state.sequence[state.seqIndex];
    const candidates = state.nodes.filter(
      (n) => n.siltTimer <= 0 && n.empLockTimer <= 0 && n.id !== currentTarget
    );
    if (candidates.length === 0) return;

    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    pick.siltTimer = 3.8 + Math.random() * 1.4;
    addFloatText(pick.x, pick.y - 42, "SILT FLOODGATE", "#e6a64c", 14);
  }

  // Pulse a magnetic solenoid switch (player action)
  function pulseSolenoid(nodeId) {
    if (state.mode !== "playing") return;
    const node = state.nodes[nodeId];
    if (!node) return;

    sfx.unlock();
    node.plunger = 1;

    // Blocked by EMP lockout?
    if (node.empLockTimer > 0) {
      node.errorFlash = 1;
      sfx.playWrong();
      state.shake = 5;
      addFloatText(node.x, node.y - 42, "LOCKED (EMP)", "#72e6ff", 15);
      spawnRipple(node.x, node.y, "#72e6ff", 68);
      return;
    }

    // Steered into a silted floodgate lock?
    if (node.siltTimer > 0) {
      node.errorFlash = 1;
      sfx.playSiltJam();
      loseSeal("SILT JAM!", node.x, node.y);
      return;
    }

    // Record most recently used switch (EMP targets this!)
    state.lastUsedNode = node.id;

    // Check rhythmic beat accuracy (sweet spot near phase 0 or 1)
    const beatDist = Math.min(state.beatPhase, 1 - state.beatPhase);
    const onBeat = beatDist <= 0.24;

    const expectedId = state.sequence[state.seqIndex];
    if (node.id === expectedId) {
      node.glow = 1;
      state.hubPulse = 1;
      sfx.playLockHit(state.seqIndex, onBeat);

      const basePts = onBeat ? 120 : 75;
      const gained = basePts * state.combo;
      state.score += gained;
      state.combo = Math.min(12, state.combo + (onBeat ? 1 : 0));
      state.maxCombo = Math.max(state.maxCombo, state.combo);

      spawnRipple(node.x, node.y, onBeat ? "#f6cf7f" : "#35d0c8", onBeat ? 115 : 85);
      spawnBurst(node.x, node.y, onBeat ? "#f6cf7f" : "#35d0c8", onBeat ? 18 : 12, 165);
      addFloatText(
        node.x,
        node.y - 40,
        onBeat ? `SYNC +${gained}` : `+${gained}`,
        onBeat ? "#f6cf7f" : "#35d0c8",
        onBeat ? 19 : 16
      );

      state.seqIndex += 1;

      if (state.seqIndex >= state.sequence.length) {
        // Sequence actuated!
        sfx.playSequenceClear();
        const bonus = 250 * state.wave;
        state.score += bonus;
        state.sequencesCleared += 1;
        spawnRipple(640, 365, "#35d0c8", 210);
        addFloatText(640, 295, `LOCK RELEASED +${bonus}`, "#35d0c8", 22);

        if (state.sequencesCleared >= state.waveGoal) {
          state.wave += 1;
          state.sequencesCleared = 0;
          state.waveGoal = 3 + Math.floor(state.wave / 2);
          state.beatPeriod = Math.max(0.62, 1.05 - (state.wave - 1) * 0.06);
          state.empPeriod = Math.max(4.8, 8.5 - (state.wave - 1) * 0.45);
          state.empTimer = Math.min(state.empTimer, state.empPeriod);
          addFloatText(640, 248, `WAVE ${state.wave}`, "#f6cf7f", 28);
        }

        generateSequence();
      } else {
        // If next target happens to be silted or EMP-locked, swap it cleanly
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
      // Wrong switch in sequence
      node.errorFlash = 0.85;
      sfx.playWrong();
      state.combo = 1;
      state.shake = 6;
      spawnRipple(node.x, node.y, "#f06552", 75);
      addFloatText(node.x, node.y - 40, "OUT OF SEQ", "#ff9c8e", 15);
      syncHud();
    }
  }

  // ---------------------------------------------------------------------------
  // HUD Sync
  // ---------------------------------------------------------------------------
  function syncHud() {
    hudWave.textContent = String(state.wave);
    hudScore.textContent = String(state.score);
    hudCombo.textContent = `x${state.combo}`;

    // Integrity seals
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
  // Input Handling & Responsive Resize
  // ---------------------------------------------------------------------------
  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    view.width = Math.max(320, rect.width);
    view.height = Math.max(240, rect.height);
    view.dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.round(view.width * view.dpr);
    canvas.height = Math.round(view.height * view.dpr);
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;

    const sx = view.width / WORLD_W;
    const sy = view.height / WORLD_H;
    view.scale = Math.min(sx, sy);
    view.offsetX = (view.width - WORLD_W * view.scale) * 0.5;
    view.offsetY = (view.height - WORLD_H * view.scale) * 0.5;
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left - view.offsetX) / view.scale;
    const y = (clientY - rect.top - view.offsetY) / view.scale;
    return { x, y };
  }

  function findNodeAt(wx, wy) {
    const hitRadius = 56;
    for (const n of state.nodes) {
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= hitRadius * hitRadius) {
        return n.id;
      }
    }
    return -1;
  }

  canvas.addEventListener("pointermove", (e) => {
    const p = screenToWorld(e.clientX, e.clientY);
    state.hoverNode = findNodeAt(p.x, p.y);
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (state.mode !== "playing") return;
    const p = screenToWorld(e.clientX, e.clientY);
    const id = findNodeAt(p.x, p.y);
    if (id >= 0) {
      pulseSolenoid(id);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.key === "Enter" && state.mode !== "playing") {
      startGame();
      return;
    }
    const idx = parseInt(e.key, 10) - 1;
    if (idx >= 0 && idx < state.nodes.length) {
      if (state.mode === "playing") {
        pulseSolenoid(idx);
      }
    }
  });

  startBtn.addEventListener("click", () => startGame());
  restartBtn.addEventListener("click", () => startGame());
  muteBtn.addEventListener("click", () => {
    const muted = sfx.toggleMute();
    muteBtn.classList.toggle("muted", muted);
    muteBtn.textContent = muted ? "OFF" : "SFX";
  });

  window.addEventListener("resize", resize);
  resize();
  syncHud();
  syncSequenceHud();

  // ---------------------------------------------------------------------------
  // Simulation Step (called inside the single requestAnimationFrame loop)
  // ---------------------------------------------------------------------------
  function update(dt) {
    state.time += dt;

    // Ambient water flow along braided canals (runs on title screen too!)
    const flowBoost = state.mode === "playing" ? 1 + (state.wave - 1) * 0.12 : 0.75;
    for (const d of state.flowDots) {
      d.t += d.speed * flowBoost * dt;
      if (d.t > 1) d.t -= 1;
    }

    // Decay visual effects
    state.shake = Math.max(0, state.shake - dt * 28);
    state.hubPulse = Math.max(0, state.hubPulse - dt * 2.8);
    state.beatPulse = Math.max(0, state.beatPulse - dt * 3.5);

    for (const n of state.nodes) {
      n.plunger = Math.max(0, n.plunger - dt * 5.2);
      n.glow = Math.max(0, n.glow - dt * 2.5);
      n.errorFlash = Math.max(0, n.errorFlash - dt * 3.2);
      if (n.empLockTimer > 0) n.empLockTimer = Math.max(0, n.empLockTimer - dt);
      if (n.siltTimer > 0) n.siltTimer = Math.max(0, n.siltTimer - dt);
      const targetSilt = n.siltTimer > 0 ? 1 : 0;
      n.siltLevel += (targetSilt - n.siltLevel) * Math.min(1, dt * 7);
    }

    // EMP shockwave expansion
    if (state.empWaveActive) {
      state.empWaveRadius += dt * 780;
      if (state.empWaveRadius > 860) {
        state.empWaveActive = false;
      }
    }

    // Particles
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

    // Ripples
    for (let i = state.ripples.length - 1; i >= 0; i--) {
      const r = state.ripples[i];
      r.life += dt;
      if (r.life >= r.maxLife) {
        state.ripples.splice(i, 1);
        continue;
      }
      const p = r.life / r.maxLife;
      r.r = 22 + (r.maxR - 22) * (1 - Math.pow(1 - p, 2));
    }

    // Floating feedback texts
    for (let i = state.floatTexts.length - 1; i >= 0; i--) {
      const f = state.floatTexts[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        state.floatTexts.splice(i, 1);
        continue;
      }
      f.y -= dt * 36;
    }

    if (state.mode !== "playing") {
      // Gentle idle beat on title screen
      state.beatPhase = (state.time * 0.65) % 1;
      return;
    }

    // Rhythmic beat progression
    const totalBeatTime = state.beatPhase + dt / state.beatPeriod;
    if (totalBeatTime >= 1) {
      state.beatPhase = totalBeatTime - Math.floor(totalBeatTime);
      state.beatCount += 1;
      state.beatPulse = 1;
      sfx.playTick(state.beatCount % 4 === 0);
    } else {
      state.beatPhase = totalBeatTime;
    }

    // EMP countdown
    state.empTimer -= dt;
    if (state.empTimer <= 0) {
      triggerEmpPulse();
    }
    const empPct = Math.max(0, Math.min(100, (1 - state.empTimer / state.empPeriod) * 100));
    hudEmpFill.style.width = `${empPct.toFixed(1)}%`;
    hudEmpTime.textContent = `${Math.max(0, state.empTimer).toFixed(1)}s`;

    // Silt floodgate hazard scheduler
    state.siltCooldown -= dt;
    if (state.siltCooldown <= 0) {
      spawnSiltHazard();
      state.siltCooldown = Math.max(2.2, 4.4 - (state.wave - 1) * 0.28) + Math.random() * 1.1;
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  function drawCanalPath(c) {
    ctx.beginPath();
    ctx.moveTo(c.p0[0], c.p0[1]);
    ctx.bezierCurveTo(c.c1[0], c.c1[1], c.c2[0], c.c2[1], c.p1[0], c.p1[1]);
  }

  function render() {
    ctx.save();
    ctx.scale(view.dpr, view.dpr);

    // Full viewport delta backdrop
    const bgGrad = ctx.createRadialGradient(
      view.width * 0.5,
      view.height * 0.45,
      40,
      view.width * 0.5,
      view.height * 0.5,
      Math.max(view.width, view.height) * 0.72
    );
    bgGrad.addColorStop(0, "#173c46");
    bgGrad.addColorStop(0.65, "#0d2229");
    bgGrad.addColorStop(1, "#061116");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, view.width, view.height);

    // Apply world transform + subtle micro-shake
    const sx = state.shake > 0 ? (Math.random() - 0.5) * state.shake : 0;
    const sy = state.shake > 0 ? (Math.random() - 0.5) * state.shake : 0;
    ctx.translate(view.offsetX + sx, view.offsetY + sy);
    ctx.scale(view.scale, view.scale);

    // 1) Alluvial stone delta ground texture (soft sandstone terraces)
    for (const r of state.backgroundRocks) {
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(196, 173, 128, ${r.alpha})`;
      ctx.fill();
    }

    // Subtle survey grid lines evoking hydraulic engineering blueprints
    ctx.strokeStyle = "rgba(130, 188, 190, 0.045)";
    ctx.lineWidth = 1;
    for (let x = 80; x < WORLD_W; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, WORLD_H);
      ctx.stroke();
    }
    for (let y = 80; y < WORLD_H; y += 80) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(WORLD_W, y);
      ctx.stroke();
    }

    // 2) Cross-braid secondary stone channels
    ctx.lineCap = "round";
    for (const c of CROSS_CANALS) {
      drawCanalPath(c);
      ctx.strokeStyle = "#3c4b44";
      ctx.lineWidth = c.width + 12;
      ctx.stroke();

      drawCanalPath(c);
      ctx.strokeStyle = "#124956";
      ctx.lineWidth = c.width;
      ctx.stroke();
    }

    // 3) Main braided aqueduct canals (stone abutment -> deep water -> bright current)
    for (const c of CANALS) {
      // Drop shadow
      ctx.save();
      ctx.translate(0, 5);
      drawCanalPath(c);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.34)";
      ctx.lineWidth = c.width + 18;
      ctx.stroke();
      ctx.restore();

      // Carved sandstone masonry coping
      drawCanalPath(c);
      ctx.strokeStyle = "#5b5c4d";
      ctx.lineWidth = c.width + 16;
      ctx.stroke();

      // Brass/verdigris rim highlight
      drawCanalPath(c);
      ctx.strokeStyle = "rgba(218, 180, 108, 0.32)";
      ctx.lineWidth = c.width + 10;
      ctx.stroke();

      // Deep aqueduct water
      drawCanalPath(c);
      ctx.strokeStyle = "#104c5a";
      ctx.lineWidth = c.width;
      ctx.stroke();

      // Sunlit center current
      drawCanalPath(c);
      ctx.strokeStyle = "#1b7485";
      ctx.lineWidth = c.width * 0.56;
      ctx.stroke();

      // If connected to a silted node, tint canal ochre near silt
      if (c.node !== null && state.nodes[c.node].siltLevel > 0.02) {
        const sLvl = state.nodes[c.node].siltLevel;
        drawCanalPath(c);
        ctx.strokeStyle = `rgba(186, 126, 48, ${sLvl * 0.58})`;
        ctx.lineWidth = c.width * 0.85;
        ctx.stroke();
      }

      // If connected to active target node, softly energize current
      const isTargetCanal =
        state.mode === "playing" &&
        c.node !== null &&
        c.node === state.sequence[state.seqIndex];
      if (isTargetCanal) {
        drawCanalPath(c);
        ctx.strokeStyle = `rgba(246, 207, 127, ${0.14 + 0.14 * (1 - state.beatPhase)})`;
        ctx.lineWidth = c.width * 0.42;
        ctx.stroke();
      }
    }

    // 4) Animated water flow streamlines & bubbles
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

    // 5) Central Hydraulic Pin-Lock Manifold Hub
    drawCentralHub();

    // 6) Expanding ripples & EMP shockwave
    for (const r of state.ripples) {
      const p = 1 - r.life / r.maxLife;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = p * 0.85;
      ctx.lineWidth = 3.5 * p + 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (state.empWaveActive) {
      const alpha = Math.max(0, 1 - state.empWaveRadius / 860);
      ctx.beginPath();
      ctx.arc(state.empWaveOrigin.x, state.empWaveOrigin.y, state.empWaveRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(114, 230, 255, ${alpha * 0.85})`;
      ctx.lineWidth = 6 * alpha + 2;
      ctx.stroke();
    }

    // 7) Draw all 6 Solenoid Plunger Assemblies
    const activeTargetId = state.mode === "playing" ? state.sequence[state.seqIndex] : -1;
    for (const n of state.nodes) {
      drawSolenoidNode(n, n.id === activeTargetId, n.id === state.hoverNode);
    }

    // 8) Particles
    for (const p of state.particles) {
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * alpha + 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 9) Floating feedback texts
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const f of state.floatTexts) {
      const alpha = Math.max(0, 1 - f.life / f.maxLife);
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${f.size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
      ctx.fillText(f.text, f.x + 1.5, f.y + 2);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  function drawCentralHub() {
    const cx = 640;
    const cy = 365;
    const baseR = 72;

    // Outer stone foundation
    ctx.beginPath();
    ctx.arc(cx, cy, baseR + 14, 0, Math.PI * 2);
    ctx.fillStyle = "#2d3d3c";
    ctx.fill();
    ctx.strokeStyle = "rgba(224, 176, 94, 0.55)";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Water vortex interior
    const vGrad = ctx.createRadialGradient(cx, cy, 6, cx, cy, baseR + 6);
    vGrad.addColorStop(0, "#2aaab2");
    vGrad.addColorStop(0.55, "#114d5b");
    vGrad.addColorStop(1, "#0b2c35");
    ctx.beginPath();
    ctx.arc(cx, cy, baseR + 4, 0, Math.PI * 2);
    ctx.fillStyle = vGrad;
    ctx.fill();

    // EMP radial progress ring around hub
    const empProg = 1 - Math.max(0, state.empTimer / state.empPeriod);
    ctx.beginPath();
    ctx.arc(cx, cy, baseR + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * empProg);
    ctx.strokeStyle = empProg > 0.78 ? "#9e7bff" : "#72e6ff";
    ctx.lineWidth = 4;
    ctx.stroke();

    // Rhythmic beat ring contracting toward sweet-spot circle
    const ringScale = 1 - state.beatPhase;
    const beatR = 32 + ringScale * 44;
    ctx.beginPath();
    ctx.arc(cx, cy, beatR, 0, Math.PI * 2);
    ctx.strokeStyle =
      state.beatPhase < 0.24 || state.beatPhase > 0.78
        ? "rgba(246, 207, 127, 0.9)"
        : "rgba(53, 208, 200, 0.42)";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Sweet-spot inner pin-lock ring
    ctx.beginPath();
    ctx.arc(cx, cy, 32, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(18, 42, 48, ${0.88})`;
    ctx.fill();
    ctx.strokeStyle = "#f6cf7f";
    ctx.lineWidth = 2.5 + state.hubPulse * 3;
    ctx.stroke();

    // Next queued solenoid key inside the manifold core
    const targetId = state.mode === "playing" ? state.sequence[state.seqIndex] : -1;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (targetId >= 0) {
      ctx.font = "800 28px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#fff4d6";
      ctx.fillText(NODE_LAYOUT[targetId].key, cx, cy + 1);
    } else {
      ctx.font = "700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#9eb9be";
      ctx.fillText("HUB", cx, cy + 1);
    }
  }

  function drawSolenoidNode(n, isTarget, isHover) {
    const r = 42;
    ctx.save();
    ctx.translate(n.x, n.y);

    // Rhythmic contracting ring around the active pin-lock target
    if (isTarget) {
      const beatR = r + 6 + (1 - state.beatPhase) * 32;
      ctx.beginPath();
      ctx.arc(0, 0, beatR, 0, Math.PI * 2);
      ctx.strokeStyle =
        state.beatPhase < 0.24 || state.beatPhase > 0.78
          ? "rgba(246, 207, 127, 0.95)"
          : "rgba(246, 207, 127, 0.45)";
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    // Drop shadow
    ctx.beginPath();
    ctx.arc(0, 5, r + 5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
    ctx.fill();

    // Outer brass solenoid housing
    ctx.beginPath();
    ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
    ctx.fillStyle = isHover ? "#3b4e4c" : "#283839";
    ctx.fill();

    let rimColor = "rgba(214, 169, 92, 0.55)";
    if (n.empLockTimer > 0) rimColor = "#72e6ff";
    else if (n.siltLevel > 0.25) rimColor = "#e09a3e";
    else if (isTarget) rimColor = "#f6cf7f";
    else if (n.errorFlash > 0.1) rimColor = "#f06552";

    ctx.strokeStyle = rimColor;
    ctx.lineWidth = isTarget ? 4.5 : 3;
    ctx.stroke();

    // Copper coil winding dashes
    ctx.save();
    ctx.rotate(state.time * (isTarget ? 0.9 : 0.15) * (n.id % 2 === 0 ? 1 : -1));
    ctx.strokeStyle = isTarget ? "rgba(246, 207, 127, 0.65)" : "rgba(209, 134, 68, 0.42)";
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, r - 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Magnetic plunger cap (physically snaps along local axis toward hub)
    const dirToHub = n.x < 640 ? 1 : -1;
    const plungerOffset = n.plunger * 9 * dirToHub;

    ctx.beginPath();
    ctx.arc(plungerOffset, 0, r - 12, 0, Math.PI * 2);
    const coreGrad = ctx.createRadialGradient(
      plungerOffset - 6,
      -8,
      3,
      plungerOffset,
      0,
      r - 12
    );
    if (n.empLockTimer > 0) {
      coreGrad.addColorStop(0, "#75e3ff");
      coreGrad.addColorStop(1, "#1e4b6b");
    } else if (n.siltLevel > 0.35) {
      coreGrad.addColorStop(0, "#d49a4e");
      coreGrad.addColorStop(1, "#5c3917");
    } else if (isTarget) {
      coreGrad.addColorStop(0, "#fff0bd");
      coreGrad.addColorStop(0.6, "#d99d3b");
      coreGrad.addColorStop(1, "#6b4818");
    } else if (n.glow > 0.05) {
      coreGrad.addColorStop(0, "#99fff6");
      coreGrad.addColorStop(1, "#1b7a78");
    } else {
      coreGrad.addColorStop(0, "#5e797d");
      coreGrad.addColorStop(1, "#1c2d31");
    }
    ctx.fillStyle = coreGrad;
    ctx.fill();

    // Key number label inside plunger
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = isTarget ? "#231604" : "#eef7f5";
    ctx.fillText(n.key, plungerOffset, 1);

    // Silt floodgate hazard bars overlay
    if (n.siltLevel > 0.05) {
      ctx.save();
      ctx.globalAlpha = n.siltLevel * 0.9;
      ctx.strokeStyle = "#5c3614";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-26, -18);
      ctx.lineTo(26, -18);
      ctx.moveTo(-28, 0);
      ctx.lineTo(28, 0);
      ctx.moveTo(-26, 18);
      ctx.lineTo(26, 18);
      ctx.stroke();

      ctx.font = "800 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#ffe0a3";
      ctx.fillText("SILT", 0, r + 17);
      ctx.restore();
    }

    // EMP lockout arc cage & timer badge
    if (n.empLockTimer > 0) {
      ctx.save();
      ctx.strokeStyle = "#8df0ff";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + state.time * 4;
        const r1 = r + 4;
        const r2 = r + 12 + (i % 2) * 5;
        ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a + 0.16) * r2, Math.sin(a + 0.16) * r2);
      }
      ctx.stroke();

      ctx.font = "800 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "#8df0ff";
      ctx.fillText(`EMP ${n.empLockTimer.toFixed(1)}s`, 0, r + 17);
      ctx.restore();
    } else if (n.siltLevel <= 0.05) {
      // Small brass plate code below normal node
      ctx.font = "700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = isTarget ? "#f6cf7f" : "rgba(182, 206, 208, 0.72)";
      ctx.fillText(n.code, 0, r + 17);
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Single requestAnimationFrame Loop
  // ---------------------------------------------------------------------------
  let lastNow = performance.now();
  function frame(now) {
    const rawDt = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    update(dt);
    render();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
