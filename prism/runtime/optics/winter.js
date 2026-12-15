/* Obsidian Prism © 2026 RMvdesi · GPL-3.0-only · RMvdesi/obsidian-prism @ 7a8f205
 * Adapted for Codex Prism, 2026-12-14. Private renderer scope and Codex DOM bindings. */
const winterDecor = (function (G) {
  'use strict';

  const STATIC_POSES = new Set(['idle', 'sleep', 'loaf', 'peek', 'flat', 'sulk', 'gaze']);
  const HAT_HIDE_POSES = new Set(['siren', 'onFire', 'slashGoal', 'slashBoost', 'slashGrill', 'slashLearnBulb', 'rickroll']);

  // Palette keys reuse SHARED_PROP_PALETTE already inside PALETTES.clawd:
  // R:#ff3b4f bright red, r:#cc4f45 coral red, x:#b3312a deep red shade,
  // w:#fbf8f1 warm snow fur, V:#fff1dc cream pom-pom highlight,
  // E:#d6e8ff icy snow bright, a:#c6d9f7 ice blue tint, b:#cfe3ee snow shade,
  // y:#e8b64a warm gold accent
  const HAT_ROWS_A = Object.freeze([
    '....RRRRr....',
    '...RRrrrrrxV.',
    '..RRrrrrrxxwV',
    '.wVwwwwwwwbw.',
  ]);
  const HAT_ROWS_B = Object.freeze([
    '....RRRRr..V.',
    '...RRrrrrrxwV',
    '..RRrrrrrxx..',
    '.wVwwwwwwwbw.',
  ]);
  const HAT_CRYSTAL_ROWS = Object.freeze([
    '..RRr....xwV.',
    '.wVwwwwwwwbw.',
  ]);

  const SHELL_SNOW_STD = Object.freeze(['E..........E']);
  const SHELL_SNOW_SQUASH = Object.freeze(['E..........E']);
  const SHELL_SNOW_FLAT = Object.freeze(['E...aE..E..E']);

  const CLAW_SNOW_L_STUB = Object.freeze({ rows: Object.freeze(['E']), ox: 0, oy: 5 });
  const CLAW_SNOW_R_STUB = Object.freeze({ rows: Object.freeze(['E']), ox: 15, oy: 5 });
  const CLAW_SNOW_L_OPEN = Object.freeze({ rows: Object.freeze(['E']), ox: 0, oy: 4 });
  const CLAW_SNOW_R_OPEN = Object.freeze({ rows: Object.freeze(['E']), ox: 15, oy: 4 });

  const SCARF_STD_A = Object.freeze([
    '.rrRryrrRrrr.',
    '..xxxxxxxxR..',
    '..........rR.',
    '...........y.',
  ]);
  const SCARF_STD_B = Object.freeze([
    '.rrRryrrRrrr.',
    '..xxxxxxxxRr.',
    '...........Ry',
  ]);
  const SCARF_SQUASH_A = Object.freeze([
    '.rrRryrrRrrr.',
    '..xxxxxxxxRy.',
  ]);
  const SCARF_SQUASH_B = Object.freeze([
    '.rrRryrrRrrr.',
    '..xxxxxxxxrRy',
  ]);

  const LAYER_CACHE = new Map();
  const cachedLayer = (key, rows, ox, oy) => {
    let hit = LAYER_CACHE.get(key);
    if (!hit) {
      hit = Object.freeze({ rows, ox, oy });
      LAYER_CACHE.set(key, hit);
    }
    return hit;
  };

  // All patterns share the pixel palette of the existing sprites. Anchor
  // them to each pose's silhouette, then let the rig draw faces and props.
  const outfits = {
    cat: {
      // Cherry ear warmers, a striped rose scarf and a gold bell.
      top:['....HHHHHHHH....','...HP......PH...','..HP........PH..','.wHp........pHw.','.pPH........HPp.','..P..........P..'],
      neck:['wwpPHppHPpww','PPPHHyyHHPPP','..pP.yV.....','..HP........'],
      alt:['wwpPHppHPpww','PPPHHyyHHPPP','.pP..yV.....','.HP.........'],
    },
    dragon: {
      // Amber aviator visor nestled between the horns, pine scarf.
      top:['....yyyy.yyyy...','...nVYwYyVYwYn..','....YYYY.YYYY...'],
      neck:['SSWSSWyySWSS','SSSSSyySSSSS','.........SW.','.........WS.'],
      alt:['SSWSSWyySWSS','SSSSSyySSSSS','..........SW','..........WS'],
    },
    whale: {
      // Knitted saffron watch cap and a cream sailor tie.
      top:['......Vw........','.....wVw........','....yyyyy.......','...YyYyYyy......','..wwVwwVwww.....'],
      neck:['.wVwwrRwwVw.','....wrxw....','.....rR.....'],
      alt:['.wVwwrRwwVw.','....wrxw....','....rR......'],
    },
  };
  function companionLayers({kind,poseKey,body,reduced,tickIdx,hasTopProp}) {
    const art=outfits[kind];
    if(!art || !body?.rows?.length)return null;
    const h=body.rows.length, x=body.ox+Math.floor(body.rows[0].length/2), y=body.oy;
    if(h<4)return null;
    const parts=[];
    const key=kind+':'+x+':'+y+':'+h;
    const sway=!reduced && !STATIC_POSES.has(poseKey) && (Math.floor(tickIdx/2)&1);
    if(!hasTopProp && !HAT_HIDE_POSES.has(poseKey)) {
      const offset=kind==='cat'?3:kind==='dragon'?1:0;
      parts.push(cachedLayer('top:'+key,art.top,x-8,y-art.top.length+offset));
    }
    if(h>=6){
      const scarf=sway?art.alt:art.neck;
      const neckY=y+h-(kind==='whale'?4:2);
      // Sleeping cats tuck their feet underneath. Keep the scarf above ground.
      const rows=Math.max(1,Math.min(scarf.length,10-neckY));
      const id='neck:'+key+':'+Number(sway);
      parts.push(LAYER_CACHE.get(id) || cachedLayer(id,scarf.slice(0,rows),x-6,neckY));
    }
    return parts;
  }
  function buildWinterLayers(ctx = {}) {
    if (ctx.kind !== 'clawd') return companionLayers(ctx);

    const poseKey = String(ctx.poseKey || 'idle');
    const bodyKey = String(ctx.bodyKey || 'stand');
    const body = ctx.body || null;
    const bodyTopY = Number.isFinite(body?.oy) ? body.oy : 0;
    const bodyH = Array.isArray(body?.rows) && body.rows.length ? body.rows.length : 8;
    const bodyBottomY = bodyTopY + bodyH - 1;
    const dx = bodyKey === 'leanR' ? 1 : bodyKey === 'leanL' ? -1 : 0;
    const sway = !ctx.reduced && !STATIC_POSES.has(poseKey) ? (Math.floor((Number(ctx.tickIdx) || 0) / 2) & 1) : 0;

    const layers = [];

    // 1) Shell shoulder snow dust (aligned to top edge, strictly above eye rows)
    if (bodyKey === 'flat') {
      layers.push(cachedLayer(`sf:${bodyTopY}`, SHELL_SNOW_FLAT, 2, bodyTopY));
    } else if (bodyKey === 'squash' || bodyKey === 'squash2') {
      layers.push(cachedLayer(`sq:${bodyTopY}`, SHELL_SNOW_SQUASH, 2, bodyTopY));
    } else {
      layers.push(cachedLayer(`ss:${dx}:${bodyTopY}`, SHELL_SNOW_STD, 2 + dx, bodyTopY));
    }

    // 2) Claw top-edge snow caps (follow resting/open claw geometry; hidden when claws wave overhead)
    if (ctx.clawLKey === 'stub' || ctx.clawLKey === 'front') layers.push(CLAW_SNOW_L_STUB);
    else if (ctx.clawLKey === 'open') layers.push(CLAW_SNOW_L_OPEN);

    if (ctx.clawRKey === 'stub' || ctx.clawRKey === 'front') layers.push(CLAW_SNOW_R_STUB);
    else if (ctx.clawRKey === 'open') layers.push(CLAW_SNOW_R_OPEN);

    // 3) Warm red scarf with gold accent & subtle tail sway (strictly below eyes & mouth)
    if (bodyKey !== 'flat' && bodyKey !== 'peek' && bodyH >= 6) {
      const scarfY = bodyBottomY - 1;
      if (bodyH >= 8) {
        layers.push(cachedLayer(`sc:${dx}:${scarfY}:${sway}`, sway ? SCARF_STD_B : SCARF_STD_A, 2 + dx, scarfY));
      } else {
        layers.push(cachedLayer(`scq:${scarfY}:${sway}`, sway ? SCARF_SQUASH_B : SCARF_SQUASH_A, 2, scarfY));
      }
    }

    // 4) Playful pixel Santa hat with fluffy fur trim & pom-pom (avoids head-top prop clashes)
    if (bodyKey !== 'flat' && !HAT_HIDE_POSES.has(poseKey)) {
      if (ctx.crystal) {
        layers.push(cachedLayer(`hc:${dx}:${bodyTopY - 2}`, HAT_CRYSTAL_ROWS, 2 + dx, bodyTopY - 2));
      } else {
        layers.push(cachedLayer(`ht:${dx}:${bodyTopY - 4}:${sway}`, sway ? HAT_ROWS_B : HAT_ROWS_A, 2 + dx, bodyTopY - 4));
      }
    }

    return layers;
  }

  return Object.freeze({
    buildWinterLayers,
    HAT_HIDE_POSES,
    STATIC_POSES,
  });
})(window);
