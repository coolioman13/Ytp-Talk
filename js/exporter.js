// Mario Talk — Client-Side Dialogue Exporter (MP3 via lamejs, MP4 via WebCodecs + mp4-muxer, WAV)

(function (global) {
  "use strict";

  function makeFilename(text, speaker, ext) {
    const slug = (text || "dialogue")
      .toLowerCase()
      .replace(/\[[^\]]+\]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36) || "dialogue";
    return `${speaker || "mario"}_talk_${slug}.${ext}`;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
  }

  function floatToInt16(f32) {
    const out = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      out[i] = s < 0 ? (s * 0x8000) | 0 : (s * 0x7FFF) | 0;
    }
    return out;
  }

  // ---------- 1. Export WAV (Lossless 16-bit PCM) ----------
  function exportWAV(pcmFloat32, sampleRate, text, speaker) {
    const pcm16 = floatToInt16(pcmFloat32);
    const byteLen = pcm16.length * 2;
    const buf = new ArrayBuffer(44 + byteLen);
    const v = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF");
    v.setUint32(4, 36 + byteLen, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    writeStr(36, "data");
    v.setUint32(40, byteLen, true);
    new Uint8Array(buf, 44).set(new Uint8Array(pcm16.buffer));
    const blob = new Blob([buf], { type: "audio/wav" });
    const filename = makeFilename(text, speaker, "wav");
    triggerDownload(blob, filename);
    return { blob, filename };
  }

  // ---------- 2. Export MP3 (Pure-JS LAME Encoder via lamejs) ----------
  async function exportMP3(pcmFloat32, sampleRate, bitrateKbps, text, speaker, onProgress) {
    if (!global.lamejs || !global.lamejs.Mp3Encoder) {
      throw new Error("MP3 encoder (lamejs) is not loaded.");
    }
    const pcm16 = floatToInt16(pcmFloat32);
    const kbps = bitrateKbps || 192;
    const encoder = new global.lamejs.Mp3Encoder(1, sampleRate, kbps);
    const mp3Chunks = [];
    const blockSize = 1152;
    const total = pcm16.length;

    let chunkCounter = 0;
    for (let i = 0; i < total; i += blockSize) {
      const slice = pcm16.subarray(i, Math.min(total, i + blockSize));
      const encoded = encoder.encodeBuffer(slice);
      if (encoded.length > 0) mp3Chunks.push(new Uint8Array(encoded));
      chunkCounter++;
      if (chunkCounter % 64 === 0) {
        if (onProgress) onProgress(Math.min(0.96, i / total), "Encoding MP3...");
        await new Promise(r => setTimeout(r, 0));
      }
    }
    const flushed = encoder.flush();
    if (flushed.length > 0) mp3Chunks.push(new Uint8Array(flushed));
    if (onProgress) onProgress(1.0, "Finalizing MP3...");

    const blob = new Blob(mp3Chunks, { type: "audio/mpeg" });
    const filename = makeFilename(text, speaker, "mp3");
    triggerDownload(blob, filename);
    return { blob, filename };
  }

  // ---------- 3. Export MP4 (WebCodecs H.264 + AAC + mp4-muxer, with MediaRecorder fallback) ----------
  async function exportMP4(result, visualManager, settings, text, onProgress) {
    const canWebCodecs = typeof VideoEncoder !== "undefined" &&
                         typeof AudioEncoder !== "undefined" &&
                         typeof VideoFrame !== "undefined" &&
                         typeof AudioData !== "undefined" &&
                         typeof global.Mp4Muxer !== "undefined";

    if (canWebCodecs) {
      try {
        return await exportMP4WebCodecs(result, visualManager, settings, text, onProgress);
      } catch (err) {
        console.warn("WebCodecs MP4 export failed, trying MediaRecorder fallback:", err);
      }
    }
    return await exportMP4MediaRecorderFallback(result, visualManager, settings, text, onProgress);
  }

  async function pickVideoCodecConfig(width, height, fps, bitrate) {
    const candidates = ["avc1.42001f", "avc1.4d001f", "avc1.64001f", "avc1.42E01E"];
    for (const codec of candidates) {
      const cfg = {
        codec,
        width,
        height,
        framerate: fps,
        bitrate,
        avc: { format: "avc" }
      };
      try {
        const sup = await VideoEncoder.isConfigSupported(cfg);
        if (sup && sup.supported) return cfg;
      } catch (_) {}
    }
    throw new Error("No supported H.264 VideoEncoder configuration found.");
  }

  async function pickAudioCodecConfig(sampleRate) {
    // Stereo AAC-LC is most universally supported across Windows/macOS/WebCodecs & media players
    const candidates = [
      { codec: "mp4a.40.2", numberOfChannels: 2, sampleRate, bitrate: 192000, muxCodec: "aac" },
      { codec: "mp4a.40.2", numberOfChannels: 1, sampleRate, bitrate: 128000, muxCodec: "aac" },
      { codec: "opus", numberOfChannels: 2, sampleRate: 48000, bitrate: 128000, muxCodec: "opus" }
    ];
    for (const c of candidates) {
      try {
        const sup = await AudioEncoder.isConfigSupported({
          codec: c.codec,
          numberOfChannels: c.numberOfChannels,
          sampleRate: c.sampleRate,
          bitrate: c.bitrate
        });
        if (sup && sup.supported) return c;
      } catch (_) {}
    }
    throw new Error("No supported AudioEncoder configuration found.");
  }

  function resampleMonoLinear(src, srcRate, dstRate) {
    if (srcRate === dstRate) return src;
    const ratio = srcRate / dstRate;
    const dstLen = Math.round(src.length / ratio);
    const out = new Float32Array(dstLen);
    const n1 = src.length - 1;
    for (let i = 0; i < dstLen; i++) {
      const p = i * ratio;
      const idx = p | 0;
      const f = p - idx;
      out[i] = idx >= n1 ? src[n1] : src[idx] * (1 - f) + src[idx + 1] * f;
    }
    return out;
  }

  async function exportMP4WebCodecs(result, visualManager, settings, text, onProgress) {
    const width = 480;
    const height = 360;
    const fps = settings.mp4Fps || 30;
    const vBitrate = Math.round((settings.mp4BitrateMbps || 2.0) * 1_000_000);

    const vCfg = await pickVideoCodecConfig(width, height, fps, vBitrate);
    const aCfg = await pickAudioCodecConfig(result.sampleRate);

    const muxer = new global.Mp4Muxer.Muxer({
      target: new global.Mp4Muxer.ArrayBufferTarget(),
      video: { codec: "avc", width, height },
      audio: {
        codec: aCfg.muxCodec,
        numberOfChannels: aCfg.numberOfChannels,
        sampleRate: aCfg.sampleRate
      },
      fastStart: "in-memory"
    });

    let encErr = null;
    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { encErr = e; }
    });
    videoEncoder.configure(vCfg);

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => { encErr = e; }
    });
    audioEncoder.configure({
      codec: aCfg.codec,
      numberOfChannels: aCfg.numberOfChannels,
      sampleRate: aCfg.sampleRate,
      bitrate: aCfg.bitrate
    });

    // 1. Encode Audio Track
    if (onProgress) onProgress(0.05, "Encoding MP4 audio track...");
    const monoPcm = resampleMonoLinear(result.pcm, result.sampleRate, aCfg.sampleRate);
    const chunkFrames = 4096;
    const totalSamples = monoPcm.length;
    for (let off = 0; off < totalSamples; off += chunkFrames) {
      if (encErr) throw encErr;
      const len = Math.min(chunkFrames, totalSamples - off);
      const slice = monoPcm.subarray(off, off + len);
      let planar;
      if (aCfg.numberOfChannels === 2) {
        planar = new Float32Array(len * 2);
        planar.set(slice, 0);
        planar.set(slice, len);
      } else {
        planar = new Float32Array(slice);
      }
      const ad = new AudioData({
        format: "f32-planar",
        sampleRate: aCfg.sampleRate,
        numberOfFrames: len,
        numberOfChannels: aCfg.numberOfChannels,
        timestamp: Math.round((off / aCfg.sampleRate) * 1_000_000),
        data: planar
      });
      audioEncoder.encode(ad);
      ad.close();
      if (audioEncoder.encodeQueueSize > 12) {
        await new Promise(r => setTimeout(r, 0));
      }
    }

    // 2. Render & Encode Video Frames deterministically!
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const totalFrames = Math.max(1, Math.ceil(result.duration * fps));
    const frameDurUs = Math.round(1_000_000 / fps);
    const stateBag = { lastVideoTime: -1, lastSpanTime: -1, lastSpeaker: settings.voice, lastTf2Beat: -1, lastFrameIdx: -1 };

    for (let fi = 0; fi < totalFrames; fi++) {
      if (encErr) throw encErr;
      const t = fi / fps;

      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      await visualManager.renderAtTimeAsync(ctx, width, height, t, result, settings, stateBag);

      const vf = new VideoFrame(canvas, {
        timestamp: Math.round(t * 1_000_000),
        duration: frameDurUs
      });
      videoEncoder.encode(vf, { keyFrame: fi % fps === 0 });
      vf.close();

      if (videoEncoder.encodeQueueSize > 10 || fi % 10 === 0) {
        if (onProgress) onProgress(0.15 + 0.78 * (fi / totalFrames), `Rendering MP4 frame ${fi + 1} / ${totalFrames}...`);
        await new Promise(r => setTimeout(r, 0));
      }
    }

    if (onProgress) onProgress(0.95, "Finalizing MP4 container...");
    await videoEncoder.flush();
    await audioEncoder.flush();
    videoEncoder.close();
    audioEncoder.close();
    if (encErr) throw encErr;

    muxer.finalize();
    const mp4Buf = muxer.target.buffer;
    const blob = new Blob([mp4Buf], { type: "video/mp4" });
    const filename = makeFilename(text, settings.voice, "mp4");
    triggerDownload(blob, filename);
    if (onProgress) onProgress(1.0, "Done!");
    return { blob, filename };
  }

  function seekVideoElement(videoEl, t) {
    return new Promise((resolve) => {
      if (Math.abs(videoEl.currentTime - t) < 0.025) { resolve(); return; }
      const onSeeked = () => { videoEl.removeEventListener("seeked", onSeeked); resolve(); };
      videoEl.addEventListener("seeked", onSeeked);
      videoEl.currentTime = t;
      setTimeout(() => { videoEl.removeEventListener("seeked", onSeeked); resolve(); }, 180);
    });
  }

  // Fallback for browsers without WebCodecs VideoEncoder/AudioEncoder
  async function exportMP4MediaRecorderFallback(result, visualManager, settings, text, onProgress) {
    const width = 480, height = 360, fps = settings.mp4Fps || 30;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d");

    const actx = new (global.AudioContext || global.webkitAudioContext)({ sampleRate: result.sampleRate });
    const abuf = actx.createBuffer(1, result.pcm.length, result.sampleRate);
    abuf.getChannelData(0).set(result.pcm);
    const src = actx.createBufferSource();
    src.buffer = abuf;
    const dest = actx.createMediaStreamDestination();
    src.connect(dest);

    const vStream = canvas.captureStream(fps);
    const combined = new MediaStream([...vStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const mimeCandidates = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
    const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || "";
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";

    const chunks = [];
    const rec = new MediaRecorder(combined, mimeType ? { mimeType } : undefined);
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

    const donePromise = new Promise(resolve => { rec.onstop = resolve; });
    rec.start(100);
    src.start();
    const startMs = performance.now();
    const stateBag = { lastVideoTime: -1, lastSpanTime: -1, lastSpeaker: settings.voice, lastTf2Beat: -1, lastFrameIdx: -1 };

    while (true) {
      const elapsed = (performance.now() - startMs) / 1000;
      if (elapsed >= result.duration + 0.08) break;
      visualManager.renderAtTime(ctx, width, height, elapsed, result, settings, true, stateBag);
      if (onProgress) onProgress(Math.min(0.98, elapsed / Math.max(0.1, result.duration)), "Recording video...");
      await new Promise(r => requestAnimationFrame(r));
    }

    rec.stop();
    await donePromise;
    await actx.close();
    const blob = new Blob(chunks, { type: mimeType || "video/mp4" });
    const filename = makeFilename(text, settings.voice, ext);
    triggerDownload(blob, filename);
    if (onProgress) onProgress(1.0, "Done!");
    return { blob, filename };
  }

  // ---------- 4. Stereo / Custom MP3 & Custom-Canvas MP4 Exporters (For YTP, Lyrics, Choicer) ----------
  async function encodePcmToMp3Blob(pcmLeft, pcmRight, sampleRate, bitrateKbps, onProgress) {
    if (!global.lamejs || !global.lamejs.Mp3Encoder) {
      throw new Error("MP3 encoder (lamejs) is not loaded.");
    }
    const isStereo = !!pcmRight && pcmRight.length === pcmLeft.length;
    const ch = isStereo ? 2 : 1;
    const encoder = new global.lamejs.Mp3Encoder(ch, sampleRate, bitrateKbps || 192);
    const l16 = floatToInt16(pcmLeft);
    const r16 = isStereo ? floatToInt16(pcmRight) : null;
    const mp3Chunks = [];
    const blockSize = 1152;
    const total = l16.length;
    let cnt = 0;
    for (let i = 0; i < total; i += blockSize) {
      const end = Math.min(total, i + blockSize);
      const enc = isStereo
        ? encoder.encodeBuffer(l16.subarray(i, end), r16.subarray(i, end))
        : encoder.encodeBuffer(l16.subarray(i, end));
      if (enc.length > 0) mp3Chunks.push(new Uint8Array(enc));
      cnt++;
      if (cnt % 64 === 0) {
        if (onProgress) onProgress(Math.min(0.96, i / total), "Encoding MP3...");
        await new Promise(r => setTimeout(r, 0));
      }
    }
    const flushed = encoder.flush();
    if (flushed.length > 0) mp3Chunks.push(new Uint8Array(flushed));
    if (onProgress) onProgress(1.0, "Finalizing MP3...");
    return new Blob(mp3Chunks, { type: "audio/mpeg" });
  }

  async function exportStereoMP3(pcmLeft, pcmRight, sampleRate, bitrateKbps, filename, onProgress) {
    const blob = await encodePcmToMp3Blob(pcmLeft, pcmRight, sampleRate, bitrateKbps || 192, onProgress);
    const outName = filename || "mario_talk_export.mp3";
    triggerDownload(blob, outName);
    return { blob, filename: outName };
  }

  async function exportCustomMP4(opts) {
    const width = opts.width || 480;
    const height = opts.height || 360;
    const fps = opts.fps || 30;
    const duration = Math.max(0.2, opts.duration || 1.0);
    const sampleRate = opts.sampleRate || 44100;
    const pcmL = opts.pcmLeft;
    const pcmR = opts.pcmRight || pcmL;
    const renderFrame = opts.renderFrame;
    const filename = opts.filename || "mario_talk_video.mp4";
    const onProgress = opts.onProgress || null;
    const vBitrate = Math.round((opts.bitrateMbps || 2.5) * 1_000_000);

    const canWebCodecs = typeof VideoEncoder !== "undefined" &&
                         typeof AudioEncoder !== "undefined" &&
                         typeof VideoFrame !== "undefined" &&
                         typeof AudioData !== "undefined" &&
                         typeof global.Mp4Muxer !== "undefined";

    if (!canWebCodecs) {
      throw new Error("WebCodecs MP4 export requires a modern Chromium/Chrome/Edge browser.");
    }

    const vCfg = await pickVideoCodecConfig(width, height, fps, vBitrate);
    const aCfg = await pickAudioCodecConfig(sampleRate);

    const muxer = new global.Mp4Muxer.Muxer({
      target: new global.Mp4Muxer.ArrayBufferTarget(),
      video: { codec: "avc", width, height },
      audio: {
        codec: aCfg.muxCodec,
        numberOfChannels: aCfg.numberOfChannels,
        sampleRate: aCfg.sampleRate
      },
      fastStart: "in-memory"
    });

    let encErr = null;
    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { encErr = e; }
    });
    videoEncoder.configure(vCfg);

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => { encErr = e; }
    });
    audioEncoder.configure({
      codec: aCfg.codec,
      numberOfChannels: aCfg.numberOfChannels,
      sampleRate: aCfg.sampleRate,
      bitrate: aCfg.bitrate
    });

    // 1. Encode Stereo/Mono Audio Track
    if (onProgress) onProgress(0.05, "Encoding MP4 audio track...");
    const resL = resampleMonoLinear(pcmL, sampleRate, aCfg.sampleRate);
    const resR = pcmR === pcmL ? resL : resampleMonoLinear(pcmR, sampleRate, aCfg.sampleRate);
    const chunkFrames = 4096;
    const totalSamples = resL.length;
    for (let off = 0; off < totalSamples; off += chunkFrames) {
      if (encErr) throw encErr;
      const len = Math.min(chunkFrames, totalSamples - off);
      let planar;
      if (aCfg.numberOfChannels === 2) {
        planar = new Float32Array(len * 2);
        planar.set(resL.subarray(off, off + len), 0);
        planar.set(resR.subarray(off, off + len), len);
      } else {
        planar = new Float32Array(len);
        for (let i = 0; i < len; i++) planar[i] = 0.5 * (resL[off + i] + resR[off + i]);
      }
      const ad = new AudioData({
        format: "f32-planar",
        sampleRate: aCfg.sampleRate,
        numberOfFrames: len,
        numberOfChannels: aCfg.numberOfChannels,
        timestamp: Math.round((off / aCfg.sampleRate) * 1_000_000),
        data: planar
      });
      audioEncoder.encode(ad);
      ad.close();
      if (audioEncoder.encodeQueueSize > 12) await new Promise(r => setTimeout(r, 0));
    }

    // 2. Render & Encode Video Frames
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const totalFrames = Math.max(1, Math.ceil(duration * fps));
    const frameDurUs = Math.round(1_000_000 / fps);

    for (let fi = 0; fi < totalFrames; fi++) {
      if (encErr) throw encErr;
      const t = fi / fps;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      await renderFrame(ctx, width, height, t);
      const vf = new VideoFrame(canvas, {
        timestamp: Math.round(t * 1_000_000),
        duration: frameDurUs
      });
      videoEncoder.encode(vf, { keyFrame: fi % fps === 0 });
      vf.close();
      if (videoEncoder.encodeQueueSize > 10 || fi % 8 === 0) {
        if (onProgress) onProgress(0.14 + 0.80 * (fi / totalFrames), `Rendering MP4 frame ${fi + 1} / ${totalFrames}...`);
        await new Promise(r => setTimeout(r, 0));
      }
    }

    if (onProgress) onProgress(0.96, "Finalizing MP4...");
    await videoEncoder.flush();
    await audioEncoder.flush();
    videoEncoder.close();
    audioEncoder.close();
    if (encErr) throw encErr;

    muxer.finalize();
    const blob = new Blob([muxer.target.buffer], { type: "video/mp4" });
    triggerDownload(blob, filename);
    if (onProgress) onProgress(1.0, "Done!");
    return { blob, filename };
  }

  global.MarioExporter = {
    exportWAV,
    exportMP3,
    exportMP4,
    encodePcmToMp3Blob,
    exportStereoMP3,
    exportCustomMP4,
    makeFilename,
    triggerDownload
  };
})(window);
