// Mario Talk — Mode 2: Full YTP Maker & Multi-Track Video Editor
// Pure client-side HTML5 (works natively on GitHub Pages & localhost)
// Features: Pre-packed meme SFX/music/intro bin, PC media import, built-in vocal/music separator,
// on-the-spot Mario Talk line-swap dubber, classic YTP audio/video FX, 1-click YTP macros,
// interactive 4-track timeline, live preview, and full MP4/MP3 export!

(function (global) {
  "use strict";

  const TRACKS = [
    { id: "V1", label: "V1 Video / Cutaways", color: "#4a7db5", type: "video" },
    { id: "A1", label: "A1 Vocals / Line Swaps", color: "#52995a", type: "audio" },
    { id: "A2", label: "A2 Music / Instrumental", color: "#9c6b3b", type: "audio" },
    { id: "A3", label: "A3 Meme SFX", color: "#9c4b85", type: "audio" }
  ];

  const BUILTIN_VIDEOS = [
    { id: "src_hotel_mario", label: "Hotel Mario Intro", url: "./video playing.mp4" },
    { id: "src_morshu",      label: "Morshu (CD-i)",     url: "./videoplayback (11).mp4" },
    { id: "src_king",        label: "King Harkinian",    url: "./assets/king/video.mp4" },
    { id: "src_robotnik",    label: "Dr. Robotnik",      url: "./assets/robotnik/video.mp4" },
    { id: "src_zomboss",     label: "Dr. Zomboss",       url: "./assets/zomboss/video.mp4" },
    { id: "src_papyrus",     label: "Papyrus (Undertale)", url: "./assets/papyrus/video.mp4" },
    { id: "src_sans",        label: "Sans (Undertale)",    url: "./assets/sans/video.mp4" }
  ];

  let mounted = false;
  let rootEl = null;

  // Media Pool: Map<assetId, { id, label, kind: "video"|"audio"|"image"|"synth", url, videoEl, imgEl, pcmL, pcmR, sampleRate, duration, synthResult, voiceId, peaks }>
  const assets = new Map();
  let memeManifest = { sfx: [], music: [], intros: [] };

  // Timeline State
  // Clip: { id, trackId, assetId, label, start, duration, srcOffset, volume, mute, reverse, speed, stutter, earrape,
  //         vReverse, flipH, flipV, zoom, shake, deepfry, invert, hueSpin, freeze, caption, audioMutedOnVideo }
  let clips = [];
  let selectedClipId = null;
  let playhead = 0;
  let markIn = null;
  let markOut = null;
  let pxPerSec = 55;
  let undoStack = [];
  let redoStack = [];
  let nextId = 1;

  // Playback State
  let isPlaying = false;
  let playStartCtxTime = 0;
  let playStartTimelineSec = 0;
  let activeAudioSource = null;
  let previewAudioSource = null;
  let rafId = 0;
  const visualStateBag = { lastVideoTime: -1, lastSpanTime: -1, lastSpeaker: "mario", lastTf2Beat: -1, lastFrameIdx: -1 };

  // Timeline Drag State
  let dragState = null;

  function makeId(prefix) { return `${prefix}_${nextId++}`; }

  function computePeaks(pcm, buckets = 160) {
    const out = new Float32Array(buckets);
    if (!pcm || !pcm.length) return out;
    const step = Math.max(1, Math.floor(pcm.length / buckets));
    for (let b = 0; b < buckets; b++) {
      const s0 = b * step;
      const s1 = Math.min(pcm.length, s0 + step);
      let mx = 0;
      for (let i = s0; i < s1; i += 4) {
        const a = Math.abs(pcm[i]);
        if (a > mx) mx = a;
      }
      out[b] = mx;
    }
    return out;
  }

  function snapshotUndo() {
    undoStack.push(JSON.stringify(clips));
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(clips));
    clips = JSON.parse(undoStack.pop());
    if (!clips.some(c => c.id === selectedClipId)) selectedClipId = null;
    refreshAll();
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(clips));
    clips = JSON.parse(redoStack.pop());
    if (!clips.some(c => c.id === selectedClipId)) selectedClipId = null;
    refreshAll();
  }

  function getTotalDuration() {
    let mx = 8.0;
    for (const c of clips) {
      if (c.start + c.duration > mx) mx = c.start + c.duration;
    }
    return mx;
  }

  function getSelectedClip() {
    return clips.find(c => c.id === selectedClipId) || null;
  }

  // ---------- Asset Loaders ----------
  async function loadAudioAsset(id, label, urlOrAb, category) {
    if (assets.has(id)) return assets.get(id);
    let ab;
    if (typeof urlOrAb === "string") {
      const r = await fetch(encodeURI(urlOrAb));
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${urlOrAb}`);
      ab = await r.arrayBuffer();
    } else {
      ab = urlOrAb;
    }
    const dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab);
    const asset = {
      id, label, kind: "audio", category: category || "sfx",
      pcmL: dec.left, pcmR: dec.right, sampleRate: dec.sampleRate, duration: dec.duration,
      audioBuffer: dec.audioBuffer,
      peaks: computePeaks(dec.left, 160)
    };
    assets.set(id, asset);
    return asset;
  }

  async function loadVideoAsset(id, label, urlOrBlob) {
    if (assets.has(id)) return assets.get(id);
    let blobUrl, ab;
    if (typeof urlOrBlob === "string") {
      const r = await fetch(encodeURI(urlOrBlob));
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${urlOrBlob}`);
      ab = await r.arrayBuffer();
      blobUrl = URL.createObjectURL(new Blob([ab], { type: "video/mp4" }));
    } else {
      ab = await urlOrBlob.arrayBuffer();
      blobUrl = URL.createObjectURL(urlOrBlob);
    }

    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.src = blobUrl;
    await new Promise((resolve, reject) => {
      vid.onloadeddata = resolve;
      vid.onerror = () => reject(new Error("Could not decode video file."));
    });

    let dec = null;
    try {
      dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab);
    } catch (_) {
      // Video with no audio track
      const sr = window.MarioApp.masterSampleRate;
      const n = Math.max(1, Math.round((vid.duration || 1) * sr));
      dec = { left: new Float32Array(n), right: new Float32Array(n), sampleRate: sr, duration: vid.duration || 1, audioBuffer: null };
    }

    const asset = {
      id, label, kind: "video", url: blobUrl, videoEl: vid,
      pcmL: dec.left, pcmR: dec.right, sampleRate: dec.sampleRate,
      duration: Math.max(vid.duration || 0, dec.duration || 0) || 1,
      audioBuffer: dec.audioBuffer,
      peaks: computePeaks(dec.left, 160)
    };
    assets.set(id, asset);
    return asset;
  }

  async function loadImageAsset(id, label, file) {
    const blobUrl = URL.createObjectURL(file);
    const img = new Image();
    img.src = blobUrl;
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
    const asset = {
      id, label, kind: "image", url: blobUrl, imgEl: img,
      pcmL: null, pcmR: null, sampleRate: 44100, duration: 2.5, peaks: null
    };
    assets.set(id, asset);
    return asset;
  }

  function makeClip(trackId, asset, startSec, extra = {}) {
    return {
      id: makeId("clip"),
      trackId,
      assetId: asset.id,
      label: extra.label || asset.label,
      start: Math.max(0, +startSec.toFixed(3)),
      duration: +(extra.duration || asset.duration || 2.0).toFixed(3),
      srcOffset: +(extra.srcOffset || 0).toFixed(3),
      volume: extra.volume ?? 1.0,
      mute: !!extra.mute,
      audioMutedOnVideo: !!extra.audioMutedOnVideo,
      reverse: !!extra.reverse,
      speed: extra.speed ?? 1.0,
      stutter: extra.stutter ?? 1,
      earrape: extra.earrape ?? 0,
      vReverse: !!extra.vReverse,
      flipH: !!extra.flipH,
      flipV: !!extra.flipV,
      zoom: extra.zoom ?? 1.0,
      shake: extra.shake ?? 0,
      deepfry: extra.deepfry ?? 0,
      invert: !!extra.invert,
      hueSpin: !!extra.hueSpin,
      freeze: !!extra.freeze,
      caption: extra.caption || ""
    };
  }

  // ---------- Audio DSP for Clip Rendering (Speed, Reverse, Stutter, Ear-Rape Saturation) ----------
  function renderClipAudioToMix(clip, asset, mixL, mixR, sr) {
    if (clip.mute) return;
    if (clip.trackId === "V1" && clip.audioMutedOnVideo) return;
    if (!asset || !asset.pcmL || !asset.pcmL.length) return;

    const srcL = asset.pcmL;
    const srcR = asset.pcmR || srcL;
    const srcSr = asset.sampleRate || sr;
    const outStart = Math.max(0, Math.round(clip.start * sr));
    const outSamples = Math.max(1, Math.round(clip.duration * sr));
    const outEnd = Math.min(mixL.length, outStart + outSamples);
    const speed = Math.max(0.25, Math.min(3.5, clip.speed || 1.0));
    const stutterN = Math.max(1, Math.min(8, Math.round(clip.stutter || 1)));
    const stutSpanSamples = Math.max(64, Math.floor(outSamples / stutterN));
    const baseSrcSample = Math.max(0, Math.round((clip.srcOffset || 0) * srcSr));
    const srcSpanSamples = Math.max(1, Math.round(clip.duration * speed * srcSr));
    const vol = Math.max(0, Math.min(3.5, clip.volume ?? 1.0));
    const er = Math.max(0, Math.min(1, (clip.earrape || 0) / 100));
    const drive = 1 + er * 18;
    const fadeN = Math.min(Math.round(sr * 0.008), outSamples >> 2);

    // Simple 1-pole bass boost state for ear-rape
    let lpL = 0, lpR = 0;
    const bassAlpha = 0.04;

    for (let i = outStart; i < outEnd; i++) {
      const rel = i - outStart;
      // Stutter repeats the first slice N times
      const effRel = stutterN > 1 ? (rel % stutSpanSamples) : rel;
      const tInClip = effRel / sr;
      let srcPos = baseSrcSample + tInClip * speed * srcSr;
      if (clip.reverse) {
        const revSpan = stutterN > 1 ? Math.round((stutSpanSamples / sr) * speed * srcSr) : srcSpanSamples;
        srcPos = baseSrcSample + revSpan - 1 - (tInClip * speed * srcSr);
      }
      const idx = Math.floor(srcPos);
      if (idx < 0 || idx >= srcL.length - 1) continue;
      const frac = srcPos - idx;
      let sL = srcL[idx] * (1 - frac) + srcL[idx + 1] * frac;
      let sR = srcR[idx] * (1 - frac) + srcR[idx + 1] * frac;

      if (er > 0.01) {
        lpL += bassAlpha * (sL - lpL);
        lpR += bassAlpha * (sR - lpR);
        sL = Math.tanh((sL + lpL * er * 3.5) * drive) * (0.75 + 0.22 * er);
        sR = Math.tanh((sR + lpR * er * 3.5) * drive) * (0.75 + 0.22 * er);
      }

      let env = 1.0;
      if (rel < fadeN) env = rel / Math.max(1, fadeN);
      else if (outSamples - rel < fadeN) env = Math.max(0, (outSamples - rel) / Math.max(1, fadeN));

      mixL[i] += sL * vol * env;
      mixR[i] += sR * vol * env;
    }
  }

  function renderFullTimelineAudio() {
    const sr = window.MarioApp.masterSampleRate;
    const totalDur = Math.max(0.5, getTotalDuration());
    const n = Math.ceil(totalDur * sr);
    const mixL = new Float32Array(n);
    const mixR = new Float32Array(n);
    for (const c of clips) {
      const a = assets.get(c.assetId);
      if (a) renderClipAudioToMix(c, a, mixL, mixR, sr);
    }
    // Soft master limiter so ear-rape never wraps harshly
    for (let i = 0; i < n; i++) {
      if (Math.abs(mixL[i]) > 0.96) mixL[i] = Math.tanh(mixL[i]);
      if (Math.abs(mixR[i]) > 0.96) mixR[i] = Math.tanh(mixR[i]);
    }
    return { left: mixL, right: mixR, sampleRate: sr, duration: totalDur };
  }

  // ---------- Video Frame Compositor (Live Preview & Deterministic MP4 Export) ----------
  function findActiveVideoClipAt(t) {
    // Prefer topmost / latest-added clip on V1 overlapping t
    for (let i = clips.length - 1; i >= 0; i--) {
      const c = clips[i];
      if (c.trackId === "V1" && t >= c.start && t < c.start + c.duration) {
        return c;
      }
    }
    return null;
  }

  function findActiveCaptionAt(t) {
    for (let i = clips.length - 1; i >= 0; i--) {
      const c = clips[i];
      if (c.caption && t >= c.start && t < c.start + c.duration) {
        return c.caption;
      }
    }
    return "";
  }

  function seekVideoAsync(vid, targetT) {
    return new Promise((resolve) => {
      const clamped = Math.max(0, Math.min((vid.duration || 1) - 0.02, targetT));
      if (Math.abs(vid.currentTime - clamped) < 0.025) { resolve(); return; }
      let done = false;
      const fin = () => { if (!done) { done = true; vid.removeEventListener("seeked", fin); resolve(); } };
      vid.addEventListener("seeked", fin);
      try { vid.currentTime = clamped; } catch (_) { fin(); }
      setTimeout(fin, 140);
    });
  }

  function drawImpactCaption(ctx, w, h, text, sizeMult = 1.0) {
    if (!text) return;
    const upper = text.toUpperCase();
    ctx.save();
    const fontSize = Math.round(h * 0.125 * sizeMult);
    ctx.font = `900 ${fontSize}px Impact, "Arial Black", "Segoe UI Black", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;

    // Word wrap up to 2 lines
    const maxW = w * 0.92;
    const words = upper.split(/\s+/);
    const lines = [];
    let cur = "";
    for (const wd of words) {
      const test = cur ? (cur + " " + wd) : wd;
      if (ctx.measureText(test).width > maxW && cur) {
        lines.push(cur);
        cur = wd;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    const showLines = lines.slice(0, 3);
    const lineH = fontSize * 1.08;
    const baseY = h - 14 - (showLines.length - 1) * lineH;

    for (let i = 0; i < showLines.length; i++) {
      const y = baseY + i * lineH;
      ctx.lineWidth = Math.max(5, Math.round(fontSize * 0.16));
      ctx.strokeStyle = "#000000";
      ctx.strokeText(showLines[i], w / 2, y);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(showLines[i], w / 2, y);
    }
    ctx.restore();
  }

  async function renderCompositorAt(ctx, w, h, t, deterministic = false) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    const vClip = findActiveVideoClipAt(t);
    if (vClip) {
      const asset = assets.get(vClip.assetId);
      if (asset) {
        const localT = Math.max(0, t - vClip.start);
        const speed = Math.max(0.25, Math.min(3.5, vClip.speed || 1.0));
        const stutterN = Math.max(1, Math.min(8, Math.round(vClip.stutter || 1)));
        const stutDur = vClip.duration / stutterN;
        let effT = vClip.freeze ? 0 : (stutterN > 1 ? (localT % stutDur) : localT);
        let srcT = (vClip.srcOffset || 0) + effT * speed;
        if (vClip.vReverse || vClip.reverse) {
          const revDur = (stutterN > 1 ? stutDur : vClip.duration) * speed;
          srcT = Math.max(0, (vClip.srcOffset || 0) + revDur - effT * speed);
        }

        // Apply Visual YTP FX Transform + Filter
        ctx.save();
        const filters = [];
        if (vClip.deepfry > 0) {
          const df = vClip.deepfry / 100;
          filters.push(`contrast(${(1 + df * 2.4).toFixed(2)})`, `saturate(${(1 + df * 3.8).toFixed(2)})`);
        }
        if (vClip.invert) filters.push("invert(100%)");
        if (vClip.hueSpin) filters.push(`hue-rotate(${Math.round((t * 260) % 360)}deg)`);
        if (filters.length) ctx.filter = filters.join(" ");

        const zoom = Math.max(1.0, Math.min(3.5, vClip.zoom || 1.0));
        const shakeAmt = (vClip.shake || 0) * 0.24;
        const sx = shakeAmt > 0 ? Math.sin(t * 73.1) * shakeAmt : 0;
        const sy = shakeAmt > 0 ? Math.cos(t * 89.7) * shakeAmt : 0;

        ctx.translate(w / 2 + sx, h / 2 + sy);
        ctx.scale((vClip.flipH ? -1 : 1) * zoom, (vClip.flipV ? -1 : 1) * zoom);
        ctx.translate(-w / 2, -h / 2);

        if (asset.kind === "video" && asset.videoEl) {
          const vid = asset.videoEl;
          if (deterministic) {
            await seekVideoAsync(vid, srcT);
          } else {
            const clamped = Math.max(0, Math.min((vid.duration || 1) - 0.02, srcT));
            if (Math.abs(vid.currentTime - clamped) > 0.06) {
              try { vid.currentTime = clamped; } catch (_) {}
            }
          }
          if (vid.readyState >= 2) {
            const vw = vid.videoWidth || w, vh = vid.videoHeight || h;
            const scale = Math.min(w / vw, h / vh);
            const dw = vw * scale, dh = vh * scale;
            ctx.drawImage(vid, (w - dw) / 2, (h - dh) / 2, dw, dh);
          }
        } else if (asset.kind === "image" && asset.imgEl) {
          const im = asset.imgEl;
          const scale = Math.min(w / im.width, h / im.height);
          const dw = im.width * scale, dh = im.height * scale;
          ctx.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
        } else if (asset.kind === "synth" && asset.synthResult) {
          const synthSettings = { ...window.MarioApp.getSettings(), voice: asset.voiceId || "mario" };
          if (deterministic) {
            await window.MarioApp.visualManager.renderAtTimeAsync(ctx, w, h, srcT, asset.synthResult, synthSettings, visualStateBag);
          } else {
            window.MarioApp.visualManager.renderAtTime(ctx, w, h, srcT, asset.synthResult, synthSettings, true, visualStateBag);
          }
        }
        ctx.restore();
      }
    } else {
      // No V1 video clip here — check if an A1 Mario Talk line is playing so we still show its character!
      const a1Synth = clips.find(c => c.trackId === "A1" && t >= c.start && t < c.start + c.duration && assets.get(c.assetId)?.kind === "synth");
      if (a1Synth) {
        const asset = assets.get(a1Synth.assetId);
        const localT = Math.max(0, (t - a1Synth.start) * (a1Synth.speed || 1));
        const synthSettings = { ...window.MarioApp.getSettings(), voice: asset.voiceId || "mario" };
        if (deterministic) {
          await window.MarioApp.visualManager.renderAtTimeAsync(ctx, w, h, localT, asset.synthResult, synthSettings, visualStateBag);
        } else {
          window.MarioApp.visualManager.renderAtTime(ctx, w, h, localT, asset.synthResult, synthSettings, true, visualStateBag);
        }
      } else {
        ctx.fillStyle = "#888888";
        ctx.font = "13px 'Segoe UI', Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Import a Video, add YTP Intro, or Generate a Line Swap!", w / 2, h / 2);
      }
    }

    const cap = (vClip && vClip.caption) || findActiveCaptionAt(t);
    if (cap) drawImpactCaption(ctx, w, h, cap);
  }

  // ---------- Live Playback Engine ----------
  function stopPlayback() {
    isPlaying = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (activeAudioSource) {
      try { activeAudioSource.stop(); } catch (_) {}
      try { activeAudioSource.disconnect(); } catch (_) {}
      activeAudioSource = null;
    }
    const btn = document.getElementById("ytp-btn-play");
    if (btn) btn.textContent = "Play";
  }

  function startPlayback() {
    stopPlayback();
    if (!clips.length) return;
    const total = getTotalDuration();
    if (playhead >= total - 0.05) playhead = 0;

    const mix = renderFullTimelineAudio();
    const ac = window.MarioApp.ensureAudioContext();
    const abuf = ac.createBuffer(2, mix.left.length, mix.sampleRate);
    abuf.getChannelData(0).set(mix.left);
    abuf.getChannelData(1).set(mix.right);

    const src = ac.createBufferSource();
    src.buffer = abuf;
    src.connect(ac.destination);
    activeAudioSource = src;
    playStartCtxTime = ac.currentTime;
    playStartTimelineSec = playhead;
    isPlaying = true;
    src.start(0, playhead);

    const btn = document.getElementById("ytp-btn-play");
    if (btn) btn.textContent = "Stop";

    const canvas = document.getElementById("ytp-preview");
    const ctx = canvas.getContext("2d");

    const tick = () => {
      if (!isPlaying) return;
      const cur = playStartTimelineSec + (ac.currentTime - playStartCtxTime);
      if (cur >= total) {
        playhead = 0;
        stopPlayback();
        renderCompositorAt(ctx, canvas.width, canvas.height, 0, false);
        drawTimeline();
        updateTimeLabel();
        return;
      }
      playhead = cur;
      renderCompositorAt(ctx, canvas.width, canvas.height, cur, false);
      drawTimeline();
      updateTimeLabel();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function updateTimeLabel() {
    const el = document.getElementById("ytp-time-label");
    if (el) el.textContent = `${playhead.toFixed(2)}s / ${getTotalDuration().toFixed(2)}s`;
    const rEl = document.getElementById("ytp-range-label");
    if (rEl) {
      if (markIn !== null && markOut !== null && markOut > markIn) {
        rEl.textContent = `Swap Slot: ${markIn.toFixed(2)}s – ${markOut.toFixed(2)}s (${(markOut - markIn).toFixed(2)}s)`;
      } else {
        rEl.textContent = `Playhead Insert: ${playhead.toFixed(2)}s (Set [ In ] & [ Out ] to replace an exact line!)`;
      }
    }
  }

  // ---------- Built-In Vocal / Instrumental Separation on Selected Video or Audio ----------
  async function runVocalSeparationOnSelected() {
    const sel = getSelectedClip() || clips.find(c => c.trackId === "V1") || clips.find(c => c.trackId === "A2");
    if (!sel) {
      alert("Select a Video (V1) or Music/Audio clip on the timeline first!");
      return;
    }
    const asset = assets.get(sel.assetId);
    if (!asset || !asset.audioBuffer) {
      alert("The selected clip has no decodable stereo audio track to separate.");
      return;
    }
    const preset = document.getElementById("ytp-sep-preset").value || "balanced";
    window.MarioApp.showExportProgress("Separating Vocals & Background Music...", "Running STFT center + HPSS separator...", 0.05);
    try {
      const sep = await window.MarioAudioSep.separateVocalsInstrumental(asset.audioBuffer, { preset }, (p) => {
        window.MarioApp.updateExportProgress(p, `Separating audio... ${Math.round(p * 100)}%`);
      });
      snapshotUndo();
      const vocAsset = {
        id: makeId("sep_voc"), label: `${asset.label} [Vocals]`, kind: "audio", category: "vocal",
        pcmL: sep.vocals, pcmR: sep.vocals, sampleRate: sep.sampleRate, duration: sep.duration,
        peaks: computePeaks(sep.vocals, 160)
      };
      const instAsset = {
        id: makeId("sep_inst"), label: `${asset.label} [Music/BG]`, kind: "audio", category: "music",
        pcmL: sep.instrumentalL, pcmR: sep.instrumentalR, sampleRate: sep.sampleRate, duration: sep.duration,
        peaks: computePeaks(sep.instrumentalMono, 160)
      };
      assets.set(vocAsset.id, vocAsset);
      assets.set(instAsset.id, instAsset);

      // Mute raw combined audio on the source clip & place separated Vocals on A1 and Music on A2!
      if (sel.trackId === "V1") sel.audioMutedOnVideo = true;
      else sel.mute = true;

      const vClip = makeClip("A1", vocAsset, sel.start, { duration: sel.duration, srcOffset: sel.srcOffset, speed: sel.speed });
      const mClip = makeClip("A2", instAsset, sel.start, { duration: sel.duration, srcOffset: sel.srcOffset, speed: sel.speed });
      clips.push(vClip, mClip);
      selectedClipId = vClip.id;
      window.MarioApp.hideExportProgress();
      refreshAll();
      window.MarioApp.setStatus("Separated Vocals (A1) & Music (A2) — now select any slot to swap lines!");
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Separation failed: " + err.message);
    }
  }

  // ---------- Carve Clean Gap Out of Original Vocals / Source Audio Across [t0..t1] ----------
  function carveAudioSlot(t0, t1, muteV1Source) {
    const nextClips = [];
    for (const c of clips) {
      const isVocTarget = (c.trackId === "A1") || (muteV1Source && c.trackId === "V1" && !c.audioMutedOnVideo);
      if (!isVocTarget) { nextClips.push(c); continue; }
      const c0 = c.start, c1 = c.start + c.duration;
      if (c1 <= t0 + 0.02 || c0 >= t1 - 0.02) {
        nextClips.push(c);
        continue;
      }
      if (c.trackId === "V1") {
        // Keep video untouched, just split V1 into before/during(muted)/after so original audio disappears cleanly in slot!
        if (c0 < t0 - 0.03) {
          const left = { ...c, id: makeId("clip"), duration: +(t0 - c0).toFixed(3) };
          nextClips.push(left);
        }
        const midStart = Math.max(c0, t0);
        const midEnd = Math.min(c1, t1);
        const mid = {
          ...c, id: makeId("clip"),
          start: +midStart.toFixed(3),
          duration: +(midEnd - midStart).toFixed(3),
          srcOffset: +(c.srcOffset + (midStart - c0) * (c.speed || 1)).toFixed(3),
          audioMutedOnVideo: true
        };
        nextClips.push(mid);
        if (c1 > t1 + 0.03) {
          const right = {
            ...c, id: makeId("clip"),
            start: +t1.toFixed(3),
            duration: +(c1 - t1).toFixed(3),
            srcOffset: +(c.srcOffset + (t1 - c0) * (c.speed || 1)).toFixed(3)
          };
          nextClips.push(right);
        }
      } else {
        // Track A1 original vocals: cleanly cut out the [t0..t1] slice!
        if (c0 < t0 - 0.03) {
          nextClips.push({ ...c, id: makeId("clip"), duration: +(t0 - c0).toFixed(3) });
        }
        if (c1 > t1 + 0.03) {
          nextClips.push({
            ...c, id: makeId("clip"),
            start: +t1.toFixed(3),
            duration: +(c1 - t1).toFixed(3),
            srcOffset: +(c.srcOffset + (t1 - c0) * (c.speed || 1)).toFixed(3)
          });
        }
      }
    }
    clips = nextClips;
  }

  // ---------- On-The-Spot YTP Line Swap Generator ----------
  async function generateAndSwapLine() {
    const text = document.getElementById("ytp-swap-text").value.trim();
    if (!text) { alert("Type a YTP replacement line first!"); return; }
    const voiceId = document.getElementById("ytp-swap-voice").value || "mario";
    const autoFit = document.getElementById("ytp-swap-autofit").checked;
    const muteOrig = document.getElementById("ytp-swap-muteorig").checked;
    const cutaway = document.getElementById("ytp-swap-cutaway").checked;
    const caption = document.getElementById("ytp-swap-caption").value.trim();
    const speedVal = parseFloat(document.getElementById("ytp-swap-speed").value) || 1.0;
    const pitchVal = parseFloat(document.getElementById("ytp-swap-pitch").value) || 0;

    const btn = document.getElementById("ytp-btn-swap");
    btn.disabled = true;
    btn.textContent = "Generating...";
    try {
      const hasRange = (markIn !== null && markOut !== null && markOut > markIn + 0.15);
      const slotStart = hasRange ? markIn : playhead;
      const slotDur = hasRange ? (markOut - markIn) : null;

      let res = await window.MarioApp.synthesizeLine(text, voiceId, {
        speed: speedVal,
        pitchShift: pitchVal,
        allowSpeakerTags: true
      });

      // Auto-fit generated line speed cleanly to the exact marked [In..Out] slot!
      if (autoFit && slotDur && res.duration > 0.15) {
        const neededRatio = res.duration / slotDur;
        const clampedSpeed = Math.max(0.55, Math.min(2.1, speedVal * neededRatio));
        if (Math.abs(neededRatio - 1.0) > 0.07) {
          res = await window.MarioApp.synthesizeLine(text, voiceId, {
            speed: clampedSpeed,
            pitchShift: pitchVal,
            allowSpeakerTags: true
          });
        }
      }

      snapshotUndo();
      const label = `[${window.MarioApp.VOICE_CATALOG[voiceId]?.label || voiceId}] ${text.slice(0, 26)}`;
      const asset = {
        id: makeId("ytp_line"),
        label,
        kind: "synth",
        voiceId,
        synthResult: res,
        pcmL: res.pcm,
        pcmR: res.pcm,
        sampleRate: res.sampleRate,
        duration: res.duration,
        peaks: computePeaks(res.pcm, 160)
      };
      assets.set(asset.id, asset);

      const finalDur = (autoFit && slotDur) ? Math.min(res.duration, slotDur) : res.duration;
      if (muteOrig) {
        carveAudioSlot(slotStart, slotStart + finalDur, true);
      }

      const audioClip = makeClip("A1", asset, slotStart, { duration: finalDur, caption: cutaway ? "" : caption });
      clips.push(audioClip);

      if (cutaway) {
        // Place synced character video cutaway on V1 (silent on V1 since A1 carries the audio!)
        const cutClip = makeClip("V1", asset, slotStart, {
          duration: finalDur,
          audioMutedOnVideo: true,
          caption
        });
        clips.push(cutClip);
        selectedClipId = cutClip.id;
      } else {
        selectedClipId = audioClip.id;
      }

      playhead = slotStart;
      refreshAll();
      window.MarioApp.setStatus(`Swapped in "${text.slice(0, 32)}" at ${slotStart.toFixed(2)}s!`);
    } catch (err) {
      alert("Line generation failed: " + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Generate & Swap Into Timeline";
    }
  }

  // ---------- Classic YTP 1-Click Macros ----------
  function splitSelectedAtPlayhead() {
    const c = getSelectedClip();
    if (!c) return;
    if (playhead <= c.start + 0.05 || playhead >= c.start + c.duration - 0.05) {
      alert("Move the playhead inside the selected clip before splitting!");
      return;
    }
    snapshotUndo();
    const cutOffset = playhead - c.start;
    const right = {
      ...c,
      id: makeId("clip"),
      start: +playhead.toFixed(3),
      duration: +(c.duration - cutOffset).toFixed(3),
      srcOffset: +(c.srcOffset + cutOffset * (c.speed || 1)).toFixed(3)
    };
    c.duration = +cutOffset.toFixed(3);
    clips.push(right);
    selectedClipId = right.id;
    refreshAll();
  }

  function applyMacroSuS() {
    const c = getSelectedClip();
    if (!c) { alert("Select a clip on the timeline first!"); return; }
    snapshotUndo();
    const half = Math.min(c.duration, 0.85);
    c.duration = +half.toFixed(3);
    const rev = {
      ...c,
      id: makeId("clip"),
      label: c.label + " (SuS)",
      start: +(c.start + half).toFixed(3),
      reverse: !c.reverse,
      vReverse: !c.vReverse,
      flipH: !c.flipH
    };
    clips.push(rev);
    selectedClipId = rev.id;
    refreshAll();
  }

  function applyMacroStutter() {
    const c = getSelectedClip();
    if (!c) { alert("Select a clip on the timeline first!"); return; }
    snapshotUndo();
    const stutDur = Math.min(0.75, c.duration * 0.5);
    const stutClip = {
      ...c,
      id: makeId("clip"),
      label: c.label + " (Stutter x3)",
      duration: +stutDur.toFixed(3),
      stutter: 3
    };
    c.start = +(c.start + stutDur).toFixed(3);
    clips.push(stutClip);
    selectedClipId = stutClip.id;
    refreshAll();
  }

  function applyMacroDeepFry() {
    const c = getSelectedClip();
    if (!c) { alert("Select a clip on the timeline first!"); return; }
    snapshotUndo();
    c.zoom = 1.45;
    c.shake = 55;
    c.deepfry = 85;
    c.earrape = 75;
    c.volume = 1.5;
    refreshAll();
  }

  async function applyMacroBruhCutoff() {
    const bruhItem = memeManifest.sfx.find(x => x.id.includes("bruh")) || memeManifest.sfx[0];
    if (!bruhItem) return;
    const asset = await loadAudioAsset("meme_" + bruhItem.id, bruhItem.label, bruhItem.url, "sfx");
    snapshotUndo();
    const c = getSelectedClip();
    const dropT = c ? (c.start + c.duration) : playhead;
    const sfxClip = makeClip("A3", asset, dropT, { volume: 1.25 });
    clips.push(sfxClip);
    selectedClipId = sfxClip.id;
    refreshAll();
  }

  // ---------- Interactive 4-Track Timeline Canvas ----------
  const HEADER_W = 136;
  const RULER_H = 22;
  const TRACK_H = 38;

  function drawTimeline() {
    const canvas = document.getElementById("ytp-timeline-canvas");
    if (!canvas) return;
    const totalDur = Math.max(12, getTotalDuration() + 4);
    const w = Math.max(canvas.parentElement.clientWidth || 720, Math.ceil(HEADER_W + totalDur * pxPerSec));
    const h = RULER_H + TRACKS.length * TRACK_H;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");

    // Background & Ruler
    ctx.fillStyle = "#e6e6e6";
    ctx.fillRect(0, 0, w, RULER_H);
    ctx.fillStyle = "#d8d8d8";
    ctx.fillRect(0, 0, HEADER_W, h);

    // Time ticks
    ctx.strokeStyle = "#999999";
    ctx.fillStyle = "#333333";
    ctx.font = "10px Consolas, monospace";
    const secStep = pxPerSec >= 70 ? 0.5 : (pxPerSec >= 35 ? 1 : 2);
    for (let s = 0; s <= totalDur; s += secStep) {
      const x = HEADER_W + s * pxPerSec;
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 7);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();
      ctx.fillText(s.toFixed(secStep < 1 ? 1 : 0) + "s", x + 2, 11);
    }

    // Marked Swap In/Out Range Highlight
    if (markIn !== null && markOut !== null && markOut > markIn) {
      const rx0 = HEADER_W + markIn * pxPerSec;
      const rx1 = HEADER_W + markOut * pxPerSec;
      ctx.fillStyle = "rgba(0, 120, 215, 0.22)";
      ctx.fillRect(rx0, 0, rx1 - rx0, h);
      ctx.strokeStyle = "#0078d7";
      ctx.strokeRect(rx0, 0, rx1 - rx0, RULER_H);
    }

    // Track rows
    TRACKS.forEach((tr, idx) => {
      const y = RULER_H + idx * TRACK_H;
      ctx.fillStyle = idx % 2 === 0 ? "#f7f7f7" : "#efefef";
      ctx.fillRect(HEADER_W, y, w - HEADER_W, TRACK_H);
      ctx.strokeStyle = "#cccccc";
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();

      // Header label
      ctx.fillStyle = "#dcdcdc";
      ctx.fillRect(0, y + 1, HEADER_W - 1, TRACK_H - 1);
      ctx.fillStyle = tr.color;
      ctx.fillRect(0, y + 1, 5, TRACK_H - 1);
      ctx.fillStyle = "#111111";
      ctx.font = "600 11px 'Segoe UI', Arial, sans-serif";
      ctx.fillText(tr.label, 9, y + 23);
    });

    // Clips
    for (const c of clips) {
      const tIdx = TRACKS.findIndex(t => t.id === c.trackId);
      if (tIdx < 0) continue;
      const y = RULER_H + tIdx * TRACK_H + 3;
      const ch = TRACK_H - 6;
      const x = HEADER_W + c.start * pxPerSec;
      const cw = Math.max(8, c.duration * pxPerSec);
      const isSel = c.id === selectedClipId;
      const baseColor = TRACKS[tIdx].color;

      ctx.fillStyle = c.mute ? "#999999" : baseColor;
      ctx.fillRect(x, y, cw, ch);

      // Draw waveform peaks inside audio/video clip!
      const asset = assets.get(c.assetId);
      if (asset && asset.peaks && cw > 14) {
        ctx.fillStyle = "rgba(255,255,255,0.38)";
        const pk = asset.peaks;
        const bars = Math.min(cw, 120);
        for (let b = 0; b < bars; b++) {
          const pIdx = Math.min(pk.length - 1, Math.floor((b / bars) * pk.length));
          const bh = Math.max(1, pk[pIdx] * (ch - 10));
          ctx.fillRect(x + (b / bars) * cw, y + (ch - bh) / 2, Math.max(1, cw / bars), bh);
        }
      }

      // Selection border & trim handles
      ctx.strokeStyle = isSel ? "#ffdd00" : "#222222";
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
      ctx.lineWidth = 1;

      if (isSel && cw > 16) {
        ctx.fillStyle = "#ffdd00";
        ctx.fillRect(x, y, 4, ch);
        ctx.fillRect(x + cw - 4, y, 4, ch);
      }

      // Clip label + FX badges
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 3, y, Math.max(0, cw - 6), ch);
      ctx.clip();
      ctx.fillStyle = "#ffffff";
      ctx.font = "600 10px 'Segoe UI', Arial, sans-serif";
      const badges = [];
      if (c.reverse || c.vReverse) badges.push("REV");
      if (c.stutter > 1) badges.push(`x${c.stutter}`);
      if (c.earrape > 0 || c.deepfry > 0) badges.push("FRY");
      if (c.audioMutedOnVideo) badges.push("V-ONLY");
      const title = badges.length ? `[${badges.join(",")}] ${c.label}` : c.label;
      ctx.fillText(title, x + 5, y + 12);
      ctx.restore();
    }

    // Vertical divider
    ctx.strokeStyle = "#aaaaaa";
    ctx.beginPath();
    ctx.moveTo(HEADER_W, 0);
    ctx.lineTo(HEADER_W, h);
    ctx.stroke();

    // Playhead
    const px = HEADER_W + playhead * pxPerSec;
    ctx.strokeStyle = "#dd1111";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
    ctx.fillStyle = "#dd1111";
    ctx.beginPath();
    ctx.moveTo(px - 6, 0);
    ctx.lineTo(px + 6, 0);
    ctx.lineTo(px, 9);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 1;
  }

  function wireTimelineMouse() {
    const canvas = document.getElementById("ytp-timeline-canvas");
    canvas.addEventListener("mousedown", (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (mx < HEADER_W) return;
      const t = Math.max(0, (mx - HEADER_W) / pxPerSec);

      if (my <= RULER_H) {
        stopPlayback();
        playhead = +t.toFixed(3);
        dragState = { mode: "scrub" };
        updatePreviewAndUI();
        return;
      }

      const tIdx = Math.floor((my - RULER_H) / TRACK_H);
      const track = TRACKS[tIdx];
      if (!track) return;

      // Hit-test clip on this track (topmost first)
      let hit = null;
      for (let i = clips.length - 1; i >= 0; i--) {
        const c = clips[i];
        if (c.trackId === track.id && t >= c.start && t <= c.start + c.duration) {
          hit = c; break;
        }
      }
      if (hit) {
        selectedClipId = hit.id;
        const x0 = HEADER_W + hit.start * pxPerSec;
        const x1 = HEADER_W + (hit.start + hit.duration) * pxPerSec;
        let mode = "move";
        if (mx - x0 <= 7) mode = "trimL";
        else if (x1 - mx <= 7) mode = "trimR";
        snapshotUndo();
        dragState = {
          mode, clipId: hit.id, startX: mx,
          origStart: hit.start, origDur: hit.duration, origOff: hit.srcOffset
        };
      } else {
        selectedClipId = null;
        playhead = +t.toFixed(3);
        dragState = { mode: "scrub" };
      }
      updatePreviewAndUI();
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragState) return;
      const canvasEl = document.getElementById("ytp-timeline-canvas");
      if (!canvasEl) return;
      const rect = canvasEl.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const t = Math.max(0, (mx - HEADER_W) / pxPerSec);

      if (dragState.mode === "scrub") {
        playhead = +t.toFixed(3);
        updatePreviewAndUI();
        return;
      }
      const c = clips.find(x => x.id === dragState.clipId);
      if (!c) return;
      const dt = (mx - dragState.startX) / pxPerSec;
      if (dragState.mode === "move") {
        let ns = Math.max(0, dragState.origStart + dt);
        // Gentle snap to playhead or nearby clip ends
        if (Math.abs(ns - playhead) < 0.14) ns = playhead;
        for (const o of clips) {
          if (o.id === c.id) continue;
          if (Math.abs(ns - (o.start + o.duration)) < 0.14) ns = o.start + o.duration;
        }
        c.start = +ns.toFixed(3);
      } else if (dragState.mode === "trimR") {
        c.duration = +Math.max(0.12, dragState.origDur + dt).toFixed(3);
      } else if (dragState.mode === "trimL") {
        const clampedDt = Math.max(-dragState.origStart, Math.min(dragState.origDur - 0.12, dt));
        c.start = +(dragState.origStart + clampedDt).toFixed(3);
        c.duration = +(dragState.origDur - clampedDt).toFixed(3);
        c.srcOffset = +Math.max(0, dragState.origOff + clampedDt * (c.speed || 1)).toFixed(3);
      }
      drawTimeline();
      updateTimeLabel();
    });

    window.addEventListener("mouseup", () => { dragState = null; });
  }

  function syncClipInspectorUI() {
    const c = getSelectedClip();
    const box = document.getElementById("ytp-fx-controls");
    const lbl = document.getElementById("ytp-sel-label");
    if (!box || !lbl) return;
    if (!c) {
      lbl.textContent = "No clip selected — click any clip on the timeline to edit FX.";
      box.style.opacity = "0.45";
      box.style.pointerEvents = "none";
      return;
    }
    lbl.textContent = `Selected (${c.trackId}): ${c.label} (${c.duration.toFixed(2)}s)`;
    box.style.opacity = "1";
    box.style.pointerEvents = "auto";
    document.getElementById("ytp-fx-vol").value = Math.round((c.volume ?? 1) * 100);
    document.getElementById("ytp-fx-vol-v").textContent = Math.round((c.volume ?? 1) * 100) + "%";
    document.getElementById("ytp-fx-speed").value = c.speed ?? 1;
    document.getElementById("ytp-fx-speed-v").textContent = (c.speed ?? 1).toFixed(2) + "x";
    document.getElementById("ytp-fx-stutter").value = c.stutter ?? 1;
    document.getElementById("ytp-fx-stutter-v").textContent = (c.stutter ?? 1) + "x";
    document.getElementById("ytp-fx-earrape").value = c.earrape ?? 0;
    document.getElementById("ytp-fx-earrape-v").textContent = (c.earrape ?? 0) + "%";
    document.getElementById("ytp-fx-rev").checked = !!c.reverse;
    document.getElementById("ytp-fx-mute").checked = !!c.mute;

    document.getElementById("ytp-fx-zoom").value = c.zoom ?? 1;
    document.getElementById("ytp-fx-zoom-v").textContent = (c.zoom ?? 1).toFixed(2) + "x";
    document.getElementById("ytp-fx-shake").value = c.shake ?? 0;
    document.getElementById("ytp-fx-shake-v").textContent = (c.shake ?? 0) + "%";
    document.getElementById("ytp-fx-deepfry").value = c.deepfry ?? 0;
    document.getElementById("ytp-fx-deepfry-v").textContent = (c.deepfry ?? 0) + "%";
    document.getElementById("ytp-fx-fliph").checked = !!c.flipH;
    document.getElementById("ytp-fx-flipv").checked = !!c.flipV;
    document.getElementById("ytp-fx-invert").checked = !!c.invert;
    document.getElementById("ytp-fx-hue").checked = !!c.hueSpin;
    document.getElementById("ytp-fx-freeze").checked = !!c.freeze;
    document.getElementById("ytp-fx-caption").value = c.caption || "";
  }

  function updatePreviewAndUI() {
    const canvas = document.getElementById("ytp-preview");
    if (canvas) renderCompositorAt(canvas.getContext("2d"), canvas.width, canvas.height, playhead, false);
    drawTimeline();
    updateTimeLabel();
    syncClipInspectorUI();
  }

  function refreshAll() {
    updatePreviewAndUI();
  }

  // ---------- Preview Single Meme SFX Quickly ----------
  async function previewAudioItem(url) {
    if (previewAudioSource) {
      try { previewAudioSource.stop(); } catch (_) {}
      previewAudioSource = null;
    }
    const r = await fetch(encodeURI(url));
    const ab = await r.arrayBuffer();
    const dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab);
    const ac = window.MarioApp.ensureAudioContext();
    const src = ac.createBufferSource();
    src.buffer = dec.audioBuffer;
    src.connect(ac.destination);
    previewAudioSource = src;
    src.start(0);
  }

  // ---------- Populate Pre-Packed Meme SFX / Music / Intro Bin ----------
  async function loadMemeManifest() {
    try {
      const r = await fetch("./assets/memes/manifest.json");
      if (r.ok) memeManifest = await r.json();
    } catch (err) {
      console.warn("Could not load meme manifest:", err);
    }
    renderBinList("sfx");
  }

  function renderBinList(tab) {
    const list = document.getElementById("ytp-bin-list");
    if (!list) return;
    list.innerHTML = "";
    document.querySelectorAll(".ytp-bin-tab").forEach(b => b.classList.toggle("active", b.dataset.bintab === tab));

    if (tab === "sfx" || tab === "music" || tab === "intros") {
      const items = memeManifest[tab] || [];
      for (const it of items) {
        const row = document.createElement("div");
        row.className = "qt-list-item";
        row.innerHTML = `
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1" title="${it.label}">${it.label} <span style="color:#666">(${it.duration}s)</span></span>
          <span style="display:flex;gap:3px">
            ${tab !== "intros" ? `<button class="qt-mini-btn ytp-prev-btn" type="button" title="Preview">&#9654;</button>` : ""}
            <button class="qt-mini-btn primary ytp-add-btn" type="button">+ Add</button>
          </span>
        `;
        const prevBtn = row.querySelector(".ytp-prev-btn");
        if (prevBtn) prevBtn.addEventListener("click", () => previewAudioItem(it.url));
        row.querySelector(".ytp-add-btn").addEventListener("click", async () => {
          window.MarioApp.setStatus(`Adding ${it.label}...`);
          try {
            if (tab === "intros") {
              const asset = await loadVideoAsset("meme_" + it.id, it.label, it.url);
              snapshotUndo();
              const c = makeClip("V1", asset, playhead);
              clips.push(c);
              selectedClipId = c.id;
            } else {
              const asset = await loadAudioAsset("meme_" + it.id, it.label, it.url, tab);
              snapshotUndo();
              const tr = tab === "music" ? "A2" : "A3";
              const c = makeClip(tr, asset, playhead, { volume: tab === "music" ? 0.55 : 1.0 });
              clips.push(c);
              selectedClipId = c.id;
            }
            window.MarioApp.setStatus("");
            refreshAll();
          } catch (err) {
            window.MarioApp.setStatus("");
            alert("Could not load asset: " + err.message);
          }
        });
        list.appendChild(row);
      }
    } else if (tab === "sources") {
      for (const bv of BUILTIN_VIDEOS) {
        const row = document.createElement("div");
        row.className = "qt-list-item";
        row.innerHTML = `
          <span style="flex:1">${bv.label}</span>
          <button class="qt-mini-btn primary" type="button">+ Add Video</button>
        `;
        row.querySelector("button").addEventListener("click", async () => {
          window.MarioApp.setStatus(`Loading ${bv.label}...`);
          try {
            const asset = await loadVideoAsset(bv.id, bv.label, bv.url);
            snapshotUndo();
            const c = makeClip("V1", asset, playhead);
            clips.push(c);
            selectedClipId = c.id;
            window.MarioApp.setStatus("");
            refreshAll();
          } catch (err) {
            window.MarioApp.setStatus("");
            alert("Could not load built-in video: " + err.message);
          }
        });
        list.appendChild(row);
      }
      // Also list any user-imported PC assets
      for (const a of assets.values()) {
        if (!a.id.startsWith("pc_")) continue;
        const row = document.createElement("div");
        row.className = "qt-list-item";
        row.innerHTML = `<span style="flex:1">[PC] ${a.label}</span><button class="qt-mini-btn primary" type="button">+ Add</button>`;
        row.querySelector("button").addEventListener("click", () => {
          snapshotUndo();
          const tr = a.kind === "audio" ? "A3" : "V1";
          const c = makeClip(tr, a, playhead);
          clips.push(c);
          selectedClipId = c.id;
          refreshAll();
        });
        list.appendChild(row);
      }
    }
  }

  // ---------- Export YTP Project as MP4 or MP3 ----------
  async function exportProject(kind) {
    if (!clips.length) { alert("Add at least one clip to the YTP timeline first!"); return; }
    stopPlayback();
    const mix = renderFullTimelineAudio();
    const settings = window.MarioApp.getSettings();
    window.MarioApp.showExportProgress(
      kind === "mp3" ? "Exporting YTP Audio (MP3)..." : "Rendering YTP Video (MP4)...",
      "Mixing audio tracks...", 0.05
    );
    try {
      if (kind === "mp3") {
        await window.MarioExporter.exportStereoMP3(
          mix.left, mix.right, mix.sampleRate, settings.mp3Bitrate || 192,
          "mario_talk_ytp.mp3",
          (p, msg) => window.MarioApp.updateExportProgress(p, msg)
        );
      } else if (kind === "wav") {
        const mono = new Float32Array(mix.left.length);
        for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (mix.left[i] + mix.right[i]);
        window.MarioExporter.exportWAV(mono, mix.sampleRate, "ytp_mix", "mario");
      } else {
        await window.MarioExporter.exportCustomMP4({
          width: 480, height: 360, fps: settings.mp4Fps || 30,
          duration: mix.duration, sampleRate: mix.sampleRate,
          pcmLeft: mix.left, pcmRight: mix.right,
          bitrateMbps: settings.mp4BitrateMbps || 2.5,
          filename: "mario_talk_ytp.mp4",
          renderFrame: async (ctx, w, h, t) => {
            await renderCompositorAt(ctx, w, h, t, true);
          },
          onProgress: (p, msg) => window.MarioApp.updateExportProgress(p, msg)
        });
      }
      setTimeout(() => window.MarioApp.hideExportProgress(), 220);
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("YTP export failed: " + err.message);
    }
  }

  // ---------- Build Classic Qt UI ----------
  function mountUI() {
    if (mounted) return;
    mounted = true;
    rootEl = document.getElementById("mode-ytp");
    rootEl.innerHTML = `
      <div class="qt-toolbar">
        <button class="qt-mini-btn primary" id="ytp-btn-play" type="button">Play</button>
        <button class="qt-mini-btn" id="ytp-btn-stop" type="button">Stop</button>
        <span id="ytp-time-label" style="font-family:Consolas,monospace;font-size:11px;min-width:96px">0.00s / 8.00s</span>
        <div class="qt-sep-v"></div>
        <button class="qt-mini-btn" id="ytp-btn-in" type="button" title="Set Swap Start (In)">[ Mark In</button>
        <button class="qt-mini-btn" id="ytp-btn-out" type="button" title="Set Swap End (Out)">Mark Out ]</button>
        <button class="qt-mini-btn" id="ytp-btn-clear-range" type="button">Clear Slot</button>
        <div class="qt-sep-v"></div>
        <button class="qt-mini-btn" id="ytp-btn-split" type="button">Split (S)</button>
        <button class="qt-mini-btn" id="ytp-btn-dup" type="button">Duplicate</button>
        <button class="qt-mini-btn danger" id="ytp-btn-del" type="button">Delete</button>
        <button class="qt-mini-btn" id="ytp-btn-undo" type="button">Undo</button>
        <button class="qt-mini-btn" id="ytp-btn-redo" type="button">Redo</button>
        <div class="qt-sep-v"></div>
        <button class="qt-mini-btn" id="ytp-btn-zoom-in" type="button">Zoom +</button>
        <button class="qt-mini-btn" id="ytp-btn-zoom-out" type="button">Zoom -</button>
        <div style="flex:1"></div>
        <button class="qt-mini-btn primary" id="ytp-btn-exp-mp4" type="button">Export YTP MP4</button>
        <button class="qt-mini-btn" id="ytp-btn-exp-mp3" type="button">Export MP3</button>
      </div>

      <div class="qt-split-main">
        <!-- LEFT: Pre-Packed Meme SFX, Music, Intros & PC Import -->
        <div class="qt-pane" style="width:238px;flex-shrink:0">
          <div class="qt-pane-header">
            <span>Media &amp; Meme Bin</span>
            <button class="qt-mini-btn primary" id="ytp-btn-import" type="button">+ Import PC</button>
          </div>
          <div style="display:flex;gap:2px;padding:4px 4px 0 4px;background:#ececec;border-bottom:1px solid #c5c5c5">
            <button class="qt-tab ytp-bin-tab active" data-bintab="sfx" type="button" style="padding:3px 6px">SFX</button>
            <button class="qt-tab ytp-bin-tab" data-bintab="music" type="button" style="padding:3px 6px">Music</button>
            <button class="qt-tab ytp-bin-tab" data-bintab="intros" type="button" style="padding:3px 6px">Intro</button>
            <button class="qt-tab ytp-bin-tab" data-bintab="sources" type="button" style="padding:3px 6px">Videos</button>
          </div>
          <div class="qt-list" id="ytp-bin-list" style="flex:1;border:none"></div>
          <div style="padding:5px;border-top:1px solid #cccccc;background:#efefef">
            <div style="font-size:10px;font-weight:600;color:#333;margin-bottom:3px">Built-in Vocal / Music Separator</div>
            <div class="qt-row">
              <select class="qt-select" id="ytp-sep-preset" style="flex:1;height:22px;font-size:11px">
                <option value="balanced">Balanced Center + HPSS</option>
                <option value="strong_cut">Strong Vocal Cut</option>
                <option value="lead_focus">Lead Vocal Focus</option>
                <option value="karaoke_phase">Fast Phase Karaoke</option>
              </select>
            </div>
            <button class="qt-mini-btn primary" id="ytp-btn-separate" type="button" style="width:100%">Separate Selected Clip Audio</button>
            <div style="font-size:10px;color:#555;margin-top:3px">Or use <a href="https://vocalremover.org/next/" target="_blank" rel="noopener">vocalremover.org/next</a> &amp; Import PC.</div>
          </div>
        </div>

        <!-- CENTER: Live Compositor Preview -->
        <div class="qt-pane" style="flex:1;min-width:260px">
          <div class="qt-pane-header">
            <span>YTP Preview Monitor (480x360)</span>
            <span id="ytp-range-label" style="font-weight:400;color:#1f5a99;font-size:10px"></span>
          </div>
          <div class="qt-stage-box" style="flex:1;margin:6px">
            <canvas id="ytp-preview" width="480" height="360"></canvas>
          </div>
          <div style="padding:0 6px 6px 6px;display:flex;gap:5px;flex-wrap:wrap;align-items:center">
            <span style="font-size:11px;font-weight:600">1-Click YTP Macros:</span>
            <button class="qt-mini-btn" id="ytp-mac-sus" type="button">SuS (Fwd+Rev)</button>
            <button class="qt-mini-btn" id="ytp-mac-stut" type="button">Spadinner Stutter x3</button>
            <button class="qt-mini-btn" id="ytp-mac-fry" type="button">Deep-Fry + Bass</button>
            <button class="qt-mini-btn" id="ytp-mac-bruh" type="button">+ Bruh Cutoff</button>
          </div>
        </div>

        <!-- RIGHT: On-The-Spot Line Swapper & Clip FX Inspector -->
        <div class="qt-pane" style="width:292px;flex-shrink:0">
          <div style="display:flex;gap:2px;padding:4px 4px 0 4px;background:#e9e9e9;border-bottom:1px solid #c5c5c5">
            <button class="qt-tab active" data-ytptab="swap" type="button" style="padding:3px 9px">Line Swapper</button>
            <button class="qt-tab" data-ytptab="fx" type="button" style="padding:3px 9px">Clip FX</button>
          </div>

          <!-- TAB A: Instant Line Swapper -->
          <div class="qt-scroll" id="ytp-tab-swap">
            <div class="qt-box">
              <div class="qt-box-title">Generate &amp; Swap Line On The Spot</div>
              <div class="qt-row">
                <label style="font-size:11px">Character:</label>
                <select class="qt-select" id="ytp-swap-voice" style="flex:1;height:23px">
                  ${window.MarioApp.buildVoiceSelectOptionsHtml("mario")}
                </select>
              </div>
              <textarea class="qt-textarea" id="ytp-swap-text" rows="3" placeholder="Type replacement YTP line (supports [robotnik], [heavy], *CAPS*, /phonemes/)...">Snooping as usual, I see! PINGAS!</textarea>
              <div class="qt-row" style="margin-top:5px">
                <label style="font-size:11px">Speed:</label>
                <input type="range" id="ytp-swap-speed" min="0.55" max="1.9" step="0.05" value="1.0" style="flex:1">
                <span id="ytp-swap-speed-v" style="font-size:11px;width:34px">1.00x</span>
              </div>
              <div class="qt-row">
                <label style="font-size:11px">Pitch:</label>
                <input type="range" id="ytp-swap-pitch" min="-10" max="10" step="0.5" value="0" style="flex:1">
                <span id="ytp-swap-pitch-v" style="font-size:11px;width:34px">0 st</span>
              </div>
              <div class="qt-row">
                <label style="font-size:11px"><input type="checkbox" id="ytp-swap-muteorig" checked> Replace/mute original line in slot (keeps A2 music!)</label>
              </div>
              <div class="qt-row">
                <label style="font-size:11px"><input type="checkbox" id="ytp-swap-autofit" checked> Auto-fit speed to marked [In..Out] slot</label>
              </div>
              <div class="qt-row">
                <label style="font-size:11px"><input type="checkbox" id="ytp-swap-cutaway"> Cutaway to Character Video on V1</label>
              </div>
              <div class="qt-row">
                <input class="qt-input" id="ytp-swap-caption" type="text" placeholder="Optional Impact meme caption (e.g. HOW)..." style="width:100%">
              </div>
              <button class="qt-mini-btn primary" id="ytp-btn-swap" type="button" style="width:100%;height:26px;margin-top:4px">Generate &amp; Swap Into Timeline</button>
            </div>
            <div class="qt-tip">
              <b>Pro YTP Workflow:</b><br>
              1. Add a video from <b>Videos</b> or <b>+ Import PC</b>.<br>
              2. Click <b>Separate Selected Clip Audio</b> so background music moves to A2.<br>
              3. Mark <b>[ In</b> &amp; <b>Out ]</b> over any line you want to replace, type a hilarious line, and hit <b>Generate &amp; Swap</b>!
            </div>
          </div>

          <!-- TAB B: Clip Audio & Video YTP FX -->
          <div class="qt-scroll" id="ytp-tab-fx" style="display:none">
            <div id="ytp-sel-label" style="font-size:11px;font-weight:600;margin-bottom:6px;color:#222"></div>
            <div id="ytp-fx-controls">
              <div class="qt-box">
                <div class="qt-box-title">Audio YTP FX</div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Volume</label><input type="range" id="ytp-fx-vol" min="0" max="300" value="100" style="flex:1"><span id="ytp-fx-vol-v" style="width:36px;font-size:11px">100%</span></div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Speed/Pitch</label><input type="range" id="ytp-fx-speed" min="0.35" max="2.5" step="0.05" value="1" style="flex:1"><span id="ytp-fx-speed-v" style="width:36px;font-size:11px">1.00x</span></div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Stutter</label><input type="range" id="ytp-fx-stutter" min="1" max="6" step="1" value="1" style="flex:1"><span id="ytp-fx-stutter-v" style="width:36px;font-size:11px">1x</span></div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Bass/EarRape</label><input type="range" id="ytp-fx-earrape" min="0" max="100" value="0" style="flex:1"><span id="ytp-fx-earrape-v" style="width:36px;font-size:11px">0%</span></div>
                <div class="qt-row">
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-rev"> Reverse (SuS)</label>
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-mute"> Mute</label>
                </div>
              </div>
              <div class="qt-box">
                <div class="qt-box-title">Video &amp; Meme Caption FX</div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Zoom</label><input type="range" id="ytp-fx-zoom" min="1" max="3" step="0.05" value="1" style="flex:1"><span id="ytp-fx-zoom-v" style="width:36px;font-size:11px">1.00x</span></div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Shake</label><input type="range" id="ytp-fx-shake" min="0" max="100" value="0" style="flex:1"><span id="ytp-fx-shake-v" style="width:36px;font-size:11px">0%</span></div>
                <div class="qt-row"><label style="width:62px;font-size:11px">Deep-Fry</label><input type="range" id="ytp-fx-deepfry" min="0" max="100" value="0" style="flex:1"><span id="ytp-fx-deepfry-v" style="width:36px;font-size:11px">0%</span></div>
                <div class="qt-row">
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-fliph"> Mirror H</label>
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-flipv"> Flip V</label>
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-invert"> Invert</label>
                </div>
                <div class="qt-row">
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-hue"> Rainbow Hue</label>
                  <label style="font-size:11px"><input type="checkbox" id="ytp-fx-freeze"> Freeze Frame</label>
                </div>
                <div class="qt-row">
                  <input class="qt-input" id="ytp-fx-caption" type="text" placeholder="Impact caption on this clip..." style="width:100%">
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- BOTTOM: Multi-Track Timeline -->
      <div class="ytp-timeline-wrap">
        <div class="qt-pane-header" style="padding:3px 8px">
          <span>Multi-Track YTP Timeline (Click ruler to scrub · Drag clips to move · Drag clip edges to trim)</span>
          <button class="qt-mini-btn danger" id="ytp-btn-clear-all" type="button">Clear Project</button>
        </div>
        <div class="ytp-timeline-canvas-wrap">
          <canvas id="ytp-timeline-canvas" width="900" height="174"></canvas>
        </div>
      </div>

      <input type="file" id="ytp-file-import" multiple accept="video/*,audio/*,image/*,.mp4,.webm,.mp3,.wav,.ogg,.png,.jpg,.gif" style="display:none">
    `;

    // Wire events
    document.getElementById("ytp-btn-play").addEventListener("click", () => isPlaying ? stopPlayback() : startPlayback());
    document.getElementById("ytp-btn-stop").addEventListener("click", () => { stopPlayback(); playhead = 0; updatePreviewAndUI(); });
    document.getElementById("ytp-btn-in").addEventListener("click", () => { markIn = +playhead.toFixed(2); if (markOut !== null && markOut <= markIn) markOut = null; updatePreviewAndUI(); });
    document.getElementById("ytp-btn-out").addEventListener("click", () => { markOut = +playhead.toFixed(2); if (markIn === null || markIn >= markOut) markIn = Math.max(0, +(markOut - 1.5).toFixed(2)); updatePreviewAndUI(); });
    document.getElementById("ytp-btn-clear-range").addEventListener("click", () => { markIn = null; markOut = null; updatePreviewAndUI(); });
    document.getElementById("ytp-btn-split").addEventListener("click", splitSelectedAtPlayhead);
    document.getElementById("ytp-btn-dup").addEventListener("click", () => {
      const c = getSelectedClip();
      if (!c) return;
      snapshotUndo();
      const copy = { ...c, id: makeId("clip"), start: +(c.start + c.duration).toFixed(3) };
      clips.push(copy);
      selectedClipId = copy.id;
      refreshAll();
    });
    document.getElementById("ytp-btn-del").addEventListener("click", () => {
      if (!selectedClipId) return;
      snapshotUndo();
      clips = clips.filter(c => c.id !== selectedClipId);
      selectedClipId = null;
      refreshAll();
    });
    document.getElementById("ytp-btn-undo").addEventListener("click", undo);
    document.getElementById("ytp-btn-redo").addEventListener("click", redo);
    document.getElementById("ytp-btn-zoom-in").addEventListener("click", () => { pxPerSec = Math.min(200, pxPerSec * 1.3); drawTimeline(); });
    document.getElementById("ytp-btn-zoom-out").addEventListener("click", () => { pxPerSec = Math.max(15, pxPerSec / 1.3); drawTimeline(); });
    document.getElementById("ytp-btn-exp-mp4").addEventListener("click", () => exportProject("mp4"));
    document.getElementById("ytp-btn-exp-mp3").addEventListener("click", () => exportProject("mp3"));
    document.getElementById("ytp-btn-clear-all").addEventListener("click", () => {
      if (!clips.length) return;
      snapshotUndo();
      clips = []; selectedClipId = null; playhead = 0; markIn = null; markOut = null;
      refreshAll();
    });

    document.getElementById("ytp-btn-separate").addEventListener("click", runVocalSeparationOnSelected);
    document.getElementById("ytp-btn-swap").addEventListener("click", generateAndSwapLine);
    document.getElementById("ytp-mac-sus").addEventListener("click", applyMacroSuS);
    document.getElementById("ytp-mac-stut").addEventListener("click", applyMacroStutter);
    document.getElementById("ytp-mac-fry").addEventListener("click", applyMacroDeepFry);
    document.getElementById("ytp-mac-bruh").addEventListener("click", applyMacroBruhCutoff);

    document.getElementById("ytp-swap-speed").addEventListener("input", (e) => {
      document.getElementById("ytp-swap-speed-v").textContent = parseFloat(e.target.value).toFixed(2) + "x";
    });
    document.getElementById("ytp-swap-pitch").addEventListener("input", (e) => {
      document.getElementById("ytp-swap-pitch-v").textContent = parseFloat(e.target.value) + " st";
    });

    // Bin Tabs & Right Inspector Tabs
    document.querySelectorAll(".ytp-bin-tab").forEach(btn => {
      btn.addEventListener("click", () => renderBinList(btn.dataset.bintab));
    });
    document.querySelectorAll("[data-ytptab]").forEach(btn => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.ytptab;
        document.querySelectorAll("[data-ytptab]").forEach(b => b.classList.toggle("active", b === btn));
        document.getElementById("ytp-tab-swap").style.display = t === "swap" ? "block" : "none";
        document.getElementById("ytp-tab-fx").style.display = t === "fx" ? "block" : "none";
      });
    });

    // PC File Import
    const fInput = document.getElementById("ytp-file-import");
    document.getElementById("ytp-btn-import").addEventListener("click", () => fInput.click());
    fInput.addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      for (const f of files) {
        window.MarioApp.setStatus(`Importing ${f.name}...`);
        try {
          const aid = "pc_" + makeId("asset");
          let asset, tr;
          if (f.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(f.name)) {
            asset = await loadVideoAsset(aid, f.name, f);
            tr = "V1";
          } else if (f.type.startsWith("image/") || /\.(png|jpg|jpeg|gif|webp)$/i.test(f.name)) {
            asset = await loadImageAsset(aid, f.name, f);
            tr = "V1";
          } else {
            asset = await loadAudioAsset(aid, f.name, await f.arrayBuffer(), "sfx");
            tr = asset.duration > 15 ? "A2" : "A3";
          }
          snapshotUndo();
          const c = makeClip(tr, asset, playhead);
          clips.push(c);
          selectedClipId = c.id;
        } catch (err) {
          alert(`Could not import ${f.name}: ${err.message}`);
        }
      }
      window.MarioApp.setStatus("");
      refreshAll();
    });

    // Clip FX bindings
    const bindRange = (id, prop, fmt, mult = 1) => {
      document.getElementById(id).addEventListener("input", (e) => {
        const c = getSelectedClip();
        if (!c) return;
        const v = parseFloat(e.target.value);
        c[prop] = v * mult;
        document.getElementById(id + "-v").textContent = fmt(v);
        updatePreviewAndUI();
      });
    };
    bindRange("ytp-fx-vol", "volume", v => Math.round(v) + "%", 0.01);
    bindRange("ytp-fx-speed", "speed", v => v.toFixed(2) + "x", 1);
    bindRange("ytp-fx-stutter", "stutter", v => Math.round(v) + "x", 1);
    bindRange("ytp-fx-earrape", "earrape", v => Math.round(v) + "%", 1);
    bindRange("ytp-fx-zoom", "zoom", v => v.toFixed(2) + "x", 1);
    bindRange("ytp-fx-shake", "shake", v => Math.round(v) + "%", 1);
    bindRange("ytp-fx-deepfry", "deepfry", v => Math.round(v) + "%", 1);

    const bindChk = (id, prop, also) => {
      document.getElementById(id).addEventListener("change", (e) => {
        const c = getSelectedClip();
        if (!c) return;
        c[prop] = e.target.checked;
        if (also) c[also] = e.target.checked;
        updatePreviewAndUI();
      });
    };
    bindChk("ytp-fx-rev", "reverse", "vReverse");
    bindChk("ytp-fx-mute", "mute");
    bindChk("ytp-fx-fliph", "flipH");
    bindChk("ytp-fx-flipv", "flipV");
    bindChk("ytp-fx-invert", "invert");
    bindChk("ytp-fx-hue", "hueSpin");
    bindChk("ytp-fx-freeze", "freeze");
    document.getElementById("ytp-fx-caption").addEventListener("input", (e) => {
      const c = getSelectedClip();
      if (!c) return;
      c.caption = e.target.value;
      updatePreviewAndUI();
    });

    // Live-refresh YTP Line Swapper voice list whenever a Custom Character is added or deleted
    window.addEventListener("mariotalk:voiceschanged", () => {
      const sel = document.getElementById("ytp-swap-voice");
      if (!sel) return;
      const cur = sel.value || "mario";
      sel.innerHTML = window.MarioApp.buildVoiceSelectOptionsHtml(cur, { includeCustom: true });
      if (window.MarioApp.VOICE_CATALOG[cur]) sel.value = cur;
    });

    // Keyboard shortcuts inside YTP mode
    window.addEventListener("keydown", (e) => {
      if (window.MarioApp.getMode() !== "ytp") return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === " ") { e.preventDefault(); isPlaying ? stopPlayback() : startPlayback(); }
      else if (e.key.toLowerCase() === "s") { e.preventDefault(); splitSelectedAtPlayhead(); }
      else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedClipId) {
          e.preventDefault();
          snapshotUndo();
          clips = clips.filter(c => c.id !== selectedClipId);
          selectedClipId = null;
          refreshAll();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
    });

    wireTimelineMouse();
    loadMemeManifest();
    refreshAll();
  }

  window.MarioApp.registerModeController("ytp", {
    onActivate: () => { mountUI(); refreshAll(); },
    onDeactivate: () => { stopPlayback(); },
    onExport: (kind) => { exportProject(kind); }
  });
})(window);
