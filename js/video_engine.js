// Mario Talk — Multi-Character Visual Engine
// Supports:
//   1. 0ms-Seek MP4 Video Engine (WebCodecs VideoDecoder + <video> fallback) for Hotel Mario & Morshu
//   2. Meet the Team Talking-Frame Sprite Sheet Engine for all 8 TF2 Mercenaries
//   3. Unified MarioVisualManager for seamless cross-character live playback & MP4 export

(function (global) {
  "use strict";

  function readStr(view, off, len) {
    let s = "";
    for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
    return s;
  }

  function findBoxes(buf, start, end) {
    const view = new DataView(buf);
    const out = [];
    let pos = start;
    while (pos + 8 <= end) {
      let size = view.getUint32(pos);
      const type = readStr(view, pos + 4, 4);
      let hdr = 8;
      if (size === 1 && pos + 16 <= end) {
        size = Number(view.getBigUint64(pos + 8));
        hdr = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < hdr || pos + size > end) break;
      out.push({ type, start: pos, dataStart: pos + hdr, end: pos + size, size });
      pos += size;
    }
    return out;
  }

  function findBox(buf, start, end, type) {
    return findBoxes(buf, start, end).find(b => b.type === type) || null;
  }

  function parseMp4VideoTrack(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const u8 = new Uint8Array(arrayBuffer);
    const moov = findBox(arrayBuffer, 0, arrayBuffer.byteLength, "moov");
    if (!moov) throw new Error("MP4 missing moov box");

    const traks = findBoxes(arrayBuffer, moov.dataStart, moov.end).filter(b => b.type === "trak");
    let vTrak = null;
    for (const trak of traks) {
      const mdia = findBox(arrayBuffer, trak.dataStart, trak.end, "mdia");
      if (!mdia) continue;
      const hdlr = findBox(arrayBuffer, mdia.dataStart, mdia.end, "hdlr");
      if (!hdlr) continue;
      const handler = readStr(view, hdlr.dataStart + 8, 4);
      if (handler === "vide") { vTrak = { trak, mdia }; break; }
    }
    if (!vTrak) throw new Error("MP4 missing video track");

    const mdhd = findBox(arrayBuffer, vTrak.mdia.dataStart, vTrak.mdia.end, "mdhd");
    const mdhdVer = view.getUint8(mdhd.dataStart);
    const timescale = mdhdVer === 1
      ? view.getUint32(mdhd.dataStart + 20)
      : view.getUint32(mdhd.dataStart + 12);

    let editMediaTime = 0;
    const edts = findBox(arrayBuffer, vTrak.trak.dataStart, vTrak.trak.end, "edts");
    if (edts) {
      const elst = findBox(arrayBuffer, edts.dataStart, edts.end, "elst");
      if (elst) {
        const ver = view.getUint8(elst.dataStart);
        const count = view.getUint32(elst.dataStart + 4);
        if (count > 0) {
          editMediaTime = ver === 0 ? view.getInt32(elst.dataStart + 12) : Number(view.getBigInt64(elst.dataStart + 16));
          if (editMediaTime < 0) editMediaTime = 0;
        }
      }
    }

    const minf = findBox(arrayBuffer, vTrak.mdia.dataStart, vTrak.mdia.end, "minf");
    const stbl = findBox(arrayBuffer, minf.dataStart, minf.end, "stbl");

    const stsd = findBox(arrayBuffer, stbl.dataStart, stbl.end, "stsd");
    const entryStart = stsd.dataStart + 8;
    const entrySize = view.getUint32(entryStart);
    const width = view.getUint16(entryStart + 32);
    const height = view.getUint16(entryStart + 34);
    const childBoxes = findBoxes(arrayBuffer, entryStart + 86, entryStart + entrySize);
    const avcC = childBoxes.find(b => b.type === "avcC");
    if (!avcC) throw new Error("MP4 missing avcC box");
    const description = u8.slice(avcC.dataStart, avcC.end);
    const hex2 = b => b.toString(16).padStart(2, "0");
    const codec = `avc1.${hex2(description[1])}${hex2(description[2])}${hex2(description[3])}`;

    const stts = findBox(arrayBuffer, stbl.dataStart, stbl.end, "stts");
    const sttsCnt = view.getUint32(stts.dataStart + 4);
    const durations = [];
    for (let i = 0; i < sttsCnt; i++) {
      const sc = view.getUint32(stts.dataStart + 8 + i * 8);
      const sd = view.getUint32(stts.dataStart + 12 + i * 8);
      for (let k = 0; k < sc; k++) durations.push(sd);
    }

    const ctts = findBox(arrayBuffer, stbl.dataStart, stbl.end, "ctts");
    const ctsOffsets = [];
    if (ctts) {
      const ver = view.getUint8(ctts.dataStart);
      const cnt = view.getUint32(ctts.dataStart + 4);
      for (let i = 0; i < cnt; i++) {
        const sc = view.getUint32(ctts.dataStart + 8 + i * 8);
        const off = ver === 1 ? view.getInt32(ctts.dataStart + 12 + i * 8) : view.getUint32(ctts.dataStart + 12 + i * 8);
        for (let k = 0; k < sc; k++) ctsOffsets.push(off);
      }
    }

    const stss = findBox(arrayBuffer, stbl.dataStart, stbl.end, "stss");
    const keyframes = new Set();
    if (stss) {
      const cnt = view.getUint32(stss.dataStart + 4);
      for (let i = 0; i < cnt; i++) keyframes.add(view.getUint32(stss.dataStart + 8 + i * 4) - 1);
    }

    const stsz = findBox(arrayBuffer, stbl.dataStart, stbl.end, "stsz");
    const fixedSize = view.getUint32(stsz.dataStart + 4);
    const sampleCount = view.getUint32(stsz.dataStart + 8);
    const sizes = new Uint32Array(sampleCount);
    if (fixedSize > 0) sizes.fill(fixedSize);
    else for (let i = 0; i < sampleCount; i++) sizes[i] = view.getUint32(stsz.dataStart + 12 + i * 4);

    const stco = findBox(arrayBuffer, stbl.dataStart, stbl.end, "stco");
    const co64 = findBox(arrayBuffer, stbl.dataStart, stbl.end, "co64");
    const chunkOffsets = [];
    if (stco) {
      const cnt = view.getUint32(stco.dataStart + 4);
      for (let i = 0; i < cnt; i++) chunkOffsets.push(view.getUint32(stco.dataStart + 8 + i * 4));
    } else if (co64) {
      const cnt = view.getUint32(co64.dataStart + 4);
      for (let i = 0; i < cnt; i++) chunkOffsets.push(Number(view.getBigUint64(co64.dataStart + 8 + i * 8)));
    }

    const stsc = findBox(arrayBuffer, stbl.dataStart, stbl.end, "stsc");
    const stscCnt = view.getUint32(stsc.dataStart + 4);
    const stscEntries = [];
    for (let i = 0; i < stscCnt; i++) {
      stscEntries.push({
        firstChunk: view.getUint32(stsc.dataStart + 8 + i * 12),
        samplesPerChunk: view.getUint32(stsc.dataStart + 12 + i * 12)
      });
    }

    const samples = [];
    let sampleIdx = 0;
    let dts = 0;
    for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < sampleCount; chunkIdx++) {
      const chunkNum = chunkIdx + 1;
      let spc = stscEntries[0].samplesPerChunk;
      for (let e = 0; e < stscEntries.length; e++) {
        if (stscEntries[e].firstChunk <= chunkNum) spc = stscEntries[e].samplesPerChunk;
        else break;
      }
      let fileOff = chunkOffsets[chunkIdx];
      for (let k = 0; k < spc && sampleIdx < sampleCount; k++) {
        const dur = durations[sampleIdx] || durations[durations.length - 1] || 1001;
        const cto = ctsOffsets[sampleIdx] || 0;
        const ptsTicks = dts + cto - editMediaTime;
        const size = sizes[sampleIdx];
        samples.push({
          offset: fileOff,
          size,
          key: keyframes.size === 0 ? true : keyframes.has(sampleIdx),
          timestampUs: Math.round((ptsTicks / timescale) * 1_000_000),
          durationUs: Math.round((dur / timescale) * 1_000_000)
        });
        fileOff += size;
        dts += dur;
        sampleIdx++;
      }
    }

    return { codec, width, height, description, samples, u8 };
  }

  // ---------- 1. Single MP4 Frame-Cache Engine (Hotel Mario & Morshu) ----------
  class MarioVideoEngine {
    constructor(minKeepSec = 7.05) {
      this.minKeepSec = minKeepSec;
      this.width = 480;
      this.height = 360;
      this.mode = "none";
      this.frames = [];
      this.videoEl = null;
      this.videoUrl = null;
      this.ready = false;
    }

    dispose() {
      for (const f of this.frames) {
        if (f.bitmap && f.bitmap.close) f.bitmap.close();
      }
      this.frames = [];
      if (this.videoUrl) {
        URL.revokeObjectURL(this.videoUrl);
        this.videoUrl = null;
      }
      this.ready = false;
    }

    async loadFromArrayBuffer(arrayBuffer, onProgress, minKeepSecOverride, opts = {}) {
      this.dispose();
      if (typeof minKeepSecOverride === "number") this.minKeepSec = minKeepSecOverride;
      const mime = opts.mimeType || "video/mp4";
      const blob = new Blob([arrayBuffer], { type: mime });
      this.videoUrl = URL.createObjectURL(blob);

      // For very long custom videos (>22 MB or >60s), instant native <video> seeking avoids GBs of bitmap RAM!
      const preferVideoEl = !!opts.preferVideoEl || (opts.fastMode && arrayBuffer.byteLength > 22_000_000);
      if (!preferVideoEl && typeof VideoDecoder !== "undefined" && typeof EncodedVideoChunk !== "undefined") {
        try {
          await this._decodeWithWebCodecs(arrayBuffer, onProgress, opts);
          this.mode = "webcodecs";
          this.ready = true;
          return { mode: "webcodecs", uniqueFrames: this.frames.length };
        } catch (err) {
          console.warn("WebCodecs decode skipped/failed, falling back to <video>:", err);
        }
      }

      await this._loadVideoFallback(this.videoUrl);
      this.mode = "video";
      this.ready = true;
      return { mode: "video", uniqueFrames: 0 };
    }

    async _decodeWithWebCodecs(arrayBuffer, onProgress, opts = {}) {
      const track = parseMp4VideoTrack(arrayBuffer);
      // Long custom clips (>1800 frames / ~60s): fall back cleanly to lightweight <video> element
      if (opts.fastMode && track.samples.length > 1800) {
        throw new Error("Long custom clip -> using lightweight <video> seek mode");
      }

      // Downscale HD/1080p/720p custom frames to <= 480px wide so GPU RAM stays tiny (~15MB instead of 8GB!)
      let dstW = track.width;
      let dstH = track.height;
      const maxW = opts.maxWidth || (opts.fastMode ? 480 : 640);
      if (dstW > maxW) {
        dstH = Math.max(16, Math.round((dstH * maxW) / dstW));
        dstW = maxW;
      }
      this.width = dstW;
      this.height = dstH;

      const diffW = 32, diffH = 24;
      const diffCanvas = document.createElement("canvas");
      diffCanvas.width = diffW;
      diffCanvas.height = diffH;
      const diffCtx = diffCanvas.getContext("2d", { willReadFrequently: true });
      let prevSmall = null;

      const minKeepSec = this.minKeepSec;
      const minFrameStepSec = opts.fastMode ? 0.065 : 0;
      const maxFrames = opts.maxFrames || (opts.fastMode ? 600 : 3000);
      let lastKeptT = -1;
      const pendingBitmaps = [];
      let decodedCount = 0;
      const total = track.samples.length;

      let decodeError = null;
      const decoder = new VideoDecoder({
        output: (frame) => {
          decodedCount++;
          const t = frame.timestamp / 1_000_000;
          if (t < minKeepSec || (minFrameStepSec > 0 && lastKeptT >= 0 && (t - lastKeptT) < minFrameStepSec)) {
            frame.close();
            return;
          }
          if (pendingBitmaps.length >= maxFrames) {
            frame.close();
            return;
          }
          diffCtx.drawImage(frame, 0, 0, diffW, diffH);
          const cur = diffCtx.getImageData(0, 0, diffW, diffH).data;
          let isUnique = true;
          if (prevSmall) {
            let diffSum = 0;
            for (let i = 0; i < cur.length; i += 4) {
              diffSum += Math.abs(cur[i] - prevSmall[i]) +
                         Math.abs(cur[i + 1] - prevSmall[i + 1]) +
                         Math.abs(cur[i + 2] - prevSmall[i + 2]);
            }
            if (diffSum / (diffW * diffH * 3) < (opts.fastMode ? 2.4 : 1.85)) isUnique = false;
          }
          if (isUnique) {
            prevSmall = new Uint8ClampedArray(cur);
            lastKeptT = t;
            const bmOpts = (dstW !== track.width || dstH !== track.height)
              ? { resizeWidth: dstW, resizeHeight: dstH, resizeQuality: "medium" }
              : undefined;
            pendingBitmaps.push(createImageBitmap(frame, bmOpts).then(bitmap => {
              this.frames.push({ t, bitmap });
            }));
          }
          frame.close();
          if (onProgress && (decodedCount % 30 === 0 || decodedCount === total)) {
            onProgress(decodedCount / total);
          }
        },
        error: (e) => { decodeError = e; }
      });

      decoder.configure({
        codec: track.codec,
        codedWidth: track.width,
        codedHeight: track.height,
        description: track.description,
        optimizeForLatency: false
      });

      for (let i = 0; i < track.samples.length; i++) {
        if (decodeError) throw decodeError;
        const s = track.samples[i];
        decoder.decode(new EncodedVideoChunk({
          type: s.key ? "key" : "delta",
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: track.u8.subarray(s.offset, s.offset + s.size)
        }));
        if (decoder.decodeQueueSize > 24) await new Promise(r => setTimeout(r, 0));
      }

      await decoder.flush();
      decoder.close();
      await Promise.all(pendingBitmaps);
      if (decodeError) throw decodeError;

      this.frames.sort((a, b) => a.t - b.t);
      if (this.frames.length < 5) throw new Error("Too few frames decoded");
    }

    _loadVideoFallback(url) {
      return new Promise((resolve, reject) => {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.src = url;
        v.onloadeddata = () => {
          this.videoEl = v;
          this.width = v.videoWidth || 480;
          this.height = v.videoHeight || 360;
          resolve();
        };
        v.onerror = () => reject(new Error("Failed to load MP4 fallback"));
      });
    }

    getBitmapAt(videoTime) {
      const arr = this.frames;
      if (!arr.length) return null;
      let lo = 0, hi = arr.length - 1, ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid].t <= videoTime) { ans = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      return arr[ans].bitmap;
    }

    drawVideoTime(ctx, canvasW, canvasH, videoTime) {
      if (!this.ready) return;
      const src = this.mode === "webcodecs" ? this.getBitmapAt(videoTime) : this.videoEl;
      if (!src) return;
      if (this.mode === "video") {
        if (Math.abs(this.videoEl.currentTime - videoTime) > 0.045) {
          try { this.videoEl.currentTime = videoTime; } catch (_) {}
        }
        if (this.videoEl.readyState < 2) return;
      }
      // Aspect-preserving center cover/fit: if wider than 4:3 (like Morshu 584x360), crop center cleanly so character fills viewport!
      const sw = this.width;
      const sh = this.height;
      const srcAspect = sw / sh;
      const dstAspect = canvasW / canvasH;
      if (Math.abs(srcAspect - dstAspect) < 0.04) {
        ctx.drawImage(src, 0, 0, canvasW, canvasH);
      } else if (srcAspect > dstAspect) {
        // Gentle fit inside 480x360 with slight zoom (50% between contain and cover) so Morshu's hands & face both look awesome!
        const cropW = Math.round(sh * dstAspect * 1.08);
        const effSw = Math.min(sw, cropW);
        const sx = Math.round((sw - effSw) / 2);
        ctx.drawImage(src, sx, 0, effSw, sh, 0, 0, canvasW, canvasH);
      } else {
        ctx.drawImage(src, 0, 0, canvasW, canvasH);
      }
    }
  }

  // ---------- 2. TF2 Meet the Team Talking-Frame Sprite Sheet Engine ----------
  class TF2FrameSheetEngine {
    constructor(meta) {
      this.meta = meta; // { url, cols, rows, count, fw, fh, idleFrame, talkingFrames }
      this.bitmap = null;
      this.ready = false;
    }

    dispose() {
      if (this.bitmap && this.bitmap.close) this.bitmap.close();
      this.bitmap = null;
      this.ready = false;
    }

    async load() {
      const resp = await fetch(encodeURI(this.meta.url));
      if (!resp.ok) throw new Error(`Failed to load ${this.meta.url}`);
      const blob = await resp.blob();
      this.bitmap = await createImageBitmap(blob);
      this.ready = true;
    }

    drawFrameIndex(ctx, canvasW, canvasH, frameIdx) {
      if (!this.ready || !this.bitmap) return;
      const { cols, fw, fh } = this.meta;
      const idx = Math.max(0, Math.min(this.meta.count - 1, frameIdx | 0));
      const sx = (idx % cols) * fw;
      const sy = Math.floor(idx / cols) * fh;
      ctx.drawImage(this.bitmap, sx, sy, fw, fh, 0, 0, canvasW, canvasH);
    }

    pickRandomTalkingFrame(stepKey, seed) {
      const pool = this.meta.talkingFrames || [1];
      if (!pool.length) return this.meta.idleFrame || 0;
      if (pool.length === 1) return pool[0];
      // Deterministic hash so live playback & MP4 export show the exact same lively talking sequence,
      // and adjacent steps NEVER pick the same frame twice in a row!
      const hash = (k) => {
        let h = ((k * 2654435761) ^ ((seed || 1337) * 2246822519)) >>> 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
        return (h ^ (h >>> 16)) >>> 0;
      };
      const i1 = hash(stepKey) % pool.length;
      const prevIdx = stepKey > 0 ? (hash(stepKey - 1) % pool.length) : -1;
      const finalI = (i1 === prevIdx) ? ((i1 + 1) % pool.length) : i1;
      return pool[finalI];
    }
  }

  // ---------- 2b. Custom Character Image Portrait Engine (1 idle + 1..N talking images or single-image bounce!) ----------
  class CustomImageVisualEngine {
    constructor(bitmaps, idleIdx = 0) {
      this.bitmaps = Array.isArray(bitmaps) ? bitmaps.filter(Boolean) : [];
      this.idleIdx = Math.max(0, Math.min(this.bitmaps.length - 1, idleIdx || 0));
      this.ready = this.bitmaps.length > 0;
    }

    dispose() {
      for (const bm of this.bitmaps) {
        if (bm && bm.close) { try { bm.close(); } catch (_) {} }
      }
      this.bitmaps = [];
      this.ready = false;
    }

    drawBitmapCover(ctx, canvasW, canvasH, bm, talkingPulse = 0) {
      if (!bm) return;
      const sw = bm.width || canvasW;
      const sh = bm.height || canvasH;
      const scale = Math.min(canvasW / sw, canvasH / sh) * (1 + talkingPulse * 0.045);
      const dw = sw * scale;
      const dh = sh * scale;
      const dx = (canvasW - dw) / 2;
      const dy = (canvasH - dh) / 2 - talkingPulse * 5;
      ctx.fillStyle = "#111111";
      ctx.fillRect(0, 0, canvasW, canvasH);
      ctx.drawImage(bm, dx, dy, dw, dh);
    }

    drawIdle(ctx, canvasW, canvasH) {
      if (!this.ready) return;
      this.drawBitmapCover(ctx, canvasW, canvasH, this.bitmaps[this.idleIdx], 0);
    }

    drawTalking(ctx, canvasW, canvasH, stepKey, seed, pulse = 0) {
      if (!this.ready) return;
      if (this.bitmaps.length === 1) {
        this.drawBitmapCover(ctx, canvasW, canvasH, this.bitmaps[0], Math.max(0.45, pulse));
        return;
      }
      const talkPool = [];
      for (let i = 0; i < this.bitmaps.length; i++) {
        if (i !== this.idleIdx) talkPool.push(i);
      }
      if (!talkPool.length) talkPool.push(0);
      const hash = (k) => {
        let h = ((k * 2654435761) ^ ((seed || 1337) * 2246822519)) >>> 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
        return (h ^ (h >>> 16)) >>> 0;
      };
      const idx = talkPool[hash(stepKey) % talkPool.length];
      this.drawBitmapCover(ctx, canvasW, canvasH, this.bitmaps[idx], pulse * 0.35);
    }
  }

  // ---------- 2c. Multi-Clip Video Engine (Seamless Exact-Frame Lookup Across 1..N Character Video Clips) ----------
  class MultiClipVideoEngine {
    constructor(clips) {
      // clips: [{ startSec, endSec, engine: MarioVideoEngine }]
      this.clips = (clips || []).filter(c => c && c.engine && c.engine.ready);
      this.ready = this.clips.length > 0;
      this.mode = this.clips.some(c => c.engine.mode === "video") ? "video" : "webcodecs";
    }

    dispose() {
      for (const c of this.clips) {
        if (c.engine && c.engine.dispose) c.engine.dispose();
      }
      this.clips = [];
      this.ready = false;
    }

    drawVideoTime(ctx, canvasW, canvasH, globalTime) {
      if (!this.ready) return;
      let target = this.clips[0];
      for (const c of this.clips) {
        if (globalTime >= c.startSec && globalTime <= c.endSec) {
          target = c;
          break;
        }
        if (globalTime > c.endSec) target = c;
      }
      const localT = Math.max(0, Math.min(Math.max(0.01, target.endSec - target.startSec - 0.02), globalTime - target.startSec));
      target.engine.drawVideoTime(ctx, canvasW, canvasH, localT);
    }
  }

  // ---------- 3. Unified Multi-Character Visual Manager ----------
  class MarioVisualManager {
    constructor() {
      this.engines = new Map(); // speakerId -> { type: "mp4"|"spritesheet", engine, visuals, minSec, videoOffset }
    }

    registerMp4(speakerId, engine, visuals, videoOffset, minSec) {
      this.engines.set(speakerId, {
        type: "mp4",
        engine,
        visuals,
        videoOffset: videoOffset || 0,
        minSec: minSec || 0
      });
    }

    registerSpriteSheet(speakerId, sheetEngine) {
      this.engines.set(speakerId, {
        type: "spritesheet",
        engine: sheetEngine
      });
    }

    registerCustomImages(speakerId, imgEngine) {
      this.engines.set(speakerId, {
        type: "custom_images",
        engine: imgEngine
      });
    }

    unregister(speakerId) {
      const prev = this.engines.get(speakerId);
      if (prev && prev.engine && typeof prev.engine.dispose === "function") {
        try { prev.engine.dispose(); } catch (_) {}
      }
      this.engines.delete(speakerId);
    }

    has(speakerId) {
      const e = this.engines.get(speakerId);
      return !!(e && e.engine && e.engine.ready);
    }

    drawIdle(ctx, canvasW, canvasH, speakerId) {
      const entry = this.engines.get(speakerId) || this.engines.get("mario");
      if (!entry || !entry.engine.ready) return;
      ctx.fillStyle = "#f5f5f5";
      ctx.fillRect(0, 0, canvasW, canvasH);
      if (entry.type === "spritesheet") {
        entry.engine.drawFrameIndex(ctx, canvasW, canvasH, entry.engine.meta.idleFrame || 0);
      } else if (entry.type === "custom_images") {
        entry.engine.drawIdle(ctx, canvasW, canvasH);
      } else {
        const idleT = entry.visuals?.idle ?? entry.minSec;
        entry.engine.drawVideoTime(ctx, canvasW, canvasH, idleT);
      }
    }

    // Main render entry point for BOTH live playback AND deterministic MP4 export!
    renderAtTime(ctx, canvasW, canvasH, playbackTime, timeline, settings, isPlaying, stateBag) {
      const defaultVoice = settings.voice || "mario";
      if (!isPlaying || !timeline || !timeline.events.length) {
        this.drawIdle(ctx, canvasW, canvasH, defaultVoice);
        return;
      }

      // Binary search active event
      const evs = timeline.events;
      let lo = 0, hi = evs.length - 1, active = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (playbackTime < evs[mid].outStart) hi = mid - 1;
        else if (playbackTime > evs[mid].outEnd) lo = mid + 1;
        else { active = evs[mid]; break; }
      }
      if (!active) {
        const lastSpk = evs[evs.length - 1]?.visualSpeaker || defaultVoice;
        this.drawIdle(ctx, canvasW, canvasH, lastSpk);
        return;
      }

      const spk = active.visualSpeaker || defaultVoice;
      const entry = this.engines.get(spk) || this.engines.get(defaultVoice) || this.engines.get("mario");
      if (!entry || !entry.engine.ready) return;

      // ---- Custom Image Portraits Mode (Separate Audio + 1..N Images) ----
      if (entry.type === "custom_images") {
        if (settings.videoMode === "freeze" || active.isPause) {
          entry.engine.drawIdle(ctx, canvasW, canvasH);
          return;
        }
        const holdSec = Math.max(0.11, (settings.minVisualCutMs || 55) / 1000 * 2.0);
        const beat = Math.floor(playbackTime / holdSec);
        const stepKey = ((active.spanIndex || 0) * 5) + beat;
        const pulse = 0.5 + 0.5 * Math.abs(Math.sin(playbackTime * 14));
        entry.engine.drawTalking(ctx, canvasW, canvasH, stepKey, settings.seed || 1337, pulse);
        return;
      }

      // ---- Sprite Sheet Mode (All 8 TF2 Mercenaries: random Meet the Team talking frames!) ----
      if (entry.type === "spritesheet") {
        if (settings.videoMode === "freeze") {
          entry.engine.drawFrameIndex(ctx, canvasW, canvasH, entry.engine.meta.idleFrame || 0);
          return;
        }
        if (active.isPause) {
          if (settings.idleBehavior === "hold" && stateBag && stateBag.lastSpeaker === spk && stateBag.lastFrameIdx >= 0) {
            entry.engine.drawFrameIndex(ctx, canvasW, canvasH, stateBag.lastFrameIdx);
          } else {
            entry.engine.drawFrameIndex(ctx, canvasW, canvasH, entry.engine.meta.idleFrame || 0);
          }
          return;
        }
        // Switch random Meet the Team talking frame smoothly at natural talking cadence (respecting Anti-Flicker slider!)
        const holdSec = Math.max(0.11, (settings.minVisualCutMs || 55) / 1000 * 2.2);
        const beat = Math.floor(playbackTime / holdSec);
        const stepKey = ((active.spanIndex || 0) * 7) + beat;
        // Avoid hyper-rapid jitter within holdSec
        let frameIdx;
        if (stateBag && stateBag.lastSpeaker === spk && stateBag.lastTf2Beat === beat && stateBag.lastFrameIdx >= 0) {
          frameIdx = stateBag.lastFrameIdx;
        } else {
          frameIdx = entry.engine.pickRandomTalkingFrame(stepKey, settings.seed || 1337);
          if (stateBag) {
            stateBag.lastSpeaker = spk;
            stateBag.lastTf2Beat = beat;
            stateBag.lastFrameIdx = frameIdx;
          }
        }
        entry.engine.drawFrameIndex(ctx, canvasW, canvasH, frameIdx);
        return;
      }

      // ---- MP4 Synced Footage Mode (Hotel Mario & Morshu!) ----
      const vVis = entry.visuals;
      if (settings.videoMode === "freeze") {
        entry.engine.drawVideoTime(ctx, canvasW, canvasH, vVis.idle);
        return;
      }
      if (active.isPause) {
        if (settings.idleBehavior === "hold" && stateBag && stateBag.lastSpeaker === spk && stateBag.lastVideoTime > 0) {
          entry.engine.drawVideoTime(ctx, canvasW, canvasH, stateBag.lastVideoTime);
        } else {
          entry.engine.drawVideoTime(ctx, canvasW, canvasH, vVis.idle);
        }
        return;
      }

      let vidTime;
      if (settings.videoMode === "closeup" || active.borrowed) {
        const list = vVis.visemes[active.viseme] || vVis.visemes.open;
        vidTime = list[(active.spanIndex || 0) % list.length];
      } else {
        const minCutSec = (settings.minVisualCutMs || 0) / 1000;
        const spanDur = active.outEnd - active.outStart;
        if (minCutSec > 0 && spanDur < minCutSec && stateBag && stateBag.lastSpeaker === spk && stateBag.lastSpanTime > 0) {
          vidTime = stateBag.lastSpanTime;
        } else {
          const frac = Math.max(0, Math.min(1, (playbackTime - active.outStart) / Math.max(0.001, spanDur)));
          const fineOffset = (settings.avSyncOffsetMs || 0) / 1000;
          if (active.srcVideoStart != null && active.srcVideoEnd != null) {
            // Direct per-token calibrated video timestamp (Morshu intro + refuses!)
            vidTime = active.srcVideoStart + frac * (active.srcVideoEnd - active.srcVideoStart) - fineOffset;
          } else {
            // Global linear sync law (Hotel Mario!)
            const vocalsTime = active.srcStart + frac * (active.srcEnd - active.srcStart);
            vidTime = vocalsTime - (entry.videoOffset + fineOffset);
          }
          vidTime = Math.max(entry.minSec, vidTime);
          if (stateBag) {
            stateBag.lastSpanTime = vidTime;
            stateBag.lastSpeaker = spk;
          }
        }
      }

      if (stateBag) {
        stateBag.lastVideoTime = vidTime;
        stateBag.lastSpeaker = spk;
      }
      entry.engine.drawVideoTime(ctx, canvasW, canvasH, vidTime);
    }

    // Async version for MP4 export when a <video> fallback needs seeked confirmation
    async renderAtTimeAsync(ctx, canvasW, canvasH, playbackTime, timeline, settings, stateBag) {
      this.renderAtTime(ctx, canvasW, canvasH, playbackTime, timeline, settings, true, stateBag);
      // If using <video> fallback, give seek a chance to settle
      const spk = stateBag?.lastSpeaker || settings.voice;
      const entry = this.engines.get(spk);
      if (entry && entry.type === "mp4" && entry.engine.mode === "video" && entry.engine.videoEl) {
        const v = entry.engine.videoEl;
        if (v.seeking) {
          await new Promise(resolve => {
            const done = () => { v.removeEventListener("seeked", done); resolve(); };
            v.addEventListener("seeked", done);
            setTimeout(done, 120);
          });
          this.renderAtTime(ctx, canvasW, canvasH, playbackTime, timeline, settings, true, stateBag);
        }
      }
    }
  }

  global.MarioVideoEngine = MarioVideoEngine;
  global.TF2FrameSheetEngine = TF2FrameSheetEngine;
  global.CustomImageVisualEngine = CustomImageVisualEngine;
  global.MultiClipVideoEngine = MultiClipVideoEngine;
  global.MarioVisualManager = MarioVisualManager;
})(window);
