/* Codex Prism · GPL-3.0-only · Keep the bundled fragmented MP4 on one decode timeline. */
function spectrumStream(video, tracks, fallback) {
  const cycleSeconds = 12;
  const type = 'video/mp4; codecs="avc1.64002a"';
  let source, url;
  try {
    if (!win.MediaSource?.isTypeSupported(type)) return null;
    source = new win.MediaSource();
    url = URL.createObjectURL(source);
  } catch {
    return null;
  }
  const events = new AbortController();
  const { signal } = events;
  let buffer, next = 0, reading = false, slow = false, previous;

  function dispose() {
    events.abort();
    URL.revokeObjectURL(url);
  }
  function fail() {
    if (!signal.aborted) fallback();
  }

  // Keep a few seconds on either side of playback. Browser media events drive the
  // queue, so neither a frame timer nor a second decoder runs while paused.
  async function pump() {
    if (!buffer || signal.aborted || reading || buffer.updating || source.readyState !== 'open') return;
    try {
      const ranges = buffer.buffered;
      const now = video.currentTime;
      const end = ranges.length ? ranges.end(ranges.length - 1) : 0;
      if (ranges.length && now - ranges.start(0) > 5) {
        buffer.remove(0, now - 3);
        return;
      }
      // Both encodings have matching IDR boundaries and the same track timescale.
      // Pick the next second without replacing the player, seeking or stretching time.
      if (end - now >= Math.max(.58,.65 * video.playbackRate)) return;
      const track = (slow && tracks[1]) || tracks[0];
      const second = next % cycleSeconds;
      if (next && !second) buffer.timestampOffset = next;
      const {data,cuts} = track;
      const fragment = data.slice(cuts[second],cuts[second+1]);
      const chunk = previous===track ? fragment : new Blob([data.slice(0,cuts[0]),fragment]);
      reading = true;
      const part = await chunk.arrayBuffer();
      if (signal.aborted) return;
      buffer.appendBuffer(part);
      previous = track;
      next++;
    } catch {
      fail();
    } finally {
      reading = false;
    }
  }

  source.addEventListener('sourceopen', () => {
    try {
      buffer = source.addSourceBuffer(type);
      source.duration = cycleSeconds;
      buffer.addEventListener('error', fail, { signal });
      buffer.addEventListener('updateend', pump, { signal });
      pump();
    } catch {
      fail();
    }
  }, { signal, once: true });
  video.addEventListener('timeupdate', pump, { signal });
  video.addEventListener('error', fail, { signal });
  return { url, dispose, rate(value) { slow=!!value; } };
}
