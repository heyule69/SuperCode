/* SuperCode adaptation · 2026-12-14 · GPL-3.0-only · see ../NOTICE */
/* Local landscape plates · Codex Prism · GPL-3.0-only · 2026-12-14
 * A deterministic sky, terrain and water pass. The same composition is used for
 * gallery tiles and full-size plates, with no network or binary assets. */
const landscapePalettes = {
  aurora: ['#050e24','#123556','#60d7bb','#b3ead0','#273355','#102239','#071124'],
  ember:  ['#221c48','#935579','#f3a378','#ffe4ac','#754157','#44223f','#1c192f'],
  moon:   ['#090a22','#302f68','#887ac8','#d8c8fa','#494777','#252652','#0d1331'],
  mist:   ['#92afbe','#d1dddf','#ffedcf','#fffae8','#98a5a2','#587679','#29434e'],
  dune:   ['#b4c4df','#f3cebc','#ffe6bb','#fffcde','#de996e','#bd6e50','#7d3b42'],
  lagoon: ['#09314e','#127f94','#9ddccb','#f5fada','#387581','#114b61','#072b43'],
};
const sceneCache = new Map();
function sceneImage(id, large = false) {
  if (id === 'twilight') return twilight;
  if (id === 'tide') return tide;
  if (id === 'local') {
    const image = localStorage.getItem('supercode.wallpaper.image');
    return image?.startsWith('data:image/webp;base64,') ? image : '';
  }
  const key = id + large;
  if (sceneCache.has(key)) return sceneCache.get(key);
  const colors = landscapePalettes[id];
  if (!colors) return '';
  const canvas = doc.createElement('canvas');
  const w = canvas.width = large ? 1920 : 336;
  const h = canvas.height = large ? 1080 : 189;
  const g = canvas.getContext('2d', { alpha: false });
  const night = ['moon', 'aurora', 'ember'].includes(id);
  const lake = ['aurora', 'moon', 'lagoon'].includes(id);
  const soft = id === 'dune';
  let seed = 901 + catalogs.scenes.indexOf(id) * 303;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  const circle = (x,y,r,fill) => {
    g.beginPath(); g.arc(x,y,r,0,2 * Math.PI); g.fillStyle = fill; g.fill();
  };
  const gradient = (x,y,r,c) => {
    const gr = g.createRadialGradient(x,y,0,x,y,r);
    gr.addColorStop(0,c); gr.addColorStop(1,c.slice(0,7) + '00');
    circle(x,y,r,gr);
  };
  g.scale(w / 1600, h / 900);
  const sky = g.createLinearGradient(0,0,0,630);
  [0,.54,.92,1].forEach((v,i) => sky.addColorStop(v, colors[i]));
  g.fillStyle = sky; g.fillRect(0,0,1600,900);
  const sx = ['mist','moon','ember'].includes(id) ? 1160 : 492;
  const sy = id === 'moon' ? 229 : id === 'ember' ? 474 : 322;
  if (night) for (let i = 0; i < 430; i++) {
    const x = random()*1600, y = random()*513;
    g.globalAlpha = (1-y/516)*random();
    circle(x,y,random()**4 * 1.7+.5,'#f6f3fa');
  }
  g.globalAlpha = 1;
  if (id === 'aurora') {
    g.globalCompositeOperation = 'screen';
    for (let a = 0; a < 2; a++) {
      for (let x = 0; x < 1600; x += 2) {
        const t = x / 1600;
        const b = 420 - 220*t + 98*Math.sin(t*6+1+a) + 54*Math.sin(t*10+a) + 60*a;
        const l = 136 + 186*Math.sin(t*7+1)**2 + random()*34;
        const col = a ? '#8184ff' : '#25e1b2';
        const gl = g.createLinearGradient(0,b-l,0,b+60);
        gl.addColorStop(0,col+'00');gl.addColorStop(.8,col+'bb');gl.addColorStop(1,col+'00');
        g.globalAlpha = (.65 + .35*random()) * (a ? .45 : .86);
        g.fillStyle=gl;g.fillRect(x,b-l,2.2,l+60);
      }
    }
    g.globalCompositeOperation = 'source-over';g.globalAlpha = 1;
  } else {
    gradient(sx,sy,418,colors[3]+'88');
    gradient(sx,sy,128,colors[3]+'84');
    circle(sx,sy,id === 'moon' ? 71 : 54,colors[3]);
  }
  const ridge = (layer, y, fill) => {
    const phase=random()*12, corr = new Float32Array(1601);
    for (let freq=2;freq<700;freq*=2) {
      const pitch=1600/freq;
      let a=random()-.5,b=random()-.5;
      for (let x=0;x<=1600;x++) {
        if (Math.floor(x/pitch)!==Math.floor((x-1)/pitch)) {a=b;b=random()-.5;}
        const t=(x/pitch)%1;
        corr[x]+=(a+(b-a)*t)*255/freq**.78;
      }
    }
    g.beginPath();g.moveTo(0,900);
    for (let x=0;x<=1600;x++) {
      const u=x/1600;
      const profile = soft ? Math.sin(u*6 + phase)*82 + Math.sin(phase+u*9)*14 :
        corr[x] + 53*Math.sin(phase+u*8) - 160*Math.pow(Math.abs(u-.5)*2,3);
      corr[x]=y+profile;g.lineTo(x,corr[x]);
    }
    g.lineTo(1600,900);g.closePath();g.fillStyle = fill;g.fill();
    if (soft) {
      g.beginPath();g.moveTo(0,900);
      for(let x=0;x<=1600;x++) g.lineTo(x,corr[x]+Math.max(0,Math.sin(x*.004+phase))*150);
      g.lineTo(1600,900);g.fillStyle='#36123330';g.fill();
    }
    if (layer>=3 && !soft && id!=='lagoon') {
      g.fillStyle = fill;
      for(let x=0;x<1600;x+=2) {
        const height=(random()**3+.12)*(layer===4?68:27);
        const base=corr[x]+6;
        for(let n=0;n<3;n++){
          const r=height*(.08+.029*n), b=base-(2-n)*height*.23;
          g.beginPath();g.moveTo(x-r,b);g.lineTo(x,b-.61*height);g.lineTo(x+r,b);g.fill();
        }
      }
    }
  };
  ridge(0,520,colors[4]+'77');
  ridge(1,584,colors[4]);
  ridge(2,643,colors[5]);
  if(lake){
    const water=g.createLinearGradient(0,625,0,900);
    water.addColorStop(0,colors[2]);water.addColorStop(.5,colors[1]);water.addColorStop(1,colors[0]);
    g.fillStyle=water;g.fillRect(0,624,1600,280);
    for(let j=0;j<1650;j++){
      const t=random(), x=random()*1600;
      const lit = Math.abs(sx-x) < (30+240*t)*random();
      g.globalAlpha=random()*(lit?.77:.2);
      g.fillStyle=lit?colors[3]:colors[5];
      g.fillRect(x,625+t*275,3+random()*110*t,1+2*t);
    }
    g.globalAlpha=1;
  }
  ridge(3,lake?879:722,colors[5]);
  ridge(4,lake?958:835,colors[6]);
  if(!night) for(let k=0;k<7;k++) {
    const x=1030+random()*262,y=252+random()*135,l=6+random()*10;
    g.beginPath();g.moveTo(x-l,y-l*.3);g.quadraticCurveTo(x-l*.3,y-l*.35,x,y);
    g.quadraticCurveTo(x+l*.24,y-l*.5,x+l*.93,y-l*.68);g.strokeStyle=colors[6];g.lineWidth=2;g.stroke();
  }
  if (large) {
    const pixels=g.getImageData(0,0,w,h);
    for(let i=0;i<pixels.data.length;i+=4) {
      const noise=(random()-.5)*7;
      for(let c=0;c<3;c++) pixels.data[i+c]+=noise;
    }
    g.putImageData(pixels,0,0);
  }
  const url = canvas.toDataURL('image/webp',large?.94:.88);
  if (large) for (const k of sceneCache.keys()) if (k.endsWith('true')) sceneCache.delete(k);
  sceneCache.set(key,url);
  return url;
}
