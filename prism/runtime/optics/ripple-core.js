/* Obsidian Prism © 2026 RMvdesi · GPL-3.0-only · RMvdesi/obsidian-prism @ 7a8f205
 * Adapted for Codex Prism, 2026-12-14. Private renderer scope and Codex DOM bindings. */
const rippleCore = (function (G) {
  const M = Math, isFin = Number.isFinite, isA = Array.isArray, clamp = (v, a, b) => M.max(a, M.min(b, v)), _c01 = (v) => clamp(v, 0, 1);
  const RIPPLE = {
    fontSize: 10,
    cellWidth: 7,
    cellHeight: 15,
    changeRate: 2,
    digitRatio: 0.3,
    cloudScale: 100,
    cloudCoverage: 1,
    cloudSoftness: 0.1,
    cloudDrift: 8,
    idleAlphaLight: 0.172,
    idleAlphaDark: 0.13,
    speedNear: 1100,
    speedFar: 80,
    speedFalloff: 240,
    damping: 1,
    borderCells: 6,
    turbulence: 0.45,
    turbulenceScale: 180,
    sourceFrequency: 6,
    sourceRadius: 36,
    sourceAmplitude: 1.4,
    waveGain: 3.5,
    glowDecay: 1.2,
    glowAlpha: 0.3,
    waveAlpha: 0.85,
    patchScale: 60,
    patchFloor: 0.3,
    edgeFeather: 0.05,
    breathPeriod: 10.5,
    breathDepth: 0.24,
    breathScale: 280,
    calmAlpha: 0.45,
    calmFeather: 36,
    lightAlphaScale: 0.72,
    lightInkCool: [74, 90, 118],
    lightWaveCool: [37, 99, 235],
    lightCoolMix: 0.68,
    waveAlphaCap: 0.7,
    injectSoftness: 0.8,
    injectLoadDecay: 0.9,
    heightKnee: 0.9,
    heightCap: 1.6,

    auraTint: 0.48,
    auraLift: 0.78,
    prismTint: 0.68,
    prismCap: 0.74,
    prismBands: 3,
    prismSlopeScale: 60,
    prismThreshold: 0.20,
    nebulaTint: 0.58,
    nebulaLift: 1.08,
    nebulaFrameMs: 28,
    idleUploadMs: 500,
    nebulaPeriods: [8.4, 10.8, 12.8],
  };
  const WAVE_STEP = 1 / 600;
  const MAX_ADVANCE = 0.05;
  const REST_HEIGHT = 0.003;
  const DIGITS = '0123456789';
  const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const GLYPHS = DIGITS + LETTERS;
  const COVERAGE_TO_THRESHOLD = 0.39;
  const INVISIBLE_ALPHA = 0.01;
  const TAU = M.PI * 2;
  const SPECTRUM = [
    [66, 133, 244],
    [155, 114, 203],
    [234, 67, 53],
    [251, 188, 4],
  ];
  // 白昼高饱和宝石四色（Royal Cobalt #2563EB / Iris #7C3AED / Coral #EA4335 / Amber #D97706）
  const SPECTRUM_LIGHT = [
    [37, 99, 235],
    [124, 58, 237],
    [234, 67, 53],
    [217, 119, 6],
  ];
  const PRISM_LEVELS = 7;
  const HUE_LEVELS = 32;
  const TANH_LUT = new Float32Array(513);
  for (let i = 0; i < 513; i++) TANH_LUT[i] = M.tanh(i * 0.01);
  const fTanh = (x) => { const a = x < 0 ? -x : x, v = a >= 5.12 ? 1 : TANH_LUT[(a * 100 + 0.5) | 0]; return x < 0 ? -v : v; };
  function hash(a, b) {
    let h = (a * 374761393 + b * 668265263) | 0;
    h = M.imul(h ^ (h >>> 13), 1274126177) | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function valueNoise(x, y) {
    const x0 = M.floor(x);
    const y0 = M.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const top = hash(x0, y0) + (hash(x0 + 1, y0) - hash(x0, y0)) * sx;
    const bottom = hash(x0, y0 + 1) + (hash(x0 + 1, y0 + 1) - hash(x0, y0 + 1)) * sx;
    return top + (bottom - top) * sy;
  }
  function fractalNoise(x, y) {
    return (valueNoise(x, y) * 4 + valueNoise(x * 2.1 + 7, y * 2.1 + 3) * 2 + valueNoise(x * 4.3 + 13, y * 4.3 + 11)) / 7;
  }
  function glyphIndex(column, row, tick) {
    const digit = hash(column * 7 + tick * 13, row * 11 + tick * 3) < RIPPLE.digitRatio;
    const pick = hash(column * 131 + tick, row * 197 + tick * 7);
    return digit ? M.floor(pick * DIGITS.length) : DIGITS.length + M.floor(pick * LETTERS.length);
  }
  function smooth(value) {
    const clamped = M.max(0, M.min(1, value));
    return clamped * clamped * (3 - 2 * clamped);
  }
  function cloudClear(x, y) {
    const noise = fractalNoise(x / RIPPLE.cloudScale, y / RIPPLE.cloudScale);
    const threshold = 0.5 + (RIPPLE.cloudCoverage - 0.5) * COVERAGE_TO_THRESHOLD;
    const cloud = smooth((noise - threshold + RIPPLE.cloudSoftness) / (2 * RIPPLE.cloudSoftness));
    return 0.22 + 0.78 * cloud;
  }
  function patchClear(x, y) {
    const noise = fractalNoise(x / RIPPLE.patchScale + 31, y / RIPPLE.patchScale + 17);
    return RIPPLE.patchFloor + (1 - RIPPLE.patchFloor) * smooth((noise - 0.35) / 0.3);
  }
  const GLYPH_SPECTRA_DARK = {
    0: SPECTRUM,
    1: [[148, 74, 52], [217, 119, 87], [238, 155, 122], [246, 189, 96]],
    2: [[27, 73, 178], [49, 134, 255], [92, 198, 252], [140, 224, 255]],
    3: [[91, 33, 182], [139, 92, 246], [165, 138, 248], [221, 214, 254]],
    4: [[146, 64, 14], [217, 119, 6], [242, 184, 75], [253, 230, 138]],
    5: [[100, 116, 139], [148, 163, 184], [203, 213, 225], [241, 245, 249]],
  };
  const GLYPH_SPECTRA_LIGHT = {
    0: SPECTRUM_LIGHT,
    1: [[154, 52, 18], [194, 89, 52], [217, 119, 87], [217, 119, 6]],
    2: [[29, 78, 216], [37, 99, 235], [2, 132, 199], [56, 189, 248]],
    3: [[76, 29, 149], [109, 40, 217], [124, 58, 237], [147, 51, 234]],
    4: [[120, 53, 15], [180, 83, 9], [217, 119, 6], [234, 88, 12]],
    5: [[30, 41, 59], [51, 65, 85], [71, 85, 105], [100, 116, 139]],
  };
  function spectrumRgb(t, out, dark = true, spectrumCode = 0) {
    const bank = dark === false ? GLYPH_SPECTRA_LIGHT : GLYPH_SPECTRA_DARK;
    const stops = bank[spectrumCode] || (dark === false ? SPECTRUM_LIGHT : SPECTRUM);
    let f = (t - M.floor(t)) * 4;
    const i = M.min(3, M.floor(f));
    f -= i;
    const a = stops[i];
    const b = stops[(i + 1) & 3];
    out[0] = a[0] + (b[0] - a[0]) * f;
    out[1] = a[1] + (b[1] - a[1]) * f;
    out[2] = a[2] + (b[2] - a[2]) * f;
    return out;
  }
  const HORIZON_SPECTRUM = [[15, 23, 58], [49, 134, 255], [92, 198, 252], [187, 226, 255]];
  const NEBULA_PHASES = [0.35, 2.45, 4.55], NEBULA_ANGLES = [2.85, 0.52, 4.62], NEBULA_HUES = [0.04, 0.54, 0.80];
  function computeNebulaLobes(seconds, width, height, still, out) {
    const t = still ? 2.4 : seconds;
    const w = M.max(1, width);
    const h = M.max(1, height);
    const diag = M.sqrt(w * w + h * h);
    const periods = RIPPLE.nebulaPeriods || [8.4, 10.8, 12.8];
    for (let i = 0; i < 3; i++) {
      const period = M.max(1, Number(periods[i]) || 10);
      const rawSin = 0.5 + 0.5 * M.sin((TAU * t) / period + NEBULA_PHASES[i]);
      const env = rawSin * rawSin * (3 - 2 * rawSin);
      const strength = still ? 0.28 : 0.04 + 0.96 * M.pow(env, 1.3);
      const dir = i === 1 ? -1 : 1;
      const ang = NEBULA_ANGLES[i] + 0.52 * M.sin(t * (0.13 + i * 0.023) + i * 1.7) + dir * t * (0.045 + i * 0.006);
      const ringR = 0.34 + 0.045 * M.cos(t * (0.11 + i * 0.019) + i * 1.1);
      const lobe = out[i];
      lobe.x = (0.5 + ringR * 1.06 * M.cos(ang)) * w;
      lobe.y = (0.5 + ringR * 0.92 * M.sin(ang)) * h;
      lobe.radius = diag * (0.29 + 0.06 * strength);
      lobe.strength = strength;
      const hue = NEBULA_HUES[i] + 0.14 * M.sin(t * 0.09 + i * 2.1);
      lobe.hue = hue - M.floor(hue);
    }
    return out;
  }
  function clampDim(n) { return n > 0 && isFin(n) ? M.floor(n) : 0; }
  function createWaveField(columns, rows, random = M.random) {
    columns = clampDim(columns);
    rows = clampDim(rows);
    const cells = columns * rows;
    const height = new Float32Array(cells);
    const velocity = new Float32Array(cells);
    const speedSquared = new Float32Array(cells);
    const speedFactor = new Float32Array(cells);
    const damping = new Float32Array(cells);
    const seed = random() * 1000;
    const { cellWidth, cellHeight } = RIPPLE;
    const widthSquared = cellWidth * cellWidth;
    const heightSquared = cellHeight * cellHeight;
    const invW2 = 1 / widthSquared;
    const invH2 = 1 / heightSquared;
    const loadDecay = M.exp(-WAVE_STEP / RIPPLE.injectLoadDecay);
    const wakeLoadDecay = M.exp(-WAVE_STEP / 0.2);
    const knee = RIPPLE.heightKnee;
    const span = M.max(0.01, RIPPLE.heightCap - RIPPLE.heightKnee);
    const sources = [];
    let moving = false;
    let behind = 0;
    let load = 0;
    let wakeLoad = 0;
    let baseSpeedPrimed = false;
    let actC0 = columns;
    let actC1 = -1;
    let actR0 = rows, actR1 = -1, rExp = new Float64Array(32), cExp = new Float64Array(64);
    const setCell = (cell, col, row, noise) => {
      speedFactor[cell] = M.min(1.4, M.max(0.3, 1 + RIPPLE.turbulence * (noise - 0.5) * 3.2));
      const edge = M.min(col, row, columns - 1 - col, rows - 1 - row);
      const border = M.max(0, 1 - edge / RIPPLE.borderCells);
      damping[cell] = RIPPLE.damping + border * border * 12;
    };
    if (columns >= 32 && rows >= 16) {
      const gCols = M.ceil(columns / 2) + 1;
      const gRows = M.ceil(rows / 2) + 1;
      const coarse = new Float32Array(gCols * gRows);
      for (let gr = 0; gr < gRows; gr++) {
        const r = M.min(rows - 1, gr * 2);
        const ny = (r * cellHeight) / RIPPLE.turbulenceScale + seed;
        for (let gc = 0; gc < gCols; gc++) {
          const c = M.min(columns - 1, gc * 2);
          coarse[gr * gCols + gc] = fractalNoise((c * cellWidth) / RIPPLE.turbulenceScale + seed, ny);
        }
      }
      for (let row = 0; row < rows; row++) {
        const gr = row >> 1;
        const ty = (row & 1) * 0.5;
        const rowOff0 = gr * gCols;
        const rowOff1 = M.min(gRows - 1, gr + 1) * gCols;
        for (let column = 0; column < columns; column++) {
          const gc = column >> 1;
          const gc1 = M.min(gCols - 1, gc + 1);
          const tx = (column & 1) * 0.5;
          const n0 = coarse[rowOff0 + gc] + (coarse[rowOff0 + gc1] - coarse[rowOff0 + gc]) * tx;
          const n1 = coarse[rowOff1 + gc] + (coarse[rowOff1 + gc1] - coarse[rowOff1 + gc]) * tx;
          setCell(row * columns + column, column, row, n0 + (n1 - n0) * ty);
        }
      }
    } else {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          setCell(
            row * columns + column,
            column,
            row,
            fractalNoise((column * cellWidth) / RIPPLE.turbulenceScale + seed, (row * cellHeight) / RIPPLE.turbulenceScale + seed)
          );
        }
      }
    }
    function primeFarBaseline() {
      if (baseSpeedPrimed) return;
      const far = RIPPLE.speedFar;
      for (let i = 0; i < cells; i++) {
        const s = far * speedFactor[i];
        const sq = s * s;
        if (sq > speedSquared[i]) speedSquared[i] = sq;
      }
      baseSpeedPrimed = true;
    }
    function boostSpeeds(column, row, reachPx, boost, falloff) {
      primeFarBaseline();
      const maxSq = reachPx * reachPx, rC = M.ceil(reachPx / cellWidth), rR = M.ceil(reachPx / cellHeight);
      const r0 = M.max(0, row - rR), r1 = M.min(rows - 1, row + rR), c0 = M.max(0, column - rC), c1 = M.min(columns - 1, column + rC);
      for (let r = r0; r <= r1; r++) {
        const dy = (r - row) * cellHeight, dy2 = dy * dy, rB = r * columns;
        for (let c = c0; c <= c1; c++) {
          const dx = (c - column) * cellWidth, d2 = dx * dx + dy2;
          if (d2 > maxSq) continue;
          const cell = rB + c, sp = (RIPPLE.speedFar + boost * M.exp(-M.sqrt(d2) / falloff)) * speedFactor[cell], sq = sp * sp;
          if (sq > speedSquared[cell]) speedSquared[cell] = sq;
        }
      }
    }
    const raiseSpeeds = (c, r) => boostSpeeds(c, r, RIPPLE.speedFalloff * 4.6, RIPPLE.speedNear - RIPPLE.speedFar, RIPPLE.speedFalloff);
    const raiseWakeSpeeds = (c, r, sn) => boostSpeeds(c, r, RIPPLE.speedFalloff * 0.65, (RIPPLE.speedNear - RIPPLE.speedFar) * (0.14 + 0.14 * sn), RIPPLE.speedFalloff * 0.55);
    const softGain = (k, ld) => { const n = 1 + ld; return M.tanh(k * n) / (M.tanh(k) * n); };
    const injectGain = () => softGain(RIPPLE.injectSoftness, load);
    const skimmerGain = () => softGain(0.85, wakeLoad);
    function drive() {
      let keep = 0;
      for (let s = 0; s < sources.length; s++) {
        const source = sources[s];
        if (source.delay > 0) {
          source.delay -= WAVE_STEP;
          sources[keep++] = source;
          continue;
        }
        const freq = source.frequency || RIPPLE.sourceFrequency;
        const envelope = M.sin((M.PI * source.time) / source.duration);
        const rate = M.cos(TAU * freq * source.time) * TAU * RIPPLE.sourceFrequency;
        const radius = RIPPLE.sourceRadius * source.radiusScale;
        const inv2r2 = 1 / (2 * radius * radius);
        const gain = RIPPLE.sourceAmplitude * source.amplitudeScale * envelope * rate * WAVE_STEP;
        const reachColumns = M.ceil((radius * 3) / cellWidth);
        const reachRows = M.ceil((radius * 3) / cellHeight);
        const r0 = M.max(0, source.row - reachRows);
        const r1 = M.min(rows - 1, source.row + reachRows);
        const c0 = M.max(0, source.column - reachColumns);
        const c1 = M.min(columns - 1, source.column + reachColumns);
        if (r0 < actR0) actR0 = r0;
        if (r1 > actR1) actR1 = r1;
        if (c0 < actC0) actC0 = c0;
        if (c1 > actC1) actC1 = c1;
        const rL = r1 - r0 + 1, cL = c1 - c0 + 1;
        if (rL > rExp.length) rExp = new Float64Array(rL);
        if (cL > cExp.length) cExp = new Float64Array(cL);
        for (let r = r0; r <= r1; r++) { const dy = (r - source.row) * cellHeight; rExp[r - r0] = M.exp(-(dy * dy) * inv2r2); }
        for (let c = c0; c <= c1; c++) { const dx = (c - source.column) * cellWidth; cExp[c - c0] = M.exp(-(dx * dx) * inv2r2); }
        for (let r = r0; r <= r1; r++) {
          const rG = gain * rExp[r - r0], rB = r * columns;
          for (let c = c0; c <= c1; c++) {
            const i = rB + c; let v = height[i] + rG * cExp[c - c0], av = v < 0 ? -v : v;
            if (av > knee) v = (v < 0 ? -1 : 1) * (knee + span * fTanh((av - knee) / span));
            height[i] = v;
          }
        }
        source.time += WAVE_STEP;
        if (source.time < source.duration) sources[keep++] = source;
      }
      sources.length = keep;
    }
    function step() {
      let peak = 0;
      if (actC0 <= actC1 && actR0 <= actR1) {
        const rStart = M.max(0, actR0 - 1);
        const rEnd = M.min(rows - 1, actR1 + 1);
        const cStart = M.max(0, actC0 - 1);
        const cEnd = M.min(columns - 1, actC1 + 1);
        const decayMul = 1 - 0.35 * WAVE_STEP;
        for (let r = rStart; r <= rEnd; r++) {
          const rowBase = r * columns;
          const hasAbove = r > 0;
          const hasBelow = r < rows - 1;
          for (let c = cStart; c <= cEnd; c++) {
            const cell = rowBase + c;
            const here = height[cell];
            const left = c > 0 ? height[cell - 1] : here;
            const right = c < columns - 1 ? height[cell + 1] : here;
            const above = hasAbove ? height[cell - columns] : here;
            const below = hasBelow ? height[cell + columns] : here;
            const laplacian = (left + right - 2 * here) * invW2 + (above + below - 2 * here) * invH2;
            velocity[cell] += (speedSquared[cell] * laplacian - damping[cell] * velocity[cell]) * WAVE_STEP;
          }
        }
        let nC0 = columns;
        let nC1 = -1;
        let nR0 = rows;
        let nR1 = -1;
        for (let r = rStart; r <= rEnd; r++) {
          const rowBase = r * columns;
          for (let c = cStart; c <= cEnd; c++) {
            const cell = rowBase + c;
            const vel = velocity[cell];
            let h = (height[cell] + vel * WAVE_STEP) * decayMul;
            const a = h < 0 ? -h : h;
            const av = vel < 0 ? -vel : vel;
            if (a > peak) peak = a;
            if (a > 1e-5 || av > 5e-5) {
              height[cell] = h;
              if (c < nC0) nC0 = c;
              if (c > nC1) nC1 = c;
              if (r < nR0) nR0 = r;
              if (r > nR1) nR1 = r;
            } else if (h !== 0 || vel !== 0) {
              height[cell] = 0;
              velocity[cell] = 0;
            }
          }
        }
        actC0 = nC0;
        actC1 = nC1;
        actR0 = nR0;
        actR1 = nR1;
      }
      drive();
      if (peak === 0 && actC0 <= actC1) {
        for (let r = actR0; r <= actR1; r++) {
          const rowBase = r * columns;
          for (let c = actC0; c <= actC1; c++) {
            const a = M.abs(height[rowBase + c]);
            if (a > peak) peak = a;
          }
        }
      }
      load *= loadDecay;
      wakeLoad *= wakeLoadDecay;
      moving = sources.length > 0 || peak > REST_HEIGHT;
      if (!moving) {
        if (actC0 <= actC1 && actR0 <= actR1) {
          for (let r = actR0; r <= actR1; r++) {
            const s = r * columns + actC0;
            const e = r * columns + actC1 + 1;
            height.fill(0, s, e);
            velocity.fill(0, s, e);
          }
        } else {
          height.fill(0);
          velocity.fill(0);
        }
        speedSquared.fill(0);
        load = 0;
        wakeLoad = 0;
        baseSpeedPrimed = false;
        actC0 = columns;
        actC1 = -1;
        actR0 = rows;
        actR1 = -1;
      }
    }
    const clampCoord = (column, row) => {
      if (columns <= 0 || rows <= 0 || !isFin(column) || !isFin(row)) return null;
      return {
        c: clamp(M.floor(column), 0, columns - 1),
        r: clamp(M.floor(row), 0, rows - 1),
      };
    };
    return {
      height,
      active: () => moving,
      disturb(column, row, opts) {
        const pt = clampCoord(column, row);
        if (!pt) return;
        const { c, r } = pt;
        const o = opts && typeof opts === 'object' ? opts : null;
        if (o?.wake) {
          raiseWakeSpeeds(c, r, isFin(o.speedNorm) ? _c01(o.speedNorm) : 0.5);
        } else {
          raiseSpeeds(c, r);
        }
        const nP = (v, fb) => (isFin(v) && v > 0 ? v : fb);
        const nZ = (v, fb) => (isFin(v) ? M.max(0, v) : fb);
        const duration = nP(o?.duration, (2 + M.floor(random() * 2)) / RIPPLE.sourceFrequency);
        const radiusScale = nP(o?.radiusScale, 0.78 + random() * 0.92);
        const baseAmp = nZ(o?.amplitudeScale, 0.78 + random() * 0.72);
        const frequency = nP(o?.frequency, RIPPLE.sourceFrequency);
        const loadWeight = nZ(o?.loadWeight, 1);
        const delay = nP(o?.delay, 0);
        sources.push({
          column: c,
          row: r,
          time: 0,
          delay,
          duration,
          radiusScale,
          amplitudeScale: baseAmp * injectGain(),
          frequency,
          skimmer: false,
        });
        load += loadWeight;
        moving = true;
      },
      skimmer(column, row, speedNorm = 0.5) {
        const pt = clampCoord(column, row);
        if (!pt) return;
        const { c, r } = pt;
        const s = isFin(Number(speedNorm)) ? _c01(Number(speedNorm)) : 0.5;
        raiseWakeSpeeds(c, r, s);
        const amp = (0.048 + 0.088 * s) * skimmerGain();
        const last = sources.length > 0 ? sources[sources.length - 1] : null;
        if (last && last.skimmer && M.abs(last.column - c) <= 2 && M.abs(last.row - r) <= 2 && last.time < 0.036) {
          last.column = c;
          last.row = r;
          last.amplitudeScale = M.min(0.145, M.max(last.amplitudeScale, amp));
          moving = true;
          return;
        }
        if (sources.length >= 24) {
          const dropIdx = sources.findIndex((src) => src.skimmer);
          if (dropIdx >= 0) sources.splice(dropIdx, 1);
        }
        const duration = 0.105;
        sources.push({
          column: c,
          row: r,
          time: 0,
          duration,
          radiusScale: 0.52,
          amplitudeScale: amp,
          frequency: 1.5 / duration,
          skimmer: true,
        });
        wakeLoad = M.min(2.4, wakeLoad + 0.28);
        moving = true;
      },
      advance(s, m = 0) { const d = M.min(s, MAX_ADVANCE); behind = m > 0 ? M.min(behind + d, MAX_ADVANCE * 2) : behind + d; let n = 0; while (behind >= WAVE_STEP && (!(m > 0) || n < m)) { step(); behind -= WAVE_STEP; n += 1; } },
    };
  }
  function parseCssColorToRgb(cssColor) {
    const s = String(cssColor || '').trim();
    if (!s) return null;
    if (s[0] === '#') {
      const hex = s.slice(1);
      if (hex.length === 3) {
        return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16)];
      }
      if (hex.length >= 6) {
        return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
      }
    }
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
    if (m) return [M.round(Number(m[1])), M.round(Number(m[2])), M.round(Number(m[3]))];
    return null;
  }
  const VERTEX_SHADER = `#version 300 es
void main() {
vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

  const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform sampler2D cells;
uniform sampler2D atlas;
uniform highp vec2 size;
uniform vec2 grid;
uniform highp vec2 cellPixels;
uniform highp vec2 atlasCell;
uniform float glyphCount;
uniform vec3 ink;
uniform vec3 wave;
uniform highp vec4 aura;
uniform vec4 optics;
uniform float auraLift;
uniform float auraPhase;
uniform float lightMode;
uniform highp vec4 neb0;
uniform highp vec4 neb1;
uniform highp vec4 neb2;
uniform vec4 nebOpt;
uniform float nebulaLift;
uniform float spectrumMode;
uniform vec3 uSpec0;
uniform vec3 uSpec1;
uniform vec3 uSpec2;
uniform vec3 uSpec3;
uniform highp vec4 uIdleParams;
uniform highp vec4 uIdleMetrics;
out vec4 color;
vec3 spectrum(float t) {
float f = fract(t) * 4.0;
vec3 a = mix(uSpec0, uSpec1, clamp(f, 0.0, 1.0));
vec3 b = mix(a, uSpec2, clamp(f - 1.0, 0.0, 1.0));
vec3 c = mix(b, uSpec3, clamp(f - 2.0, 0.0, 1.0));
return mix(c, uSpec0, clamp(f - 3.0, 0.0, 1.0));
}
float fastAtan2Turns(vec2 v) {
float ax = abs(v.x), ay = abs(v.y);
float mn = min(ax, ay), mx = max(ax, ay) + 1e-6;
float a = mn / mx;
float s = a * a;
float r = ((-0.04649647 * s + 0.15931422) * s - 0.32762276) * s * a + a;
if (ay > ax) r = 1.5707963 - r;
if (v.x < 0.0) r = 3.1415927 - r;
if (v.y < 0.0) r = -r;
return r * 0.15915494;
}
float hash2Gpu(highp vec2 p) {
highp vec2 q = fract(p * vec2(0.1031, 0.1030));
q += dot(q, q.yx + 33.33);
return fract((q.x + q.y) * q.x);
}
float vNoiseGpu(highp vec2 p) {
highp vec2 i = floor(p);
vec2 f = fract(p);
vec2 u = f * f * (3.0 - 2.0 * f);
return mix(mix(hash2Gpu(i), hash2Gpu(i + vec2(1.0, 0.0)), u.x),
mix(hash2Gpu(i + vec2(0.0, 1.0)), hash2Gpu(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fNoiseGpu(highp vec2 p) {
return (vNoiseGpu(p) * 4.0 + vNoiseGpu(p * 2.1 + vec2(7.0, 3.0)) * 2.0 + vNoiseGpu(p * 4.3 + vec2(13.0, 11.0))) * (1.0 / 7.0);
}
void main() {
highp vec2 position = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
highp vec2 cell = min(floor(position / cellPixels), grid - 1.0);
vec4 data = texelFetch(cells, ivec2(cell), 0);
if (data.g <= 0.0) { color = vec4(0.0); return; }
highp vec2 local = position - cell * cellPixels;
float glyph = floor(data.r * 255.0 + 0.5);
highp vec2 inAtlas = vec2(glyph * atlasCell.x + local.x * atlasCell.x / cellPixels.x, local.y * atlasCell.y / cellPixels.y);
float coverage = texture(atlas, inAtlas / vec2(glyphCount * atlasCell.x, atlasCell.y)).a;
if (coverage <= 0.001) { color = vec4(0.0); return; }
vec3 rgb = mix(ink, wave, data.b);
float alpha = data.g;
if (uIdleParams.w > 0.5 && data.b <= 0.001) {
highp vec2 cssPos = (cell + 0.5) * uIdleMetrics.xy;
float cNoise = fNoiseGpu(vec2((cssPos.x + uIdleParams.x) * uIdleMetrics.z, cssPos.y * uIdleMetrics.z));
float cCloud = 0.22 + 0.78 * smoothstep(0.595, 0.795, cNoise);
float bPhase = fNoiseGpu(cssPos * uIdleMetrics.w + vec2(53.0, 71.0)) * 10.681415;
float breath = 1.0 - 0.12 * (1.0 + uIdleParams.y * cos(bPhase) + uIdleParams.z * sin(bPhase));
alpha *= cCloud * breath;
if (alpha < 0.01) { color = vec4(0.0); return; }
}
float packed = floor(data.a * 255.0 + 0.5);
float level = floor(packed / 32.0);
float prismAmt = level / 7.0;
float hue = (packed - level * 32.0) / 32.0;
float wAura = 0.0;
vec3 auraRgb = uSpec0;
if (aura.w > 0.001) {
vec2 rel = position - aura.xy;
float ar = max(1.0, aura.z);
if (abs(rel.x) < ar && abs(rel.y) < ar) {
float d2 = dot(rel, rel);
if (d2 < ar * ar) {
float invD = inversesqrt(max(d2, 1e-6));
float rNorm = (d2 * invD) / ar;
float u = 1.0 - rNorm;
float s = u * u * (3.0 - 2.0 * u);
wAura = s * (0.35 + 0.65 * s);
float ang = fastAtan2Turns(rel) + 0.5;
auraRgb = spectrum(ang - rNorm * 0.45 + auraPhase);
}
}
}
float wNeb = 0.0;
vec3 nebAcc = vec3(0.0);
for (int i = 0; i < 3; i++) {
vec4 nb = i == 0 ? neb0 : (i == 1 ? neb1 : neb2);
float nh = i == 0 ? nebOpt.x : (i == 1 ? nebOpt.y : nebOpt.z);
if (nb.w > 0.001) {
vec2 nr = position - nb.xy;
float rad = max(1.0, nb.z);
if (abs(nr.x) < rad && abs(nr.y) < rad) {
float nd2 = dot(nr, nr);
if (nd2 < rad * rad) {
float invNd = inversesqrt(max(nd2, 1e-6));
float rn = (nd2 * invNd) / rad;
float u = 1.0 - rn;
float s = u * u * (3.0 - 2.0 * u);
float wi = s * (0.30 + 0.70 * s) * nb.w;
float nang = fastAtan2Turns(nr);
wNeb += wi;
nebAcc += spectrum(nh + nang * 0.22 - rn * 0.26) * wi;
}
}
}
}
vec3 nebRgb = wNeb > 0.0001 ? nebAcc / wNeb : uSpec0;
float wNebC = min(1.0, wNeb);
float nebT = wNebC * nebOpt.w;
float auraT = wAura * optics.x * aura.w;
float prismT = prismAmt * optics.y * optics.w * (0.88 + 0.12 * wAura);
float total = auraT + prismT + nebT;
if (lightMode > 0.5) {
alpha = min(0.88, alpha * (1.0 + (auraLift + 0.72) * wAura * aura.w + prismT * 0.62 + nebulaLift * 0.66 * wNebC));
} else if (wAura > 0.0 || wNebC > 0.0) {
alpha = min(1.0, alpha * (1.0 + auraLift * wAura * aura.w + nebulaLift * wNebC));
}
if (total > 0.0001) {
float capped = min(optics.z, total);
float mixAmt = mix(capped, min(0.96, capped * 1.36), lightMode);
vec3 tintRgb = (auraRgb * auraT + spectrum(hue) * prismT + nebRgb * nebT) / total;
rgb = mix(rgb, tintRgb, mixAmt);
}
float a = alpha * coverage;
color = vec4(rgb * a, a);
}`;
  function getGlyphSpectrumStops(dark, specCode) {
    const bank = dark === false ? GLYPH_SPECTRA_LIGHT : GLYPH_SPECTRA_DARK;
    return bank[specCode] || (dark === false ? SPECTRUM_LIGHT : SPECTRUM);
  }
  function readAura(palette) {
    const cfg = palette.aura && palette.aura.active ? palette.aura : null;
    return {
      x: cfg ? Number(cfg.x || 0) : 0,
      y: cfg ? Number(cfg.y || 0) : 0,
      radius: cfg ? M.max(1, Number(cfg.radius || 230)) : 230,
      strength: cfg ? M.max(0, M.min(1, Number(cfg.strength ?? 1))) : 0,
    };
  }
  function packFieldDrawParams(pal, rd) {
    const amb = clampFinite(pal.ambientIntensity, 1, 0, 1), sc = Number(pal.spectrumCode ?? 0);
    const st = getGlyphSpectrumStops(pal.dark, sc), au = pal.aura?.active ? pal.aura : null;
    const neb = pal.nebula, nL = pal.nebulaLiftScale ?? 1;
    const mkN = (b) => (b ? [b.x * rd, b.y * rd, b.radius * rd, b.strength * amb] : [0, 0, 1, 0]);
    const n255 = (c) => [c[0] / 255, c[1] / 255, c[2] / 255];
    return {
      font: pal.fontFamily || 'monospace', dpr: rd, lightMode: pal.dark === false ? 1 : 0, ink: n255(pal.ink), wave: n255(pal.wave),
      aura: au ? [Number(au.x || 0) * rd, Number(au.y || 0) * rd, M.max(1, Number(au.radius || 230)) * rd, clampFinite(au.strength, 1, 0, 1) * amb] : [0, 0, 230 * rd, 0],
      optics: [RIPPLE.auraTint * (sc === 5 ? 0.55 : 1), RIPPLE.prismTint * (sc === 5 ? 0.45 : 1), RIPPLE.prismCap, pal.prismStrength],
      auraLift: RIPPLE.auraLift * amb * (pal.auraLiftScale ?? 1), auraPhase: pal.auraPhase || 0,
      sp0: n255(st[0]), sp1: n255(st[1]), sp2: n255(st[2]), sp3: n255(st[3]),
      idle: [pal.cloudDriftPx || 0, pal.breathSinW || 0, pal.breathCosW ?? 1, 1],
      n0: mkN(neb?.[0]), n1: mkN(neb?.[1]), n2: mkN(neb?.[2]),
      nOpt: [neb?.[0]?.hue || 0, neb?.[1]?.hue || 0, neb?.[2]?.hue || 0, RIPPLE.nebulaTint * amb * (sc === 5 ? 0.45 : 1) * (0.35 + 0.65 * nL)],
      nLift: RIPPLE.nebulaLift * amb * nL,
    };
  }
  function glClearDraw(gl) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  function glDispose(gl, free, keep) { free(); if (!keep) try { gl.getExtension?.('WEBGL_lose_context')?.loseContext?.(); } catch {} }
  function linkGlProgram(gl, vsSrc, fsSrc, uniformNames) {
    const comp = (t, s) => {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { const l = gl.getShaderInfoLog(sh) || 'shader err'; gl.deleteShader?.(sh); throw new Error(l); }
      return sh;
    };
    const vs = comp(gl.VERTEX_SHADER, vsSrc), fs = comp(gl.FRAGMENT_SHADER, fsSrc), prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    gl.deleteShader?.(vs); gl.deleteShader?.(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link err');
    gl.useProgram(prog);
    const u = {};
    for (const n of uniformNames) u[n] = gl.getUniformLocation(prog, n);
    return { prog, u };
  }
  function paintGlyphAtlas(cv, ctx, font, dpr) {
    const cw = RIPPLE.cellWidth, ch = RIPPLE.cellHeight, w = M.max(1, M.ceil(cw * dpr)), h = M.max(1, M.ceil(ch * dpr));
    cv.width = w * GLYPHS.length; cv.height = h;
    ctx.setTransform(w / cw, 0, 0, h / ch, 0, 0);
    ctx.clearRect(0, 0, cw * GLYPHS.length, ch);
    ctx.font = `${RIPPLE.fontSize}px ${font}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    for (let i = 0; i < GLYPHS.length; i++) ctx.fillText(GLYPHS[i], i * cw + cw / 2, ch / 2);
    return { w, h };
  }
  function createWebGL2Renderer(canvas, columns, rows) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl || gl.isContextLost?.()) return null;
    const atlasCanvas = canvas.ownerDocument.createElement('canvas'), atlasContext = atlasCanvas.getContext('2d');
    if (!atlasContext) return null;
    let cols = columns, rowsN = rows, data = new Uint8Array(cols * rowsN * 4);
    let program, cellTexture, atlasTexture, uniforms, atlasKey = '';
    const createTex = (unit, filter) => {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    };
    const allocCellTex = () => { if (cellTexture) gl.deleteTexture(cellTexture); cellTexture = createTex(0, gl.NEAREST); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, cols, rowsN); };
    const free = () => { if (program) gl.deleteProgram(program); if (cellTexture) gl.deleteTexture(cellTexture); if (atlasTexture) gl.deleteTexture(atlasTexture); program = cellTexture = atlasTexture = null; };
    function build() {
      free();
      const built = linkGlProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER, 'cells,atlas,size,grid,cellPixels,atlasCell,glyphCount,ink,wave,aura,optics,auraLift,auraPhase,lightMode,neb0,neb1,neb2,nebOpt,nebulaLift,uSpec0,uSpec1,uSpec2,uSpec3,uIdleParams,uIdleMetrics'.split(','));
      program = built.prog; uniforms = built.u;
      allocCellTex(); atlasTexture = createTex(1, gl.LINEAR);
      gl.uniform1i(uniforms.cells, 0); gl.uniform1i(uniforms.atlas, 1);
      if (uniforms.uIdleMetrics) gl.uniform4f(uniforms.uIdleMetrics, RIPPLE.cellWidth, RIPPLE.cellHeight, 1 / RIPPLE.cloudScale, 1 / RIPPLE.breathScale);
      atlasKey = '';
    }
    function buildAtlas(font, dpr) {
      const key = font + '|' + dpr;
      if (key === atlasKey) return;
      const { w, h } = paintGlyphAtlas(atlasCanvas, atlasContext, font, dpr);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
      gl.uniform2f(uniforms.atlasCell, w, h); gl.uniform1f(uniforms.glyphCount, GLYPHS.length);
      atlasKey = key;
    }
    try { build(); } catch { try { free(); } catch {} return null; }
    const u3 = (l, v) => { if (l) gl.uniform3f(l, v[0], v[1], v[2]); }, u4 = (l, v) => { if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]); };
    const api = {
      mode: 'webgl2', gpuIdleMod: true, data, build,
      resize(nc, nr) {
        if (!program || gl.isContextLost?.() || nc <= 0 || nr <= 0) return false;
        cols = nc; rowsN = nr; data = new Uint8Array(cols * rowsN * 4); api.data = data; allocCellTex(); return true;
      },
      isContextLost: () => Boolean(gl.isContextLost?.()),
      draw(palette, dpr, uploadCells = true) {
        if (!program || gl.isContextLost?.()) return;
        const p = packFieldDrawParams(palette, dpr);
        buildAtlas(p.font, dpr);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(uniforms.size, canvas.width, canvas.height);
        gl.uniform2f(uniforms.grid, cols, rowsN);
        gl.uniform2f(uniforms.cellPixels, RIPPLE.cellWidth * dpr, RIPPLE.cellHeight * dpr);
        u3(uniforms.ink, p.ink); u3(uniforms.wave, p.wave);
        u4(uniforms.aura, p.aura); u4(uniforms.optics, p.optics);
        gl.uniform1f(uniforms.auraLift, p.auraLift); gl.uniform1f(uniforms.auraPhase, p.auraPhase); gl.uniform1f(uniforms.lightMode, p.lightMode);
        u3(uniforms.uSpec0, p.sp0); u3(uniforms.uSpec1, p.sp1); u3(uniforms.uSpec2, p.sp2); u3(uniforms.uSpec3, p.sp3);
        u4(uniforms.uIdleParams, p.idle); u4(uniforms.neb0, p.n0); u4(uniforms.neb1, p.n1); u4(uniforms.neb2, p.n2);
        u4(uniforms.nebOpt, p.nOpt); gl.uniform1f(uniforms.nebulaLift, p.nLift);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cellTexture);
        if (uploadCells !== false) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rowsN, gl.RGBA, gl.UNSIGNED_BYTE, data);
        glClearDraw(gl);
      },
      dispose(keep) { glDispose(gl, free, keep); },
    };
    return api;
  }
  const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  function create2DRenderer(canvas, columns, rows) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const doc = canvas.ownerDocument;
    const atlas = doc && doc.createElement ? doc.createElement('canvas') : null;
    const atlasCtx = atlas ? atlas.getContext('2d', { willReadFrequently: true }) : null;
    if (!atlasCtx) return null;
    let cols = columns, rowsN = rows, data = new Uint8Array(cols * rowsN * 4);
    const auraTintRgb = [0, 0, 0], prismTintRgb = [0, 0, 0], nebSampleRgb = [0, 0, 0];
    const nebLobeScaled = [
      { x: 0, y: 0, r: 1, r2: 1, s: 0, hue: 0 },
      { x: 0, y: 0, r: 1, r2: 1, s: 0, hue: 0 },
      { x: 0, y: 0, r: 1, r2: 1, s: 0, hue: 0 },
    ];
    let mask = null, atlasKey = '', gw = 1, gh = 1, image = null, pixels = null;
    function buildAtlas(font, dpr) {
      const key = font + '|' + dpr;
      if (key === atlasKey && mask) return;
      const sz = paintGlyphAtlas(atlas, atlasCtx, font, dpr);
      gw = sz.w; gh = sz.h;
      const src = atlasCtx.getImageData(0, 0, atlas.width, gh).data;
      const stride = atlas.width;
      mask = new Uint8Array(GLYPHS.length * gw * gh);
      for (let g = 0; g < GLYPHS.length; g++) {
        for (let y = 0; y < gh; y++) {
          for (let x = 0; x < gw; x++) {
            mask[(g * gh + y) * gw + x] = src[(y * stride + g * gw + x) * 4 + 3];
          }
        }
      }
      atlasKey = key;
    }
    function ensureImage() {
      if (!image || image.width !== canvas.width || image.height !== canvas.height) {
        image = ctx.createImageData(M.max(1, canvas.width), M.max(1, canvas.height));
        pixels = new Uint32Array(image.data.buffer);
      }
    }
    const api2d = {
      mode: '2d',
      data,
      build() { atlasKey = ''; },
      resize(nc, nr) {
        if (nc <= 0 || nr <= 0) return false;
        cols = nc; rowsN = nr;
        data = new Uint8Array(cols * rowsN * 4);
        api2d.data = data;
        return true;
      },
      draw(palette, dpr) {
        buildAtlas(palette.fontFamily, dpr);
        ensureImage();
        pixels.fill(0);
        const W = image.width;
        const H = image.height;
        const ink = palette.ink;
        const wave = palette.wave;
        const isLight = palette.dark === false;
        const amb = isFin(Number(palette.ambientIntensity)) ? M.max(0, M.min(1, Number(palette.ambientIntensity))) : 1;
        const specCode = Number(palette.spectrumCode ?? 0);
        const aura = readAura(palette);
        const auraStrength = aura.strength * amb;
        const auraOn = auraStrength > 0.001;
        const auraPhase = palette.auraPhase || 0;
        const ax = aura.x * dpr;
        const ay = aura.y * dpr;
        const ar = aura.radius * dpr;
        const ar2 = ar * ar;
        const nebSrc = amb > 0.001 ? palette.nebula : null;
        let nebActiveCount = 0;
        for (let i = 0; i < 3; i++) {
          const srcLobe = nebSrc && nebSrc[i];
          const dstLobe = nebLobeScaled[i];
          if (srcLobe && srcLobe.strength * amb > 0.001) {
            dstLobe.x = srcLobe.x * dpr;
            dstLobe.y = srcLobe.y * dpr;
            dstLobe.r = M.max(1, srcLobe.radius * dpr);
            dstLobe.r2 = dstLobe.r * dstLobe.r;
            dstLobe.s = srcLobe.strength * amb;
            dstLobe.hue = srcLobe.hue;
            nebActiveCount++;
          } else {
            dstLobe.s = 0;
          }
        }
        const auraTintScale = RIPPLE.auraTint * (specCode === 5 ? 0.55 : 1);
        const auraLiftScale = RIPPLE.auraLift * (palette.auraLiftScale ?? 1);
        const nebL = palette.nebulaLiftScale ?? 1;
        const nebTintScale = RIPPLE.nebulaTint * amb * (specCode === 5 ? 0.45 : 1) * (0.35 + 0.65 * nebL);
        const nebLiftScale = RIPPLE.nebulaLift * amb * nebL;
        const prismGain = RIPPLE.prismTint * palette.prismStrength * (specCode === 5 ? 0.45 : 1);
        const stepX = RIPPLE.cellWidth * dpr;
        const stepY = RIPPLE.cellHeight * dpr;
        const cellArea = gw * gh;
        for (let r = 0; r < rowsN; r++) {
          const dy0 = M.round(r * stepY);
          if (dy0 >= H) break;
          const hRows = M.min(gh, H - dy0);
          const cyPx = r * stepY + stepY / 2;
          const py = cyPx - ay;
          const py2 = py * py;
          const ndy0 = cyPx - nebLobeScaled[0].y;
          const ndy1 = cyPx - nebLobeScaled[1].y;
          const ndy2 = cyPx - nebLobeScaled[2].y;
          const ndy02 = ndy0 * ndy0;
          const ndy12 = ndy1 * ndy1;
          const ndy22 = ndy2 * ndy2;
          for (let c = 0; c < cols; c++) {
            const at = (r * cols + c) * 4;
            let alpha = data[at + 1] / 255;
            if (alpha <= 0) continue;
            const mixT = data[at + 2] / 255;
            let cr = ink[0] + (wave[0] - ink[0]) * mixT;
            let cg = ink[1] + (wave[1] - ink[1]) * mixT;
            let cb = ink[2] + (wave[2] - ink[2]) * mixT;
            const packed = data[at + 3];
            const cxPx = c * stepX + stepX / 2;
            let wAura = 0;
            let auraT = 0;
            let auraHue = 0;
            if (auraOn) {
              const px = cxPx - ax;
              const d2 = px * px + py2;
              if (d2 < ar2) {
                const rNorm = M.sqrt(d2) / ar;
                const u = 1 - rNorm;
                const s = u * u * (3 - 2 * u);
                wAura = s * (0.35 + 0.65 * s);
                auraT = wAura * auraTintScale * auraStrength;
                const ang = M.atan2(py, px + 1e-5) / TAU + 0.5;
                auraHue = ang - rNorm * 0.45 + auraPhase;
              }
            }
            let wNeb = 0;
            let nebR = 0;
            let nebG = 0;
            let nebB = 0;
            if (nebActiveCount > 0) {
              for (let i = 0; i < 3; i++) {
                const lb = nebLobeScaled[i];
                if (lb.s <= 0) continue;
                const ndx = cxPx - lb.x;
                const ndy = i === 0 ? ndy0 : (i === 1 ? ndy1 : ndy2);
                const nd2 = ndx * ndx + (i === 0 ? ndy02 : (i === 1 ? ndy12 : ndy22));
                if (nd2 < lb.r2) {
                  const rn = M.sqrt(nd2) / lb.r;
                  const u = 1 - rn;
                  const s = u * u * (3 - 2 * u);
                  const wi = s * (0.30 + 0.70 * s) * lb.s;
                  const nang = M.atan2(ndy, ndx + 1e-5) / TAU;
                  spectrumRgb(lb.hue + nang * 0.22 - rn * 0.26, nebSampleRgb, !isLight, specCode);
                  wNeb += wi;
                  nebR += nebSampleRgb[0] * wi;
                  nebG += nebSampleRgb[1] * wi;
                  nebB += nebSampleRgb[2] * wi;
                }
              }
            }
            const wNebC = wNeb > 1 ? 1 : wNeb;
            const nebT = wNebC * nebTintScale;
            const prismT = packed > 31 ? ((packed >> 5) / PRISM_LEVELS) * prismGain * (0.88 + 0.12 * wAura) : 0;
            if (isLight) {
              alpha = M.min(0.88, alpha * (1 + (auraLiftScale + 0.72) * wAura * auraStrength + prismT * 0.62 + nebLiftScale * 0.66 * wNebC));
            } else if (wAura > 0 || wNebC > 0) {
              alpha = M.min(1, alpha * (1 + auraLiftScale * wAura * auraStrength + nebLiftScale * wNebC));
            }
            const total = auraT + prismT + nebT;
            if (total > 0.0001) {
              const capped = M.min(RIPPLE.prismCap, total);
              const mixAmt = isLight ? M.min(0.96, capped * 1.36) : capped;
              if (auraT > 0) spectrumRgb(auraHue, auraTintRgb, !isLight, specCode);
              if (prismT > 0) spectrumRgb((packed & 31) / HUE_LEVELS, prismTintRgb, !isLight, specCode);
              const nr = wNeb > 0.0001 ? nebR / wNeb : 0;
              const ng = wNeb > 0.0001 ? nebG / wNeb : 0;
              const nb = wNeb > 0.0001 ? nebB / wNeb : 0;
              const tr = (auraTintRgb[0] * auraT + prismTintRgb[0] * prismT + nr * nebT) / total;
              const tg = (auraTintRgb[1] * auraT + prismTintRgb[1] * prismT + ng * nebT) / total;
              const tb = (auraTintRgb[2] * auraT + prismTintRgb[2] * prismT + nb * nebT) / total;
              cr += (tr - cr) * mixAmt;
              cg += (tg - cg) * mixAmt;
              cb += (tb - cb) * mixAmt;
            }
            const a8 = M.round(alpha * 256);
            const R = M.round(cr) & 255;
            const G = M.round(cg) & 255;
            const B = M.round(cb) & 255;
            const rgb = LITTLE_ENDIAN ? (B << 16) | (G << 8) | R : (R << 24) | (G << 16) | (B << 8);
            const dx0 = M.round(c * stepX);
            if (dx0 >= W) continue;
            const wCols = M.min(gw, W - dx0);
            const m0 = (data[at] % GLYPHS.length) * cellArea;
            let o = dy0 * W + dx0;
            for (let y = 0, m = m0; y < hRows; y++, m += gw, o += W) {
              for (let x = 0; x < wCols; x++) {
                const v = mask[m + x];
                if (v === 0) continue;
                const av = (v * a8) >> 8;
                pixels[o + x] = LITTLE_ENDIAN ? ((av << 24) | rgb) >>> 0 : (rgb | av) >>> 0;
              }
            }
          }
        }
        ctx.putImageData(image, 0, 0);
      },
      dispose() {},
    };
    return api2d;
  }
  function normalizeZones(zones) {
    if (!isA(zones)) return [];
    const out = [];
    for (const z of zones) {
      if (!z) continue;
      const x = Number(z.x);
      const y = Number(z.y);
      const w = Number(z.w ?? z.width);
      const h = Number(z.h ?? z.height);
      if (![x, y, w, h].every(isFin) || w <= 0 || h <= 0) continue;
      out.push({
        x,
        y,
        w,
        h,
        alpha: isFin(Number(z.alpha)) ? M.max(0, M.min(1, Number(z.alpha))) : RIPPLE.calmAlpha,
        feather: isFin(Number(z.feather)) ? M.max(1, Number(z.feather)) : RIPPLE.calmFeather,
      });
    }
    return out;
  }
  function zonesKey(list) {
    let key = '';
    for (const z of list) key += `${Math.round(z.x)},${Math.round(z.y)},${Math.round(z.w)},${Math.round(z.h)},${z.alpha},${z.feather};`;
    return key;
  }
  function clampFinite(val, fallback, min, max) {
    const n = Number(val);
    return isFin(n) ? clamp(n, min, max) : fallback;
  }
  function isCanvasDocHidden(canvas) {
    const owner = canvas && canvas.ownerDocument;
    if (owner && typeof owner.hidden === 'boolean') return owner.hidden;
    return typeof document !== 'undefined' && Boolean(document && document.hidden === true);
  }
  const readPerfMode = (m) => {
    if (typeof m === 'string') return m.trim().toLowerCase();
    const h = m?.documentElement || m?.ownerDocument?.documentElement || (typeof document !== 'undefined' ? document.documentElement : null);
    return String(h?.dataset?.agCsPerfMode || h?.getAttribute?.('data-codex-prism-perf-mode') || '').trim().toLowerCase();
  };
  const pickRen = (cv, o, glFn, c2dFn) => {
    if (o?.externalRenderer) return o.externalRenderer;
    const h2 = Boolean(o?.force2D) || (typeof globalThis !== 'undefined' && globalThis.__agRippleForce2D === true);
    const m = readPerfMode(cv);
    return (h2 || o?.prefer2D ? null : glFn()) || (!h2 && (o?.no2DFallback || m === 'performance' || m === 'eco') ? null : c2dFn());
  };
  function createGlyphField(canvas, columns, rows, waves, options) {
    columns = clampDim(columns);
    rows = clampDim(rows);
    const renderer = (columns > 0 && rows > 0)
      ? pickRen(canvas, options, () => createWebGL2Renderer(canvas, columns, rows), () => create2DRenderer(canvas, columns, rows))
      : null;
    const isGpuMod = Boolean(renderer && (renderer.gpuIdleMod || renderer.mode === 'webgl2' || renderer.mode === 'worker-webgl2'));
    const { cellWidth, cellHeight } = RIPPLE;
    let cells = 0, glow, patch, glyphs, edge, mask, breathSin, breathCos, wasLit, colClouds;
    let lastIdleRefreshMs = -Infinity, lastIdleDark = null, lastIdleAlphaScale = -1;
    const cloudColumns = new Map();
    const nebulaState = [
      { x: 0, y: 0, radius: 1, strength: 0, hue: 0 },
      { x: 0, y: 0, radius: 1, strength: 0, hue: 0 },
      { x: 0, y: 0, radius: 1, strength: 0, hue: 0 },
    ];
    const effective = { dark: true, ink: [0, 0, 0], wave: [0, 0, 0], fontFamily: 'monospace', aura: null, nebula: nebulaState, prismStrength: 1, auraPhase: 0, ambientIntensity: 1, spectrumCode: 0, alphaScale: 1, nebulaLiftScale: 1, auraLiftScale: 1, cloudDriftPx: 0, breathSinW: 0, breathCosW: 1 };
    let lastNebulaEnabled = true, instanceZones = normalizeZones(options && options.calmZones);
    let appliedKey = null, lastZonesRef = null, lastZonesNormalized = [];
    let lastTick = -1, lastDrift = -1, lastDraw = -Infinity, glowing = false, prismBurst = 0, stale = true;
    function initGrid(cN, rN) {
      columns = clampDim(cN); rows = clampDim(rN); cells = columns * rows;
      glow = new Float32Array(cells); patch = new Float32Array(cells); glyphs = new Uint8Array(cells);
      edge = new Float32Array(cells); mask = new Float32Array(cells);
      breathSin = new Float32Array(cells); breathCos = new Float32Array(cells); wasLit = new Uint8Array(cells);
      colClouds = new Array(M.max(0, columns));
      cloudColumns.clear();
      appliedKey = null; lastTick = -1; lastDrift = -1; lastIdleRefreshMs = -Infinity; glowing = false; stale = true;
      const featherCols = M.max(1, columns * RIPPLE.edgeFeather), featherRows = M.max(1, rows * RIPPLE.edgeFeather);
      for (let row = 0; row < rows; row++) {
        const y = row * cellHeight + cellHeight / 2;
        const ey = smooth((M.min(row, rows - 1 - row) + 0.5) / featherRows);
        const rowBase = row * columns;
        for (let column = 0; column < columns; column++) {
          const cell = rowBase + column, x = column * cellWidth + cellWidth / 2;
          patch[cell] = patchClear(x, y);
          const ex = smooth((M.min(column, columns - 1 - column) + 0.5) / featherCols);
          edge[cell] = mask[cell] = ex * ey;
          const phase = fractalNoise(x / RIPPLE.breathScale + 53, y / RIPPLE.breathScale + 71) * TAU * 1.7;
          breathSin[cell] = M.sin(phase); breathCos[cell] = M.cos(phase);
        }
      }
    }
    initGrid(columns, rows);
    function applyZones(list) {
      const key = zonesKey(list);
      if (key === appliedKey) return;
      appliedKey = key;
      for (let row = 0; row < rows; row++) {
        const y = row * cellHeight + cellHeight / 2;
        for (let column = 0; column < columns; column++) {
          const cell = row * columns + column;
          const x = column * cellWidth + cellWidth / 2;
          let calm = 1;
          for (let i = 0; i < list.length; i++) {
            const z = list[i];
            const dx = M.max(z.x - x, 0, x - (z.x + z.w));
            const dy = M.max(z.y - y, 0, y - (z.y + z.h));
            const signed = dx > 0 || dy > 0
              ? M.sqrt(dx * dx + dy * dy)
              : -M.min(x - z.x, z.x + z.w - x, y - z.y, z.y + z.h - y);
            if (signed >= z.feather) continue;
            const inset = z.feather * 0.35;
            const t = smooth((signed + inset) / (z.feather + inset));
            const f = z.alpha + (1 - z.alpha) * t;
            if (f < calm) calm = f;
          }
          mask[cell] = edge[cell] * calm;
        }
      }
      stale = true;
    }
    function resolveZones(palette) {
      const source = palette && isA(palette.calmZones) ? palette.calmZones : null;
      if (!source) return instanceZones;
      if (source !== lastZonesRef) {
        lastZonesRef = source;
        lastZonesNormalized = normalizeZones(source);
      }
      return lastZonesNormalized;
    }
    const onContextLost = (e) => { e?.preventDefault?.(); try { options?.onContextLost?.(e); } catch {} };
    const onContextRestored = () => { try { renderer?.build?.(); } catch {} stale = true; };
    const ctxEv = (m) => { if (canvas?.[m]) { canvas[m]('webglcontextlost', onContextLost); canvas[m]('webglcontextrestored', onContextRestored); } };
    ctxEv('addEventListener');
    function tickAt(now, still) {
      return still ? 0 : M.floor((now / 1000) * RIPPLE.changeRate);
    }
    function cloudColumn(absolute) {
      let col = cloudColumns.get(absolute);
      if (!col) {
        col = new Float32Array(rows);
        for (let row = 0; row < rows; row++) {
          col[row] = cloudClear(absolute * cellWidth + cellWidth / 2, row * cellHeight + cellHeight / 2);
        }
        cloudColumns.set(absolute, col);
      }
      return col;
    }
    function prepareEffective(palette, seconds, still) {
      const dark = palette.dark !== false;
      const rawSpec = palette.spectrum ?? palette.accentTone ?? palette.accent;
      const specCode =
        rawSpec !== undefined && rawSpec !== null
          ? resolveHorizonSpectrumCode(rawSpec)
          : detectHostSpectrumCode(canvas, dark);
      const cl01 = (v, d) => (v !== undefined ? clampFinite(v, 1, 0, 1) : d);
      const ambient = cl01(palette.ambientIntensity, 1);
      const ink = palette.ink || [146, 148, 156];
      const wave = palette.wave || [214, 218, 228];
      const useCoolLightMix = !dark && (specCode === 0 || specCode === 2);
      const mix = useCoolLightMix ? RIPPLE.lightCoolMix : 0;
      for (let i = 0; i < 3; i++) {
        effective.ink[i] = M.round(ink[i] + (RIPPLE.lightInkCool[i] - ink[i]) * mix);
        effective.wave[i] = M.round(wave[i] + (RIPPLE.lightWaveCool[i] - wave[i]) * mix * 0.65);
      }
      const c = palette.conv === true;
      effective.dark = dark;
      effective.fontFamily = palette.fontFamily || 'monospace';
      effective.aura = ambient <= 0.001 ? null : (palette.aura || null);
      effective.ambientIntensity = ambient;
      effective.spectrumCode = specCode;
      effective.alphaScale = cl01(palette.alphaScale, c ? (ambient <= 0.001 ? 0 : 0.85) : 1);
      effective.nebulaLiftScale = cl01(palette.nebulaLiftScale, c ? 0.75 : 1);
      effective.auraLiftScale = cl01(palette.auraLiftScale, c ? 0.75 : 1);
      if (palette.nebula === false || ambient <= 0.001) {
        effective.nebula = null;
        lastNebulaEnabled = false;
      } else {
        effective.nebula = computeNebulaLobes(seconds, columns * cellWidth, rows * cellHeight, Boolean(still), nebulaState);
        lastNebulaEnabled = true;
      }
      const ps = Number(palette.prismStrength ?? (palette.aura && palette.aura.active ? palette.aura.strength : 1));
      effective.prismStrength = (isFin(ps) ? M.max(0, M.min(1, ps)) : 1) * ambient;
      const ph = isFin(Number(palette.auraPhase)) ? Number(palette.auraPhase) : seconds * 0.12;
      effective.auraPhase = ph - M.floor(ph);
      return effective;
    }
    function isFieldBusy() {
      return Boolean(waves && waves.active()) || glowing || prismBurst > 0;
    }
    return {
      mode: renderer ? renderer.mode : 'none',
      isContextLost: () => Boolean(renderer && renderer.isContextLost && renderer.isContextLost()),
      getBufferSize: () => (renderer && renderer.getBufferSize ? renderer.getBufferSize() : { width: canvas?.width || 0, height: canvas?.height || 0 }),
      releaseBackingStore() { renderer?.releaseBackingStore?.(); },
      invalidate() { stale = true; },
      resize(nextCols, nextRows, nextWaves, nextDpr) {
        if (nextWaves) waves = nextWaves;
        const nc = clampDim(nextCols), nr = clampDim(nextRows);
        if (!renderer || typeof renderer.resize !== 'function' || nc <= 0 || nr <= 0) return false;
        if (nc === columns && nr === rows) {
          if (renderer.mode === 'worker-webgl2' && nextDpr) renderer.resize(nc, nr, nextDpr);
          stale = true;
          return true;
        }
        if (!renderer.resize(nc, nr, nextDpr)) return false;
        initGrid(nc, nr);
        return true;
      },
      setCalmZones(zones) {
        instanceZones = normalizeZones(zones);
        stale = true;
      },
      busy: isFieldBusy,
      isSettled: () => !isFieldBusy(),
      triggerLiftoffBurst(normX = 0.5, normY = 0.62) {
        if (!waves || typeof waves.disturb !== 'function' || columns <= 0 || rows <= 0) return false;
        const nx = clampFinite(normX, 0.5, 0, 1);
        const ny = clampFinite(normY, 0.62, 0, 1);
        const col = clamp(M.round(nx * (columns - 1)), 0, columns - 1);
        const row = clamp(M.round(ny * (rows - 1)), 0, rows - 1);
        waves.disturb(col, row, {
          amplitudeScale: 1.55,
          radiusScale: 1.45,
          duration: 0.42,
          frequency: 6.4,
          loadWeight: 0.22,
        });
        waves.disturb(col, M.max(0, row - 1), {
          amplitudeScale: 1.28,
          radiusScale: 2.35,
          duration: 0.56,
          frequency: 4.5,
          delay: 0.035,
          loadWeight: 0.22,
        });
        prismBurst = 1;
        stale = true;
        return true;
      },
      triggerTideSwell() {
        if (!waves || typeof waves.disturb !== 'function' || columns <= 0 || rows <= 0) return false;
        const baseRow = M.max(0, rows - 1 - M.min(2, M.floor(rows * 0.06)));
        for (const [nx, delay, amplitudeScale, radiusScale, duration, frequency] of [
          [0.5, 0, 0.78, 1.32, 0.62, 3.2],
          [0.22, 0.07, 0.66, 1.18, 0.6, 3.1],
          [0.78, 0.14, 0.66, 1.18, 0.6, 3.1],
        ]) {
          waves.disturb(clamp(M.round(nx * (columns - 1)), 0, columns - 1), baseRow, {
            amplitudeScale, radiusScale, duration, frequency, delay, loadWeight: 0.16,
          });
        }
        stale = true;
        return true;
      },
      needsDraw(now, still) {
        if (isCanvasDocHidden(canvas)) return false;
        if (stale || isFieldBusy() || tickAt(now, still) !== lastTick) return true;
        if (still || !lastNebulaEnabled) return false;
        return M.abs(now - lastDraw) >= RIPPLE.nebulaFrameMs;
      },
      draw(now, palette, still) {
        if (columns <= 0 || rows <= 0 || isCanvasDocHidden(canvas)) return;
        const rawDt = lastDraw > -Infinity ? M.max(0, (now - lastDraw) / 1000) : 0;
        const stepBurst = () => {
          if (prismBurst > 0) {
            prismBurst = still ? 0 : prismBurst * M.exp(-M.max(0.016, rawDt) / 0.38);
            if (prismBurst < 0.015) prismBurst = 0;
          }
        };
        if (!renderer) {
          // 无渲染上下文时依然准确推进尾迹与爆发增益衰减，防止 busy() 永久卡 true
          if (!waves.active()) {
            glowing = false;
            prismBurst = 0;
          } else stepBurst();
          lastDraw = now;
          stale = false;
          return;
        }
        applyZones(resolveZones(palette || {}));
        const seconds = still ? 0 : now / 1000;
        const eff = prepareEffective(palette || {}, seconds, still);
        const burst = prismBurst;
        if (burst > 0) {
          eff.prismStrength = M.min(1.35, M.max(eff.prismStrength, 0.96) + 0.34 * burst);
        }
        const tick = tickAt(now, still);
        const waveActive = waves.active();
        const omega = (TAU / RIPPLE.breathPeriod) * seconds;
        const bs = M.sin(omega);
        const bc = M.cos(omega);
        eff.cloudDriftPx = seconds * RIPPLE.cloudDrift;
        eff.breathSinW = bs;
        eff.breathCosW = bc;
        const idleUploadGap = isGpuMod ? (RIPPLE.idleUploadMs || 500) : RIPPLE.nebulaFrameMs;
        const needIdleRefresh =
          stale ||
          tick !== lastTick ||
          eff.dark !== lastIdleDark ||
          eff.alphaScale !== lastIdleAlphaScale ||
          !isGpuMod ||
          M.abs(now - lastIdleRefreshMs) >= idleUploadGap;
        const curDpr = renderer.mode === 'worker-webgl2'
          ? (renderer.getBufferSize?.().dpr || 1)
          : canvas.width / (columns * cellWidth);

        if (isGpuMod && !needIdleRefresh && !waveActive && !glowing && burst <= 0) {
          renderer.draw(eff, curDpr, false);
          lastDraw = now;
          return;
        }

        if (tick !== lastTick) {
          for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
              glyphs[row * columns + column] = glyphIndex(column, row, tick);
            }
          }
        }
        const needCpuCloud = !isGpuMod || waveActive || glowing || burst > 0;
        const drift = needCpuCloud ? M.floor((seconds * RIPPLE.cloudDrift) / cellWidth) : 0;
        if (needIdleRefresh) {
          if (needCpuCloud) for (const abs of cloudColumns.keys()) if (abs < drift) cloudColumns.delete(abs);
          lastIdleRefreshMs = now;
          lastIdleDark = eff.dark;
          lastIdleAlphaScale = eff.alphaScale;
        }
        const decay = still
          ? 0
          : (rawDt > 0 ? M.exp(-rawDt / RIPPLE.glowDecay) : (waveActive ? 1 : 0.88));
        const idleAlpha = eff.dark ? RIPPLE.idleAlphaDark : RIPPLE.idleAlphaLight;
        const themeScale = (eff.dark ? 1 : RIPPLE.lightAlphaScale) * eff.alphaScale;
        const breathHalf = RIPPLE.breathDepth * 0.5;
        const cap = RIPPLE.waveAlphaCap;
        const slopeScaleSq = RIPPLE.prismSlopeScale * RIPPLE.prismSlopeScale;
        const prismThreshold = M.min(0.95, M.max(0, RIPPLE.prismThreshold * (1 - 0.38 * burst)));
        const prismThSq = prismThreshold * prismThreshold;
        const crestScale = 0.78 + 0.34 * burst;
        const bandScale = RIPPLE.prismBands / TAU;
        const invCap = 1 / cap;
        const inv2CellW = 1 / (2 * cellWidth);
        const inv2CellH = 1 / (2 * cellHeight);
        const invPrismSpan = 1 / M.max(1e-4, 1 - prismThreshold);
        const idleThemeScale = idleAlpha * themeScale;
        const height = waves.height;
        const { data } = renderer;
        if (needCpuCloud) {
          if (!isGpuMod) {
            for (let c = 0; c < columns; c++) colClouds[c] = cloudColumn(c + drift);
            lastDrift = drift;
          } else if (drift !== lastDrift) {
            colClouds.fill(null);
            lastDrift = drift;
          }
        }
        let brightest = 0;
        const qA = (a, t) => (a < t ? 0 : a >= 1 ? 255 : (a * 255 + 0.5) | 0);
        for (let row = 0; row < rows; row++) {
          const rowBase = row * columns;
          const hasAbove = row > 0;
          const hasBelow = row < rows - 1;
          for (let column = 0; column < columns; column++) {
            const cell = rowBase + column;
            const here = height[cell];
            const prevG = glow[cell];
            if (here === 0 && prevG === 0) {
              if (!needIdleRefresh && wasLit[cell] === 0) continue;
              wasLit[cell] = 0;
              let alpha;
              if (isGpuMod) {
                alpha = idleThemeScale * mask[cell];
              } else {
                const breath = 1 - breathHalf * (1 + bs * breathCos[cell] + bc * breathSin[cell]);
                alpha = idleThemeScale * colClouds[column][row] * breath * mask[cell];
              }
              const at = cell << 2;
              data[at] = glyphs[cell];
              data[at + 1] = qA(alpha, isGpuMod ? 0.001 : INVISIBLE_ALPHA);
              data[at + 2] = 0;
              data[at + 3] = 0;
              continue;
            }
            const breath = 1 - breathHalf * (1 + bs * breathCos[cell] + bc * breathSin[cell]);
            const strength = here === 0 ? 0 : fTanh(RIPPLE.waveGain * (here < 0 ? -here : here));
            const decayed = prevG * decay;
            const shown = decayed > strength ? decayed : strength;
            const lit = shown < 0.01 ? 0 : shown;
            glow[cell] = lit;
            wasLit[cell] = lit > 0 ? 1 : 0;
            let alpha = isGpuMod && lit === 0 ? idleAlpha : idleAlpha * (colClouds[column] || (colClouds[column] = cloudColumn(column + drift)))[row] * breath;
            let packed = 0;
            let waveMix = strength;
            if (lit > 0) {
              if (lit > brightest) brightest = lit;
              const rawRatio = (patch[cell] * (lit * RIPPLE.glowAlpha + strength * RIPPLE.waveAlpha)) * invCap;
              alpha += cap * fTanh(rawRatio);
              const sBoost = strength * 1.15;
              const lBoost = lit * 0.42;
              const mixRaw = sBoost > lBoost ? sBoost : lBoost;
              waveMix = mixRaw > 1 ? 1 : mixRaw;
              const left = column > 0 ? height[cell - 1] : here;
              const right = column < columns - 1 ? height[cell + 1] : here;
              const above = hasAbove ? height[cell - columns] : here;
              const below = hasBelow ? height[cell + columns] : here;
              const gx = (right - left) * inv2CellW;
              const gy = (below - above) * inv2CellH;
              const s2 = (gx * gx + gy * gy) * slopeScaleSq;
              let g = strength * crestScale;
              if (s2 > g * g && s2 > prismThSq) g = M.sqrt(s2);
              if (g > prismThreshold) {
                const amt = smooth((g - prismThreshold) * invPrismSpan);
                const level = M.round(amt * PRISM_LEVELS);
                if (level > 0) {
                  let hue = M.atan2(gy, gx + 1e-6) * bandScale + fTanh(here * 2.4) * 0.3;
                  hue -= M.floor(hue);
                  packed = (level << 5) | (M.floor(hue * HUE_LEVELS) & 31);
                }
              }
            }
            alpha *= mask[cell] * themeScale;
            const at = cell << 2;
            data[at] = glyphs[cell];
            data[at + 1] = qA(alpha, isGpuMod && lit === 0 ? 0.001 : INVISIBLE_ALPHA);
            data[at + 2] = lit > 0 ? M.max(1, (waveMix * 255 + 0.5) | 0) : 0;
            data[at + 3] = packed;
          }
        }
        renderer.draw(eff, curDpr, true);
        stepBurst();
        glowing = brightest > 0;
        if (!glowing && !waves.active()) {
          glow.fill(0);
          prismBurst = 0;
        }
        lastTick = tick;
        lastDraw = now;
        stale = false;
      },
      dispose(keep) {
        ctxEv('removeEventListener');
        if (renderer) renderer.dispose(keep);
      },
    };
  }
  const DEFAULT_HORIZON_AURA = Object.freeze({
    reach: 0.47,
    prism: 0,
    surge: 0,
    speed: 1,
  });

  const HORIZON_SPECTRUM_MODES = Object.freeze({
    default: 0,
    follow: 0,
    warm: 1,
    alabaster: 1,
    claude: 1,
    cobalt: 2,
    iris: 3,
    amber: 4,
    mono: 5,
    graphite: 5,
    neon: 6,
  });

  const HORIZON_SEMANTIC_MODES = Object.freeze({
    none: 0,
    'awaiting-decision': 1,
    decision: 1,
    'error-halted': 2,
    error: 2,
    'long-task-complete': 3,
    'complete-jade': 3,
  });

  const resolveCode = (v, tbl, max) => {
    if (typeof v === 'number' && isFin(v)) return clamp(M.round(v), 0, max);
    const key = String(v || '').trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(tbl, key) ? tbl[key] : 0;
  };
  const resolveHorizonSpectrumCode = (m) => resolveCode(m, HORIZON_SPECTRUM_MODES, 6);
  const resolveHorizonSemanticCode = (s) => resolveCode(s, HORIZON_SEMANTIC_MODES, 3);

  function resolveHorizonDpr(devicePixelRatio = 1, baseScale = 0.72, modeOrDoc) {
    const nRaw = Number(devicePixelRatio), raw = isFin(nRaw) && nRaw > 0 ? nRaw : 1;
    const mode = readPerfMode(modeOrDoc), r3 = (x) => +x.toFixed(3);
    if (mode === 'performance') return clamp(r3(raw * 0.55), 0.5, 0.95);
    if (mode === 'quality') return clamp(r3(raw), 0.75, 2.0);
    if (mode === 'balanced') return raw <= 1 ? clamp(r3(raw * 0.7), 0.5, 1) : clamp(r3(raw * 0.63), 0.7, 1.25);
    const nSc = Number(baseScale), sc = isFin(nSc) && nSc > 0 ? nSc : 0.72;
    return raw <= 1 ? clamp(r3(raw * sc), 0.5, 1) : clamp(r3(raw * M.min(0.68, sc * 0.9)), 0.72, 1.35);
  }

  function detectHostSpectrumCode(canvas, dark = true) {
    try {
      const doc = (canvas && canvas.ownerDocument) || (typeof document !== 'undefined' ? document : null);
      const html = doc && doc.documentElement;
      if (!html || typeof html.getAttribute !== 'function') return 0;
      const ga = (k) => html.getAttribute(k), ac = resolveHorizonSpectrumCode(ga('data-codex-prism-accent'));
      if (ac) return ac;
      const pal = String(ga('data-codex-prism-palette') || '').trim().toLowerCase();
      if (pal === 'warm' || pal === 'claude') return 1;
      if (!dark && String(ga('data-codex-prism-light-preset') || '').trim().toLowerCase() === 'alabaster') return 1;
      if (dark && ga('data-codex-prism-dark-aura-style') === 'neon') return 6;
    } catch {}
    return 0;
  }

  const HORIZON_PRISM_STOPS = [[63, 125, 224], [135, 100, 200], [206, 88, 108], [126, 104, 212], [74, 164, 216], [45, 154, 130]];
  const HORIZON_NEON_STOPS = [[38, 191, 235], [59, 122, 245], [138, 94, 235], [201, 87, 184]];
  const HORIZON_WARM_STOPS = [[219, 105, 64], [242, 158, 64], [245, 194, 99], [181, 84, 61]];
  const HORIZON_DAYLIGHT_STOPS = [[37, 99, 235], [124, 58, 237], [234, 67, 53], [217, 119, 6], [2, 132, 199]];
  function linLoop(t, st, o, lin = 1) {
    const n = st.length;
    let f = (t - M.floor(t)) * n;
    const i = M.min(n - 1, M.floor(f)), a = st[i], b = st[(i + 1) % n];
    f = smooth(f - i);
    for (let j = 0; j < 3; j++) o[j] = lin ? M.sqrt(M.max(0, a[j] * a[j] * (1 - f) + b[j] * b[j] * f)) : a[j] + (b[j] - a[j]) * f;
    return o;
  }
  function horizonPrismRgb(t, out, dark = true) {
    return linLoop(t, dark === 2 ? HORIZON_NEON_STOPS : dark === 3 ? HORIZON_WARM_STOPS : dark !== false ? HORIZON_PRISM_STOPS : HORIZON_DAYLIGHT_STOPS, out, dark !== false);
  }
  const GLOW_VERT_SHADER = `#version 300 es
void main() {
vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;
  const HORIZON_FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform highp vec2 uRes;
uniform highp float uTime;
uniform float uDpr,uDark,uIntensity,uPresence;
uniform float uReach;
uniform float uPrism;
uniform float uSurge;
uniform float uSpeed;
uniform float uSpectrum;
uniform float uSemantic;
uniform vec4 uPre0,uPre1,uSpecModes;
uniform vec3 uBaseA,uBaseB,uPrismA,uPrismB,uLightA,uLightB,uSurgeLead,uChimeLead,uHotAnchor,uSemA,uSemB;
out vec4 outColor;
const float PI2 = 6.2831853;
const float INV_FIELD_NORM = 1.1304178;
float hash(highp vec2 p) {
p = fract(p * vec2(123.34, 456.21));
p += dot(p, p + 45.32);
return fract(p.x * p.y);
}
float ign(highp vec2 p) {
return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))));
}
float noise(highp vec2 p) {
highp vec2 i = floor(p);
vec2 f = fract(p);
vec2 u = f * f * (3. - 2. * f);
return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}
float fbm(highp vec2 p) {
float v = 0., a = .5;
for (int i = 0; i < 4; i++) {
v += a * noise(p);
p = p * 2.03 + 17.1;
a *= .5;
}
return v;
}
float fbm3(highp vec2 p) {
float v = 0.0625, a = .5;
for (int i = 0; i < 3; i++) {
v += a * noise(p);
p = p * 2.03 + 17.1;
a *= .5;
}
return v;
}
float ss(float a, float b, float x) { return smoothstep(a, b, x); }
float cl(float x) { return clamp(x, 0., 1.); }
vec3 cl3(vec3 x) { return clamp(x, 0., 1.); }
float lu(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
float halftone(highp vec2 px, highp vec2 res, float y, highp float t, float cell, float msk) {
float ps = 1. / (.55 + y);
highp vec2 g = vec2((px.x - res.x * .5) * ps, res.y * log(.55 + y));
g.y += 10. * sin(g.x * .007 + t * .42) + 3.2 * sin(g.x * .019 - t * .28) - t * 1.5;
float dist = length(fract(g / cell) - .5);
float aa = clamp(fwidth(dist) * 1.15, .035, .14);
float r = .08 + .16 * msk;
return (1. - ss(r - aa, r + aa * .35, dist)) * msk;
}
const vec3 ZENITH_BLUE=vec3(.192,.525,1.),SKY_BLUE=vec3(.361,.776,.988),PRISM_COBALT=vec3(.247,.490,.878),PRISM_IRIS=vec3(.529,.392,.784),DAY_COBALT=vec3(.145,.388,.922),DAY_IRIS=vec3(.486,.227,.929),DAY_CORAL=vec3(.918,.263,.208),DAY_AMBER=vec3(.851,.467,.024),DAY_CERULEAN=vec3(.008,.518,.780),DAY_TERRACOTTA=vec3(.761,.349,.204),ICE_MIST=vec3(.839,.933,1.),WARM_DARK_B=vec3(.851,.467,.341),MONO_DARK_HI=vec3(.847,.878,.929);
highp float sf(highp float t){return smoothstep(0.,1.,fract(t));}
highp vec3 lmix(highp vec3 a,highp vec3 b,highp float f){return sqrt(max(mix(a*a,b*b,clamp(f,0.,1.)),vec3(0.)));}
highp vec3 q4(highp float x,vec3 c0,vec3 c1,vec3 c2,vec3 c3){
highp float t=fract(x)*4.,f=sf(t);
return t<1.?lmix(c0,c1,f):t<2.?lmix(c1,c2,f):t<3.?lmix(c2,c3,f):lmix(c3,c0,f);
}
highp vec3 blueLoop(highp float x){
highp float t=fract(x)*4.,f=sf(t);highp vec3 i=lmix(vec3(.059,.090,.227),ZENITH_BLUE,.84),c=lmix(SKY_BLUE,vec3(.733,.886,1.),.35);
return t<1.?lmix(ZENITH_BLUE,i,f):t<2.?lmix(i,SKY_BLUE,f):t<3.?lmix(SKY_BLUE,c,f):lmix(c,ZENITH_BLUE,f);
}
highp vec3 prismLoop(highp float x){
highp float t=fract(x)*6.,f=sf(t);highp vec3 cr=vec3(.808,.345,.424),ir=vec3(.494,.408,.831),sk=vec3(.29,.643,.847),em=vec3(.176,.604,.51);
return t<1.?lmix(PRISM_COBALT,PRISM_IRIS,f):t<2.?lmix(PRISM_IRIS,cr,f):t<3.?lmix(cr,ir,f):t<4.?lmix(ir,sk,f):t<5.?lmix(sk,em,f):lmix(em,PRISM_COBALT,f);
}
highp vec3 neonLoop(highp float x){return q4(x,vec3(.15,.75,.92),vec3(.23,.48,.96),PRISM_IRIS,vec3(.79,.34,.72));}
highp vec3 warmLoop(highp float x){return q4(x,vec3(.86,.41,.25),vec3(.95,.62,.25),vec3(.96,.76,.39),vec3(.71,.33,.24));}
vec3 daylightInkLoop(float x) {
float t = fract(x) * 5., f = sf(t);
return t < 1. ? mix(DAY_COBALT, DAY_IRIS, f)
: t < 2. ? mix(DAY_IRIS, DAY_CORAL, f)
: t < 3. ? mix(DAY_CORAL, DAY_AMBER, f)
: t < 4. ? mix(DAY_AMBER, DAY_CERULEAN, f)
: mix(DAY_CERULEAN, DAY_COBALT, f);
}
highp vec3 evalBaseDark(highp float ph) {
return uSpecModes.x > .5 ? lmix(uBaseA, uBaseB, .5 + .5 * sin(ph * PI2)) : blueLoop(ph);
}
highp vec3 evalPrismDark(highp float ph) {
float m = uSpecModes.y;
return m < .5 ? prismLoop(ph)
: m < 1.5 ? lmix(uPrismA, uPrismB, .5 + .5 * sin(ph * PI2 + 1.1))
: m < 2.5 ? neonLoop(ph)
: warmLoop(ph);
}
vec3 evalInkLight(float ph, float wP) {
float m = uSpecModes.z;
if (m < .5) return daylightInkLoop(ph);
float w = .5 + .5 * sin(ph * PI2);
float sw = .5 + .5 * sin(wP);
return m < 1.5 ? mix(uLightA, uLightB, w)
: m < 2.5 ? mix(DAY_TERRACOTTA, mix(DAY_AMBER, vec3(.635, .247, .141), sw), .45 + .45 * w)
: m < 3.5 ? mix(uLightA, uLightB, sw)
: mix(uLightA, uLightB, .5 * (w + sw));
}
vec3 sm(vec3 a, float p) {
return uPre1.y > .001 ? mix(a, mix(uSemA, uSemB, .5 + .5 * sin(p * PI2)), uPre1.y) : a;
}
void main() {
highp vec2 uv = gl_FragCoord.xy / max(uRes, vec2(1.));
float reach = max(uReach, .01), stretch = uPre1.w, sU = max(uSurge, 0.);
bool dk=uDark>.5,cv=dk&&uPre1.x>4.,isP=uSpecModes.w>.5;
highp float y=uv.y/reach,yCut=y-.25*stretch;
if (yCut > (cv ? 1.78 : 1.6) + .22 * sU) { outColor = vec4(0.); return; }
highp float t = uTime;
float fc = cv ? ss(.06, .52, uPresence) : 1.;
highp float topFeather = 1. - ss((cv ? 1.08 : 1.15) + .14 * sU, (cv ? 1.72 : 1.58) + .22 * sU, yCut);
if (cv) topFeather *= 1. - ss(.68, .99, uv.y);
highp float wA = sin(uv.x * 5.2 - t * .68), wB = sin(uv.x * 8.6 + t * .46 + 1.4);
highp float cu = .5 + .32 * wA + .18 * wB;
highp float xD=(abs(uv.x-.5)-.33)/.14;
highp float xE = cv
? mix(.56, 1., ss(0., .16, uv.x) * (1. - ss(.84, 1., uv.x))) * (1. + .16 * exp(-xD*xD))
: mix(.35, 1., ss(0., .3, uv.x) * (1. - ss(.7, 1., uv.x)));
highp float jW = (wA * .65 + wB * .35) * .24;
highp float hMin = max(y + stretch * (.36 * (-.2975 + jW) - .048125), 0.);
highp float glowUpper = (cv
? (.76 * exp(-hMin * hMin * 2.75) + .24 * exp(-hMin * 2.15)) * (.78 + .4 * cu) + exp(-uv.y * 4.5) * .18 * (1. - ss(.6, 1.3, y))
: exp(-hMin * hMin * 4.) * (.76 + .42 * cu)) * xE;
if (glowUpper * topFeather < 0.0008 && abs(uSurge) < 1e-4) { outColor = vec4(0.); return; }
highp vec2 px = gl_FragCoord.xy / max(uDpr, .5), res = uRes / max(uDpr, .5), p = (px - res * .5) / max(res.y, 1.);
highp vec2 q = p + .09 * vec2(fbm3(p * 2.0 + vec2(t * .16, 0.)), fbm3(p * 2.0 + vec2(3.1, -t * .13))) - .045;
highp float jut = (fbm3(vec2(px.x / 220. + t * .18, t * .11)) - .5) * .68 + jW;
highp float h = max(y + stretch * (.36 * jut + .11 * (fbm3(vec2(px.x / 90. - t * .21, t * .14 + 3.)) - .5)), 0.);
highp float glow=cv?((.76*exp(-h*h*mix(2.75,3.45,fc))+.24*exp(-h*mix(2.25,2.15,fc)))*(.78+.4*cu)+exp(-uv.y*4.5)*.18*(.15+.85*fc)*(1.-ss(.6,1.3,y))*ss(.02,.25,uPre1.z+uPresence*.35))*xE:exp(-h*h*4.)*(.76+.42*cu)*xE;
if (glow * topFeather < 0.0008 && abs(uSurge) < 1e-4) { outColor = vec4(0.); return; }
highp float xQ=uv.x+.055*sin(uv.x*PI2),basePhase=cv ? xQ * .85 + t * .11 + .18 * fbm3(q * 1.45) : px.x / max(res.x, 1.) * .9 + t * .15 + .22 * fbm3(q * 1.5);
float sW = uPre1.y, eP = uPre1.z, pP = 0., dPM = 0., dB = 0., sA = 0., sDy = 0., cW = 0., cPh = 0.;
highp vec3 base=sm(evalBaseDark(basePhase),basePhase);
highp float n = fbm(q * 3. + t * .16), fd = (1. - exp(-1.8 * glow * (.75 + .45 * n))) * INV_FIELD_NORM;
if (!dk || eP > 1e-4 || abs(uSurge) > 1e-4) {
pP = cv
? xQ * (isP ? .78 : 1.05) - t * .11 + (isP ? .06 : 0.) + .31 * fbm3(q * 1.75 + vec2(t * .06, -t * .1)) + .24 * y + .1 * jut
: uv.x * 1.18 - t * .18 + .28 * fbm3(q * 2.1 + vec2(0., t * .12)) + .14 * y;
}
vec3 dPT = vec3(0.);
if (eP > 1e-4 || abs(uSurge) > 1e-4) {
vec3 pC = sm(evalPrismDark(pP), pP);
if (eP > 1e-4) {
float ca = .62 + .38 * ss(-.24, .26, jut);
if (cv) {
highp vec3 pL = pC * pC, cL = base * base;
float pm = ss(0., 1., eP), bL = lu(cL);
float pu = .82 + .14 * ss(.25, .92, uPresence * .55 + eP * .45);
float wM = cl((pL.r - max(pL.b, isP ? pL.g * .82 : 0.)) * 1.65);
cL = mix(mix(cL, bL * vec3(1.14, .94, .66), wM * ss(.04, .52, pm)), mix(vec3(lu(pL)), pL, pu), pm);
base = sqrt(max(cL, vec3(0.)));
} else if (dk) {
float wing = ss(.04, .34, fd) * (1. - .18 * ss(.76, .99, fd));
base = mix(base, pC, cl(eP * 1.45)) * (.86 + .28 * wing * ca);
}
dPT = pC;
dPM = clamp(eP * 1.25 * (.45 + .55 * ca), 0., .78);
}
if (uSurge > 1e-4) {
float sp = cl(uSurge), xR = (uv.x - .5) * 2., dy = y - (uPre0.y - .15 * xR * xR + .06 * jut);
float arc = (dy >= 0. ? exp(-dy * dy * 24.) : exp(-dy * dy * 5.2)) * uPre0.x * ss(0., .22, uv.x) * (1. - ss(.78, 1., uv.x));
sA = arc; sDy = dy - sp * .35;
vec3 sC = mix(sm(uSurgeLead, pP + .2), sm(evalPrismDark(pP + sDy * 1.3), pP + sDy * 1.3), .62);
fd = cl(fd + arc * (cv ? .4 : .52));
if (dk) base = cv ? lmix(base, min(sC * 1.12, 1.), clamp(arc * .68, 0., .78)) : mix(base, sC, clamp(arc * .78, 0., .85));
dB += arc * .58;
dPT = mix(dPT, sC, cl(arc * .85));
dPM = max(dPM, clamp(arc * .82, 0., .85));
} else if (uSurge < -1e-4) {
float cp = cl(-uSurge), rx = abs(uv.x - .5), dr = (rx - uPre0.y) / .135, ds = y - uPre0.z;
float ch = (exp(-dr * dr) + .32 * (1. - cp) * exp(-rx * rx * 18.)) * exp(-ds * ds * 13.5) * (1. - ss(1.05, 1.35, y)) * uPre0.x;
cW = ch; cPh = uv.x * 1.5 + rx * 2. - cp * .35;
vec3 cL = sm(uChimeLead, cPh), cC = mix(mix(cL, evalPrismDark(cPh), .22), cL, sW);
fd = cl(fd + ch * .46);
if (dk) base = cv ? lmix(base, min(cC * 1.08, 1.), clamp(ch * .78, 0., .86)) : mix(base, cC, clamp(ch * .82, 0., .88));
dB += ch * .42;
dPT = mix(dPT, cC, cl(ch * .8));
dPM = max(dPM, clamp(ch * .75, 0., .82));
}
}
float hot = .75 * ss(.65, 1., fd);
fd *= topFeather; dB *= topFeather;
float dotMsk = cl((cv
? ss(.18, .44, fd) * (1. - ss(.74, .99, fd)) * (.88 * (.45 + .55 * fc)) * (.34 + .66 * ss(-.1, .24, -jut))
: ss(.3, .55, fd) * (1. - ss(.7, .98, fd)) * .8 * ss(.12, .32, -jut)) + dB);
float dA = dotMsk > 0.001 ? halftone(px,res,uv.y,t,cv?10.5:7.,dotMsk) : 0.;
float gr = hash(px + fract(t * 7.) * 91.) - .5, a, da;
vec3 c, dc;
if (cv) {
highp vec3 fl = base * base * (1.18 + .24 * ss(-.22, .26, jut) * ss(.06, .38, fd) * (1. - .14 * ss(.76, .99, fd)) * (.45 + .55 * fc))
* (1. + .24 * hot * (.5 + .5 * fc)) * mix(.94, 1.18, cl(uIntensity));
fl /= (1. + .26 * fl);
c = cl3(sqrt(max(fl, vec3(0.))) + gr * .015);
dc = cl3(sqrt(max(fl * 1.72 + vec3(.048), vec3(0.))));
if (dPM > 1e-4) dc = mix(dc, cl3(dPT * 1.24 + .1), dPM * .74);
a = clamp(fd * .7 * mix(.78, 1.18, cl(uIntensity)) * uPresence, 0., .86);
da = clamp(dA * sqrt(a) * .74, 0., .7);
} else if (dk) {
vec3 fill = base * (1. + .28 * hot) * mix(.92, 1.24, uIntensity);
c = fill + gr * .024;
dc = min(fill * 1.6, 1.);
if (dPM > 1e-4) dc = mix(dc, cl3(dPT * 1.22 + .08), dPM);
a = clamp(fd * .56 * mix(.68, 1.24, cl(uIntensity)) * uPresence, 0., 1.);
da = clamp(dA * sqrt(a) * .78, 0., 1.);
} else {
float wP = uv.x * 3.1 + t * .48 + 1.3 * n;
float dW = clamp((.48 + .46 * eP) * (.58 + .42 * (.48 + .52 * ss(-.24, .26, jut))), 0., .94), ePr = uPre0.w;
vec3 pI = sm(evalInkLight(pP, wP), pP);
vec3 wB = sm(isP ? mix(DAY_COBALT, DAY_CERULEAN, .5 + .5 * sin(wP)) : evalInkLight(basePhase, wP), basePhase);
vec3 iR = mix(wB, pI, dW);
if (sA > 1e-4) iR = mix(iR, sm(mix(wB, evalInkLight(pP + sDy * 1.3, wP), .68), pP + sDy * 1.3), clamp(sA * .85, 0., .9));
else if (cW > 1e-4) iR = mix(iR, sm(mix(wB, evalInkLight(cPh, wP), .45), cPh), clamp(cW * .86, 0., .9));
c = cl3(mix(iR, mix(uHotAnchor, wB * .88, sW), hot * .24) + gr * .022);
dc = cl3(mix(wB * .86, pI * .92, clamp(.26 + dPM * .68, 0., .9)));
a = clamp(fd * .66 * mix(1.02, 1.62, cl(uIntensity)) * ePr, 0., .84);
da = clamp(dA * (.52 + .44 * sqrt(a)) * ePr, 0., .88);
}
highp float outAlpha=clamp(a+da*(1.-a),0.,1.);
highp vec3 premulRgb=clamp(c,0.,1.)*a*(1.-da)+clamp(dc,0.,1.)*da;
if(outAlpha>.0006){
highp vec2 dp = gl_FragCoord.xy + fract(t * 1.7) * vec2(37., 19.);
highp vec3 d3=vec3(ign(dp)-ign(dp.yx+vec2(11.3,27.1)),ign(dp+vec2(17.1,31.7))-ign(dp.yx+vec2(43.9,7.3)),ign(dp+vec2(53.3,13.9))-ign(dp.yx+vec2(29.7,61.1)));
highp float dF=smoothstep(.0006,.008,outAlpha);
outAlpha = clamp(outAlpha + d3.x * (.85 / 255.) * dF, 0., 1.);
premulRgb=clamp(premulRgb+d3*(1.15/255.)*dF,vec3(0.),vec3(outAlpha));
}
outColor = clamp(vec4(premulRgb, outAlpha), 0., 1.);
}`;
  const GLOW_FRAG_SHADER = HORIZON_FRAGMENT_SHADER;
  let U;
  const _Z3 = [0, 0, 0], _L0 = [.145, .388, .922], _L1 = [.008, .518, .78], _L4 = [.851, .467, .024], _L5 = [.706, .325, .035];
  const _H_BASE_D = [
    [0, _Z3, _Z3],
    [1, [.54, .27, .19], [.74, .44, .26]],
    [0, _Z3, _Z3],
    [1, [.44, .36, .82], [.608, .447, .796]],
    [1, [.82, .545, .2], [.949, .722, .294]],
    [1, [.62, .659, .725], [.847, .878, .929]],
    [0, _Z3, _Z3],
  ];
  const _H_PRISM_D = [
    [0, _Z3, _Z3],
    [3, [.86, .41, .25], [.95, .62, .25]],
    [1, [.259, .522, .957], [.361, .776, .988]],
    [1, [.608, .447, .796], [.71, .56, .96]],
    [1, [.949, .722, .294], [.933, .682, .365]],
    [1, [.62, .659, .725], [.847, .878, .929]],
    [2, _Z3, _Z3],
  ];
  const _H_LIGHT = [
    [0, _L0, _L1],
    [2, [.761, .349, .204], [.635, .247, .141]],
    [3, _L0, _L1],
    [1, [.486, .227, .929], [.31, .275, .898]],
    [1, _L4, _L5],
    [4, [.267, .318, .4], [.416, .475, .569]],
    [1, [.149, .478, .961], [.710, .243, .725]],
  ];
  const _H_SEM_D = {
    1: [[.949, .722, .294], [.95985, .76155, .3591]],
    2: [[.851, .345, .365], [.7866, .301, .325]],
    3: [[.314, .745, .576], [.33186, .75678, .73256]],
  };
  const _H_SEM_L = {
    1: [_L4, [.793, .4102, .0284]],
    2: [[.863, .149, .149], [.77795, .13535, .13885]],
    3: [[.02, .588, .412], [.01496, .5586, .56656]],
  };
  const _HSL = { 0: [.361, .776, .988], 1: [.933, .682, .365], 5: [.847, .878, .929] };
  const _HCL = { 0: [.839, .933, 1], 1: _HSL[1], 5: _HSL[5] };
  const _HHA = { 0: [.19956, .36224, .92312], 1: [.635, .247, .141], 5: [.267, .318, .4] };
  const _HG3 = 'baseA,baseB,prismA,prismB,lightA,lightB,surgeLead,chimeLead,hotAnchor,semA,semB'.split(',');
  const _uCap = (k) => 'u' + k[0].toUpperCase() + k.slice(1);
  let _wp = null, _convMode = false;
  const _n3 = (v) => {
    const a = isA(v) ? v : typeof v === 'string' && (v = v.trim()) ? (parseCssColorToRgb(v) || v.split(',').map(Number)) : 0;
    if (!a || a.length < 3 || !a.every(isFin)) return 0;
    const k = a[0] > 1 || a[1] > 1 || a[2] > 1 ? 1 / 255 : 1;
    return [_c01(a[0] * k), _c01(a[1] * k), _c01(a[2] * k)];
  };
  const _wpN = (r) => {
    if (!r) return null;
    if (r.mono) return { m: 1 };
    const c = (isA(r) ? r : r.colors || []).map(_n3).filter(Boolean);
    while (c.length && c.length < 4) c.push(c[c.length - 1]);
    return c.length ? { c } : null;
  };
  function computeHorizonUniforms(dark, presence, prism, surge, speed, spectrumCode, semanticCode, cp0, convMode) {
    if (typeof cp0 === 'boolean' && convMode === U) { convMode = cp0; cp0 = null; }
    const wp = _wpN(cp0) || _wp, isConv = convMode !== U ? !!convMode : _convMode;
    const sp = surge > 1e-4 ? _c01(surge) : 0, cp = surge < -1e-4 ? _c01(-surge) : 0;
    const p1m = sp > 0 ? M.pow(1 - sp, 1.45) : cp > 0 ? M.pow(1 - cp, 1.35) : 1;
    const sc = wp?.m ? 5 : clamp(M.round(Number(spectrumCode) || 0), 0, 6), semId = M.floor((Number(semanticCode) || 0) + .001);
    const bd = _H_BASE_D[sc] || _H_BASE_D[0], pd = _H_PRISM_D[sc] || _H_PRISM_D[0], ld = _H_LIGHT[sc] || _H_LIGHT[0];
    const semPair = (dark ? _H_SEM_D : _H_SEM_L)[semId < 1.5 ? 1 : semId < 2.5 ? 2 : 3];
    const hu = {
      pre0: [sp > 0 ? M.sin(sp * M.PI) * (1 - .32 * sp) : cp > 0 ? M.sin(cp * M.PI) * (1 - .28 * cp) : 0, sp > 0 ? 1.15 * (1 - p1m) : cp > 0 ? .04 + .43 * (1 - p1m) : 0, cp > 0 ? .7 * p1m + .04 : 0, M.pow(_c01(presence), .68)],
      pre1: [semId + (isConv ? 8 : 0), semId > .5 ? _c01(1 - (semanticCode - semId) / .98) : 0, sc === 5 ? prism * .28 : prism, .6 * (1 + .08 * (speed - 1))],
      modes: [bd[0], pd[0], ld[0], sc === 0 ? 1 : 0],
      baseA: bd[1], baseB: bd[2], prismA: pd[1], prismB: pd[2], lightA: ld[1], lightB: ld[2],
      surgeLead: _HSL[sc] || _HSL[0], chimeLead: _HCL[sc] || _HCL[0], hotAnchor: _HHA[sc] || _HHA[0],
      semA: semPair[0], semB: semPair[1],
    };
    if (wp?.c) {
      const cs = wp.c, a = cs[0], b = cs[1], c = cs[2], d = cs[3], mul = (v, k) => v.map((x) => M.min(1, x * k)), mw = (v, w) => v.map((x) => x + (1 - x) * w);
      const lk = a[0] * .2126 + a[1] * .7152 + a[2] * .0722 > .76 ? .76 : 1;
      hu.pre1[2] = M.max(prism, .36);
      hu.modes = [1, 1, 4, 0]; hu.baseA = mul(a, .86); hu.baseB = mul(b, .92); hu.prismA = c; hu.prismB = d;
      hu.lightA = mul(a, lk); hu.lightB = mul(b, lk); hu.surgeLead = mw(a, .35); hu.chimeLead = mw(d, .45); hu.hotAnchor = mul(c, .72);
    }
    return hu;
  }
  function createBrandHorizonGLRenderer(canvas) {
    const gl = canvas?.getContext?.('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false }) || null;
    if (!gl || gl.isContextLost?.()) return null;
    let prog = null, u = {};
    const free = () => { if (prog) gl.deleteProgram(prog); prog = null; };
    function build() {
      free();
      const built = linkGlProgram(gl, GLOW_VERT_SHADER, HORIZON_FRAGMENT_SHADER, 'uRes,uDpr,uTime,uDark,uReach,uIntensity,uPresence,uPrism,uSurge,uSpeed,uSpectrum,uSemantic,uPre0,uPre1,uSpecModes'.split(',').concat(_HG3.map(_uCap)));
      prog = built.prog; u = built.u;
    }
    try { build(); } catch { try { free(); } catch {} return null; }
    const u1 = (loc, v) => { if (loc) gl.uniform1f(loc, v); };
    const u3 = (loc, v) => { if (loc && typeof gl.uniform3f === 'function') gl.uniform3f(loc, v[0], v[1], v[2]); };
    const u4 = (loc, v) => { if (loc && typeof gl.uniform4f === 'function') gl.uniform4f(loc, v[0], v[1], v[2], v[3]); };
    return {
      mode: 'webgl2', build, isContextLost: () => !!(gl.isContextLost?.()),
      clear() { if (!prog || gl.isContextLost?.()) return; gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); },
      draw(w, h, dpr, timeSec, dark, intensity, presence, reach = DEFAULT_HORIZON_AURA.reach, prism = 0, surge = 0, speed = 1, spectrumCode = 0, semanticCode = 0) {
        if (!prog || gl.isContextLost?.()) return;
        const hu = computeHorizonUniforms(dark, presence, prism, surge, speed, spectrumCode, semanticCode);
        gl.viewport(0, 0, w, h); gl.useProgram(prog);
        gl.uniform2f(u.uRes, w, h); u1(u.uDpr, dpr); u1(u.uTime, timeSec);
        u1(u.uDark, dark ? 1 : 0); u1(u.uReach, reach); u1(u.uIntensity, intensity);
        u1(u.uPresence, presence); u1(u.uPrism, prism); u1(u.uSurge, surge);
        u1(u.uSpeed, speed); u1(u.uSpectrum, spectrumCode); u1(u.uSemantic, semanticCode);
        u4(u.uPre0, hu.pre0); u4(u.uPre1, hu.pre1); u4(u.uSpecModes, hu.modes);
        for (const k of _HG3) u3(u[_uCap(k)], hu[k]);
        glClearDraw(gl);
      },
      dispose(keep) { glDispose(gl, free, keep); },
    };
  }
  const _T2D_LA = [217, 119, 6, -37, -36, 3];
  const _T2D_SEM = { 1: [[242, 184, 75, 8, 28, 47], _T2D_LA], 2: [[217, 88, 93, -41, -28, -25], [220, 38, 38, -62, -10, -8]], 3: [[80, 190, 147, 12, 8, 105], [5, 150, 105, -3, -18, 94]] };
  const _T2D_SPC = { 5: [[158, 168, 185, 58, 56, 52], [68, 81, 102, 38, 40, 43]], 4: [[209, 139, 51, 33, 45, 24], _T2D_LA], 3: [[112, 92, 209, 69, 51, 36], [124, 58, 237, -45, 12, -8]], 2: [[49, 134, 255, 43, 64, -3], [37, 99, 235, -35, 33, -36]] };
  function sampleHorizonTone2D(spectrumCode, semanticCode, dark, phase, out) {
    const w = 0.5 + 0.5 * M.sin(phase * TAU);
    const ev = (t) => { out[0] = t[0] + t[3] * w; out[1] = t[1] + t[4] * w; out[2] = t[2] + t[5] * w; return out; };
    const sk = semanticCode === 1 ? 1 : semanticCode === 2 ? 2 : semanticCode >= 3 ? 3 : 0;
    if (sk) return ev(_T2D_SEM[sk][dark ? 0 : 1]);
    if (_wp?.c) {
      const f = (phase - M.floor(phase)) * 4, i = f | 0, u = f - i, a = _wp.c[i], b = _wp.c[(i + 1) & 3];
      const k = !dark && a[0] * .2126 + a[1] * .7152 + a[2] * .0722 > .76 ? 194 : 255;
      for (let j = 0; j < 3; j++) out[j] = (a[j] + (b[j] - a[j]) * u) * k;
      return out;
    }
    if (spectrumCode === 6) return horizonPrismRgb(phase, out, 2);
    if (spectrumCode === 1) return dark ? horizonPrismRgb(phase, out, 3) : ev([194, 89, 52, -28, 16, -22]);
    const st = _T2D_SPC[spectrumCode];
    return st ? ev(st[dark ? 0 : 1]) : horizonPrismRgb(phase, out, dark);
  }
  const _2D_SD = [92, 198, 252], _2D_SL = [37, 99, 235], _2D_CD = [214, 238, 255], _2D_CL = [2, 132, 199], _2D_LB = [46, 92, 235], _2D_DB = [32, 85, 202];
  function createBrandHorizon2DRenderer(canvas) {
    const ctx = canvas?.getContext?.('2d') || null;
    if (!ctx) return null;
    let image = null, pixels = null;
    const prismRgb = [0, 0, 0], surgeRgb = [0, 0, 0], bC = [0, 0, 0], dC = [0, 0, 0];
    const ensureImage = (w, h) => { if (!image || image.width !== w || image.height !== h) { image = ctx.createImageData(w, h); pixels = new Uint32Array(image.data.buffer); } };
    const mx3 = (a, b, t) => { for (let j = 0; j < 3; j++) a[j] += (b[j] - a[j]) * t; };
    return {
      mode: '2d', build() {},
      clear() {
        if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
        else if (canvas.width > 0 && canvas.height > 0) { ensureImage(canvas.width, canvas.height); pixels.fill(0); ctx.putImageData(image, 0, 0); }
      },
      draw(w, h, dpr, tS, dk, it, pr, rch = DEFAULT_HORIZON_AURA.reach, pm = 0, sg = 0, spd = 1, sC = 0, seC = 0) {
        if (!w || !h) return;
        ensureImage(w, h); pixels.fill(0);
        const { max, min, sin, exp, pow, round, abs, floor, sqrt, log } = M;
        const c255 = (v) => round(min(255, max(0, v))) & 255, sT = (d, p, o) => sampleHorizonTone2D(sC, seC, d, p, o);
        const rE = max(.01, rch), stS = 1 + .08 * (spd - 1), sUp = max(0, sg);
        const eP = sC === 5 ? pm * .28 : pm, hP = eP > 1e-4, hS = abs(sg) > 1e-4, cM = sC > 0 || seC > 0 || !!_wp;
        const dS = max(.5, dpr), cW = w / dS, cH = h / dS, st = max(1, round(dpr));
        const ePL = dk ? pr : pow(_c01(pr), .68), wGL = dk ? 1 : (1.02 + .6 * _c01(it)), dBM = dk ? (.68 + .56 * _c01(it)) : 1;
        const cv = dk && _convMode, foc = cv ? smooth((pr - .06) / .46) : 1, isP = sC === 0 && !_wp, wT = [1.14, .94, .66];
        const sp0 = sg > 1e-4 ? min(1, sg) : 0, cp0 = sg < -1e-4 ? min(1, -sg) : 0;
        const sE = sp0 ? sin(sp0 * M.PI) * (1 - .32 * sp0) : 0, fY0 = sp0 ? 1.15 * (1 - pow(1 - sp0, 1.45)) : 0;
        const cE = cp0 ? sin(cp0 * M.PI) * (1 - .28 * cp0) : 0, p1c = cp0 ? pow(1 - cp0, 1.35) : 1, rR0 = .04 + .43 * (1 - p1c), sY0 = .7 * p1c + .04;
        for (let py = 0; py < h; py += st) {
          const uY = 1 - py / h, yN = uY / rE;
          if (yN > 1.48 + .25 * sUp) continue;
          const ps = 1 / (.55 + uY), gB = cH * log(.55 + uY);
          for (let px = 0; px < w; px += st) {
            const uX = px / w, cX0 = px / dS, wA = sin(uX * 5.2 - tS * .68), wB = sin(uX * 8.6 + tS * .46 + 1.4);
            const ct = .5 + .32 * wA + .18 * wB, jt = (valueNoise(cX0 / 220 + tS * .18, tS * .11) - .5) * .68 + (wA * .65 + wB * .35) * .24;
            const hJ = max(0, yN + .25 * stS * jt), eX = smooth(uX / (cv ? .16 : .3)) * (1 - smooth((uX - (cv ? .84 : .7)) / (cv ? .16 : .3)));
            const xD = (abs(uX - .5) - .33) / .14, eFd = cv ? (.56 + .44 * eX) * (1 + .16 * exp(-xD * xD)) : .35 + .65 * eX;
            const gV = cv ? (.76 * exp(-hJ * hJ * (2.75 + .7 * foc)) + .24 * exp(-hJ * 2.2)) * (.78 + .4 * ct) * eFd : exp(-hJ * hJ * 4) * (.76 + .42 * ct) * eFd;
            let fd = dk ? min(1, gV * 1.12 * dBM * pr) : min(1, gV * 1.12);
            if (!hS && (dk ? fd < .008 : fd * ePL < .008)) continue;
            const mS = .5 + .5 * sin(uX * 3.2 + tS * .48), xEq = uX + .055 * sin(uX * TAU);
            const pP = cv ? xEq * (isP ? .78 : 1.05) - tS * .11 + (isP ? .06 : 0) + .31 * valueNoise(uX * 2.5 + 1.7 + tS * .06, yN * 1.4 - tS * .1) + .24 * yN + .1 * jt : uX * 1.18 - tS * .18 + .28 * valueNoise(uX * 3.1 + 1.7, yN * 1.6 - tS * .12) + .14 * yN;
            if (dk) {
              if (cM) sT(true, (cv ? xEq * .85 : uX * .8) + tS * .12, bC);
              else { bC[0] = 49 + 43 * mS; bC[1] = 134 + 64 * mS; bC[2] = 255 - 3 * mS; }
            } else {
              if (cM) { sT(false, pP, prismRgb); sT(false, uX * .5 + tS * .08, bC); }
              else { horizonPrismRgb(pP, prismRgb, false); bC[0] = 37 - 35 * mS; bC[1] = 99 + 33 * mS; bC[2] = 235 - 36 * mS; }
              const cL = .48 + .52 * smooth((jt + .24) / .5), e2 = cM ? eP : pm, dW = min(.94, (.48 + .46 * e2) * (.58 + .42 * cL)), dm = min(.9, .26 + e2 * .64);
              for (let j = 0; j < 3; j++) { dC[j] = (cM ? bC[j] * .86 : _2D_DB[j]) * (1 - dm) + prismRgb[j] * .92 * dm; bC[j] += (prismRgb[j] - bC[j]) * dW; }
            }
            let dBt = 0;
            if (hP || hS) {
              if (dk && hP) {
                sT(true, cv ? pP : pP + .18, prismRgb);
                if (cv) {
                  const bL = bC[0] * .2126 + bC[1] * .7152 + bC[2] * .0722, pM = smooth(eP);
                  const wC = _c01((prismRgb[0] - max(prismRgb[2], isP ? prismRgb[1] * .82 : 0)) / 155) * smooth((pM - .04) / .48);
                  for (let j = 0; j < 3; j++) bC[j] = (bC[j] + (bL * wT[j] - bC[j]) * wC) * (1 - pM) + prismRgb[j] * pM;
                } else mx3(bC, prismRgb, min(.92, (.35 + .65 * eP) * smooth((fd - .04) / .32) * (1 - .18 * smooth((fd - .72) / .27)) * (.62 + .38 * smooth((jt + .24) / .5))));
              }
              if (sp0) {
                const xR = (uX - .5) * 2, xS = smooth(uX / .22) * (1 - smooth((uX - .78) / .22)), dy = yN - (fY0 - .15 * xR * xR + .06 * jt);
                const ar = (dy >= 0 ? exp(-dy * dy * 24) : exp(-dy * dy * 5.2)) * sE * xS;
                fd = min(1, fd + ar * .52 * (dk ? pr : 1));
                sT(dk, pP + dy * 1.3 - sp0 * .35, surgeRgb);
                const wA0 = min(.88, ar * .82), sb = dk ? _2D_SD : _2D_SL;
                for (let j = 0; j < 3; j++) bC[j] += ((cM ? surgeRgb[j] : sb[j]) * .34 + surgeRgb[j] * .66 - bC[j]) * wA0;
                dBt += ar * .58 * (dk ? pr : 1);
              } else if (cp0) {
                const rx = abs(uX - .5), dr = (rx - rR0) / .135, dsy = yN - sY0;
                const ch = (exp(-dr * dr) + .32 * (1 - cp0) * expClamp(rx * rx * 18)) * exp(-dsy * dsy * 13.5) * (1 - smooth((yN - 1.05) / .3)) * cE;
                fd = min(1, fd + ch * .46 * (dk ? pr : 1));
                sT(dk, uX * 1.5 + rx * 2 - cp0 * .35, surgeRgb);
                const wC0 = min(.88, ch * .84), cb = dk ? _2D_CD : _2D_CL, cw = dk ? .78 : .55;
                for (let j = 0; j < 3; j++) bC[j] += ((cM ? surgeRgb[j] : cb[j] * cw + surgeRgb[j] * (1 - cw)) - bC[j]) * wC0;
                dBt += ch * .42 * (dk ? pr : 1);
              }
            }
            if (dk ? fd < .008 : fd * ePL < .008) continue;
            const gx = (cX0 - cW * .5) * ps, gy = gB + 10 * sin(gx * .007 + tS * .42) - tS * 1.4;
            const cX = gx / 7 - floor(gx / 7) - .5, cY = gy / 7 - floor(gy / 7) - .5, dt0 = sqrt(cX * cX + cY * cY);
            const bd = min(1, smooth((fd - .25) / .25) * (1 - smooth((fd - .72) / .26)) + dBt);
            let fA, dA, R, G, B;
            if (dk) {
              dA = dt0 < .26 ? (1 - smooth((dt0 - .12) / .14)) * bd * .65 : 0; fA = fd * .48;
              const dL = sC === 5 ? 36 : 56;
              R = c255(bC[0] + dA * (sC === 5 ? 36 : 72)); G = c255(bC[1] + dA * dL); B = c255(bC[2] + dA * (sC === 5 ? 38 : 24));
            } else {
              fA = min(.84, fd * .66 * wGL * ePL);
              dA = dt0 < .24 ? min(.88, (1 - smooth((dt0 - .14) / .1)) * bd * (.52 + .44 * sqrt(fA)) * ePL) : 0;
              const hL = .24 * smooth((fd - .65) / .35), cA = fA + dA * (1 - fA);
              if (cA <= .002) continue;
              const wF = (fA * (1 - dA)) / cA, wD = dA / cA, c3 = (j) => c255((bC[j] * (1 - hL) + (cM ? bC[j] * .85 : _2D_LB[j]) * hL) * wF + dC[j] * wD);
              R = c3(0); G = c3(1); B = c3(2);
            }
            const A = round(_c01(fA + dA * (1 - fA)) * 255) & 255;
            if (A === 0) continue;
            const pk = LITTLE_ENDIAN ? ((A << 24) | (B << 16) | (G << 8) | R) >>> 0 : ((R << 24) | (G << 16) | (B << 8) | A) >>> 0;
            for (let sy = 0; sy < st && py + sy < h; sy++) for (let sx = 0, ro = (py + sy) * w + px; sx < st && px + sx < w; sx++) pixels[ro + sx] = pk;
          }
        }
        ctx.putImageData(image, 0, 0);
      },
      dispose() {},
    };
  }
  const expClamp = (v) => (v > 40 ? 0 : M.exp(-v));
  function parseAmbientScale(raw) {
    if (raw == null || raw === '') return 1;
    const n = Number(raw);
    return !isFin(n) ? 1 : _c01(n > 1 ? n / 100 : n);
  }

  function mountBrandHorizonGlow(canvas, opts = {}) {
    if (!canvas) {
      const N = () => {}, F0 = () => false, dA = () => ({ ...DEFAULT_HORIZON_AURA });
      return {
        mode: 'none', resize: N, invalidate: N, clear: N, draw: N, dispose: N,
        setAuraParams: dA, getAuraParams: dA,
        getExtendedState: () => ({ ...DEFAULT_HORIZON_AURA, spectrum: 'default', semantic: 'none', ambientIntensity: 1, sleeping: true }),
        drawStaticSnapshot: F0, isSleeping: () => true, isContextLost: F0,
      };
    }
    const extRen = opts.externalRenderer || null, cf = clampFinite, mx = M.max, mn = M.min;
    const ren = pickRen(canvas, opts, () => createBrandHorizonGLRenderer(canvas), () => createBrandHorizon2DRenderer(canvas));
    const MAX_GLOW_BACKING_PIXELS = 460800;
    const isConvGlow = opts.conv !== U ? !!opts.conv : /\bcp-conv-glow\b/.test(String(canvas.className || ''));
    let cssW = mx(0, Number(opts.width ?? canvas.clientWidth ?? 0)), cssH = mx(0, Number(opts.height ?? canvas.clientHeight ?? 0));
    const maxDpr = extRen ? 2 : 1.75;
    const capGlowDpr = (nw, nh, rawD) => {
      let nd = mx(0.5, mn(maxDpr, Number(rawD || 1)));
      if (!extRen && isConvGlow && ren?.mode === 'webgl2' && nw > 0 && nh > 0) {
        const area = nw * nd * nh * nd;
        if (area > MAX_GLOW_BACKING_PIXELS) nd = mx(0.5, M.floor(nd * M.sqrt(MAX_GLOW_BACKING_PIXELS / area) * 1000) / 1000);
      }
      return nd;
    };
    let dpr = capGlowDpr(cssW, cssH, opts.dpr || 1);
    const bAura = {
      reach: cf(opts.reach, DEFAULT_HORIZON_AURA.reach, .05, 1),
      prism: cf(opts.prism, DEFAULT_HORIZON_AURA.prism, 0, 1),
      surge: cf(opts.surge, DEFAULT_HORIZON_AURA.surge, -1, 1),
      speed: cf(opts.speed, DEFAULT_HORIZON_AURA.speed, 0, 3),
    };
    const aAura = { ...bAura };
    let bSpec = opts.spectrum !== U ? String(opts.spectrum) : (opts.accent !== U ? String(opts.accent) : null);
    let bSem = opts.semantic !== U ? String(opts.semantic) : 'none', bAmb = cf(opts.ambientIntensity, 1, 0, 1);
    let aSpec = bSpec || 'default', aSem = bSem, aAmb = bAmb;
    let hasCust = !!extRen || opts.reach !== U || opts.prism !== U || opts.surge !== U || opts.speed !== U;
    let startMs = null, lastClk = null, lastRaw = null, flowSec = 0, lastDraw = -Infinity;
    let lDark = null, lStr = -1, lReach = -1, lPrism = -1, lSurge = -9, lSpeed = -1, lConv = null;
    let lSpec = -1, lSem = -1, lPal = '', semMix = 0, holdSem = 0, clrZ = false, stale = true, slp = false;
    const onCL = (e) => { e?.preventDefault?.(); try { opts?.onContextLost?.(e); } catch {} };
    const onCR = () => { try { ren?.build?.(); } catch {} stale = true; };
    if (!extRen && canvas.addEventListener) { canvas.addEventListener('webglcontextlost', onCL); canvas.addEventListener('webglcontextrestored', onCR); }
    function syncSize(w, h, ndIn) {
      const nw = mx(0, M.round(Number(w || 0))), nh = mx(0, M.round(Number(h || 0)));
      const nd = capGlowDpr(nw, nh, ndIn || dpr || 1);
      if (extRen) {
        if (extRen.resize(nw, nh, nd)) { cssW = nw; cssH = nh; dpr = nd; clrZ = false; stale = true; }
        return;
      }
      const pw = mx(1, M.round(nw * nd)), ph = mx(1, M.round(nh * nd));
      if (nw !== cssW || nh !== cssH || nd !== dpr || canvas.width !== pw || canvas.height !== ph) {
        cssW = nw; cssH = nh; dpr = nd;
        if (nw > 0 && nh > 0) { canvas.width = pw; canvas.height = ph; }
        clrZ = false; stale = true;
      }
    }
    if (!extRen && cssW > 0 && cssH > 0 && (!canvas.width || !canvas.height)) syncSize(cssW, cssH, dpr);
    function setAuraParams(ex) {
      if (!ex || typeof ex !== 'object') {
        Object.assign(bAura, DEFAULT_HORIZON_AURA);
        bSpec = null; bSem = aSem = 'none'; bAmb = aAmb = 1; aSpec = 'default'; hasCust = !!extRen;
      } else {
        for (const k of ['reach', 'prism', 'surge', 'speed']) {
          if (ex[k] !== U) bAura[k] = cf(ex[k], bAura[k], k === 'surge' ? -1 : k === 'reach' ? .05 : 0, k === 'speed' ? 3 : 1);
        }
        if (ex.spectrum !== U || ex.accent !== U) bSpec = aSpec = String(ex.spectrum ?? ex.accent);
        if (ex.semantic !== U) bSem = aSem = String(ex.semantic);
        if (ex.ambientIntensity !== U) bAmb = aAmb = cf(ex.ambientIntensity, bAmb, 0, 1);
        hasCust = true;
      }
      Object.assign(aAura, bAura); stale = true;
      return { ...aAura };
    }
    const clearCv = () => { ren?.clear?.(); clrZ = true; slp = true; };
    function renderIn(nowIn, arg1 = {}, sArg, exArg, fStatic = false) {
      if (!ren) return false;
      if (extRen) { if (!extRen.canDraw()) return false; }
      else if (canvas.width <= 0 || canvas.height <= 0 || isCanvasDocHidden(canvas)) return false;
      if (fStatic && nowIn && typeof nowIn === 'object') { exArg = sArg; sArg = arg1; arg1 = nowIn; nowIn = 0; }
      const isObj = typeof arg1 === 'object' && arg1 !== null;
      let still = fStatic, dark = true, rawS = 1, ex = null;
      if (isObj) {
        still = fStatic || !!(arg1.still || arg1.staticSnapshot);
        dark = arg1.dark !== false; rawS = arg1.strength ?? arg1.prismStrength ?? 1;
        const nest = sArg && typeof sArg === 'object' ? sArg : (arg1.extra && typeof arg1.extra === 'object' ? arg1.extra : null);
        if (nest || 'reach,prism,surge,speed,spectrum,accent,semantic,ambientIntensity,continuous,wpPalette,conv'.split(',').some((k) => arg1[k] !== U)) {
          ex = nest ? { ...arg1, ...nest } : arg1;
        }
      } else {
        dark = arg1 !== false; rawS = sArg ?? 1; ex = exArg && typeof exArg === 'object' ? exArg : null;
        still = fStatic || !!(ex && (ex.still || ex.staticSnapshot));
      }
      const amb = ex && ex.ambientIntensity !== U ? cf(ex.ambientIntensity, bAmb, 0, 1) : bAmb;
      aAmb = amb;
      const str = cf(rawS, 1, 0, 1) * amb;
      if (amb <= 0 || (fStatic && str <= 0)) { if (!clrZ) clearCv(); else slp = true; return false; }
      const ga = (k, lo, hi) => (ex?.[k] !== U ? cf(ex[k], bAura[k], lo, hi) : bAura[k]);
      const reach = ga('reach', .05, 1), prism = ga('prism', 0, 1), surge = ga('surge', -1, 1), speed = ga('speed', 0, 3);
      const wp = _wpN(ex?.wpPalette), pk = wp ? String(ex.wpPaletteKey || (wp.m ? 'm' : wp.c[0])) : '';
      const rawSp = ex && (ex.spectrum !== U || ex.accent !== U) ? (ex.spectrum ?? ex.accent) : bSpec;
      const specC = wp?.m ? 5 : rawSp != null ? resolveHorizonSpectrumCode(rawSp) : detectHostSpectrumCode(canvas, dark);
      const rawSem = ex?.semantic !== U ? ex.semantic : bSem, semC = resolveHorizonSemanticCode(rawSem);
      aAura.reach = reach; aAura.prism = prism; aAura.surge = surge; aAura.speed = speed;
      aSpec = rawSp || (specC === 1 ? 'warm' : 'default'); aSem = String(rawSem || 'none');

      const rawNow = Number(nowIn || 0);
      const inSec = !extRen && (ex?.timeUnit === 'sec' || (!isObj && lastRaw !== null && rawNow > 0 && rawNow < 1e4 && M.abs(rawNow - lastRaw) > 0 && M.abs(rawNow - lastRaw) < .5));
      lastRaw = rawNow;
      const nowMs = inSec ? rawNow * 1000 : rawNow;
      if (startMs === null) startMs = nowMs;
      const ext = !!ex || hasCust, realSec = still ? 0 : mx(0, (nowMs - startMs) / 1000);
      const ramp = still || fStatic || ext ? 1 : -(M.cos(M.PI * _c01(realSec / 1.4)) - 1) * .5;
      const baseP = mx(.22, ramp);
      const isConv = ex?.conv !== U ? !!ex.conv : (opts.conv !== U ? !!opts.conv : /\bcp-conv-glow\b/.test(String(canvas.className || '')));
      const dirty = fStatic || dark !== lDark || isConv !== lConv || specC !== lSpec || semC !== lSem || pk !== lPal || M.abs((semC > 0 ? 1 : 0) - semMix) > .005 || M.abs(str - lStr) >= .005 || M.abs(reach - lReach) >= .002 || M.abs(prism - lPrism) >= .002 || M.abs(surge - lSurge) >= .001 || M.abs(speed - lSpeed) >= .005;
      const gap = ren.mode === 'webgl2' || extRen ? 0 : ext ? 14 : baseP < 1 ? 33 : 42;
      if (!extRen && !stale && !dirty && (still || (gap > 0 && M.abs(nowMs - lastDraw) < gap))) { if (fStatic) slp = true; return false; }
      let dt = 0;
      if (fStatic) { if (flowSec === 0) flowSec = 2.4; lastClk = nowMs; slp = true; }
      else if (still) { lastClk = nowMs; slp = true; }
      else {
        slp = false;
        if (lastClk === null || nowMs < lastClk) { if (lastClk === null && !extRen) flowSec = mn(2.4, realSec * speed); lastClk = nowMs; }
        else { dt = mn(.35, mx(0, (nowMs - lastClk) / 1000)); lastClk = nowMs; flowSec += dt * speed; }
      }
      if (semC > 0) holdSem = semC;
      if (fStatic || still) semMix = semC > 0 ? 1 : 0;
      else { const tgt = semC > 0 ? 1 : 0; semMix += (tgt - semMix) * mn(1, mx(.04, dt / .45)); if (M.abs(tgt - semMix) < .01) semMix = tgt; }
      const effSem = holdSem > 0 && semMix > .005 ? holdSem + (1 - semMix) * .98 : 0;
      const breath = fStatic ? .64 : still ? .58 : .46 + .24 * M.sin(flowSec * 1.15) + .06 * M.sin(flowSec * 2.05 + .9);
      const inten = !ext && str >= .999 ? breath * (.2 + .8 * str) : breath * (.55 + .45 * str);
      const pres = baseP * (str <= 0 ? 0 : str >= .999 ? 1 : M.pow(str, .78));
      const pWp = _wp, pCv = _convMode;
      _wp = wp; _convMode = isConv;
      try { ren.draw(canvas.width || 0, canvas.height || 0, dpr, 12 + flowSec, dark, inten, pres, reach, prism, surge, speed, specC, effSem, { still: !!still, continuous: !!ex?.continuous }); }
      finally { _wp = pWp; _convMode = pCv; }
      clrZ = stale = false;
      lastDraw = nowMs; lDark = dark; lConv = isConv; lStr = str; lReach = reach; lPrism = prism; lSurge = surge; lSpeed = speed; lSpec = specC; lSem = semC; lPal = pk;
      return true;
    }
    return {
      mode: ren ? ren.mode : 'none', isContextLost: () => !!(ren?.isContextLost?.()),
      getBufferSize: () => (ren?.getBufferSize ? ren.getBufferSize() : { width: canvas.width || 0, height: canvas.height || 0, dpr }),
      releaseBackingStore() { stale = true; slp = true; ren?.releaseBackingStore?.(); },
      resize: syncSize, invalidate() { stale = true; }, clear: clearCv, setAuraParams,
      getAuraParams: () => ({ ...aAura }),
      getExtendedState: () => ({ ...aAura, spectrum: aSpec, semantic: aSem, ambientIntensity: aAmb, sleeping: slp || !!(ren?.isSleeping?.()) }),
      isSleeping: () => slp || !!(ren?.isSleeping?.()),
      draw: (n, a = {}, s, e) => renderIn(n, a, s, e, false),
      drawStaticSnapshot: (n, a = {}, s, e) => { stale = true; return renderIn(n, a, s, e, true); },
      dispose(keep) {
        slp = true;
        if (!extRen && canvas.removeEventListener) { canvas.removeEventListener('webglcontextlost', onCL); canvas.removeEventListener('webglcontextrestored', onCR); }
        ren?.dispose(keep);
      },
    };
  }
  const WORKER_SHADERS = Object.freeze({ glowVs: GLOW_VERT_SHADER, glowFs: HORIZON_FRAGMENT_SHADER, fieldVs: VERTEX_SHADER, fieldFs: FRAGMENT_SHADER });
  return {
    RIPPLE, SPECTRUM, SPECTRUM_LIGHT, HORIZON_SPECTRUM, HORIZON_PRISM_STOPS, HORIZON_DAYLIGHT_STOPS,
    HORIZON_SPECTRUM_MODES, HORIZON_SEMANTIC_MODES, HORIZON_FRAGMENT_SHADER, GLOW_VERT_SHADER, GLOW_FRAG_SHADER,
    VERTEX_SHADER, FRAGMENT_SHADER, WORKER_SHADERS, getGlyphSpectrumStops, computeHorizonUniforms, packFieldDrawParams, detectHostSpectrumCode,
    DEFAULT_HORIZON_AURA, GLYPHS, TANH_LUT, fTanh, hash, valueNoise, fractalNoise, glyphIndex, cloudClear, patchClear,
    spectrumRgb, horizonPrismRgb, resolveHorizonSpectrumCode, resolveHorizonSemanticCode, resolveHorizonDpr,
    computeNebulaLobes, createWaveField, parseCssColorToRgb, parseAmbientScale, createGlyphField, mountBrandHorizonGlow,
  };
})(window);
