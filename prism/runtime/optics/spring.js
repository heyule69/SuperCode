/* Obsidian Prism © 2026 RMvdesi · GPL-3.0-only · RMvdesi/obsidian-prism @ 7a8f205
 * Adapted for Codex Prism, 2026-12-14. Private renderer scope and Codex DOM bindings. */
const springLinear = (() => {
const SPRING_PRESETS=Object.freeze({
snappy:{stiffness:420,damping:30,mass:.9},bouncy:{stiffness:380,damping:20,mass:1},
default:{stiffness:380,damping:26,mass:1},gentle:{stiffness:260,damping:26,mass:1.05},
micro:{stiffness:440,damping:24,mass:.85},indicator:{stiffness:430,damping:32,mass:.9},
});
const CACHE=new Map(), M=Math, {min:mn,max:mx,abs:ab}=M, O=Object, clamp=(n,a,b)=>mn(b,mx(a,n));
function springLinear(opts={}){
const p=typeof opts==='string'?SPRING_PRESETS[opts]:opts&&opts.preset?SPRING_PRESETS[opts.preset]:null;
const k=clamp(+((opts&&opts.stiffness)??(p&&p.stiffness)??380),20,3000);
const c=clamp(+((opts&&opts.damping)??(p&&p.damping)??26),1,400);
const m=clamp(+((opts&&opts.mass)??(p&&p.mass)??1),.05,20);
const v0=clamp(+((opts&&opts.velocity)??0),-50,50);
const rD=clamp(+((opts&&opts.restDelta)??.001),.0001,.05);
const rS=clamp(+((opts&&opts.restSpeed)??.001),.0001,.05);
const n=M.round(clamp(+((opts&&opts.sampleCount)??40),12,96));
const key=`${k}|${c}|${m}|${v0}|${rD}|${rS}|${n}`;
if(CACHE.has(key))return CACHE.get(key);

const w0=M.sqrt(k/m),z=c/(2*M.sqrt(k*m));
let pos,vel;
if(z<1-1e-5){
const wd=w0*M.sqrt(1-z*z),b=(v0-z*w0)/wd;
pos=t=>t<=0?0:1+M.exp(-z*w0*t)*(-M.cos(wd*t)+b*M.sin(wd*t));
vel=t=>{if(t<=0)return v0;const cv=M.cos(wd*t),sv=M.sin(wd*t);return M.exp(-z*w0*t)*(-z*w0*(-cv+b*sv)+wd*sv+b*wd*cv);};
}else if(z>1+1e-5){
const g=w0*M.sqrt(z*z-1),r1=-z*w0+g,r2=-z*w0-g,c1=(v0+r2)/(2*g),c2=-1-c1;
pos=t=>t<=0?0:1+c1*M.exp(r1*t)+c2*M.exp(r2*t);
vel=t=>t<=0?v0:c1*r1*M.exp(r1*t)+c2*r2*M.exp(r2*t);
}else{
const b=v0-w0;
pos=t=>t<=0?0:1+M.exp(-w0*t)*(-1+b*t);
vel=t=>t<=0?v0:M.exp(-w0*t)*(-w0*(-1+b*t)+b);
}

const dt=1/240;let endT=.08;
for(let t=dt;t<=3.6;t+=dt)if(ab(1-pos(t))>rD||ab(vel(t))>rS)endT=t;
const sec=clamp(endT+dt,.08,3.6),samples=new Array(n);
samples[0]=0;for(let i=1;i<n-1;i++)samples[i]=+pos((i/(n-1))*sec).toFixed(4);samples[n-1]=1;
const res=O.freeze({easing:`linear(${samples.join(', ')})`,durationMs:M.round(sec*1000),samples:O.freeze(samples),solveAt:pos});
if(CACHE.size>=64)CACHE.delete(CACHE.keys().next().value);
CACHE.set(key,res);return res;
}

return springLinear;
})();
