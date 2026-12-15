// SuperCode adapter, 2026-12-14. Fragment indexing adapted from Codex Prism
// src/daemon/wallpaper-media.mjs, GPL-3.0-only. See NOTICE.
import spectrum60 from './spectrum/Prism-Spectrum.mp4?url';
import spectrum30 from './spectrum/Prism-Spectrum-30.mp4?url';

async function track(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('读取内置光谱视频失败');
  const bytes = await response.arrayBuffer();
  const view = new DataView(bytes);
  const offsets = [];
  for (let at = 0; at < view.byteLength;) {
    const length = view.getUint32(at);
    if (length < 8 || at + length > view.byteLength) throw new Error('无效的光谱视频片段');
    if (view.getUint32(at + 4) === 0x6d6f6f66) offsets.push(at); // moof
    at += length;
  }
  if (offsets.length !== 12) throw new Error('光谱片段数量异常');
  return { blob: new Blob([bytes], { type: 'video/mp4' }), cuts: [...offsets, view.byteLength] };
}

export async function spectrumMedia(smart) {
  const [full, low] = await Promise.all([track(spectrum60), smart && track(spectrum30)]);
  return { blob: full.blob, index: [full.cuts, low.cuts], low: low.blob };
}

// IndexedDB keeps video bytes and thumbnails out of the preferences and IPC.
export async function gallery(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('supercode.prism.gallery', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('files');
      open.result.createObjectStore('previews');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['files', 'previews'], mode);
      const result = run(tx.objectStore('files'), tx.objectStore('previews'));
      tx.oncomplete = () => resolve(result?.());
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Large videos stay in a dedicated, origin-private folder. Only an opaque
// gallery key crosses into settings. Never resolve paths supplied by users.
const diskName = /^video-[0-9a-f-]{36}\.(mp4|webm)$/;
async function videoDirectory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('wallpaper-videos', { create: true });
}
export const videoStorage = {
  contains: key => diskName.test(key),
  async read(key) {
    if (!diskName.test(key)) throw new Error('Invalid video key');
    const file = await (await videoDirectory()).getFileHandle(key);
    return { blob: await file.getFile() };
  },
  async add(key, source, thumb) {
    if (!diskName.test(key)) throw new Error('Invalid video key');
    const directory = await videoDirectory();
    const target = await directory.getFileHandle(key, { create: true });
    try {
      await source.stream().pipeTo(await target.createWritable());
      await gallery('readwrite', (_, previews) => { previews.add(thumb, key); });
    } catch (error) {
      await directory.removeEntry(key);
      throw error;
    }
  },
  async remove(key) {
    if (!diskName.test(key)) throw new Error('Invalid video key');
    await (await videoDirectory()).removeEntry(key);
  },
};
