/* Obsidian Prism © 2026 RMvdesi · GPL-3.0-only · RMvdesi/obsidian-prism @ 7a8f205
 * Adapted for Codex Prism, 2026-12-14. Private renderer scope and Codex DOM bindings. */
// Obsidian Prism — 300Hz GPU Canvas Prism Rim Module (prism-rim-canvas.js)
const rimCore = (function (root) {
  'use strict';
  const G = root || (typeof globalThis < 'u' ? globalThis : window); if (!G) return;
  const W = '255,255,255', rW = (a) => `rgba(${W},${a})`, W98 = rW('.98'), NP = '218,226,240', LB = '59,130,246', LV = '124,58,237', rz = (c) => `rgba(${c},0)`, W0 = rW(0), pNow = () => performance.now();
  const RIM_PALETTES = Object.fromEntries(
    (
      'default|0=rgba(255,255,255,.96)/.24=#4285F4/.5=#9B72CB/.74=#EA4335/.92=#FBBC04/1=rgba(251,188,4,0)|0=#0EA5E9/.24=#2563EB/.5=#7C3AED/.76=#E11D48/.92=#D97706/1=;' +
      'warm|0=rgba(255,246,238,.95)/.26=#F6BD60/.54=#F0A37E/.82=#D97757/1=rgba(217,119,87,0)|0=#F59E0B/.26=#D97706/.56=#EA580C/.84=#C25934/1=;' +
      'cobalt|0=rgba(240,249,255,.96)/.26=#7CE2FF/.56=#4285F4/.86=#1B49B2/1=rgba(27,73,178,0)|0=#0EA5E9/.26=#0284C7/.56=#2563EB/.86=#4F46E5/1=;' +
      'iris|0=rgba(245,243,255,.95)/.26=#DDD6FE/.56=#A58AF8/.86=#6D28D9/1=rgba(109,40,217,0)|0=#8B5CF6/.26=#7C3AED/.56=#9333EA/.86=#DB2777/1=;' +
      'amber|0=rgba(255,251,235,.95)/.26=#FDE68A/.56=#F2B84B/.86=#D97706/1=rgba(217,119,6,0)|0=#F59E0B/.26=#D97706/.56=#EA580C/.86=#B45309/1=;' +
      'mono|0=rgba(248,250,252,.92)/.28=#E2E8F0/.6=#94A3B8/.88=#64748B/1=rgba(100,116,139,0)|0=#334155/.28=#475569/.6=#64748B/.88=#94A3B8/1='
    ).split(';').map((b) => {
      const [k, d, l] = b.split('|');
      const p = (x) => { let q = ''; return x.split('/').map((t) => { const [u, v] = t.split('='); return [+u, v ? (q = v) : q + '00']; }); };
      return [k, { dark: p(d), light: p(l) }];
    })
  );
  const { min: mn, max: mx, ceil: cl, round: rn, abs: ab } = Math;
  const isFn = (v) => typeof v === 'function', T = (f) => { try { return f(); } catch {} };
  const ga = (e, k) => e?.getAttribute?.(k), ra = (e, k) => e?.removeAttribute?.(k);
  const dis = (e) => !e || e.isConnected === false, gbr = (e) => e?.getBoundingClientRect?.();
  const addS = (g, a) => { for (let i = 0; i < a.length; i += 2) g.addColorStop(a[i], a[i + 1]); return g; };
  const radG = (ctx, x, y, r, st) => addS(ctx.createRadialGradient(x, y, 0, x, y, r), st);
  const palS = (g, tk, dk, ws) => { for (const [o, c] of (ws ? (dk ? ws : ws.slice(1).map((s, i) => [[0, .28, .58, .86, 1][i], s[1]])) : (RIM_PALETTES[tk] || RIM_PALETTES.default)[dk ? 'dark' : 'light'])) g.addColorStop(o, c); return g; };
  const rg = (c, a) => `rgba(${c},${a.toFixed(4)})`;
  const boxOf = (cx, cy, r, w, h) => [cx > r ? (cx - r) | 0 : 0, cy > r ? (cy - r) | 0 : 0, mn(w, cl(cx + r)), mn(h, cl(cy + r))];
  const CS = 'data-codex-prism-', PB = CS + 'prism-box', PM = CS + 'prism-mirror', RF = CS + 'prism-reflect', CV_A = CS + 'prism-cv', CV_C = 'cp-prism-rim-cv', CV_S = '.' + CV_C, WA = 'data-codex-prism-wallpaper';
  const isP = (b) => ga(b, PB) === '1', CAP = { capture: true, passive: true };
  const parseAmbientScale = (r) => rippleCore?.parseAmbientScale ? rippleCore.parseAmbientScale(r) : r == null || r === '' ? 1 : mx(0, mn(1, +r > 1 ? +r / 100 : Number.isFinite(+r) ? +r : 1));
  function createPrismRimCanvasController({
    isDestroyed: dead, isDarkTheme: isDk, motionReduced: mRed, getMinFrameGapMs: gGap, getAmbientIntensity: gAmb, getAccentTone: gAcc,
    canMountRealCanvas: canCv, setAttrIfChanged: sA, runGuardedMut: gM, getActiveCrystalTrack: gTrk, setCrystalPointerClient: sCrys,
    onPointerActivity: onAct, onComposerRimUpdate: onComp, isSuspended, getBubbles, getActiveBox,
  }) {
    const ptr = { x: -9999, y: -9999 };
    let raf = 0, idleT = 0, drawAt = 0, pD = true, cacheAt = 0, rectAt = 0, brSig = '', wpPend = 0, dpx = -9999, dpy = -9999;
    let pB = [], oE = null, boxRo = null, spIoI = null, cSig = '0', wpSpec = null, wpSig = '';
    const obsSet = new Set(), layObsSet = new Set(), trkCvs = new Set(), spObs = new Set(), spVis = new Map(), spOn = new Set();
    const getDoc = () => (typeof document < 'u' ? document : null);
    const winOf = (d) => (typeof window < 'u' ? window : d?.defaultView);
    const busOf = () => null;
    const getHtml = () => getDoc()?.documentElement || null;
    const rstP = () => { dpx = dpy = -9999; }, rstD = (full) => { if (full) pD = true; rectAt = 0; rstP(); };
    const qsa = (s) => getDoc()?.querySelectorAll?.(s) || [];
    const clrOffs = (m) => { for (const f of m.values()) T(f); m.clear(); };
    const edgeD = (x, y, w, h) => Math.hypot(x < 0 ? -x : x > w ? x - w : 0, y < 0 ? -y : y > h ? y - h : 0);
    const addObs = (box, m, s, bus, ro, cb) => { if (bus?.observeSize) { if (!m.has(box)) T(() => m.set(box, bus.observeSize(box, cb))); } else if (ro && !s.has(box)) T(() => { ro.observe(box); s.add(box); }); };
    const pruneObs = (m, s, ro, keep) => { dropMap(m, keep); if (ro) for (const o of [...s]) if (!keep(o)) { T(() => ro.unobserve?.(o)); s.delete(o); } };
    const zClr = (cv) => T(() => { const c = cv.getContext?.('2d'); if (c && cv.width > 0 && cv.height > 0) c.clearRect(0, 0, cv.width, cv.height); });
    const emitComp = (v) => {
      if (!isFn(onComp)) return;
      const on = !!(v && v.strength > 0.015), sig = on ? `1|${rn(v.localX / 24)}|${rn(v.strength * 6)}|${v.toneKey}|${v.dark ? 1 : 0}` : '0';
      if (sig === cSig) return;
      cSig = sig;
      T(() => onComp(on ? { active: true, ...v } : { active: false, localX: -9999, strength: 0, toneKey: 'default', dark: true }));
    };
    const gh = (k) => ga(getHtml(), k), wpOn = () => gh(WA) === '1' && gh(WA + '-hole') !== '1';
    const okC = (a) => a && a.every((v) => /^(?:#[\da-f]{3,8}|rgba?\()/i.test(v));
    const rdSp = (s) => s?.getPropertyValue ? [0,1,2,3].map(i => s.getPropertyValue('--codex-prism-tone-' + i).trim()) : 0;
    const readWpSpec = (ev, noGcs) => {
      const h = getHtml();
      let next = null, sig = '';
      if (h && wpOn() && ga(h, 'data-codex-prism-tint') === '1') {
        const dt = ev?.detail;
        let sp = dt && [0,1,2,3].map((i) => String(dt['glow' + i] || dt['sp' + i] || dt['prism' + i] || '').trim());
        if (!okC(sp)) sp = rdSp(h.style);
        if (!okC(sp)) {
          if (noGcs) return -1;
          const gcs = winOf()?.getComputedStyle || G.getComputedStyle;
          if (isFn(gcs)) T(() => { sp = rdSp(gcs(h)); });
        }
        if (okC(sp)) {
          const s3 = sp[3]; sig = sp.join('|');
          next = [[0,W98],[.1,sp[0]],[.34,sp[1]],[.6,sp[2]],[.85,s3],[1,s3[0]==='#'&&s3.length===7?s3+'00':rz('0,0,0')]];
        }
      }
      if (sig === wpSig) return false;
      wpSpec = next; wpSig = sig;
      for (const e of pB) e._gc = null;
      if (oE) oE._gc = null;
      return true;
    };
    const alive = (fn) => (...a) => { if (!dead()) return fn(...a); };
    const applyWp = (ch) => { if (ch) { rstD(1); if (canDraw()) schedRaf(); else clrAll(1); } };
    const onWpVars = alive((ev) => {
      const b = busOf(), r = readWpSpec(ev, !!(ev && b?.measure && (canDraw() || !hasLitRim())));
      if (r === -1) { if (!wpPend) { wpPend = 1; b.measure('rim:wp', () => { wpPend = 0; if (!dead()) applyWp(readWpSpec()); }); } return; }
      applyWp(r);
    });
    const readAmb = () => parseAmbientScale(gAmb ? gAmb() : gh(CS + 'ambient'));
    const toneKeyOf = (dark) => {
      const t = gAcc?.() || gh(CS + 'accent') || 'follow';
      if (t === 'warm') return 'warm';
      if (t === 'mono' || t === 'cobalt' || t === 'iris' || t === 'amber') return t;
      const p = gh(CS + 'palette') || 'obsidian';
      return p === 'warm' || p === 'claude' || (!dark && p === 'obsidian' && gh(CS + 'light-preset') === 'alabaster') ? 'warm' : 'default';
    };
    const rimOff = () => {
      if (mRed?.()) return true;
      const m = gh(CS + 'motion') || '', p = gh(CS + 'perf-mode') || '';
      return m === 'off' || m === 'subtle' || p === 'performance' || p === 'eco';
    };
    const isH = () => !!(getDoc()?.hidden), isWB = () => isH() || gh(CS + 'win-blur') === '1', isRimOn = () => !rimOff() && readAmb() > 0.001;
    const ptrIn = () => ptr.x >= -1000, hasLitRim = () => pB.some((e) => !e.cl) || !!(oE && !oE.cl);
    const dragOff = () => gh(CS + 'resizing') === '1' || gh(CS + 'mascot-drag') === '1', canDraw = () => !isWB() && !dragOff() && isRimOn() && ptrIn();
    const wake = () => { if (canDraw()) { drawAt = 0; schedRaf(); } };
    const clrT = (id) => (id ? (isFn(G.clearTimeout) && clearTimeout(id), 0) : 0), clrIdle = () => { idleT = clrT(idleT); };
    const zCv = (c) => { if (c) { if (c.width || c.height) c.width = c.height = 0; if (c.style) { c.style.display = 'none'; c.style.visibility = ''; c.style.opacity = ''; } } };
    const zEnt = (e, all) => { if (e && (all || e.cl)) { e._s = ''; e._gc = null; e.cl = true; zCv(e.cv); } };
    const rstBr = () => { for (const e of pB) e.br = -1; }, offRim = () => { clrRaf(); clrAll(1); }, hidRim = () => { clrRaf(); shrinkRims(1); };
    const cGrad = (e, slot, key, build) => { const c = e._gc || (e._gc = Object.create(null)), h = c[slot]; return h && h.k === key ? h.g : (c[slot] = { k: key, g: build() }).g; };
    const shrinkRims = (all) => {
      clrIdle(); rstP();
      if (!all && dead()) return;
      for (const e of pB) zEnt(e, all);
      zEnt(oE, all);
      if (all) { emitComp(null); for (const c of trkCvs) zCv(c); qsa(CV_S).forEach?.(zCv); }
    };
    const armIdle = () => {
      if (dead() || !isFn(G.setTimeout)) return;
      const ok = (e) => e?.cl && e.cv && (e.cv.width > 0 || e.cv.height > 0);
      if (!ok(oE) && !pB.some(ok)) return clrIdle();
      if (!idleT) idleT = setTimeout(() => shrinkRims(0), 15000);
    };
    const clrEnt = (e) => {
      const cv = e?.cv, st = cv?.style;
      if (!e) return;
      e._s = '';
      if (e.ctx && cv?.width > 0 && cv.height > 0 && !e.cl) T(() => e.ctx.clearRect(0, 0, cv.width, cv.height));
      e.cl = true;
      if (st && st.display !== 'none') st.display = 'none';
    };
    const clrAll = (imm = false) => {
      rstP(); pB.forEach(clrEnt); clrEnt(oE); emitComp(null);
      (trkCvs.size ? trkCvs : qsa(CV_S)).forEach?.(zClr);
      if (imm) shrinkRims(1); else armIdle();
    };
    const rmCv = (cv) => {
      if (!cv) return;
      trkCvs.delete(cv);
      const host = cv.parentElement;
      zClr(cv); zCv(cv); cv.remove?.();
      if (host?.hasAttribute?.(CV_A)) ra(host, CV_A);
    };
    const dropMap = (m, keep, extra) => { for (const [k, off] of [...m]) if (!keep(k)) { T(off); m.delete(k); extra?.(k); } };
    const getTrk = () => gTrk?.() || null;
    const pruneDet = (trk) => {
      const keepBox = (b) => !dis(b) && isP(b), keepTrk = (b) => !dis(b) && (isP(b) || b === trk);
      if (pB.length) {
        let kept = null;
        for (let i = 0; i < pB.length; i++) {
          const e = pB[i];
          if (e && keepBox(e.box)) { if (kept) kept.push(e); }
          else { if (!kept) kept = pB.slice(0, i); if (e?.cv) rmCv(e.cv); }
        }
        if (kept) pB = kept;
      }
      if (oE && (dis(oE.box) || (trk && oE.box !== trk))) { if (oE.cv) rmCv(oE.cv); oE = null; }
      pruneObs(szOffs, obsSet, boxRo, keepTrk);
      pruneObs(laySzOffs, layObsSet, boxRo, (c) => !dis(c));
    };
    const prOrp = (fullScan = true) => {
      const trk = getTrk();
      pruneDet(trk);
      const d = getDoc();
      if (!d || !isFn(d.querySelectorAll)) return;
      const keepHost = (h) => !dis(h) && (isP(h) || h === trk);
      if (!fullScan || getActiveBox?.()) { for (const cv of [...trkCvs]) if (dis(cv) || !keepHost(cv.parentElement)) rmCv(cv); return; }
      for (const cv of [...trkCvs]) if (dis(cv)) trkCvs.delete(cv);
      qsa(CV_S).forEach((cv) => { if (!keepHost(cv.parentElement)) rmCv(cv); else trkCvs.add(cv); });
      qsa(`[${CV_A}]`).forEach((h) => { if (!keepHost(h) || !h.querySelector?.(CV_S)) ra(h, CV_A); });
    };

    const ensureCv = (h) => {
      if (!h || !canCv(h)) return null;
      let cv = null;
      for (let c = h.firstElementChild; c; c = c.nextElementSibling) if (c.classList?.contains(CV_C)) { cv = c; break; }
      if (!cv) {
        cv = document.createElement('canvas'); cv.className = CV_C; cv.width = cv.height = 0;
        cv.setAttribute('aria-hidden', 'true'); cv.setAttribute('data-cp-no-i18n', '');
        const st = cv.style;
        if (st?.setProperty) for (const p of 'position:absolute|inset:0|width:100%|height:100%|pointer-events:none|margin:0!|padding:0!|border:0!'.split('|')) { const [k, v] = p.split(':'); st.setProperty(k, v.replace('!', ''), v.endsWith('!') ? 'important' : ''); }
        if (st) st.display = 'none';
        h.appendChild(cv);
      }
      trkCvs.add(cv);
      const ctx = isFn(cv.getContext) ? cv.getContext('2d') : null;
      if (!ctx || !isFn(ctx.createRadialGradient)) { cv.remove(); return null; }
      sA(h, CV_A, '1'); return { cv, ctx };
    };

    const strokeRR = (c, x, y, w, h, r) => { c.beginPath(); if (isFn(c.roundRect)) { c.roundRect(x, y, w, h, r); return; } const cr = mx(0, mn(r, w * .5, h * .5)); c.moveTo(x + cr, y); c.arcTo(x + w, y, x + w, y + h, cr); c.arcTo(x + w, y + h, x, y + h, cr); c.arcTo(x, y + h, x, y, cr); c.arcTo(x, y, x + w, y, cr); c.closePath(); };
    const traceGhost = (c, s) => { c.beginPath(); const p = [0, 0, 0, 13.8, 3.6, 10.5, 6.1, 15.6, 8, 14.7, 5.5, 9.6, 10.1, 9.6]; c.moveTo(0, 0); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i] * s, p[i + 1] * s); c.closePath(); };

    const drawRefl = (e, ctx, gx, gy, w, h, dpr, dark, effA, rW, rH, lx, ly) => {
      if ((rW || 0) * (rH || 0) > 120000) return;
      const dO = edgeD(lx, ly, rW, rH);
      if (dO > 42) return;
      const a = effA * mx(0, 1 - dO / 42) * (dark ? 1 : .62);
      if (a <= 0.01) return;
      const rx = gx + 3.2 * dpr, ry = gy + 4.2 * dpr, gk = `${dpr}|${dark ? 1 : 0}`;
      const cx = rx + 2 * dpr, cy = ry + 3 * dpr, rr = 26 * dpr;
      const [x0, y0, x1, y1] = boxOf(cx, cy, rr, w, h);
      ctx.save(); ctx.globalAlpha = (ctx.globalAlpha ?? 1) * a;
      const iz = rz(LB);
      if (x1 > x0 && y1 > y0) {
        ctx.save(); ctx.translate(cx, cy);
        ctx.fillStyle = cGrad(e, 'rr', gk, () => radG(ctx, 0, 0, rr, dark ? [0, rg('248,252,255', .135), .45, rg('216,232,252', .05), 1, rz('200,220,250')] : [0, rg(LB, .08), .45, rg(LV, .038), 1, iz]));
        ctx.fillRect(x0 - cx, y0 - cy, x1 - x0, y1 - y0);
        ctx.restore();
      }
      const drawL = (slot, ox, oy, s, lx1, ly1, st) => {
        ctx.save(); ctx.translate(rx + ox * dpr, ry + oy * dpr); traceGhost(ctx, s);
        ctx.fillStyle = cGrad(e, slot, gk, () => addS(ctx.createLinearGradient(0, 0, lx1 * s, ly1 * s), st)); ctx.fill(); ctx.restore();
      };
      drawL('rl1', -.55, -.55, 1.18 * dpr, 8, 16, dark ? [0, rg('232,242,255', .055), .55, rg('204,224,248', .024), 1, rz('180,205,238')] : [0, rg(LV, .06), .55, rg(LB, .028), 1, iz]);
      drawL('rl2', 0, 0, 1.04 * dpr, 7, 15, dark ? [0, rg('252,254,255', .115), .45, rg('222,235,252', .048), 1, rg('190,210,240', .006)] : [0, rg('14,165,233', .10), .45, rg('37,99,235', .045), 1, iz]);
      ctx.restore();
    };

    const paintRim = (e, active, lx, ly, radius, dark, toneKey = 'default', amb = 1) => {
      if (dragOff()) return true;
      if (!e || !e.ctx || !e.cv || !e.rect) return false;
      if (!active || amb <= 0.001) { clrEnt(e); return true; }
      const isM = !!e.mm, isRB = !isM && !!e.rb, isRT = !isM && !!e.rt, ip = e.ip || 0, sbR = isRB && !ip, wpA = wpOn(), actWp = wpA ? wpSpec : null;
      const effA = mx(0, mn(1, amb * (!isM && toneKey === 'mono' ? (actWp ? 0.96 : 0.58) : 1)));
      if (!isRB && !isRT) {
        const dEdge = edgeD(lx, ly, e.rect.width, e.rect.height);
        const maxDrawR = isM ? mx(radius, dark ? 210 : 200) : (dark && actWp ? radius * 1.16 : radius);
        if (dEdge >= maxDrawR) { clrEnt(e); return true; }
      }
      let aR = 0;
      if (isRB || isRT) {
        const ob = ly - e.rect.height, md = isRT ? -ly : ob, cd = isRT ? ob : -ly;
        const att = md > 150 ? mx(0, 1 - (md - 150) / 190) : cd > 0 ? mx(0, 1 - cd / 80) : 1;
        aR = effA * (dark ? (actWp ? .52 : .46) : .76) * (sbR ? .86 : 1) * att;
        if (aR <= .004) { clrEnt(e); return true; }
      }
      const dprCap = busOf()?.getAdaptiveDprCap?.(1.5) || 1.5;
      const dpr = mn(winOf()?.devicePixelRatio || G.devicePixelRatio || 1, dprCap);
      const w = mx(4, rn((e.rect.width + ip) * dpr));
      const h = mx(4, rn((e.rect.height + ip) * dpr));
      const cssR = e.br >= 0 ? e.br : 10, dk = dark ? 1 : 0;
      const wpFb = dark && !actWp && wpA;
      const tkK = `${dk}|${toneKey}|${actWp ? wpSig : (wpFb ? 1 : '')}`;
      const sig = `${w}|${h}|${radius}|${isM ? `${dk}|m|` : tkK}|${isRB ? 'b' : isRT ? 't' : ''}|${effA.toFixed(3)}|${cssR}|${ip}`;
      const stC = e.cv.style, hCv = stC?.display === 'none' || stC?.visibility === 'hidden' || stC?.opacity === '0';
      if (!e.cl && !hCv && e.cv.width === w && e.cv.height === h && e._s === sig && ab(lx - e._x) < 0.5 && ab(ly - e._y) < 0.5) return true;
      if (hCv && stC) { if (stC.display === 'none') stC.display = ''; if (stC.visibility === 'hidden') stC.visibility = ''; if (stC.opacity === '0') stC.opacity = ''; }
      if (e.cv.width !== w || e.cv.height !== h) { e.cv.width = w; e.cv.height = h; }
      e.cl = false; e._s = sig; e._x = lx; e._y = ly;
      const ctx = e.ctx;
      ctx.clearRect(0, 0, w, h);
      const padOff = ip * 0.5, gx = (lx + padOff) * dpr, gy = (ly + padOff) * dpr, gr = radius * dpr;
      const inset = (ip ? 1 : sbR ? 0.5 : 0.75) * dpr, rw = mx(2, w - inset * 2), rh = mx(2, h - inset * 2), rr = mn(rw * 0.5, rh * 0.5, mx(0, cssR - (sbR ? 0.5 : 0)) * dpr);
      const prevA = ctx.globalAlpha, resA = () => { ctx.globalAlpha = prevA ?? 1; return true; };
      const canS = isFn(ctx.save), canClip = canS && isFn(ctx.clip), canTr = canS && isFn(ctx.translate) && isFn(ctx.restore);
      const clipBox = (x, y, cw, ch, cr, drawFn) => { ctx.save(); strokeRR(ctx, x, y, cw, ch, cr); ctx.clip(); drawFn(); ctx.restore(); };
      const strokeRad = (slot, key, tx, ty, rad, lw, al, mk, ex) => {
        const g = canTr ? cGrad(e, slot, key, () => mk(0, 0, rad)) : mk(tx, ty, rad), dx = canTr ? tx : 0, dy = canTr ? ty : 0;
        if (canTr) { ctx.save(); ctx.translate(tx, ty); }
        strokeRR(ctx, inset - dx, inset - dy, rw, rh, rr);
        ctx.globalAlpha = al; ctx.lineWidth = lw; ctx.strokeStyle = g; ctx.stroke();
        if (ex) ex();
        if (canTr) ctx.restore();
      };

      if (isM) {
        if (canClip && isFn(ctx.fillRect)) {
          clipBox(0, 0, w, h, mn(w * .5, h * .5, cssR * dpr), () => {
            const mr = (dark ? 210 : 200) * dpr, [x0, y0, x1, y1] = boxOf(gx, gy, mr, w, h);
            if (x1 > x0 && y1 > y0) {
              const mF = dark
                ? [0, rg('238,245,255', .068), .42, rg('206,224,250', .026), .8, rg('180,202,238', .006), 1, rz('180,202,238')]
                : [0, rg(LB, .062), .46, rg(LV, .035), 1, rz(LB)];
              if (canTr) {
                ctx.save(); ctx.globalAlpha = (prevA ?? 1) * effA; ctx.translate(gx, gy);
                ctx.fillStyle = cGrad(e, 'mf', `${mr}|${dk}`, () => radG(ctx, 0, 0, mr, mF));
                ctx.fillRect(x0 - gx, y0 - gy, x1 - x0, y1 - y0); ctx.restore();
              } else {
                ctx.globalAlpha = (prevA ?? 1) * effA;
                ctx.fillStyle = radG(ctx, gx, gy, mr, mF);
                ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
                ctx.globalAlpha = prevA ?? 1;
              }
            }
            if (isFn(ctx.translate) && isFn(ctx.createLinearGradient)) drawRefl(e, ctx, gx, gy, w, h, dpr, dark, effA, e.rect.width, e.rect.height, lx, ly);
          });
        }
        const mSt = dark ? [0, rW('.95'), .24, 'rgba(232,240,252,0.56)', .54, 'rgba(186,202,228,.18)', .85, 'rgba(148,168,198,.03)', 1, rz('148,168,198')] : [0, '#0EA5E9', .26, '#2563EB', .56, '#7C3AED', .84, 'rgba(2,132,199,.38)', 1, '#0284C700'];
        strokeRad('ms', `${gr}|${dk}`, gx, gy, gr, (dark ? 1.35 : 1.45) * dpr, dark ? effA : mn(.88, effA * .84), (x, y, rad) => radG(ctx, x, y, rad, mSt));
        return resA();
      }

      const mkPal = (x, y, rad) => wpFb ? radG(ctx, x, y, rad, [0, W98, .26, rg('218,226,240', .62), .6, rg('182,196,218', .38), 1, rz(NP)]) : palS(ctx.createRadialGradient(x, y, 0, x, y, rad), toneKey, dark, actWp);
      if (isRB || isRT) {
        const gyR = isRT ? -16 * dpr : h + 16 * dpr, grR = (dark ? mx(radius * 1.15, 220) : mx(radius * 1.1, 200)) * dpr;
        if (aR > .004) {
          strokeRad(isRT ? 'rt' : 'rb', `${grR}|${tkK}`, gx, gyR, grR, (dark ? (actWp ? 1.2 : 1.15) : sbR ? 1.25 : 1.4) * dpr, aR, mkPal);
          if (canClip) {
            clipBox(inset, inset, rw, rh, rr, () => {
              const wh = mn(rh * (sbR ? .36 : 1), (isRT ? 16 : 14) * dpr), wr = mx(grR * (dark ? .72 : .76), (dark ? 160 : 150) * dpr), wy = isRT ? -2 * dpr : h + 2 * dpr;
              const yTop = isRT ? inset : mx(0, h - wh), wa = (isRT ? (dark ? .085 : .09) : (dark ? .032 : .045)) * aR, wc = dark ? W : LB, w1 = `rgba(${wc},1)`, w0 = rz(wc);
              if (canTr) {
                ctx.globalAlpha = wa;
                const sc = isRT && isFn(ctx.scale) && wr > 0 && wh > 0;
                ctx.translate(gx, sc ? inset : wy);
                if (sc) ctx.scale(1, wh / wr);
                ctx.fillStyle = cGrad(e, isRT ? 'rwt' : 'rw', `${wr}|${dk}`, () => radG(ctx, 0, 0, wr, sc ? [0, w1, .55, `rgba(${wc},.32)`, 1, w0] : [0, w1, 1, w0]));
                ctx.fillRect(-gx, sc ? 0 : yTop - wy, w, sc ? wr : wh);
              } else {
                ctx.globalAlpha = 1;
                ctx.fillStyle = radG(ctx, gx, wy, wr, [0, rg(wc, wa), 1, w0]);
                ctx.fillRect(0, yTop, w, wh);
              }
            });
          }
          if (canS && isFn(ctx.createLinearGradient)) {
            const z0 = rz('0,0,0');
            ctx.save(); ctx.globalCompositeOperation = 'destination-in'; ctx.globalAlpha = 1;
            ctx.fillStyle = cGrad(e, isRT ? 'mkt' : 'mk', `${h}`, () =>
              addS(ctx.createLinearGradient(0, isRT ? 0 : h, 0, isRT ? h : 0), [0, '#000', .14, 'rgba(0,0,0,.76)', .3, 'rgba(0,0,0,.32)', .44, 'rgba(0,0,0,.06)', .5, z0, 1, z0])
            );
            ctx.fillRect(0, 0, w, h); ctx.restore();
          }
        }
        return resA();
      }

      const nmA = dark ? effA : mn(.92, effA * .86);
      if (dark && actWp) {
        const grW = gr * 1.16, crR = gr * .54, bgR = gr * .34;
        if (canTr && canClip && isFn(ctx.fillRect)) {
          clipBox(inset, inset, rw, rh, rr, () => {
            ctx.translate(gx, gy);
            ctx.globalAlpha = nmA;
            ctx.fillStyle = cGrad(e, 'nmf', `${bgR}`, () => radG(ctx, 0, 0, bgR, [0, rW('.11'), .55, rW('.03'), 1, W0]));
            ctx.fillRect(-bgR, -bgR, bgR * 2, bgR * 2);
          });
        }
        const mkC = (x, y, r) => radG(ctx, x, y, r, [0, W98, .26, 'rgba(250,253,255,.88)', .58, rW('.30'), 1, W0]);
        const st2 = (lw, a) => { ctx.lineWidth = lw * dpr; ctx.globalAlpha = a; ctx.stroke(); };
        strokeRad('nm', `${grW}|${tkK}`, gx, gy, grW, 4.2 * dpr, mn(1, nmA * .42), mkPal, () => {
          st2(1.85, mn(1, nmA * 1.05));
          ctx.strokeStyle = canTr ? cGrad(e, 'nmc', `${crR}`, () => mkC(0, 0, crR)) : mkC(gx, gy, crR);
          st2(1.15, nmA);
        });
      } else strokeRad('nm', `${gr}|${tkK}`, gx, gy, gr, (dark ? 1.45 : 1.55) * dpr, nmA, mkPal);
      return resA();
    };

    const isSk = (b, bs = busOf()) => !!bs?.isSkipped?.(b);
    const szOffs = new Map(), laySzOffs = new Map(), visOffs = new Map();
    const curBrSig = () => `${gh(CS + 'corners') || ''}|${gh(CS + 'theme') || ''}|${gh(CS + 'palette') || ''}|${gh('data-codex-prism-mode') || ''}`;
    const onResize = alive((arg) => {
      rstD(1);
      const es = Array.isArray(arg) && arg.length ? arg : arg?.entry?.target ? [arg.entry] : null;
      if (es) {
        const ts = new Set(es.map((x) => x?.target).filter(Boolean));
        if (ts.size) { for (const e of pB) if (ts.has(e.box)) e.br = -1; } else rstBr();
      } else rstBr();
      if (!raf && isFn(G.requestAnimationFrame) && (hasLitRim() || ptrIn())) wake();
    });
    const ensureRo = () => (busOf()?.observeSize || boxRo || !isFn(G.ResizeObserver) ? boxRo : (boxRo = new ResizeObserver(onResize)));
    const readRad = (el, fb) => {
      if (!el || !isFn(G.getComputedStyle)) return fb;
      const v = T(() => parseFloat(getComputedStyle(el).borderTopLeftRadius || ''));
      return Number.isFinite(v) && v >= 0 ? v : fb;
    };
    const spOk = (e) => !dis(e) && !isSk(e) && !e.hidden && ga(e, 'aria-hidden') !== 'true' && ga(e, 'data-state') !== 'closed' && ga(e, 'aria-expanded') !== 'false' && e.style?.display !== 'none' && e.style?.visibility !== 'hidden' && !/(?:^|\s)(?:hidden|sr-only|grid-rows-\[0fr\]|h-0|max-h-0)(?:\s|$)/.test(e.className || '');
    const inVp = (r) => !!(r && r.width >= 4 && r.height >= 4 && r.bottom > 0 && r.right > 0 && r.top < (G.innerHeight || 900) && r.left < (G.innerWidth || 1440));
    const isVis = (on, br) => on && (!br || (br.width >= 4 && br.height >= 4)) ? 1 : 0;
    const spIo = () => {
      if (busOf()?.observeVisibility || spIoI || !isFn(G.IntersectionObserver)) return spIoI;
      spIoI = T(() => new IntersectionObserver((es) => {
        if (dead()) return;
        let ch = 0;
        for (const en of es) { const t = en?.target; if (!t) continue; const on = isVis(en.isIntersecting, en.boundingClientRect); if (spVis.get(t) !== on) { spVis.set(t, on); ch = 1; } }
        if (ch) { pD = true; if (!isSuspended?.()) syncSp(0); }
      })) || null;
      return spIoI;
    };
    const scanSp = (rd) => {
      const ps = gh(CS + 'bubble') === 'prism' ? (getBubbles?.() ?? Array.from(qsa('[data-user-message-bubble]'))) : [], des = new Set(), rcs = new Map(), bus = busOf();
      if (isRimOn() && !isWB()) {
        for (let i = ps.length - 1; i >= 0 && des.size < 2; i--) {
          const e = ps[i];
          if (!spOk(e) || (spVis.has(e) && !spVis.get(e))) continue;
          if (rd && !isSk(e, bus)) { const r = gbr(e); if (!inVp(r)) continue; rcs.set(e, r); des.add(e); }
          else if (spVis.get(e) || (!rd && spOn.has(e))) des.add(e);
        }
      }
      return { ps, des, rcs };
    };
    const applySp = (ps, des) => {
      const bus = busOf(), pSet = new Set(ps), keepP = (o) => pSet.has(o) && !dis(o);
      if (bus?.observeVisibility) {
        for (const p of ps) if (!visOffs.has(p)) visOffs.set(p, bus.observeVisibility(p, (st) => {
          if (dead()) return;
          const on = isVis(st.visible, st?.detail?.boundingClientRect);
          if (spVis.get(p) !== on) { spVis.set(p, on); pD = true; syncSp(0); }
        }));
        dropMap(visOffs, keepP, (o) => spVis.delete(o));
      } else {
        const io = ps.length ? spIo() : spIoI;
        if (io) {
          for (const p of ps) if (!spObs.has(p)) T(() => { io.observe(p); spObs.add(p); });
          for (const o of [...spObs]) if (!keepP(o)) { T(() => io.unobserve?.(o)); spObs.delete(o); spVis.delete(o); }
        }
      }
      for (const s of [...spOn]) if (!des.has(s)) { spOn.delete(s); T(() => { ra(s, PB); ra(s, PM); s.style?.removeProperty?.('--ag-px'); s.style?.removeProperty?.('--ag-py'); }); }
      for (const s of des) { sA(s, PB, '1'); sA(s, PM, '1'); spOn.add(s); }
    };
    const syncSp = (rd) => { if (dead()) return; const { ps, des } = scanSp(rd); if (ps.length || spOn.size || spObs.size || visOffs.size) gM(() => { applySp(ps, des); prOrp(0); }); };

    const rfBox = (now, aRd) => {
      const bus = busOf(), bSig = curBrSig();
      if (bSig !== brSig) { brSig = bSig; rstBr(); }
      const sp = scanSp(aRd), ro = ensureRo(), prevM = new Map(), nextObs = new Set(), next = [], bSet = new Set(), bList = [];
      for (const e of pB) prevM.set(e.box, e);
      const mainBox=getActiveBox?.();
      for (const b of (mainBox?[mainBox]:qsa(`[${PB}="1"]`))) if ((!spOn.has(b) || sp.des.has(b)) && !bSet.has(b)) { bSet.add(b); bList.push(b); }
      for (const s of sp.des) if (!bSet.has(s)) { bSet.add(s); bList.push(s); }
      const trk = getTrk();
      let nextO = null;
      const pre = bList.map((box) => {
        const prev = prevM.get(box), br = prev && prev.br >= 0 ? prev.br : (aRd ? readRad(box, 10) : -1);
        return [box, prev, br, isSk(box, bus) ? null : (sp.rcs.get(box) || (aRd && gbr(box) || null))];
      });
      const oRect = trk && aRd && !isSk(trk, bus) && gbr(trk) || null;
      const mkEntry = (box, rect, prev, ip, br, mm, rb, rt) => {
        nextObs.add(box); addObs(box, szOffs, obsSet, bus, ro, onResize);
        const reuse = !!(prev?.cv?.isConnected), rim = reuse ? prev : ensureCv(box);
        return { box, rect, cv: rim?.cv || null, ctx: rim?.ctx || null, ip, mm, rb, rt, br, cl: prev ? !!prev.cl : !(rim?.cv?.width > 0 && rim?.cv?.height > 0), _s: prev?._s || '', _x: prev?._x ?? -9999, _y: prev?._y ?? -9999, _gc: (reuse && prev._gc) || null, px: prev?.px || '', py: prev?.py || '' };
      };
      gM(() => {
        if (sp.ps.length || spOn.size || spObs.size || visOffs.size) applySp(sp.ps, sp.des);
        for (const [box, prev, br, rect] of pre) {
          const isHp = !!box.classList?.contains?.('cp-home-panel');
          if (isHp && ga(box, PM) !== '1') sA(box, PM, '1');
          const mM = isHp || ga(box, PM) === '1', rf = mM ? '' : ga(box, RF), isSb = !!box.classList?.contains?.('agy-scroll-bottom');
          next.push(mkEntry(box, rect, prev, mM || isHp || isSb || box.hasAttribute('data-user-message-bubble') ? 0 : 2, br, mM, rf === 'bottom', rf === 'top'));
        }
        if (trk) nextO = mkEntry(trk, oRect, oE?.box === trk ? oE : null, 0, 999);
        pruneObs(szOffs, obsSet, ro, (el) => nextObs.has(el));
        const layNext = new Set(), addLay = (c) => { if (c && !dis(c) && !nextObs.has(c)) layNext.add(c); };
        for (const c of T(() => qsa(layoutSel)) || []) addLay(c);
        for (const b of nextObs) { addLay(T(() => b.closest?.('[data-app-shell-main-pane]'))); addLay(T(() => b.closest?.('[data-app-shell-active-page]'))); addLay(b.parentElement); }
        for (const c of layNext) addObs(c, laySzOffs, layObsSet, bus, ro, onResize);
        pruneObs(laySzOffs, layObsSet, ro, (el) => layNext.has(el));
        prOrp();
      });
      pB = next; oE = nextO; pD = false; cacheAt = now;
    };
    const rdRec = (t) => {
      const b = busOf(), rd1 = (e) => { if (e && !isSk(e.box, b)) { const r = gbr(e.box); if (r) e.rect = r; } };
      for (const e of pB) rd1(e); rd1(oE); rectAt = t || pNow() || 1;
    };
    const flushPtr = (rafNow) => {
      raf = 0;
      if (dead()) return;
      if (isH()) return shrinkRims(1);
      if (isWB()) return;
      if (dragOff()) { pD = true; return; }
      const amb = readAmb();
      if (rimOff() || amb <= 0.001) { gM(() => { prOrp(); clrAll(true); }); return; }
      const now = typeof rafNow === 'number' && rafNow > 0 ? rafNow : pNow(), minGap = +(gGap?.(now) || 0) || 0;
      if (minGap > 0 && drawAt > 0 && ptrIn() && now - drawAt < minGap - 1.2) { schedRaf(); return; }
      drawAt = now;
      const { x, y } = ptr, aRd = ptrIn(), bus = busOf(), hasRo = !!(boxRo || szOffs.size > 0), trk = getTrk();
      if (pD || !pB.length || (!hasRo && now - cacheAt > 2500) || trk !== (oE?.box || null) || pB.some((e) => { const rf = e.mm ? '' : ga(e.box, RF); return dis(e.box) || !isP(e.box) || e.rb !== (rf === 'bottom') || e.rt !== (rf === 'top') || e.cv?.isConnected === false || (aRd && (e.br < 0 || (!e.rect && !isSk(e.box, bus)))); })) {
        rfBox(now, aRd); rectAt = aRd ? now : 0;
      } else if (aRd && (!rectAt || now - rectAt >= (hasRo ? 500 : 64))) rdRec(now);
      const dark = isDk(), tk = toneKeyOf(dark);
      let compRim = null;
      const drawEntry = (e, maxR, gradR, vx, vy, minW) => {
        const r = aRd ? e.rect : null;
        let inR = false, lx = -9999, ly = -9999;
        if (r && r.width >= 4 && r.height >= 4 && (!minW || r.width >= minW)) {
          const xl = e.rb || e.rt ? 240 : maxR, yt = e.rb ? 80 : e.rt ? 340 : maxR, yb = e.rb ? 340 : e.rt ? 80 : maxR;
          if (x >= r.left - xl && x <= r.right + xl && y >= r.top - yt && y <= r.bottom + yb) { inR = true; lx = x - r.left; ly = y - r.top; }
        }
        if (!e.mm && !e.rb && !e.rt && e.box?.hasAttribute?.('data-composer-surface-variant')) {
          const st = inR && ab(ly) < 220 ? mn(1, amb * (tk === 'mono' ? 0.62 : 1)) * (1 - ab(ly) / 220) : 0;
          if (!compRim || st > compRim.strength) compRim = { localX: lx, strength: st, toneKey: tk, dark };
        }
        if (e.ctx && paintRim(e, inR, lx, ly, gradR, dark, tk, amb)) return;
        const setP = (k, cur, val) => (cur !== val ? (e.box.style.setProperty(k, val), val) : cur);
        e.px = setP(vx, e.px, inR ? `${lx.toFixed(1)}px` : '-9999px'); e.py = setP(vy, e.py, inR ? `${ly.toFixed(1)}px` : '-9999px');
      };
      gM(() => {
        const bMax = dark ? 280 : 260, bGrad = dark ? 240 : 220;
        for (const e of pB) drawEntry(e, bMax, bGrad, '--ag-px', '--ag-py', 0);
        if (oE) { drawEntry(oE, 120, 96, '--orch-px', '--orch-py', 10); sCrys?.(x, y); }
      });
      if (aRd) { dpx = x; dpy = y; } else rstP();
      emitComp(compRim); armIdle();
    };
    const schedRaf = () => { if (!raf && !isSuspended?.() && isFn(G.requestAnimationFrame)) raf = requestAnimationFrame(flushPtr); };
    const clrRaf = () => { if (raf) { isFn(G.cancelAnimationFrame) && cancelAnimationFrame(raf); raf = 0; } };
    const SB_SEL = 'aside,[data-app-shell-left-panel-appearance],[data-sidebar-navigation-root],#codex-prism-dock-host';
    let sbT = null, sbR = false, sbAt = 0;
    const inSb = (t, now) => (t && t === sbT && now - sbAt < 120) ? sbR : (sbT = t || null, sbAt = now, sbR = !!T(() => t?.closest?.(SB_SEL)));
    const farRect = (e, d, px0 = ptr.x, py0 = ptr.y) => { const r = e?.rect; return !!(r && !dis(e.box) && (r.width < 4 || r.height < 4 || px0 < r.left - d || px0 > r.right + d || py0 < r.top - d || py0 > r.bottom + d)); };
    const farAll = (px0 = ptr.x, py0 = ptr.y) => rectAt > 0 && pB.every((e) => e.cl && farRect(e, 360, px0, py0)) && (!oE || (oE.cl && farRect(oE, 200, px0, py0)));
    const onPointerMove = (ev) => {
      if (dead() || isWB()) return;
      const x = +ev.clientX, y = +ev.clientY;
      ptr.x = x; ptr.y = y;
      if (dragOff()) { pD = true; return; }
      const now = pNow(), rimOn = isRimOn();
      if (inSb(ev?.target, now)) { ptr.x = ptr.y = -9999; rstP(); if (rimOn && hasLitRim()) schedRaf(); else clrRaf(); onAct?.(now); return; }
      if (rimOn && !raf) {
        if (!pD && dpx > -9000 && ab(x - dpx) < 0.5 && ab(y - dpy) < 0.5) { onAct?.(now); return; }
        const idleBoxes = !pD && !hasLitRim() && ((pB.length > 0 && farAll(x, y)) || (!pB.length && !oE && !getTrk() && cacheAt > 0 && now - cacheAt < 2500));
        if (!idleBoxes) schedRaf();
      }
      onAct?.(now);
    };
    const onLeave = alive(() => { if (!isWB()) { ptr.x = ptr.y = -9999; rstP(); schedRaf(); } });
    const onVis = alive(() => { if (isH()) hidRim(); else if (!isWB() && isRimOn() && ptrIn()) { drawAt = 0; rstP(); schedRaf(); } });
    const onWinBlur = alive(offRim), syncBusRects = alive(() => { if (canDraw() && !rectAt) rdRec(); });
    const ancOf = (a, b) => { if (!a || !b) return false; if (isFn(a.contains)) return a.contains(b); for (let c = b; c; c = c.parentElement) if (c === a) return true; return false; };
    const isRootT = (t, d, w) => !t || t === d || t === d?.documentElement || t === d?.body || t === w;
    const onScroll = alive((ev) => {
      if (isSuspended?.()) { pD = true; return; }
      const t = ev?.target, d = getDoc(), w = winOf(d);
      if (!isRootT(t, d, w) && !pB.some((e) => ancOf(t, e?.box)) && !ancOf(t, oE?.box)) return;
      rstD(); if (!canDraw() || (!pB.length && !oE) || (!hasLitRim() && !oE && pB.every((e) => dis(e.box)))) return;
      const bus = busOf(); if (bus?.measure) bus.measure('rim:rects', syncBusRects); schedRaf();
    });
    const ANIM_IGN = '.cp-smooth-caret,[data-lexical-editor="true"],[contenteditable="true"],.cp-crab,[aria-busy="true"]';
    const GEOM_TR = /^(?:width|height|(?:max|min)-(?:width|height)|padding|margin|border-(?:width|top-width|right-width|bottom-width|left-width|radius)|flex|grid|inset|top|left|right|bottom|transform|translate|scale)(?:-|$)/i;
    const onAnimEnd = (ev) => {
      if (dead()) return;
      const pName = ev?.type === 'transitionend' ? (ev.propertyName || '') : '';
      if (pName && (!GEOM_TR.test(pName) || /color/i.test(pName))) return;
      const t = ev?.target, d = getDoc();
      if (isRootT(t, d, null) || (t.nodeType !== undefined && t.nodeType !== 1) || t.classList?.contains?.('cp-smooth-caret') || T(() => t.closest?.(ANIM_IGN))) return;
      const hit = (b) => !!(b && (b === t || ancOf(t, b))), inB = (b) => !!(b && b !== t && ancOf(b, t));
      const anyL = (it) => { for (const c of it) if (!dis(c) && (c === t || ancOf(t, c) || ancOf(c, t))) return true; return false; };
      let layHit = false;
      if (!pB.some((e) => hit(e?.box)) && !hit(oE?.box) && (pB.some((e) => inB(e?.box)) || inB(oE?.box) || !(layHit = anyL(laySzOffs.keys()) || anyL(layObsSet)))) return;
      if (/border.*radius/i.test(pName)) { for (const e of pB) if (hit(e?.box)) e.br = -1; pD = true; }
      const wakeOk = hasLitRim() || (ptrIn() && (layHit || /transform|translate|scale/i.test(pName) || !farAll()) && canDraw());
      rstD(); if (wakeOk) wake();
    };
    const invalidateGeometry = alive(() => { rstD(1); drawAt = 0; if (!offOrHide() && (ptrIn() || hasLitRim())) schedRaf(); });
    const bindEv = (m) => {
      const d = getDoc(), w = winOf(d);
      if (d?.[m]) for (const [t, f, o] of [['visibilitychange', onVis], ['transitionend', onAnimEnd, CAP], ['animationend', onAnimEnd, CAP]]) d[m](t, f, o);
      d?.documentElement?.[m]?.('pointerleave', onLeave);
      if (w?.[m]) for (const [t, f, o] of [['blur', onWinBlur], ['scroll', onScroll, CAP], ['resize', onResize, CAP], ['codex-prism-wp-vars-updated', onWpVars], ['codex-prism-composer-geom-dirty', invalidateGeometry]]) w[m](t, f, o);
    };
    readWpSpec(); bindEv('addEventListener');
    const clrSb = () => { sbT = null; sbAt = 0; }, discObs = (o) => { if (o) T(() => o.disconnect()); return null; };
    const offOrHide = () => (isH() ? (hidRim(), 1) : !isRimOn() ? (gM(() => { prOrp(0); offRim(); }), 1) : 0);
    const invalidateMetrics = () => { rstD(1); rstBr(); readWpSpec(); if (!dead()) gM(() => { prOrp(); if (isH()) hidRim(); else if (!isRimOn()) offRim(); else wake(); }); };
    const mountMissing = () => { let n = 0; const mainBox=getActiveBox?.(); for (const b of (mainBox?[mainBox,...spOn]:qsa(`[${PB}="1"]`))) if (!dis(b) && ga(b, CV_A) !== '1') { ensureCv(b); n = 1; } return n; };
    const mountNewBoxes = () => { rstD(1); if (!dead() && !offOrHide()) gM(() => { prOrp(0); mountMissing(); if (!isWB() && !dragOff() && (ptrIn() || hasLitRim())) { drawAt = 0; schedRaf(); } }); };
    const rescanNow = () => { rstD(1); clrSb(); readWpSpec(); if (!dead() && !offOrHide()) { const now = pNow(); rfBox(now, ptrIn()); rectAt = ptrIn() ? now : 0; wake(); } };
    const markDirty = (deferRaf) => { pD = true; rectAt = 0; clrSb(); rstBr(); rstP(); if (dead()) return; if (deferRaf && raf) { clrRaf(); schedRaf(); } syncSp(0); gM(() => { prOrp(0); if (!isRimOn()) return offRim(); if (!deferRaf && canDraw() && mountMissing()) { rectAt = drawAt = 0; schedRaf(); } }); };
    const teardown = () => {
      clrRaf(); emitComp(null); bindEv('removeEventListener'); shrinkRims(1); trkCvs.clear(); clrSb(); rectAt = 0;
      clrOffs(szOffs); clrOffs(laySzOffs); boxRo = discObs(boxRo); obsSet.clear(); layObsSet.clear();
      clrOffs(visOffs); spIoI = discObs(spIoI); spObs.clear(); spVis.clear();
      for (const s of spOn) T(() => { ra(s, PB); ra(s, PM); }); spOn.clear();
      const d = getDoc(); if (d) { qsa(CV_S).forEach?.((n) => n.remove?.()); qsa(`[${CV_A}]`).forEach?.((e) => ra(e, CV_A)); }
      pB = []; oE = wpSpec = null; wpSig = ''; wpPend = 0; rstP();
    };
    return { onPointerMove, cancelPendingRaf: clrRaf, pauseForOverlay: () => { if (!dead() && isWB()) offRim(); }, teardown, markDirty, invalidateMetrics, invalidateGeometry, mountNewBoxes, rescanNow, refreshWpSpec: onWpVars, getLastPointerPos: () => ptr };
  }
  return { createPrismRimCanvasController };
})(window);
