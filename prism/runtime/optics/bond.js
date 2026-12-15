/* Obsidian Prism © 2026 RMvdesi · GPL-3.0-only · RMvdesi/obsidian-prism @ 7a8f205
 * Adapted for Codex Prism, 2026-12-14. Private renderer scope and Codex DOM bindings. */
const bondCore = (function (G) {
  'use strict';

  const STORAGE_KEY = 'codex-prism:mascot-bond-v1';
  const EVENT_NAME = 'codex-prism:mascot-bond-updated';
  const PET_SPECIES = Object.freeze(['clawd', 'cat', 'dragon', 'whale']);
  const PET_SET = new Set(PET_SPECIES);
  const { isFinite: isFin } = Number;
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isFn = (v) => typeof v === 'function';

  const BOND_LEVELS = Object.freeze([
    Object.freeze({ lv: 1, minXp: 0, titleKey: 'mascotBondLv1' }),
    Object.freeze({ lv: 2, minXp: 30, titleKey: 'mascotBondLv2' }),
    Object.freeze({ lv: 3, minXp: 90, titleKey: 'mascotBondLv3' }),
    Object.freeze({ lv: 4, minXp: 200, titleKey: 'mascotBondLv4' }),
    Object.freeze({ lv: 5, minXp: 360, titleKey: 'mascotBondLv5' }),
  ]);

  const entry = (id, cat, xp, cdMs, extra = null) =>
    Object.freeze({ id, cat, xp, cdMs, titleKey: `mc_${id}_t`, hintKey: `mc_${id}_h`, ...(extra || {}) });

  const CODEX_CATALOG = Object.freeze([
    entry('poke', 'direct', 4, 2500),
    entry('pet', 'direct', 6, 4000),
    entry('feed_donut', 'direct', 12, 8000),
    entry('feed_coffee', 'direct', 12, 8000),
    entry('sleep_wake', 'direct', 5, 5000),
    entry('tower_stack', 'direct', 10, 12000),
    entry('toss_angry', 'direct', 3, 10000),
    entry('chroma_cat', 'direct', 15, 30000, { secret: true, species: Object.freeze(['cat']) }),
    entry('typing_punct', 'workflow', 3, 8000),
    entry('send_salute', 'workflow', 4, 5000),
    entry('slash_theater', 'workflow', 8, 10000),
    entry('camp_handoff', 'workflow', 4, 6000),
    entry('code_copied', 'workflow', 5, 8000),
    entry('ripple_gaze', 'workflow', 3, 12000),
    entry('task_complete', 'ecosystem', 8, 15000),
    entry('files_changed', 'ecosystem', 5, 12000),
    entry('drag_social', 'ecosystem', 6, 15000),
    entry('mini_crabs', 'ecosystem', 10, 30000),
  ]);
  const CODEX_BY_ID = Object.fromEntries(CODEX_CATALOG.map((e) => [e.id, e]));

  function normalizeSpecies(sp) {
    if (typeof sp !== 'string') return null;
    if (sp === 'crab') return 'clawd';
    return PET_SET.has(sp) ? sp : null;
  }

  function resolveBondLevel(xp) {
    const val = isFin(Number(xp)) ? Math.max(0, Number(xp)) : 0;
    let idx = 0;
    for (let i = 1; i < BOND_LEVELS.length; i++) if (val >= BOND_LEVELS[i].minXp) idx = i;
    const cur = BOND_LEVELS[idx], nxt = BOND_LEVELS[idx + 1] || null;
    const progress = nxt ? Math.max(0, Math.min(1, (val - cur.minXp) / (nxt.minXp - cur.minXp))) : 1;
    return { lv: cur.lv, titleKey: cur.titleKey, minXp: cur.minXp, nextMinXp: nxt ? nxt.minXp : null, xp: val, progress };
  }

  function resolveStorage(winOrStorage, opts) {
    if (opts && opts.storage !== undefined) return opts.storage;
    try {
      if (winOrStorage && isFn(winOrStorage.getItem)) return winOrStorage;
      if (winOrStorage && winOrStorage.localStorage) return winOrStorage.localStorage;
      if (G && G.localStorage) return G.localStorage;
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch {}
    return null;
  }

  const emptyRaw = () => ({ v: 1, pets: { clawd: { xp: 0 }, cat: { xp: 0 }, dragon: { xp: 0 }, whale: { xp: 0 } }, codex: {} });

  function parseRaw(st) {
    const base = emptyRaw();
    try {
      const raw = st?.getItem?.(STORAGE_KEY);
      if (typeof raw !== 'string' || !raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.v !== 1) return base;
      for (const sp of PET_SPECIES) {
        const xp = Number(parsed.pets?.[sp]?.xp);
        if (isFin(xp) && xp > 0) base.pets[sp].xp = Math.floor(xp);
      }
      if (parsed.codex && typeof parsed.codex === 'object' && !Array.isArray(parsed.codex)) {
        for (const [id, rec] of Object.entries(parsed.codex)) {
          if (!hasOwn(CODEX_BY_ID, id) || !rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
          const nRaw = Number(rec.n), n = isFin(nRaw) && nRaw > 0 ? Math.floor(nRaw) : 0;
          const allowed = CODEX_BY_ID[id].species, p = [];
          if (Array.isArray(rec.p)) {
            for (const item of rec.p) {
              const sp = normalizeSpecies(item);
              if (sp && (!allowed || allowed.includes(sp)) && !p.includes(sp)) p.push(sp);
            }
          }
          if (n > 0 || p.length > 0) base.codex[id] = { n, p };
        }
      }
    } catch {}
    return base;
  }

  function cloneSnapshot(state) {
    const pets = {}, codex = {};
    for (const sp of PET_SPECIES) pets[sp] = { xp: state.pets[sp]?.xp || 0 };
    for (const e of CODEX_CATALOG) {
      const rec = state.codex[e.id];
      if (rec && (rec.n > 0 || rec.p.length > 0)) codex[e.id] = { n: rec.n, p: rec.p.slice() };
    }
    return { v: 1, pets, codex };
  }

  const LIVE_STORES = typeof WeakMap === 'function' ? new WeakMap() : null;

  function mergeDeltasInto(base, deltas) {
    for (const d of deltas) {
      for (const sp of Object.keys(d.pets)) {
        if (base.pets[sp]) base.pets[sp].xp += d.pets[sp];
      }
      for (const id of Object.keys(d.codex)) {
        const c = d.codex[id];
        const tgt = base.codex[id] || (base.codex[id] = { n: 0, p: [] });
        tgt.n += c.n;
        for (const sp of c.p) if (!tgt.p.includes(sp)) tgt.p.push(sp);
      }
    }
    return base;
  }

  function readSnapshot(win, opts) {
    const st = resolveStorage(win, opts);
    const base = parseRaw(st);
    const active = st && LIVE_STORES ? LIVE_STORES.get(st) : null;
    if (active && active.size) mergeDeltasInto(base, [...active].map((s) => s.getDeltas()));
    return cloneSnapshot(base);
  }

  function createBondStore(win, opts = {}) {
    const st = resolveStorage(win, opts);
    const getNow = isFn(opts.nowFn) ? opts.nowFn : () => Date.now();
    const doc = opts.document || win?.document || null;
    let state = parseRaw(st);
    const deltaPets = Object.create(null);
    const deltaCodex = Object.create(null);
    const lastByKey = new Map();
    let dirty = false, saveTimer = 0, disposed = false;

    const resetDeltas = () => {
      for (const k of Object.keys(deltaPets)) delete deltaPets[k];
      for (const k of Object.keys(deltaCodex)) delete deltaCodex[k];
    };
    const getDeltas = () => ({ pets: deltaPets, codex: deltaCodex });
    const regEntry = { getDeltas };
    if (st && LIVE_STORES) {
      let set = LIVE_STORES.get(st);
      if (!set) { set = new Set(); LIVE_STORES.set(st, set); }
      set.add(regEntry);
    }
    const writeNow = () => {
      try {
        const latest = mergeDeltasInto(parseRaw(st), [getDeltas()]);
        state = latest;
        resetDeltas();
        st?.setItem?.(STORAGE_KEY, JSON.stringify({ v: 1, pets: state.pets, codex: state.codex }));
      } catch {}
    };
    const clearTimer = (id) => {
      if (!id) return 0;
      try { if (typeof clearTimeout === 'function') clearTimeout(id); } catch {}
      return 0;
    };
    const flush = () => {
      saveTimer = clearTimer(saveTimer);
      if (!dirty) return false;
      dirty = false;
      writeNow();
      return true;
    };
    const scheduleSave = () => {
      dirty = true;
      saveTimer = clearTimer(saveTimer);
      if (typeof setTimeout === 'function') {
        saveTimer = setTimeout(() => { saveTimer = 0; if (dirty) { dirty = false; writeNow(); } }, 2500);
        if (saveTimer && isFn(saveTimer.unref)) saveTimer.unref();
      }
    };
    const emitUpdate = (detail) => {
      if (isFn(opts.onChange)) try { opts.onChange(detail); } catch {}
      try {
        const CEv = win?.CustomEvent || (typeof CustomEvent === 'function' ? CustomEvent : null);
        if (CEv && isFn(win?.dispatchEvent)) win.dispatchEvent(new CEv(EVENT_NAME, { detail }));
      } catch {}
    };
    const getSnapshot = () => {
      const hasD = Object.keys(deltaPets).length || Object.keys(deltaCodex).length;
      return hasD ? cloneSnapshot(mergeDeltasInto(parseRaw(st), [getDeltas()])) : cloneSnapshot(state);
    };

    const record = (entryId, speciesOrList = [], nowMs) => {
      const item = hasOwn(CODEX_BY_ID, entryId) ? CODEX_BY_ID[entryId] : null;
      if (!item || disposed) return { ok: false, entryId, xpGained: 0, discoveredNew: false, leveledUpSpecies: [], grantedBySpecies: {} };
      const tNow = nowMs !== undefined && isFin(Number(nowMs)) ? Number(nowMs) : getNow();
      const rec = state.codex[entryId] || (state.codex[entryId] = { n: 0, p: [] });
      const dRec = deltaCodex[entryId] || (deltaCodex[entryId] = { n: 0, p: [] });
      const wasDiscovered = rec.n > 0 || rec.p.length > 0;
      rec.n += 1;
      dRec.n += 1;
      const list = Array.isArray(speciesOrList) ? speciesOrList : speciesOrList ? [speciesOrList] : [];
      const uniqueSp = [];
      for (const rawSp of list) {
        const sp = normalizeSpecies(rawSp);
        if (sp && (!item.species || item.species.includes(sp)) && !uniqueSp.includes(sp)) uniqueSp.push(sp);
      }
      let xpGained = 0, discoveredNew = !wasDiscovered;
      const leveledUpSpecies = [], grantedBySpecies = {};
      for (const sp of uniqueSp) {
        const pet = state.pets[sp], prevLv = resolveBondLevel(pet.xp).lv, cdKey = `${entryId}:${sp}`;
        const firstForSp = !rec.p.includes(sp);
        if (firstForSp) { rec.p.push(sp); if (!dRec.p.includes(sp)) dRec.p.push(sp); discoveredNew = true; }
        const lastAt = lastByKey.get(cdKey);
        if (item.xp > 0 && (firstForSp || lastAt === undefined || tNow - lastAt >= item.cdMs)) {
          pet.xp += item.xp; deltaPets[sp] = (deltaPets[sp] || 0) + item.xp;
          xpGained += item.xp; grantedBySpecies[sp] = item.xp; lastByKey.set(cdKey, tNow);
        }
        if (resolveBondLevel(pet.xp).lv > prevLv) leveledUpSpecies.push(sp);
      }
      scheduleSave();
      const res = { ok: true, entryId, xpGained, discoveredNew, leveledUpSpecies, grantedBySpecies };
      emitUpdate({ ...res, snapshot: getSnapshot() });
      return res;
    };

    const onVis = () => { try { if (doc?.hidden) flush(); } catch {} };
    const onHide = () => { flush(); };
    if (doc && isFn(doc.addEventListener)) doc.addEventListener('visibilitychange', onVis);
    if (win && isFn(win.addEventListener)) win.addEventListener('pagehide', onHide);

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      flush();
      if (st && LIVE_STORES) {
        const set = LIVE_STORES.get(st);
        if (set) { set.delete(regEntry); if (!set.size) LIVE_STORES.delete(st); }
      }
      if (doc && isFn(doc.removeEventListener)) try { doc.removeEventListener('visibilitychange', onVis); } catch {}
      if (win && isFn(win.removeEventListener)) try { win.removeEventListener('pagehide', onHide); } catch {}
    };
    return { record, flush, getSnapshot, dispose };
  }

  const INTERACTION_TO_CODEX = {
    chromaAwaken: 'chroma_cat', chromaRest: 'chroma_cat', sleepWakeGrumpy: 'sleep_wake',
    feedCoffee: 'feed_coffee', feedDonut: 'feed_donut', 'aura-complete': 'task_complete',
    crabBump: 'mini_crabs', crabPass: 'mini_crabs', dragBump: 'drag_social',
    dragPass: 'drag_social', ballisticBump: 'drag_social', bump: 'drag_social',
  };

  function pulseStageActors(res, mains, now) {
    if (!res || (!res.discoveredNew && !res.leveledUpSpecies?.length) || !Array.isArray(mains)) return;
    const lvSet = new Set(res.leveledUpSpecies || []);
    const hitSet = new Set(lvSet.size ? res.leveledUpSpecies : Object.keys(res.grantedBySpecies || {}));
    for (const a of mains) {
      if (a && hitSet.has(a.kind) && (!a.sym || now >= a.symUntil)) {
        a.sym = lvSet.has(a.kind) ? 'heart' : 'spark';
        a.symUntil = now + 1100;
      }
    }
  }

  function recordStageInteraction(store, type, pair, now, ctx) {
    if (!store || !type) return null;
    const t = String(type);
    const id = INTERACTION_TO_CODEX[t]
      || (t.startsWith('slash:') ? 'slash_theater'
        : t.startsWith('effort-tier:') ? 'camp_handoff'
        : (t === 'leapfrog' || t === 'autoPerch' || t === 'greetTurn') ? 'drag_social' : null);
    if (!id) return null;
    let sp;
    if (id === 'chroma_cat') sp = 'cat';
    else if (id === 'task_complete' || id === 'mini_crabs') sp = ctx.mK();
    else if (id === 'slash_theater' || id === 'camp_handoff') sp = ctx.wK();
    else if (id === 'drag_social') {
      const parts = String(pair || '').split(/->|-/).map(normalizeSpecies).filter(Boolean);
      if (parts.length < 2) return null;
      sp = parts;
    } else sp = pair;
    const res = store.record(id, sp, now);
    pulseStageActors(res, ctx.mains(), now);
    return res;
  }

  function mountRigBond(win, cfg) {
    const store = createBondStore(win, { storage: cfg.storage, nowFn: cfg.nowFn });
    const mK = () => cfg.mains().map((a) => a.kind);
    const wK = () => { const w = cfg.workers(); return (w.length ? w : cfg.mains()).map((a) => a.kind); };
    const tK = (id) => cfg.tower(id).map(cfg.ent).filter((e) => e && !cfg.isMini(e)).map((e) => e.kind);
    const rb = (id, spMode, now = cfg.nowFn()) => {
      const sp = spMode === 0 || spMode === undefined ? mK()
        : spMode === 1 ? wK()
        : typeof spMode === 'string' && spMode.startsWith('t:') ? tK(spMode.slice(2)) : spMode;
      const res = store.record(id, sp, now);
      pulseStageActors(res, cfg.mains(), now);
      return res;
    };
    const ri = (type, pair, now) => recordStageInteraction(store, type, pair, now, { mK, wK, mains: cfg.mains });
    return { rb, ri, state: store.getSnapshot, flush: store.flush, dispose: store.dispose };
  }


  return {
    STORAGE_KEY, EVENT_NAME, PET_SPECIES, BOND_LEVELS, CODEX_CATALOG,
    normalizeSpecies, resolveBondLevel, readSnapshot, createBondStore, mountRigBond,
  };
})(window);
