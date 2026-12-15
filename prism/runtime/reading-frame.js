/* Codex Prism · GPL-3.0-only · User imports have no alternate video track.
 * Keep the original local file and media clock. Only cap presentation of fast clips. */
function capImportedVideo(video) {
  if (!video.requestVideoFrameCallback) return null;
  let expensive=0, windowStart=0, presentations=0;
  let frame,canvas,ctx,start,previous,due,sampled=0,lastPaint=0,closed=false;
  function dispose() {
    if (closed) return;
    closed=true;
    video.cancelVideoFrameCallback(frame);
    video.removeEventListener('timeupdate',check);
    if (canvas) {
      video.style.removeProperty('opacity');
      canvas.remove();
      canvas.width=canvas.height=0;
    }
  }
  function check() {
    if (canvas && !video.paused && performance.now()-lastPaint>450) dispose();
  }
  function present(now,info) {
    if (closed) return;
    const t=info.mediaTime;
    if (!ctx) {
      if (!sampled || t<start) { start=t; sampled=0; }
      if (++sampled<10) { frame=video.requestVideoFrameCallback(present);return; }
      if (t-start>9/38 || !video.videoWidth || !video.videoHeight) return dispose();
      // Do not allocate a large second surface on 4K displays. A soft wallpaper
      // can be sampled at a lower resolution before the existing CSS filter.
      const w=video.videoWidth,h=video.videoHeight;
      const ratio=Math[config.wallpaper.fit==='contain'?'min':'max'](innerWidth/w,innerHeight/h);
      const factor=config.wallpaper.blur>=3 ? .75 : 1;
      const scale=Math.min(1,ratio*devicePixelRatio*factor);
      if (w*h*scale*scale>2100000) return dispose();
      windowStart=now;
      canvas=doc.createElement('canvas');
      canvas.className='cp-wp-media cp-reading-frame';
      canvas.width=Math.round(video.videoWidth*scale);
      canvas.height=Math.round(video.videoHeight*scale);
      ctx=canvas.getContext('2d',{alpha:config.wallpaper.mime==='video/webm'});
      if (!ctx) return dispose();
      // Transparent WebM frames replace their predecessors, even at the loop seam.
      ctx.globalCompositeOperation='copy';
    }
    if (due===undefined || t<previous || t-due>.12) due=t;
    previous=t;
    if (t>=due-.001) {
      const begin=performance.now();
      try { ctx.drawImage(video,0,0,canvas.width,canvas.height); }
      catch { return dispose(); }
      // Bail out on software copies or a starved compositor. No retry loop.
      if (performance.now()-begin>3) expensive++;
      presentations++;
      if (expensive>=4) return dispose();
      if (now-windowStart>=1000) {
        if (presentations*1000/(now-windowStart)<21) return dispose();
        windowStart=now; presentations=expensive=0;
      }
      if (!canvas.isConnected) {
        video.after(canvas);
        video.style.opacity='0';
      }
      lastPaint=now;
      due=Math.max(due+1/30,t+.001);
    }
    frame=video.requestVideoFrameCallback(present);
  }
  video.addEventListener('timeupdate',check);
  frame=video.requestVideoFrameCallback(present);
  return {dispose};
}
