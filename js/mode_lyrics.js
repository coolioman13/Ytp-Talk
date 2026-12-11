// Mario Talk — Mode 3: Lyric Replacer & Meme Caption Music Video Maker
// Pure client-side HTML5 (works natively on GitHub Pages & localhost)
// Features: Built-in STFT vocal/instrumental separation + manual stem import (recommends vocalremover.org/next),
// 3 lyric methods (Paste + Align, Online Synced LRCLIB/Google Search, Full Browser Whisper AI Auto-Detect),
// exact speed/timing & optional melody pitch-matching replacement with all 30 characters,
// authentic Impact meme-caption music video renderer (matching reference style), and full MP4/MP3 export!

(function (global) {
  "use strict";

  let mounted = false;
  let rootEl = null;

  // Audio State
  let origBuffer = null;     // AudioBuffer (full song)
  let vocalPcm = null;       // Float32Array mono 44.1kHz
  let instL = null;          // Float32Array
  let instR = null;          // Float32Array
  let sampleRate = 44100;
  let songDuration = 0;
  let songTitle = "";

  // Timed Lyric Lines: [{ id, start, end, text, voiceOverride, renderedResult, wordTimes }]
  let lyricLines = [];
  let nextLineId = 1;

  // Final Mixed Cover State
  let coverMixL = null;
  let coverMixR = null;
  let coverCharTimeline = []; // [{ start, end, voiceId, synthResult, text, words:[{w,t0,t1}] }]

  // Playback State
  let isPlaying = false;
  let playSource = null;
  let playStartCtx = 0;
  let playOffset = 0;
  let rafId = 0;
  const visualStateBag = { lastVideoTime: -1, lastSpanTime: -1, lastSpeaker: "mario", lastTf2Beat: -1, lastFrameIdx: -1 };

  function resampleMono(src, fromSr, toSr) {
    if (fromSr === toSr) return src;
    const outLen = Math.max(1, Math.round((src.length * toSr) / fromSr));
    const out = new Float32Array(outLen);
    const ratio = src.length / outLen;
    for (let i = 0; i < outLen; i++) {
      const p = i * ratio;
      const i0 = p | 0;
      const i1 = Math.min(src.length - 1, i0 + 1);
      const f = p - i0;
      out[i] = src[i0] * (1 - f) + src[i1] * f;
    }
    return out;
  }

  function stopPlayback() {
    isPlaying = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (playSource) {
      try { playSource.stop(); } catch (_) {}
      try { playSource.disconnect(); } catch (_) {}
      playSource = null;
    }
    const btn = document.getElementById("lyr-btn-play");
    if (btn) btn.textContent = "Play MV";
  }

  function playStereoBuffer(left, right, sr, startSec = 0, durSec = null, syncVideo = false) {
    stopPlayback();
    if (!left || !left.length) return;
    const ac = window.MarioApp.ensureAudioContext();
    const abuf = ac.createBuffer(2, left.length, sr);
    abuf.getChannelData(0).set(left);
    abuf.getChannelData(1).set(right || left);
    const src = ac.createBufferSource();
    src.buffer = abuf;
    src.connect(ac.destination);
    playSource = src;
    playStartCtx = ac.currentTime;
    playOffset = startSec;
    isPlaying = true;
    if (durSec) src.start(0, startSec, durSec);
    else src.start(0, startSec);

    if (!syncVideo) {
      src.onended = () => { if (playSource === src) isPlaying = false; };
      return;
    }

    const btn = document.getElementById("lyr-btn-play");
    if (btn) btn.textContent = "Stop";
    const total = left.length / sr;
    const canvas = document.getElementById("lyr-mv-canvas");
    const ctx = canvas.getContext("2d");
    const slider = document.getElementById("lyr-seek");

    const tick = () => {
      if (!isPlaying) return;
      const t = playOffset + (ac.currentTime - playStartCtx);
      if (t >= total) {
        playOffset = 0;
        stopPlayback();
        if (slider) slider.value = "0";
        renderMusicVideoFrame(ctx, canvas.width, canvas.height, 0, false);
        updateTimeLabel(0, total);
        return;
      }
      if (slider) slider.value = String(t);
      updateTimeLabel(t, total);
      renderMusicVideoFrame(ctx, canvas.width, canvas.height, t, false);
      highlightActiveLyricRow(t);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function updateTimeLabel(cur, total) {
    const el = document.getElementById("lyr-time");
    if (el) el.textContent = `${cur.toFixed(2)} / ${total.toFixed(2)}s`;
  }

  function highlightActiveLyricRow(t) {
    const rows = document.querySelectorAll("#lyr-tbody tr");
    rows.forEach((tr) => {
      const s = parseFloat(tr.dataset.start);
      const e = parseFloat(tr.dataset.end);
      tr.classList.toggle("active-line", t >= s && t <= e);
    });
  }

  // ---------- Step 1: Load Song / Manual Stems / Built-in Separation ----------
  function updateStemStatus() {
    const el = document.getElementById("lyr-stem-status");
    if (!el) return;
    const parts = [];
    if (origBuffer) parts.push(`Full Song: ${origBuffer.duration.toFixed(1)}s`);
    if (vocalPcm) parts.push(`Vocals: Ready (${(vocalPcm.length / sampleRate).toFixed(1)}s)`);
    if (instL) parts.push(`Instrumental: Ready (${(instL.length / sampleRate).toFixed(1)}s)`);
    el.textContent = parts.length ? parts.join("  |  ") : "No song loaded yet — load a full song or separate Vocals & Instrumental files.";
    document.getElementById("lyr-btn-sep").disabled = !origBuffer;
    document.getElementById("lyr-btn-prev-voc").disabled = !vocalPcm;
    document.getElementById("lyr-btn-prev-inst").disabled = !instL;
  }

  async function handleFullSongFile(file) {
    window.MarioApp.setStatus(`Decoding ${file.name}...`);
    try {
      const ab = await file.arrayBuffer();
      const dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab);
      origBuffer = dec.audioBuffer;
      sampleRate = dec.sampleRate;
      songDuration = dec.duration;
      songTitle = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      const qInp = document.getElementById("lyr-search-q");
      if (qInp && !qInp.value.trim()) qInp.value = songTitle;
      // Default vocal/inst buffers until separated
      vocalPcm = new Float32Array(dec.left.length);
      for (let i = 0; i < dec.left.length; i++) vocalPcm[i] = 0.5 * (dec.left[i] + dec.right[i]);
      instL = null;
      instR = null;
      updateStemStatus();
      window.MarioApp.setStatus(`Loaded "${file.name}" (${songDuration.toFixed(1)}s) — click Auto-Separate Vocals & Instrumental!`);
    } catch (err) {
      window.MarioApp.setStatus("");
      alert("Could not decode audio/video file: " + err.message);
    }
  }

  async function handleManualStem(kind, file) {
    window.MarioApp.setStatus(`Loading ${kind}: ${file.name}...`);
    try {
      const ab = await file.arrayBuffer();
      const dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab);
      sampleRate = dec.sampleRate;
      songDuration = Math.max(songDuration, dec.duration);
      if (kind === "vocals") {
        vocalPcm = new Float32Array(dec.left.length);
        for (let i = 0; i < dec.left.length; i++) vocalPcm[i] = 0.5 * (dec.left[i] + dec.right[i]);
      } else {
        instL = dec.left;
        instR = dec.right;
      }
      if (!songTitle) {
        songTitle = file.name.replace(/\.[^.]+$/, "").replace(/[\(\[]?(vocals|instrumental|music|karaoke)[\)\]]?/gi, "").replace(/[_-]+/g, " ").trim();
        const qInp = document.getElementById("lyr-search-q");
        if (qInp && !qInp.value.trim()) qInp.value = songTitle;
      }
      updateStemStatus();
      window.MarioApp.setStatus(`Loaded manual ${kind} stem!`);
    } catch (err) {
      window.MarioApp.setStatus("");
      alert(`Could not load ${kind} file: ` + err.message);
    }
  }

  async function runAutoSeparate() {
    if (!origBuffer) return;
    stopPlayback();
    const preset = document.getElementById("lyr-sep-preset").value || "balanced";
    window.MarioApp.showExportProgress("Separating Vocals & Instrumental...", "Running STFT Center + HPSS separator...", 0.04);
    try {
      const sep = await window.MarioAudioSep.separateVocalsInstrumental(origBuffer, { preset }, (p) => {
        window.MarioApp.updateExportProgress(p, `Separating vocals & instrumental... ${Math.round(p * 100)}%`);
      });
      sampleRate = sep.sampleRate;
      songDuration = sep.duration;
      vocalPcm = sep.vocals;
      instL = sep.instrumentalL;
      instR = sep.instrumentalR;
      updateStemStatus();
      window.MarioApp.hideExportProgress();
      window.MarioApp.setStatus("Separation complete! Preview Vocals/Instrumental or use vocalremover.org/next if needed.");
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Separation failed: " + err.message);
    }
  }

  // ---------- Step 2: Lyrics Discovery (Paste, Search LRCLIB/Google, Full AI Auto-Detect) ----------
  function renderLyricTable() {
    const tbody = document.getElementById("lyr-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";
    const leadVoice = document.getElementById("lyr-lead-voice")?.value || "mario";
    const voiceOpts = `<option value="">(Lead)</option>` + window.MarioApp.buildVoiceSelectOptionsHtml("");

    for (const ln of lyricLines) {
      const tr = document.createElement("tr");
      tr.dataset.id = ln.id;
      tr.dataset.start = ln.start;
      tr.dataset.end = ln.end;
      tr.innerHTML = `
        <td><input type="number" step="0.05" min="0" value="${ln.start.toFixed(2)}" class="lyr-s"></td>
        <td><input type="number" step="0.05" min="0.1" value="${ln.end.toFixed(2)}" class="lyr-e"></td>
        <td><input type="text" value="${escapeAttr(ln.text)}" class="lyr-t"></td>
        <td><select class="qt-select lyr-v" style="width:94px;height:20px;font-size:10px">${voiceOpts}</select></td>
        <td style="white-space:nowrap">
          <button class="qt-mini-btn lyr-play-orig" type="button" title="Hear original vocals here">&#9654;</button>
          <button class="qt-mini-btn danger lyr-del" type="button" title="Remove line">&times;</button>
        </td>
      `;
      const vSel = tr.querySelector(".lyr-v");
      vSel.value = ln.voiceOverride || "";
      tr.querySelector(".lyr-s").addEventListener("change", (e) => { ln.start = Math.max(0, parseFloat(e.target.value) || 0); tr.dataset.start = ln.start; });
      tr.querySelector(".lyr-e").addEventListener("change", (e) => { ln.end = Math.max(ln.start + 0.15, parseFloat(e.target.value) || ln.start + 1); tr.dataset.end = ln.end; });
      tr.querySelector(".lyr-t").addEventListener("input", (e) => { ln.text = e.target.value; });
      vSel.addEventListener("change", (e) => { ln.voiceOverride = e.target.value; });
      tr.querySelector(".lyr-play-orig").addEventListener("click", () => {
        if (!vocalPcm) return;
        const dur = Math.max(0.4, ln.end - ln.start);
        playStereoBuffer(vocalPcm, vocalPcm, sampleRate, ln.start, dur, false);
      });
      tr.querySelector(".lyr-del").addEventListener("click", () => {
        lyricLines = lyricLines.filter(x => x.id !== ln.id);
        renderLyricTable();
      });
      tbody.appendChild(tr);
    }
    const cntEl = document.getElementById("lyr-line-count");
    if (cntEl) cntEl.textContent = `${lyricLines.length} timed lines (Lead: ${window.MarioApp.VOICE_CATALOG[leadVoice]?.label || leadVoice})`;
  }

  function escapeAttr(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function applyParsedLines(parsed) {
    lyricLines = parsed.map(p => ({
      id: "ln_" + (nextLineId++),
      start: p.start,
      end: Math.max(p.start + 0.35, p.end),
      text: p.text,
      voiceOverride: ""
    }));
    renderLyricTable();
  }

  async function runLyricsSearch() {
    const q = document.getElementById("lyr-search-q").value.trim();
    if (!q) { alert("Type a song name (and artist) to search!"); return; }
    const box = document.getElementById("lyr-search-results");
    box.style.display = "block";
    box.innerHTML = `<div style="padding:6px;font-size:11px">Searching synced lyrics for "${escapeAttr(q)}"...</div>`;
    try {
      const hits = await window.MarioAudioSep.searchLyricsByName(q);
      if (!hits.length) {
        box.innerHTML = `<div style="padding:6px;font-size:11px">No LRCLIB matches found — try clicking <b>Google Lyrics &#8599;</b> and pasting them below!</div>`;
        return;
      }
      box.innerHTML = "";
      for (const h of hits) {
        const row = document.createElement("div");
        row.className = "qt-list-item";
        const badge = h.syncedLyrics ? `<span style="color:#087a24;font-weight:700">[SYNCED LRC]</span>` : `<span style="color:#777">[PLAIN]</span>`;
        row.innerHTML = `
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${badge} <b>${escapeAttr(h.trackName)}</b> — ${escapeAttr(h.artistName)} (${Math.round(h.duration)}s)</span>
          <button class="qt-mini-btn primary" type="button">Use</button>
        `;
        row.querySelector("button").addEventListener("click", () => {
          const raw = h.syncedLyrics || h.plainLyrics || "";
          document.getElementById("lyr-paste-box").value = raw;
          const phrases = vocalPcm ? window.MarioAudioSep.detectVocalPhrases(vocalPcm, sampleRate) : [];
          const parsed = window.MarioAudioSep.parseLrcOrPlain(raw, phrases, songDuration || h.duration);
          applyParsedLines(parsed);
          box.style.display = "none";
          window.MarioApp.setStatus(`Loaded ${parsed.length} ${h.syncedLyrics ? "synced" : "aligned"} lyric lines!`);
        });
        box.appendChild(row);
      }
    } catch (err) {
      box.innerHTML = `<div style="padding:6px;font-size:11px;color:#900">Search error: ${escapeAttr(err.message)}. Use Google Lyrics or Paste instead.</div>`;
    }
  }

  async function runAutoDetectLyrics() {
    if (!vocalPcm) { alert("Load a song (or manual Vocals file) first!"); return; }
    window.MarioApp.showExportProgress("Auto-Detecting Lyrics from Vocals (AI)...", "Initializing browser Whisper AI...", 0.08);
    try {
      const lines = await window.MarioAudioSep.autoDetectLyricsAI(vocalPcm, sampleRate, (msg) => {
        window.MarioApp.updateExportProgress(0.5, msg);
      });
      window.MarioApp.hideExportProgress();
      if (!lines.length) {
        alert("Whisper detected no clear English lyrics. Try searching by song name or pasting the lyrics!");
        return;
      }
      document.getElementById("lyr-paste-box").value = lines.map(l => {
        const mm = String(Math.floor(l.start / 60)).padStart(2, "0");
        const ss = (l.start % 60).toFixed(2).padStart(5, "0");
        return `[${mm}:${ss}] ${l.text}`;
      }).join("\n");
      applyParsedLines(lines);
      window.MarioApp.setStatus(`AI detected ${lines.length} timed lyric lines!`);
    } catch (err) {
      window.MarioApp.hideExportProgress();
      console.warn("Whisper AI auto-detect error:", err);
      // Graceful fallback to vocal phrase slicing
      const phrases = window.MarioAudioSep.detectVocalPhrases(vocalPcm, sampleRate);
      if (phrases.length) {
        applyParsedLines(phrases.map((p, i) => ({ start: p.start, end: p.end, text: `Line ${i + 1}` })));
        alert(`Browser AI model couldn't load (${err.message}). Auto-sliced ${phrases.length} vocal phrase slots from the vocals instead — paste or search lyrics to fill them!`);
      } else {
        alert("Auto-detect failed: " + err.message);
      }
    }
  }

  // ---------- Step 3: Exact Word-by-Word Voice-Band Vocal Lock & Melody-Matched Replacement ----------
  const DIPHTHONGS = new Set(["AW", "AY", "EY", "OW", "OY"]);

  function measureActiveVocalSpan(pcm, sr, startSec, endSec, nextLineStartSec = null) {
    const safeEnd = Math.max(startSec + 0.35, endSec);
    if (!pcm || !pcm.length) {
      return { vStart: startSec, vEnd: safeEnd, env: null, hopSec: 0.01, floor: 0, medF0: 0, pitchTrack: null, segStart: startSec };
    }
    const i0 = Math.max(0, Math.floor(startSec * sr));
    const i1 = Math.min(pcm.length, Math.ceil(safeEnd * sr));
    if (i1 - i0 < 400) {
      return { vStart: startSec, vEnd: safeEnd, env: null, hopSec: 0.01, floor: 0, medF0: 0, pitchTrack: null, segStart: startSec };
    }
    const seg = pcm.subarray(i0, i1);
    const hopSec = 0.01;
    // Voice-band (250-3200Hz) envelope ignores kick drums, sub-bass & hi-hats!
    const { env } = window.MarioAudioSep.computeVoiceBandEnvelope(seg, sr, hopSec);
    if (!env.length) {
      return { vStart: startSec, vEnd: safeEnd, env: null, hopSec, floor: 0, medF0: 0, pitchTrack: null, segStart: startSec };
    }

    // Use 75th percentile of active vocal energy (NOT single snare/shout spike!) so quiet held notes never get chopped!
    const activeVals = [];
    const allSorted = Array.from(env).sort((a, b) => a - b);
    const floor = allSorted[Math.floor(allSorted.length * 0.15)] || 0;
    const peak = allSorted[allSorted.length - 1] || 0;
    if (peak < 0.010) {
      return { vStart: startSec, vEnd: safeEnd, env: null, hopSec, floor: 0, medF0: 0, pitchTrack: null, segStart: startSec };
    }
    for (let i = 0; i < env.length; i++) if (env[i] > Math.max(0.010, floor * 1.4)) activeVals.push(env[i]);
    activeVals.sort((a, b) => a - b);
    const refLoud = activeVals.length ? activeVals[Math.floor(activeVals.length * 0.75)] : peak;
    // Generous -18 dB singing tail threshold catches held vowels cleanly while rejecting silence
    const th = Math.min(refLoud * 0.24, Math.max(0.010, floor + (refLoud - floor) * 0.13));

    // Find active vocal islands (merging internal stops/breaths < 0.32s)
    const islands = [];
    let inV = false, b0 = 0, bPeak = 0;
    for (let i = 0; i < env.length; i++) {
      if (env[i] >= th) {
        if (!inV) { inV = true; b0 = i; bPeak = env[i]; }
        else if (env[i] > bPeak) bPeak = env[i];
      } else if (inV) {
        inV = false;
        islands.push({ s: startSec + b0 * hopSec, e: startSec + i * hopSec, peak: bPeak });
      }
    }
    if (inV) islands.push({ s: startSec + b0 * hopSec, e: startSec + env.length * hopSec, peak: bPeak });

    const merged = [];
    for (const b of islands) {
      if (b.e - b.s < 0.05 && b.peak < refLoud * 0.45) continue;
      if (merged.length && (b.s - merged[merged.length - 1].e) < 0.32) {
        merged[merged.length - 1].e = b.e;
        merged[merged.length - 1].peak = Math.max(merged[merged.length - 1].peak, b.peak);
      } else {
        merged.push({ ...b });
      }
    }

    // NEXT-LINE PICKUP GUARD (eliminates the "words delayed right before the next big lyric" bug!):
    // If there is a clear silent gap (>=0.38s) followed by a short trailing island right next to nextLineStart,
    // that trailing island is the NEXT line's pickup syllable/breath — drop it!
    const nextLimit = (nextLineStartSec != null && nextLineStartSec > startSec) ? nextLineStartSec : safeEnd;
    while (merged.length >= 2) {
      const last = merged[merged.length - 1];
      const prev = merged[merged.length - 2];
      const gap = last.s - prev.e;
      const lastDur = last.e - last.s;
      const nearNext = (nextLimit - last.s) < 0.72;
      if ((gap >= 0.38 && nearNext && lastDur < 0.70) || (gap >= 0.65 && lastDur < 0.42)) {
        merged.pop();
      } else {
        break;
      }
    }

    // Also drop a tiny leading noise click if separated by >=0.55s from the real vocal start
    while (merged.length >= 2) {
      const first = merged[0];
      const second = merged[1];
      if ((first.e - first.s) < 0.16 && (second.s - first.e) >= 0.50 && first.peak < refLoud * 0.55) {
        merged.shift();
      } else {
        break;
      }
    }

    const vStart = merged.length ? Math.max(startSec, merged[0].s) : startSec;
    const vEnd = merged.length
      ? Math.min(safeEnd, Math.max(vStart + 0.32, merged[merged.length - 1].e))
      : safeEnd;

    // Extract pitch track across the segment for per-word melody following
    const pt = window.MarioAudioSep.extractPitchTrack(seg, sr, 0.03);
    const voiced = [];
    for (let i = 0; i < pt.f0.length; i++) if (pt.f0[i] > 75 && pt.f0[i] < 500) voiced.push(pt.f0[i]);
    voiced.sort((a, b) => a - b);
    const medF0 = voiced.length >= 3 ? voiced[voiced.length >> 1] : 0;

    return { vStart, vEnd, env, hopSec, floor, medF0, pitchTrack: pt, segStart: startSec };
  }

  function getWordPhoneticWeight(wordText, isLastWord) {
    const clean = String(wordText || "").replace(/[^a-zA-Z0-9']/g, "");
    let w = 0;
    if (clean && window.MarioG2P && typeof window.MarioG2P.wordToPhonemes === "function") {
      const phs = window.MarioG2P.wordToPhonemes(clean);
      for (const p of (phs || [])) {
        if (DIPHTHONGS.has(p.ph)) w += 1.35;
        else if (window.MarioG2P.VOWEL_SET && window.MarioG2P.VOWEL_SET.has(p.ph)) w += (p.st === 1 ? 1.25 : 1.0);
        else w += 0.32;
      }
    }
    if (w <= 0) {
      const syls = (clean.toLowerCase().match(/[aeiouy]+/g) || []).length;
      w = Math.max(1.0, syls * 1.15);
    }
    if (/[,.!?;:—-]$/.test(wordText)) w *= 1.16;
    if (isLastWord) w *= 1.24; // Singers naturally sustain the final word of a lyric phrase
    return Math.max(0.65, w);
  }

  function medianF0InRange(span, t0, t1) {
    if (!span || !span.pitchTrack || !span.pitchTrack.f0.length) return span ? span.medF0 : 0;
    const pt = span.pitchTrack;
    const f0 = Math.max(0, Math.floor((t0 - span.segStart) / pt.hopSec));
    const f1 = Math.min(pt.f0.length - 1, Math.ceil((t1 - span.segStart) / pt.hopSec));
    const vals = [];
    for (let i = f0; i <= f1; i++) {
      if (pt.f0[i] > 75 && pt.f0[i] < 500) vals.push(pt.f0[i]);
    }
    if (vals.length < 2) return span.medF0 || 0;
    vals.sort((a, b) => a - b);
    return vals[vals.length >> 1];
  }

  // Maps EVERY word in a lyric line onto exact [t0, t1] song timestamps using the real voice-band
  // vocal activity CDF so held notes slow down cleanly and words NEVER delay before the next lyric!
  function alignLineWordsToVocals(text, span) {
    const rawTokens = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!rawTokens.length) return [];

    // Group any inline [speaker] tag with the following word
    const words = [];
    let pendingTag = "";
    for (const tok of rawTokens) {
      if (/^\[[^\]]+\]$/.test(tok)) {
        pendingTag += (pendingTag ? " " : "") + tok;
      } else {
        words.push({
          speakText: pendingTag ? (pendingTag + " " + tok) : tok,
          displayText: tok
        });
        pendingTag = "";
      }
    }
    if (!words.length) return [{ speakText: text, displayText: text, t0: span.vStart, t1: span.vEnd, medF0: span.medF0 }];

    const weights = words.map((w, idx) => getWordPhoneticWeight(w.displayText, idx === words.length - 1));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const totalSpanDur = Math.max(0.28, span.vEnd - span.vStart);

    // Build cumulative voice-band vocal activity curve over [vStart, vEnd]
    let cdfToTime;
    if (span.env && span.env.length > 4) {
      const iStart = Math.max(0, Math.floor((span.vStart - span.segStart) / span.hopSec));
      const iEnd = Math.min(span.env.length - 1, Math.ceil((span.vEnd - span.segStart) / span.hopSec));
      const count = Math.max(1, iEnd - iStart + 1);
      const act = new Float32Array(count);
      let meanAct = 0;
      for (let k = 0; k < count; k++) {
        const a = Math.max(0, span.env[iStart + k] - span.floor);
        act[k] = Math.pow(a, 0.65);
        meanAct += act[k];
      }
      meanAct = Math.max(1e-4, meanAct / count);

      // Blend 80% real voice-band vocal activity + 20% steady time floor so words stretch smoothly
      // onto held notes without ever snapping abruptly or stalling right before the next lyric!
      const cdf = new Float32Array(count + 1);
      for (let k = 0; k < count; k++) {
        cdf[k + 1] = cdf[k] + (act[k] * 0.80 + meanAct * 0.20);
      }
      const cdfTotal = Math.max(1e-6, cdf[count]);
      for (let k = 0; k <= count; k++) cdf[k] /= cdfTotal;

      cdfToTime = (u) => {
        const cu = Math.max(0, Math.min(1, u));
        let lo = 0, hi = count;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cdf[mid] < cu) lo = mid + 1;
          else hi = mid;
        }
        const idx = Math.max(1, lo);
        const c0 = cdf[idx - 1], c1 = cdf[idx];
        const frac = (c1 > c0 + 1e-9) ? (cu - c0) / (c1 - c0) : 0;
        return span.vStart + ((idx - 1 + frac) / count) * totalSpanDur;
      };
    } else {
      cdfToTime = (u) => span.vStart + Math.max(0, Math.min(1, u)) * totalSpanDur;
    }

    const out = [];
    let cumW = 0;
    for (let i = 0; i < words.length; i++) {
      const u0 = cumW / totalW;
      cumW += weights[i];
      const u1 = cumW / totalW;
      const t0 = cdfToTime(u0);
      const t1 = Math.max(t0 + 0.14, cdfToTime(u1));
      out.push({
        speakText: words[i].speakText,
        displayText: words[i].displayText,
        t0,
        t1: Math.min(span.vEnd, t1),
        medF0: medianF0InRange(span, t0, t1)
      });
    }
    // Enforce clean monotonic non-overlapping slots ending right at span.vEnd
    for (let i = 0; i < out.length; i++) {
      if (i > 0 && out[i].t0 < out[i - 1].t1) out[i].t0 = out[i - 1].t1;
      if (out[i].t1 < out[i].t0 + 0.12) out[i].t1 = Math.min(span.vEnd, out[i].t0 + 0.14);
    }
    if (out.length) out[out.length - 1].t1 = Math.max(out[out.length - 1].t0 + 0.15, span.vEnd);
    return out;
  }

  function snapAllLinesToVocals() {
    if (!vocalPcm || !vocalPcm.length) {
      alert("Load a song & separate vocals (or load Manual Vocals) first!");
      return;
    }
    if (!lyricLines.length) {
      alert("Add, search, or paste lyrics first!");
      return;
    }
    lyricLines.sort((a, b) => a.start - b.start);
    const totalSongSec = vocalPcm.length / sampleRate;
    for (let i = 0; i < lyricLines.length; i++) {
      const ln = lyricLines[i];
      const nextStart = (i + 1 < lyricLines.length)
        ? lyricLines[i + 1].start
        : Math.min(totalSongSec, ln.start + 9.0);
      const searchEnd = Math.min(totalSongSec, Math.max(ln.end, nextStart - 0.04));
      const span = measureActiveVocalSpan(vocalPcm, sampleRate, ln.start, searchEnd, nextStart);
      ln.start = +span.vStart.toFixed(2);
      ln.end = +Math.max(ln.start + 0.35, span.vEnd).toFixed(2);
    }
    renderLyricTable();
    window.MarioApp.setStatus(`Snapped ${lyricLines.length} lyric lines to exact song vocal boundaries!`);
  }

  function extractWordsFromSpans(spans, offsetSec, scaleDur) {
    // Group MarioSynth spans into word-level timings for crisp word-by-word meme captions!
    const words = [];
    for (const sp of (spans || [])) {
      const raw = (sp.displayWord || sp.word || "").trim();
      if (!raw || raw.startsWith("_")) continue;
      const t0 = offsetSec + sp.outStart * scaleDur;
      const t1 = offsetSec + sp.outEnd * scaleDur;
      const parts = raw.split(/\s+/).filter(Boolean);
      const step = (t1 - t0) / Math.max(1, parts.length);
      for (let i = 0; i < parts.length; i++) {
        const w = parts[i];
        const wt0 = t0 + i * step;
        const wt1 = t0 + (i + 1) * step;
        const prev = words[words.length - 1];
        if (prev && prev.text.toLowerCase() === w.toLowerCase() && Math.abs(wt0 - prev.t1) < 0.08 && parts.length === 1) {
          prev.t1 = Math.max(prev.t1, wt1);
        } else {
          words.push({ text: w, t0: wt0, t1: wt1 });
        }
      }
    }
    return words;
  }

  async function generateCoverAndMV() {
    if (!lyricLines.length) {
      alert("Add, search, or auto-detect at least one lyric line first!");
      return;
    }
    stopPlayback();

    const leadVoice = document.getElementById("lyr-lead-voice").value || "mario";
    const pitchFollow = (parseFloat(document.getElementById("lyr-pitch-follow").value) || 0) / 100;
    const vocGain = (parseFloat(document.getElementById("lyr-voc-vol").value) || 115) / 100;
    const instGain = (parseFloat(document.getElementById("lyr-inst-vol").value) || 85) / 100;
    const origBleed = (parseFloat(document.getElementById("lyr-orig-bleed").value) || 0) / 100;
    const addReverb = document.getElementById("lyr-reverb").checked;

    window.MarioApp.showExportProgress("Generating Character Song & Music Video...", "Loading character voices...", 0.05);
    try {
      // Preload lead + any per-line override voices
      const needed = new Set([leadVoice]);
      for (const ln of lyricLines) {
        if (ln.voiceOverride) needed.add(ln.voiceOverride);
      }
      for (const v of needed) {
        if (v !== "mario" && v !== "luigi") {
          const ok = await window.MarioApp.ensureVoiceLoaded(v);
          if (!ok) throw new Error(`Could not load voice "${v}".`);
        }
      }

      const masterSr = window.MarioApp.masterSampleRate;
      const lastLineEnd = lyricLines.reduce((m, l) => Math.max(m, l.end), 0);
      const totalDur = Math.max(songDuration, lastLineEnd + 1.0, 2.0);
      const totalSamples = Math.ceil(totalDur * masterSr);

      const mixL = new Float32Array(totalSamples);
      const mixR = new Float32Array(totalSamples);

      // Lay down Instrumental bed (or silent if user only gave vocals/lyrics)
      if (instL && instL.length) {
        const rL = resampleMono(instL, sampleRate, masterSr);
        const rR = instR ? resampleMono(instR, sampleRate, masterSr) : rL;
        const lim = Math.min(totalSamples, rL.length);
        for (let i = 0; i < lim; i++) {
          mixL[i] += rL[i] * instGain;
          mixR[i] += rR[i] * instGain;
        }
      }
      if (origBleed > 0.01 && vocalPcm && vocalPcm.length) {
        const rV = resampleMono(vocalPcm, sampleRate, masterSr);
        const lim = Math.min(totalSamples, rV.length);
        for (let i = 0; i < lim; i++) {
          mixL[i] += rV[i] * origBleed;
          mixR[i] += rV[i] * origBleed;
        }
      }

      // Track character vocal layer separately so we can apply gentle studio vocal reverb cleanly
      const charVoc = new Float32Array(totalSamples);
      coverCharTimeline = [];

      // Sort a copy by start time so nextLineStart is always strictly ordered
      const orderedLines = lyricLines.slice().sort((a, b) => a.start - b.start);

      // Measure base F0 of each voice pack for pitch-follow target
      for (let i = 0; i < orderedLines.length; i++) {
        const ln = orderedLines[i];
        const cleanTxt = (ln.text || "").trim();
        if (!cleanTxt) continue;
        const vid = ln.voiceOverride || leadVoice;
        const pack = window.MarioApp.voicePacks.get(vid);
        const charBaseF0 = (pack && pack.baseF0) || 155;

        window.MarioApp.updateExportProgress(0.10 + 0.80 * (i / orderedLines.length), `Synthesizing line ${i + 1}/${orderedLines.length}: "${cleanTxt.slice(0, 28)}"...`);
        await new Promise(r => setTimeout(r, 0));

        const nextLineStart = (i + 1 < orderedLines.length) ? orderedLines[i + 1].start : totalDur;
        const searchEnd = Math.min(nextLineStart - 0.03, Math.max(ln.end, ln.start + 0.35));
        const span = measureActiveVocalSpan(vocalPcm, sampleRate, ln.start, searchEnd, nextLineStart);
        const syncMode = document.getElementById("lyr-sync-mode")?.value || "word_exact";

        // Build synthesis chunks: either EVERY WORD aligned individually to the voice-band vocal envelope,
        // or smooth whole-line singing stretch (user-selectable!).
        const chunks = (syncMode === "word_exact")
          ? alignLineWordsToVocals(cleanTxt, span)
          : [{ speakText: cleanTxt, displayText: cleanTxt, t0: span.vStart, t1: span.vEnd, medF0: span.medF0 }];

        // Keep full-line word list for Karaoke & Classic captions while each chunk renders exact audio & lip-sync
        const lineWords = [];
        const lineEntriesStartIdx = coverCharTimeline.length;

        for (let ci = 0; ci < chunks.length; ci++) {
          const ch = chunks[ci];
          const segTxt = (ch.speakText || "").trim();
          if (!segTxt) continue;
          const targetDur = Math.max(0.14, ch.t1 - ch.t0);

          // Per-word (or per-line) melody pitch follow!
          let semiShift = 0;
          if (pitchFollow > 0.02 && ch.medF0 > 70) {
            const rawSemi = 12 * Math.log2(ch.medF0 / charBaseF0);
            semiShift = Math.max(-7, Math.min(7, rawSemi * pitchFollow));
          }

          // Pass 1: Synthesize at natural speed to measure native character duration
          let res = await window.MarioApp.synthesizeLine(segTxt, vid, {
            speed: 1.0,
            singingMode: true,
            pitchShiftSemitones: semiShift,
            allowSpeakerTags: true
          });

          // Pass 2: True vowel-focused singing tempo stretch to approach targetDur naturally
          if (res.duration > 0.08) {
            const desiredSpeed = res.duration / targetDur;
            const synthSpeed = Math.max(0.24, Math.min(2.8, desiredSpeed));
            if (Math.abs(desiredSpeed - 1.0) > 0.05) {
              res = await window.MarioApp.synthesizeLine(segTxt, vid, {
                speed: synthSpeed,
                singingMode: true,
                durationNorm: 0.95,
                pitchShiftSemitones: semiShift,
                allowSpeakerTags: true
              });
            }
          }

          // Pass 3: Pitch-preserving WSOLA exact-duration lock!
          // Trims trailing silent pad from synth (50ms tail) first so stretch applies purely to voice!
          let finalPcm = res.pcm;
          const trimTail = Math.min(Math.round(masterSr * 0.045), Math.max(0, finalPcm.length - 512));
          if (trimTail > 0) finalPcm = finalPcm.subarray(0, finalPcm.length - trimTail);

          const rawDur = Math.max(0.05, finalPcm.length / masterSr);
          const stretchNeeded = targetDur / rawDur;
          if (Math.abs(stretchNeeded - 1.0) > 0.02 && window.MarioSynth && typeof window.MarioSynth.wsolaStretch === "function") {
            const safeStretch = Math.max(0.32, Math.min(4.8, stretchNeeded));
            finalPcm = window.MarioSynth.wsolaStretch(finalPcm, safeStretch, masterSr);
          }

          // Legato 15ms crossfade overlap with adjacent words so per-word alignment flows smoothly like singing!
          const nextSlotStart = (ci + 1 < chunks.length) ? chunks[ci + 1].t0 : Math.min(nextLineStart - 0.02, span.vEnd + 0.05);
          const legatoPadSec = (ci + 1 < chunks.length && Math.abs(nextSlotStart - ch.t1) < 0.04) ? 0.015 : 0;
          const outStart = Math.max(0, Math.round(ch.t0 * masterSr));
          const availSamples = Math.max(0, totalSamples - outStart);
          const slotMaxSamples = Math.round((targetDur + legatoPadSec + 0.02) * masterSr);
          const copyLen = Math.min(availSamples, finalPcm.length, Math.max(256, slotMaxSamples));
          const fadeInN = Math.min(Math.round(masterSr * 0.014), copyLen >> 3);
          const fadeOutN = Math.min(Math.round(masterSr * 0.018), copyLen >> 3);

          for (let k = 0; k < copyLen; k++) {
            let env = 1.0;
            if (k < fadeInN) env = 0.5 - 0.5 * Math.cos(Math.PI * k / Math.max(1, fadeInN));
            else if (copyLen - k < fadeOutN) env = 0.5 - 0.5 * Math.cos(Math.PI * (copyLen - k) / Math.max(1, fadeOutN));
            charVoc[outStart + k] += finalPcm[k] * vocGain * env;
          }

          const actualDur = copyLen / masterSr;
          const effResDur = Math.max(0.05, rawDur);
          const timeStretch = actualDur / effResDur;
          const playbackRate = effResDur / Math.max(0.05, actualDur);

          let chunkWords;
          if (syncMode === "word_exact") {
            chunkWords = [{ text: ch.displayText, t0: ch.t0, t1: ch.t0 + actualDur }];
          } else {
            chunkWords = extractWordsFromSpans(res.spans, ch.t0, timeStretch);
          }
          for (const wd of chunkWords) lineWords.push(wd);

          coverCharTimeline.push({
            start: ch.t0,
            end: ch.t0 + actualDur,
            voiceId: vid,
            synthResult: res,
            playbackRate,
            text: cleanTxt,
            words: chunkWords,
            lineWords
          });
        }
        // Share full lineWords reference across all entries of this line so Karaoke/Classic show the full line!
        for (let ei = lineEntriesStartIdx; ei < coverCharTimeline.length; ei++) {
          coverCharTimeline[ei].lineWords = lineWords;
        }
      }

      // Optional light stereo studio vocal reverb/slapback so character vocals glue into the music!
      if (addReverb) {
        const d1 = Math.round(masterSr * 0.047);
        const d2 = Math.round(masterSr * 0.079);
        const d3 = Math.round(masterSr * 0.118);
        for (let i = 0; i < totalSamples; i++) {
          const dry = charVoc[i];
          const w1 = i >= d1 ? charVoc[i - d1] * 0.16 : 0;
          const w2 = i >= d2 ? charVoc[i - d2] * 0.11 : 0;
          const w3 = i >= d3 ? charVoc[i - d3] * 0.07 : 0;
          mixL[i] += dry + w1 + w3;
          mixR[i] += dry + w2 + w3;
        }
      } else {
        for (let i = 0; i < totalSamples; i++) {
          mixL[i] += charVoc[i];
          mixR[i] += charVoc[i];
        }
      }

      // Soft limiter
      for (let i = 0; i < totalSamples; i++) {
        if (Math.abs(mixL[i]) > 0.96) mixL[i] = Math.tanh(mixL[i]);
        if (Math.abs(mixR[i]) > 0.96) mixR[i] = Math.tanh(mixR[i]);
      }

      coverMixL = mixL;
      coverMixR = mixR;

      const slider = document.getElementById("lyr-seek");
      slider.max = String(totalDur);
      slider.value = "0";
      slider.disabled = false;
      document.getElementById("lyr-btn-play").disabled = false;
      document.getElementById("lyr-btn-exp-mp4").disabled = false;
      document.getElementById("lyr-btn-exp-mp3").disabled = false;

      const canvas = document.getElementById("lyr-mv-canvas");
      await renderMusicVideoFrame(canvas.getContext("2d"), canvas.width, canvas.height, 0, true);
      updateTimeLabel(0, totalDur);
      window.MarioApp.hideExportProgress();
      window.MarioApp.setStatus(`Generated ${coverCharTimeline.length}-line cover & Music Video! Press Play MV or Export MP4!`);
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Cover generation failed: " + err.message);
    }
  }

  // ---------- Step 4: Meme Caption Music Video Renderer (Reference Style: Bold White Impact + Thick Black Outline!) ----------
  function drawMemeCaptions(ctx, w, h, activeEntry, t) {
    if (!activeEntry) return;
    const style = document.getElementById("lyr-cap-style")?.value || "pop_word";
    const sizePct = (parseFloat(document.getElementById("lyr-cap-size")?.value) || 100) / 100;
    const allCaps = document.getElementById("lyr-cap-caps")?.checked !== false;

    const fmt = (s) => allCaps ? s.toUpperCase() : s;
    ctx.save();
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;

    if (style === "pop_word") {
      // Exact reference meme caption vibe (giant bold white Impact + thick crisp black outline, e.g. "HOW")!
      let activeWord = null;
      if (activeEntry.words && activeEntry.words.length) {
        for (const wd of activeEntry.words) {
          if (t >= wd.t0 - 0.02 && t < wd.t1) { activeWord = wd; break; }
        }
        if (!activeWord) {
          // Hold last spoken word cleanly across tiny inter-word gaps
          for (let i = activeEntry.words.length - 1; i >= 0; i--) {
            if (t >= activeEntry.words[i].t0 - 0.02) { activeWord = activeEntry.words[i]; break; }
          }
        }
      }
      const wordTxt = fmt(activeWord ? activeWord.text : activeEntry.text.split(/\s+/)[0] || "");
      const age = activeWord ? Math.max(0, t - activeWord.t0) : 0.1;
      const popScale = age < 0.09 ? (1.18 - 0.18 * (age / 0.09)) : 1.0;

      const baseFont = Math.round(h * 0.21 * sizePct * popScale);
      ctx.font = `900 ${baseFont}px Impact, "Arial Black", "Segoe UI Black", sans-serif`;
      // Shrink slightly if super long word
      const mw = ctx.measureText(wordTxt).width;
      const finalFont = mw > w * 0.88 ? Math.round(baseFont * (w * 0.88 / mw)) : baseFont;
      ctx.font = `900 ${finalFont}px Impact, "Arial Black", "Segoe UI Black", sans-serif`;

      const y = h - 22;
      ctx.textBaseline = "bottom";
      ctx.lineWidth = Math.max(8, Math.round(finalFont * 0.18));
      ctx.strokeStyle = "#000000";
      ctx.strokeText(wordTxt, w / 2, y);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(wordTxt, w / 2, y);
    } else if (style === "karaoke") {
      const srcWords = (activeEntry.lineWords && activeEntry.lineWords.length) ? activeEntry.lineWords : activeEntry.words;
      const words = srcWords && srcWords.length
        ? srcWords
        : activeEntry.text.split(/\s+/).map((w, i, arr) => ({
            text: w,
            t0: activeEntry.start + (i / arr.length) * (activeEntry.end - activeEntry.start),
            t1: activeEntry.start + ((i + 1) / arr.length) * (activeEntry.end - activeEntry.start)
          }));
      const fontSize = Math.round(h * 0.105 * sizePct);
      ctx.font = `900 ${fontSize}px Impact, "Arial Black", sans-serif`;
      ctx.textBaseline = "bottom";
      const fullStr = fmt(words.map(x => x.text).join(" "));
      const maxW = w * 0.90;
      // Wrap into lines of word objects
      const lines = [];
      let curLine = [], curW = 0;
      const spaceW = ctx.measureText(" ").width;
      for (const wd of words) {
        const wt = fmt(wd.text);
        const ww = ctx.measureText(wt).width;
        if (curLine.length && curW + spaceW + ww > maxW) {
          lines.push(curLine);
          curLine = [{ ...wd, disp: wt, ww }];
          curW = ww;
        } else {
          curLine.push({ ...wd, disp: wt, ww });
          curW += (curLine.length > 1 ? spaceW : 0) + ww;
        }
      }
      if (curLine.length) lines.push(curLine);
      const showLines = lines.slice(0, 3);
      const lh = fontSize * 1.15;
      const baseY = h - 16 - (showLines.length - 1) * lh;

      for (let li = 0; li < showLines.length; li++) {
        const ln = showLines[li];
        const totalW = ln.reduce((s, x) => s + x.ww, 0) + spaceW * Math.max(0, ln.length - 1);
        let x = (w - totalW) / 2;
        const y = baseY + li * lh;
        ctx.textAlign = "left";
        for (const wd of ln) {
          const isCur = t >= wd.t0 - 0.03 && t <= wd.t1 + 0.08;
          ctx.lineWidth = Math.max(6, Math.round(fontSize * 0.18));
          ctx.strokeStyle = "#000000";
          ctx.strokeText(wd.disp, x, y);
          ctx.fillStyle = isCur ? "#ffef38" : "#ffffff";
          ctx.fillText(wd.disp, x, y);
          x += wd.ww + spaceW;
        }
      }
    } else {
      // Classic Bottom Impact (2-3 wrapped lines)
      const txt = fmt(activeEntry.text);
      const fontSize = Math.round(h * 0.125 * sizePct);
      ctx.font = `900 ${fontSize}px Impact, "Arial Black", sans-serif`;
      ctx.textBaseline = "bottom";
      const maxW = w * 0.90;
      const words = txt.split(/\s+/);
      const lines = [];
      let cur = "";
      for (const wd of words) {
        const test = cur ? (cur + " " + wd) : wd;
        if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = wd; }
        else cur = test;
      }
      if (cur) lines.push(cur);
      const show = lines.slice(0, 3);
      const lh = fontSize * 1.1;
      const baseY = h - 16 - (show.length - 1) * lh;
      for (let i = 0; i < show.length; i++) {
        const y = baseY + i * lh;
        ctx.lineWidth = Math.max(7, Math.round(fontSize * 0.18));
        ctx.strokeStyle = "#000000";
        ctx.strokeText(show[i], w / 2, y);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(show[i], w / 2, y);
      }
    }
    ctx.restore();
  }

  async function renderMusicVideoFrame(ctx, w, h, t, deterministic = false) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    const leadVoice = document.getElementById("lyr-lead-voice")?.value || "mario";
    const beatBounce = document.getElementById("lyr-beat-bounce")?.checked !== false;

    let active = null;
    for (const entry of coverCharTimeline) {
      if (t >= entry.start && t <= entry.end) { active = entry; break; }
    }

    const activeVoice = active ? active.voiceId : leadVoice;
    const synthSettings = { ...window.MarioApp.getSettings(), voice: activeVoice };

    // Subtle energy-reactive zoom pulse on instrumental/vocal beats!
    let pulse = 1.0;
    if (beatBounce && coverMixL && coverMixL.length) {
      const idx = Math.min(coverMixL.length - 1, Math.max(0, Math.floor(t * window.MarioApp.masterSampleRate)));
      let rms = 0;
      const win = 512;
      const end = Math.min(coverMixL.length, idx + win);
      for (let i = idx; i < end; i += 4) rms += coverMixL[i] * coverMixL[i];
      rms = Math.sqrt(rms / Math.max(1, (end - idx) / 4));
      pulse = 1.0 + Math.min(0.08, rms * 0.14);
    }

    ctx.save();
    if (pulse > 1.002) {
      ctx.translate(w / 2, h / 2);
      ctx.scale(pulse, pulse);
      ctx.translate(-w / 2, -h / 2);
    }

    if (active && active.synthResult) {
      const localT = Math.max(0, (t - active.start) * (active.playbackRate || 1));
      if (deterministic) {
        await window.MarioApp.visualManager.renderAtTimeAsync(ctx, w, h, localT, active.synthResult, synthSettings, visualStateBag);
      } else {
        window.MarioApp.visualManager.renderAtTime(ctx, w, h, localT, active.synthResult, synthSettings, true, visualStateBag);
      }
    } else {
      window.MarioApp.visualManager.drawIdle(ctx, w, h, activeVoice);
    }
    ctx.restore();

    if (active) {
      drawMemeCaptions(ctx, w, h, active, t);
    }
  }

  // ---------- Export Music Video MP4 / Song MP3 ----------
  async function exportMV(kind) {
    if (!coverMixL || !coverMixL.length) {
      alert("Click 'Generate Character Song & MV' first!");
      return;
    }
    stopPlayback();
    const settings = window.MarioApp.getSettings();
    const leadVoice = document.getElementById("lyr-lead-voice").value || "mario";
    const sr = window.MarioApp.masterSampleRate;
    const dur = coverMixL.length / sr;
    const slug = (songTitle || "cover").toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 28) || "cover";

    window.MarioApp.showExportProgress(
      kind === "mp3" ? "Exporting Character Song (MP3)..." : "Rendering Music Video (MP4)...",
      "Preparing export...", 0.05
    );
    try {
      if (kind === "mp3") {
        await window.MarioExporter.exportStereoMP3(
          coverMixL, coverMixR, sr, settings.mp3Bitrate || 192,
          `${leadVoice}_${slug}_cover.mp3`,
          (p, msg) => window.MarioApp.updateExportProgress(p, msg)
        );
      } else if (kind === "wav") {
        const mono = new Float32Array(coverMixL.length);
        for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (coverMixL[i] + coverMixR[i]);
        window.MarioExporter.exportWAV(mono, sr, slug + "_cover", leadVoice);
      } else {
        await window.MarioExporter.exportCustomMP4({
          width: 480, height: 360, fps: settings.mp4Fps || 30,
          duration: dur, sampleRate: sr,
          pcmLeft: coverMixL, pcmRight: coverMixR,
          bitrateMbps: settings.mp4BitrateMbps || 2.5,
          filename: `${leadVoice}_${slug}_mv.mp4`,
          renderFrame: async (ctx, w, h, t) => {
            await renderMusicVideoFrame(ctx, w, h, t, true);
          },
          onProgress: (p, msg) => window.MarioApp.updateExportProgress(p, msg)
        });
      }
      setTimeout(() => window.MarioApp.hideExportProgress(), 220);
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Music Video export failed: " + err.message);
    }
  }

  // ---------- Mount Classic Qt UI ----------
  function mountUI() {
    if (mounted) return;
    mounted = true;
    rootEl = document.getElementById("mode-lyrics");
    rootEl.innerHTML = `
      <div class="qt-toolbar">
        <button class="qt-mini-btn primary" id="lyr-btn-load-song" type="button">1. Load Song (MP3/WAV/MP4)</button>
        <button class="qt-mini-btn" id="lyr-btn-load-voc" type="button">Load Manual Vocals</button>
        <button class="qt-mini-btn" id="lyr-btn-load-inst" type="button">Load Manual Instrumental</button>
        <div class="qt-sep-v"></div>
        <button class="qt-mini-btn primary" id="lyr-btn-generate" type="button">Generate Character Song &amp; MV</button>
        <div style="flex:1"></div>
        <button class="qt-mini-btn primary" id="lyr-btn-exp-mp4" type="button" disabled>Export MV as MP4</button>
        <button class="qt-mini-btn" id="lyr-btn-exp-mp3" type="button" disabled>Export Song MP3</button>
      </div>

      <div class="qt-split-main">
        <!-- LEFT PANEL: Separation, Lyrics Lookup / Paste / AI Auto-Detect & Timed Table -->
        <div class="qt-pane" style="width:455px;flex-shrink:0">
          <div class="qt-pane-header">
            <span>Song Separation &amp; Synced Lyrics</span>
            <span id="lyr-line-count" style="font-weight:400;color:#444">0 timed lines</span>
          </div>
          <div class="qt-scroll">
            <!-- Step 1: Vocal & Instrumental Separation -->
            <div class="qt-box">
              <div class="qt-box-title">1. Vocal &amp; Instrumental Separation</div>
              <div id="lyr-stem-status" style="font-size:11px;margin-bottom:5px;color:#222">No song loaded yet.</div>
              <div class="qt-row">
                <select class="qt-select" id="lyr-sep-preset" style="height:22px;font-size:11px">
                  <option value="balanced">Balanced Center + HPSS</option>
                  <option value="strong_cut">Strong Karaoke Cut</option>
                  <option value="lead_focus">Lead Vocal Focus</option>
                  <option value="karaoke_phase">Fast Phase Karaoke</option>
                </select>
                <button class="qt-mini-btn primary" id="lyr-btn-sep" type="button" disabled>Auto-Separate Vocals &amp; Inst</button>
                <button class="qt-mini-btn" id="lyr-btn-prev-voc" type="button" disabled>&#9654; Vocals</button>
                <button class="qt-mini-btn" id="lyr-btn-prev-inst" type="button" disabled>&#9654; Inst</button>
              </div>
              <div class="qt-tip" style="margin-top:5px;margin-bottom:0">
                <b>Tip:</b> If the built-in vocal/instrumental separation sounds rough on a busy mix, we recommend separating it at
                <a href="https://vocalremover.org/next/" target="_blank" rel="noopener">https://vocalremover.org/next/</a>
                (or any other vocal remover site you prefer) and loading your own <b>Manual Vocals</b> &amp; <b>Manual Instrumental</b> files above!
              </div>
            </div>

            <!-- Step 2: Get Lyrics (3 Methods!) -->
            <div class="qt-box">
              <div class="qt-box-title">2. Lyrics (Search / Google, Paste, or Auto-Detect from Vocals)</div>
              <div class="qt-row">
                <input class="qt-input" id="lyr-search-q" type="text" placeholder="Song name &amp; artist (e.g. Never Gonna Give You Up)..." style="flex:1">
                <button class="qt-mini-btn primary" id="lyr-btn-search" type="button">Find Synced Lyrics</button>
                <button class="qt-mini-btn" id="lyr-btn-google" type="button">Google &#8599;</button>
              </div>
              <div class="qt-list" id="lyr-search-results" style="display:none;max-height:110px;margin-bottom:5px"></div>

              <textarea class="qt-textarea" id="lyr-paste-box" rows="3" placeholder="Paste plain lyrics OR [00:12.40] LRC timestamped lyrics here..."></textarea>
              <div class="qt-row" style="margin-top:4px">
                <button class="qt-mini-btn primary" id="lyr-btn-align" type="button">Align Pasted Lyrics to Vocals</button>
                <button class="qt-mini-btn" id="lyr-btn-snap" type="button" title="Snap every line's Start/End directly to active song vocals">Snap to Vocals</button>
                <button class="qt-mini-btn" id="lyr-btn-ai" type="button">Auto-Detect (AI)</button>
                <button class="qt-mini-btn" id="lyr-btn-addline" type="button">+ Line</button>
                <button class="qt-mini-btn" id="lyr-btn-nudge-m" type="button" title="Shift all lines -0.1s">-0.1s</button>
                <button class="qt-mini-btn" id="lyr-btn-nudge-p" type="button" title="Shift all lines +0.1s">+0.1s</button>
              </div>
            </div>

            <!-- Editable Timed Lyric Table -->
            <div style="border:1px solid #bdbdbd;max-height:215px;overflow-y:auto;background:#fff">
              <table class="lyric-table">
                <thead>
                  <tr>
                    <th style="width:58px">Start</th>
                    <th style="width:58px">End</th>
                    <th>Lyric Line</th>
                    <th style="width:98px">Voice</th>
                    <th style="width:56px"></th>
                  </tr>
                </thead>
                <tbody id="lyr-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- RIGHT PANEL: Character Voice, Mix & Meme Caption Music Video Preview -->
        <div class="qt-pane" style="flex:1;min-width:300px">
          <div class="qt-pane-header">
            <span>Music Video Preview (Character Frames + Meme Captions)</span>
            <span id="lyr-time" style="font-family:Consolas,monospace;font-weight:400">0.00 / 0.00s</span>
          </div>

          <div class="qt-stage-box" style="flex:1;margin:6px">
            <canvas id="lyr-mv-canvas" width="480" height="360"></canvas>
          </div>

          <!-- Playback Controls -->
          <div style="display:flex;align-items:center;gap:6px;padding:0 8px 6px 8px">
            <button class="win-btn" id="lyr-btn-play" type="button" disabled>Play MV</button>
            <input type="range" id="lyr-seek" min="0" max="1" step="0.01" value="0" disabled style="flex:1">
          </div>

          <!-- Voice, Speed/Melody Match & Meme Caption Controls -->
          <div style="padding:0 8px 8px 8px">
            <div class="qt-box" style="margin-bottom:0">
              <div class="qt-box-title">3. Lead Character, Timing/Melody Match &amp; Meme Caption Style</div>
              <div class="qt-row">
                <label style="font-size:11px;font-weight:600">Singer:</label>
                <select class="qt-select" id="lyr-lead-voice" style="flex:1;height:23px">
                  ${window.MarioApp.buildVoiceSelectOptionsHtml("heavy")}
                </select>
                <label style="font-size:11px;font-weight:600">Caption:</label>
                <select class="qt-select" id="lyr-cap-style" style="height:23px">
                  <option value="pop_word">Meme Pop-Word (HOW Style)</option>
                  <option value="classic">Classic Bottom Impact</option>
                  <option value="karaoke">Karaoke Yellow Highlight</option>
                </select>
              </div>
              <div class="qt-row">
                <label style="font-size:11px;font-weight:600">Timing Lock:</label>
                <select class="qt-select" id="lyr-sync-mode" style="height:22px;font-size:11px;flex:1">
                  <option value="word_exact" selected>Exact Word-by-Word Vocal Lock (Recommended)</option>
                  <option value="line_smooth">Smooth Whole-Line Singing Stretch</option>
                </select>
                <label style="font-size:11px">Melody:</label>
                <input type="range" id="lyr-pitch-follow" min="0" max="100" value="45" style="width:68px">
                <span id="lyr-pitch-follow-v" style="font-size:11px;width:28px">45%</span>
              </div>
              <div class="qt-row">
                <label style="font-size:11px">Voc Vol:</label>
                <input type="range" id="lyr-voc-vol" min="30" max="200" value="115" style="width:72px">
                <label style="font-size:11px">Inst Vol:</label>
                <input type="range" id="lyr-inst-vol" min="0" max="160" value="85" style="width:72px">
                <label style="font-size:11px">Orig Bleed:</label>
                <input type="range" id="lyr-orig-bleed" min="0" max="50" value="0" style="width:60px">
              </div>
              <div class="qt-row">
                <label style="font-size:11px">Font Size:</label>
                <input type="range" id="lyr-cap-size" min="65" max="150" value="105" style="width:65px">
                <label style="font-size:11px"><input type="checkbox" id="lyr-cap-caps" checked> ALL CAPS</label>
                <label style="font-size:11px"><input type="checkbox" id="lyr-beat-bounce" checked> Beat Zoom</label>
                <label style="font-size:11px"><input type="checkbox" id="lyr-reverb" checked> Vocal Glue</label>
              </div>
            </div>
          </div>
        </div>
      </div>

      <input type="file" id="lyr-file-full" accept="audio/*,video/*,.mp3,.wav,.ogg,.mp4,.m4a" style="display:none">
      <input type="file" id="lyr-file-voc" accept="audio/*,.mp3,.wav,.ogg,.m4a" style="display:none">
      <input type="file" id="lyr-file-inst" accept="audio/*,.mp3,.wav,.ogg,.m4a" style="display:none">
    `;

    // Wire events
    const fFull = document.getElementById("lyr-file-full");
    const fVoc = document.getElementById("lyr-file-voc");
    const fInst = document.getElementById("lyr-file-inst");
    document.getElementById("lyr-btn-load-song").addEventListener("click", () => fFull.click());
    document.getElementById("lyr-btn-load-voc").addEventListener("click", () => fVoc.click());
    document.getElementById("lyr-btn-load-inst").addEventListener("click", () => fInst.click());
    fFull.addEventListener("change", (e) => { if (e.target.files[0]) handleFullSongFile(e.target.files[0]); e.target.value = ""; });
    fVoc.addEventListener("change", (e) => { if (e.target.files[0]) handleManualStem("vocals", e.target.files[0]); e.target.value = ""; });
    fInst.addEventListener("change", (e) => { if (e.target.files[0]) handleManualStem("instrumental", e.target.files[0]); e.target.value = ""; });

    document.getElementById("lyr-btn-sep").addEventListener("click", runAutoSeparate);
    document.getElementById("lyr-btn-prev-voc").addEventListener("click", () => {
      if (isPlaying) { stopPlayback(); return; }
      if (vocalPcm) playStereoBuffer(vocalPcm, vocalPcm, sampleRate, 0, Math.min(12, vocalPcm.length / sampleRate), false);
    });
    document.getElementById("lyr-btn-prev-inst").addEventListener("click", () => {
      if (isPlaying) { stopPlayback(); return; }
      if (instL) playStereoBuffer(instL, instR, sampleRate, 0, Math.min(12, instL.length / sampleRate), false);
    });

    document.getElementById("lyr-btn-search").addEventListener("click", runLyricsSearch);
    document.getElementById("lyr-btn-google").addEventListener("click", () => {
      const q = document.getElementById("lyr-search-q").value.trim() || songTitle || "song";
      window.open("https://www.google.com/search?q=" + encodeURIComponent(q + " lyrics"), "_blank", "noopener");
    });
    document.getElementById("lyr-btn-align").addEventListener("click", () => {
      const raw = document.getElementById("lyr-paste-box").value.trim();
      if (!raw) { alert("Paste some lyrics (or LRC timestamps) into the box first!"); return; }
      const phrases = vocalPcm ? window.MarioAudioSep.detectVocalPhrases(vocalPcm, sampleRate) : [];
      const parsed = window.MarioAudioSep.parseLrcOrPlain(raw, phrases, songDuration || 30);
      applyParsedLines(parsed);
      window.MarioApp.setStatus(`Aligned ${parsed.length} lyric lines!`);
    });
    document.getElementById("lyr-btn-snap").addEventListener("click", snapAllLinesToVocals);
    document.getElementById("lyr-btn-ai").addEventListener("click", runAutoDetectLyrics);
    document.getElementById("lyr-btn-addline").addEventListener("click", () => {
      const last = lyricLines.length ? lyricLines[lyricLines.length - 1].end : 0.5;
      lyricLines.push({ id: "ln_" + (nextLineId++), start: +(last + 0.2).toFixed(2), end: +(last + 2.5).toFixed(2), text: "New lyric line", voiceOverride: "" });
      renderLyricTable();
    });
    const nudgeAll = (delta) => {
      for (const ln of lyricLines) {
        ln.start = Math.max(0, +(ln.start + delta).toFixed(2));
        ln.end = Math.max(ln.start + 0.2, +(ln.end + delta).toFixed(2));
      }
      renderLyricTable();
    };
    document.getElementById("lyr-btn-nudge-m").addEventListener("click", () => nudgeAll(-0.1));
    document.getElementById("lyr-btn-nudge-p").addEventListener("click", () => nudgeAll(0.1));

    document.getElementById("lyr-pitch-follow").addEventListener("input", (e) => {
      document.getElementById("lyr-pitch-follow-v").textContent = e.target.value + "%";
    });
    document.getElementById("lyr-lead-voice").addEventListener("change", async (e) => {
      const vid = e.target.value;
      renderLyricTable();
      if (vid !== "mario" && vid !== "luigi") await window.MarioApp.ensureVoiceLoaded(vid);
      const canvas = document.getElementById("lyr-mv-canvas");
      renderMusicVideoFrame(canvas.getContext("2d"), canvas.width, canvas.height, parseFloat(document.getElementById("lyr-seek").value) || 0, false);
    });
    for (const id of ["lyr-cap-style", "lyr-cap-size", "lyr-cap-caps", "lyr-beat-bounce"]) {
      document.getElementById(id).addEventListener("input", () => {
        const canvas = document.getElementById("lyr-mv-canvas");
        renderMusicVideoFrame(canvas.getContext("2d"), canvas.width, canvas.height, parseFloat(document.getElementById("lyr-seek").value) || 0, false);
      });
    }

    document.getElementById("lyr-btn-generate").addEventListener("click", generateCoverAndMV);
    document.getElementById("lyr-btn-play").addEventListener("click", () => {
      if (isPlaying) { stopPlayback(); return; }
      if (!coverMixL) return;
      const t = parseFloat(document.getElementById("lyr-seek").value) || 0;
      playStereoBuffer(coverMixL, coverMixR, window.MarioApp.masterSampleRate, t, null, true);
    });
    document.getElementById("lyr-seek").addEventListener("input", (e) => {
      if (!coverMixL) return;
      const t = parseFloat(e.target.value) || 0;
      playOffset = t;
      const total = coverMixL.length / window.MarioApp.masterSampleRate;
      updateTimeLabel(t, total);
      const canvas = document.getElementById("lyr-mv-canvas");
      renderMusicVideoFrame(canvas.getContext("2d"), canvas.width, canvas.height, t, false);
      highlightActiveLyricRow(t);
      if (isPlaying) playStereoBuffer(coverMixL, coverMixR, window.MarioApp.masterSampleRate, t, null, true);
    });
    document.getElementById("lyr-btn-exp-mp4").addEventListener("click", () => exportMV("mp4"));
    document.getElementById("lyr-btn-exp-mp3").addEventListener("click", () => exportMV("mp3"));

    updateStemStatus();
    renderLyricTable();

    // Live-refresh Singer & per-line override dropdowns whenever a Custom Character is added or deleted
    window.addEventListener("mariotalk:voiceschanged", () => {
      const sel = document.getElementById("lyr-lead-voice");
      if (sel) {
        const cur = sel.value || "heavy";
        sel.innerHTML = window.MarioApp.buildVoiceSelectOptionsHtml(cur, { includeCustom: true });
        if (window.MarioApp.VOICE_CATALOG[cur]) sel.value = cur;
      }
      renderLyricTable();
    });
  }

  window.MarioApp.registerModeController("lyrics", {
    onActivate: async () => {
      mountUI();
      const vid = document.getElementById("lyr-lead-voice").value || "heavy";
      if (vid !== "mario" && vid !== "luigi") await window.MarioApp.ensureVoiceLoaded(vid);
      const canvas = document.getElementById("lyr-mv-canvas");
      renderMusicVideoFrame(canvas.getContext("2d"), canvas.width, canvas.height, 0, false);
    },
    onDeactivate: () => { stopPlayback(); },
    onExport: (kind) => { exportMV(kind); }
  });
})(window);
