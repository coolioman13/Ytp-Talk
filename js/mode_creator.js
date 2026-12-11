// Mario Talk — Mode 5: Custom Character Creator
// Create your own Mario Talk characters from video clip(s) (recommended for exact lip-sync frames!)
// OR separate audio + video/image visuals, auto-remove background music (or use vocalremover.org/next),
// give it a list of words your character says, tune settings, align words/phonemes, preview live,
// and save persistently in IndexedDB (100% static & GitHub Pages ready!).
// Custom characters work in Classic, YTP Maker, Lyric Replacer, and Singleplayer Choicer Voicer
// (and are automatically excluded from Online Multiplayer).

(function (global) {
  "use strict";

  const DB_NAME = "MarioTalkCustomCharsDB";
  const DB_VERSION = 1;
  const STORE_NAME = "characters";

  const VOWELS = new Set(["AA","AE","AH","AO","AW","AY","EH","ER","EY","IH","IY","OW","OY","UH","UW"]);
  const DIPHTHONGS = new Set(["AW","AY","EY","OW","OY"]);
  const STOPS = new Set(["P","B","T","D","K","G"]);
  const FRICATIVES = new Set(["F","V","TH","DH","S","Z","SH","ZH","HH","CH","JH"]);

  let mounted = false;
  let editingId = null;

  // Working draft state
  let sourceMode = "video"; // "video" | "separate"
  let videoClips = [];      // [{ name, blob, ab, duration, startSec, endSec, engine, pcmL, pcmR, sr }]
  let audioClips = [];      // [{ name, blob, duration, pcmL, pcmR, sr }]
  let visualKind = "video"; // "video" | "images"
  let visualImages = [];    // [{ name, blob, bitmap }]

  // Active working audio (combined from clips, optionally cleaned via vocal separator or external vocals file)
  let origPcmL = null;
  let origPcmR = null;
  let workPcm = null;       // Mono Float32Array at masterSampleRate (44100)
  let workSr = 44100;
  let workDuration = 0;
  let usingSeparatedVocals = false;

  // Detected speech regions (user can click on waveform to exclude unwanted regions!)
  let speechRegions = [];   // [{ id, start, end, excluded }]
  // Aligned word items (user can audition, tweak Start/End, or exclude individual words!)
  let alignedWords = [];    // [{ idx, word, cleanWord, phonemes, start, end, excluded, f0, q }]
  // Built corpus ready for testing & saving
  let builtCorpus = null;   // { tokens, utterances, baseF0, visuals, wordCount }

  // Live preview playback
  let activeSrcNode = null;
  let previewRaf = 0;
  let isPreviewPlaying = false;
  let previewStateBag = {};

  // Saved characters metadata cache (from IndexedDB)
  let savedRecords = [];

  // ---------- IndexedDB Persistence (Works Offline & on GitHub Pages!) ----------
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) { reject(new Error("IndexedDB unavailable")); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
    });
  }

  async function dbGetAll() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPut(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbDelete(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // ---------- Audio DSP Helpers ----------
  function resampleMono(pcm, fromSr, toSr) {
    if (!pcm || fromSr === toSr) return pcm ? pcm.slice() : new Float32Array(0);
    const outLen = Math.max(1, Math.round((pcm.length * toSr) / fromSr));
    const out = new Float32Array(outLen);
    const ratio = pcm.length / outLen;
    for (let i = 0; i < outLen; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const i1 = Math.min(pcm.length - 1, i0 + 1);
      const f = x - i0;
      out[i] = pcm[i0] * (1 - f) + pcm[i1] * f;
    }
    return out;
  }

  function applyHighPassAndGate(pcm, sr, hpHz, gateStrength) {
    const out = pcm.slice();
    if (hpHz >= 20) {
      const w0 = 2 * Math.PI * hpHz / sr;
      const cosw = Math.cos(w0);
      const alpha = Math.sin(w0) / Math.SQRT2;
      const a0 = 1 + alpha;
      const b0 = ((1 + cosw) / 2) / a0, b1 = -(1 + cosw) / a0, b2 = b0;
      const a1 = (-2 * cosw) / a0, a2 = (1 - alpha) / a0;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < out.length; i++) {
        const x0 = out[i];
        const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x0; y2 = y1; y1 = y0;
        out[i] = y0;
      }
    }
    if (gateStrength > 0.02) {
      // Gentle soft-knee downward expander reduces background hum/hiss between words
      const win = Math.max(64, Math.round(sr * 0.015));
      let peak = 0;
      for (let i = 0; i < out.length; i++) {
        const a = Math.abs(out[i]);
        if (a > peak) peak = a;
      }
      const thresh = peak * (0.015 + gateStrength * 0.055);
      if (thresh > 1e-4) {
        let env = 0;
        const atk = 0.08, rel = 0.008;
        for (let i = 0; i < out.length; i++) {
          const a = Math.abs(out[i]);
          env += (a > env ? atk : rel) * (a - env);
          if (env < thresh) {
            const ratio = env / thresh;
            const g = Math.pow(ratio, 1.0 + gateStrength * 2.2);
            out[i] *= g;
          }
        }
      }
    }
    return out;
  }

  function encodeFloat32ToInt16Buf(pcm) {
    const i16 = new Int16Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      i16[i] = s < 0 ? (s * 32768) | 0 : (s * 32767) | 0;
    }
    return i16.buffer;
  }

  function decodeInt16BufToFloat32(ab) {
    const i16 = new Int16Array(ab);
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    return f32;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function makeSafeId(name) {
    const slug = String(name || "character").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 22) || "char";
    return "custom_" + slug;
  }

  function phonemeWeight(ph, st, isWordFinal) {
    let w = 0.55;
    if (DIPHTHONGS.has(ph)) w = 1.65;
    else if (VOWELS.has(ph)) w = st === 1 ? 1.50 : 1.15;
    else if (FRICATIVES.has(ph)) w = 0.78;
    else if (STOPS.has(ph)) w = 0.45;
    else w = 0.65; // nasals / liquids
    if (isWordFinal && VOWELS.has(ph)) w *= 1.18;
    return w;
  }

  function phonemeViseme(ph) {
    if (["P","B","M"].includes(ph)) return "closed";
    if (["UW","OW","AO","W","UH","OY"].includes(ph)) return "round";
    if (["IY","IH","EY","EH","S","Z","SH","CH","JH","Y"].includes(ph)) return "smile";
    return "open";
  }

  // ---------- Hydrate & Register a Saved Custom Character Record ----------
  async function hydrateAndRegisterRecord(rec) {
    const pcm = decodeInt16BufToFloat32(rec.pcm16);
    const sr = rec.sampleRate || 44100;
    let videoEngine = null;
    let imageEngine = null;

    if (rec.visualKind === "images" && Array.isArray(rec.imageBlobs) && rec.imageBlobs.length) {
      const bitmaps = [];
      for (const blob of rec.imageBlobs) {
        try { bitmaps.push(await createImageBitmap(blob)); } catch (_) {}
      }
      if (bitmaps.length) {
        imageEngine = new window.CustomImageVisualEngine(bitmaps, 0);
      }
    } else if (Array.isArray(rec.videoClipsMeta) && rec.videoClipsMeta.length) {
      const clipEntries = [];
      for (const vc of rec.videoClipsMeta) {
        if (!vc.blob) continue;
        try {
          const ab = await vc.blob.arrayBuffer();
          const eng = new window.MarioVideoEngine(0);
          await eng.loadFromArrayBuffer(ab, null, 0);
          clipEntries.push({ startSec: vc.startSec || 0, endSec: vc.endSec || 10, engine: eng });
        } catch (err) {
          console.warn("Could not restore custom video clip:", err);
        }
      }
      if (clipEntries.length === 1) {
        videoEngine = clipEntries[0].engine;
      } else if (clipEntries.length > 1) {
        videoEngine = new window.MultiClipVideoEngine(clipEntries);
      }
    }

    // Fallback simple portrait canvas if no visual loaded
    if (!videoEngine && !imageEngine) {
      const c = document.createElement("canvas");
      c.width = 480; c.height = 360;
      const g = c.getContext("2d");
      g.fillStyle = "#2b4a6f"; g.fillRect(0, 0, 480, 360);
      g.fillStyle = "#ffffff"; g.font = "bold 36px Segoe UI, Arial"; g.textAlign = "center";
      g.fillText(rec.label || "Custom", 240, 190);
      const bm = await createImageBitmap(c);
      imageEngine = new window.CustomImageVisualEngine([bm], 0);
    }

    window.MarioApp.registerCustomVoice({
      id: rec.id,
      label: rec.label,
      tag: rec.tag,
      pcm,
      sampleRate: sr,
      baseF0: rec.baseF0 || 160,
      utterances: rec.utterances || [],
      tokens: rec.tokens || [],
      wordCount: rec.wordCount || 0,
      visualKind: imageEngine ? "images" : "video",
      videoEngine,
      imageEngine,
      visuals: rec.visuals || { idle: 0, visemes: { open: [0], closed: [0], round: [0], smile: [0] } }
    });
  }

  async function restoreAllSavedCharacters() {
    try {
      savedRecords = await dbGetAll();
      for (const rec of savedRecords) {
        try {
          await hydrateAndRegisterRecord(rec);
        } catch (err) {
          console.warn(`Failed restoring custom character "${rec.label}":`, err);
        }
      }
      if (mounted) renderSavedCharList();
    } catch (err) {
      console.warn("Custom character DB restore skipped:", err);
    }
  }

  // ---------- Clip Combining & Speech Detection ----------
  function rebuildMasterAudioFromClips() {
    const srcList = sourceMode === "video" ? videoClips : audioClips;
    const sr = window.MarioApp.masterSampleRate || 44100;
    workSr = sr;
    if (!srcList.length) {
      origPcmL = null; origPcmR = null; workPcm = null; workDuration = 0;
      usingSeparatedVocals = false;
      speechRegions = [];
      alignedWords = [];
      builtCorpus = null;
      drawWaveform();
      renderAlignedTable();
      updateCreatorStatus();
      return;
    }

    let totalSamples = 0;
    const resampled = [];
    let cursorSec = 0;
    for (const c of srcList) {
      const rL = resampleMono(c.pcmL, c.sr, sr);
      const rR = resampleMono(c.pcmR || c.pcmL, c.sr, sr);
      c.startSec = cursorSec;
      c.endSec = cursorSec + (rL.length / sr);
      cursorSec = c.endSec;
      resampled.push({ l: rL, r: rR });
      totalSamples += rL.length;
    }

    origPcmL = new Float32Array(totalSamples);
    origPcmR = new Float32Array(totalSamples);
    let off = 0;
    for (const seg of resampled) {
      origPcmL.set(seg.l, off);
      origPcmR.set(seg.r, off);
      off += seg.l.length;
    }

    // Mix to mono for working voice track
    workPcm = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) workPcm[i] = 0.5 * (origPcmL[i] + origPcmR[i]);
    workDuration = totalSamples / sr;
    usingSeparatedVocals = false;

    detectSpeechRegionsFromAudio();
    updateCreatorStatus();
  }

  function detectSpeechRegionsFromAudio() {
    if (!workPcm || !workPcm.length) {
      speechRegions = [];
      drawWaveform();
      return;
    }
    const dbThresh = parseFloat(document.getElementById("cc-sil-db")?.value ?? -26);
    const minGapSec = parseFloat(document.getElementById("cc-min-gap")?.value ?? 0.22);
    const trimStart = Math.max(0, parseFloat(document.getElementById("cc-trim-start")?.value) || 0);
    const trimEndRaw = parseFloat(document.getElementById("cc-trim-end")?.value) || 0;
    const trimEnd = trimEndRaw > trimStart + 0.1 ? Math.min(workDuration, trimEndRaw) : workDuration;

    const hopSec = 0.015;
    const { env } = window.MarioAudioSep.computeVoiceBandEnvelope(workPcm, workSr, hopSec);
    let peak = 0;
    for (let i = 0; i < env.length; i++) if (env[i] > peak) peak = env[i];
    const relThresh = Math.max(0.008, peak * Math.pow(10, dbThresh / 20));

    const prevExcluded = speechRegions.filter(r => r.excluded);
    const regions = [];
    let inV = false, s0 = 0;
    let silFrames = 0;
    const maxSil = Math.max(1, Math.round(minGapSec / hopSec));
    const fStart = Math.max(0, Math.floor(trimStart / hopSec));
    const fEnd = Math.min(env.length - 1, Math.ceil(trimEnd / hopSec));

    for (let i = fStart; i <= fEnd; i++) {
      if (env[i] >= relThresh) {
        if (!inV) { inV = true; s0 = i; }
        silFrames = 0;
      } else if (inV) {
        silFrames++;
        if (silFrames >= maxSil) {
          const eIdx = i - silFrames;
          const st = Math.max(trimStart, s0 * hopSec - 0.02);
          const en = Math.min(trimEnd, (eIdx + 1) * hopSec + 0.02);
          if (en - st >= 0.10) {
            const wasExcl = prevExcluded.some(p => Math.abs(p.start - st) < 0.25 && Math.abs(p.end - en) < 0.25);
            regions.push({ id: regions.length, start: +st.toFixed(3), end: +en.toFixed(3), excluded: wasExcl });
          }
          inV = false;
          silFrames = 0;
        }
      }
    }
    if (inV) {
      const st = Math.max(trimStart, s0 * hopSec - 0.02);
      const en = Math.min(trimEnd, (fEnd + 1) * hopSec);
      if (en - st >= 0.10) {
        const wasExcl = prevExcluded.some(p => Math.abs(p.start - st) < 0.25 && Math.abs(p.end - en) < 0.25);
        regions.push({ id: regions.length, start: +st.toFixed(3), end: +en.toFixed(3), excluded: wasExcl });
      }
    }

    if (!regions.length && trimEnd > trimStart + 0.15) {
      regions.push({ id: 0, start: +trimStart.toFixed(3), end: +trimEnd.toFixed(3), excluded: false });
    }
    speechRegions = regions;
    drawWaveform();
    const regInfo = document.getElementById("cc-region-info");
    if (regInfo) {
      const activeCnt = speechRegions.filter(r => !r.excluded).length;
      regInfo.textContent = `${activeCnt}/${speechRegions.length} active talking regions (click any green region to mute/exclude non-character audio!)`;
    }
  }

  // ---------- Forced Word & Phoneme Aligner (Turns Word List + Audio into Godlike Mario Talk Corpus!) ----------
  function parseUserWordList(rawText) {
    // Supports either plain word lists ("hello world nice of the princess") OR timestamped lines ("[00:01.20] hello world")!
    const lines = String(rawText || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const lrcRe = /^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/;
    const timestamped = [];
    for (const ln of lines) {
      const m = ln.match(lrcRe);
      if (m) {
        const t = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
        const txt = m[3].trim();
        if (txt) timestamped.push({ start: t, text: txt });
      }
    }
    if (timestamped.length >= 2) {
      timestamped.sort((a, b) => a.start - b.start);
      return { mode: "timed", items: timestamped };
    }
    // Plain word list (strip punctuation except apostrophes)
    const words = String(rawText || "")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/[\r\n,;!?."()]+/g, " ")
      .split(/\s+/)
      .map(w => w.trim())
      .filter(w => /[a-zA-Z0-9]/.test(w));
    return { mode: "plain", words };
  }

  function alignWordsToAudio() {
    if (!workPcm || !workPcm.length) {
      alert("Load a character video or audio clip first!");
      return;
    }
    const rawText = (document.getElementById("cc-words-input")?.value || "").trim();
    if (!rawText) {
      alert("Type the list of words your character says in the clip(s) (or click Auto-Transcribe AI) first!");
      return;
    }

    window.MarioG2P.ensureDict();
    const parsed = parseUserWordList(rawText);
    const activeRegions = speechRegions.filter(r => !r.excluded);
    if (!activeRegions.length) {
      alert("All talking regions are excluded! Click a red region on the waveform to re-enable it.");
      return;
    }

    const hopSec = 0.01;
    const { env } = window.MarioAudioSep.computeVoiceBandEnvelope(workPcm, workSr, hopSec);
    const pitchTrack = window.MarioAudioSep.extractPitchTrack(workPcm, workSr, 0.03);

    // Helper: align a list of words across a slice of active regions using phonetic weights + real voice-band energy!
    const mapWordsIntoRegions = (wordStrings, regionsSlice) => {
      const wordObjs = [];
      for (const rawW of wordStrings) {
        const cleanW = rawW.toLowerCase().replace(/[^a-z0-9']/g, "");
        if (!cleanW) continue;
        const phs = window.MarioG2P.wordToPhonemes(cleanW);
        if (!phs || !phs.length) continue;
        let wWeight = 0;
        for (let pi = 0; pi < phs.length; pi++) {
          wWeight += phonemeWeight(phs[pi].ph, phs[pi].st, pi === phs.length - 1);
        }
        wordObjs.push({ word: rawW, cleanWord: cleanW, phonemes: phs, weight: Math.max(0.5, wWeight) });
      }
      if (!wordObjs.length || !regionsSlice.length) return [];

      // Concatenate active energy frames across regionsSlice so words skip silence cleanly!
      const frameTimes = [];
      const frameWeights = [];
      let sumW = 0;
      for (const reg of regionsSlice) {
        const f0 = Math.max(0, Math.floor(reg.start / hopSec));
        const f1 = Math.min(env.length - 1, Math.ceil(reg.end / hopSec));
        for (let f = f0; f <= f1; f++) {
          const e = Math.pow(Math.max(0.004, env[f]), 0.55);
          frameTimes.push(f * hopSec);
          frameWeights.push(e);
          sumW += e;
        }
      }
      if (!frameTimes.length || sumW <= 0) return [];

      // Blend 75% acoustic voice energy + 25% uniform region duration for rock-solid boundaries
      const meanE = sumW / frameTimes.length;
      const cdf = new Float32Array(frameTimes.length + 1);
      for (let i = 0; i < frameTimes.length; i++) {
        cdf[i + 1] = cdf[i] + (frameWeights[i] * 0.75 + meanE * 0.25);
      }
      const totalCdf = Math.max(1e-6, cdf[frameTimes.length]);
      for (let i = 0; i <= frameTimes.length; i++) cdf[i] /= totalCdf;

      const uToTime = (u) => {
        const cu = Math.max(0, Math.min(1, u));
        let lo = 0, hi = frameTimes.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cdf[mid] < cu) lo = mid + 1;
          else hi = mid;
        }
        const idx = Math.min(frameTimes.length - 1, Math.max(0, lo - 1));
        return frameTimes[idx];
      };

      const totalPhonW = wordObjs.reduce((s, x) => s + x.weight, 0);
      let accW = 0;
      const results = [];
      for (const wo of wordObjs) {
        const u0 = accW / totalPhonW;
        accW += wo.weight;
        const u1 = accW / totalPhonW;
        const st = uToTime(u0);
        let en = Math.max(st + 0.08, uToTime(u1) + hopSec);
        // Prevent a single word from bridging across a silent gap > 0.28s between two speech regions!
        const ownerReg = regionsSlice.find(r => st >= r.start - 0.05 && st <= r.end + 0.05);
        if (ownerReg && en > ownerReg.end + 0.08) {
          const remInOwner = ownerReg.end - st;
          const nextReg = regionsSlice.find(r => r.start > ownerReg.end + 0.05);
          if (remInOwner < 0.09 && nextReg) {
            // Move cleanly to next region start
            const durEst = Math.max(0.12, Math.min(nextReg.end - nextReg.start, (wo.weight / totalPhonW) * (frameTimes.length * hopSec)));
            results.push({
              ...wo,
              start: +nextReg.start.toFixed(3),
              end: +Math.min(nextReg.end, nextReg.start + durEst).toFixed(3),
              excluded: false
            });
            continue;
          } else {
            en = Math.max(st + 0.08, ownerReg.end);
          }
        }
        results.push({
          ...wo,
          start: +st.toFixed(3),
          end: +Math.min(workDuration, en).toFixed(3),
          excluded: false
        });
      }
      return results;
    };

    let allAligned = [];
    if (parsed.mode === "timed") {
      for (let i = 0; i < parsed.items.length; i++) {
        const cur = parsed.items[i];
        const nextT = (i + 1 < parsed.items.length) ? parsed.items[i + 1].start : workDuration;
        const lineWords = cur.text.replace(/[\r\n,;!?."()]+/g, " ").split(/\s+/).filter(w => /[a-zA-Z0-9]/.test(w));
        const subRegs = activeRegions
          .filter(r => r.end > cur.start + 0.03 && r.start < nextT - 0.03)
          .map(r => ({ start: Math.max(cur.start, r.start), end: Math.min(nextT, r.end) }))
          .filter(r => r.end - r.start >= 0.08);
        const effRegs = subRegs.length ? subRegs : [{ start: cur.start, end: Math.max(cur.start + 0.25, nextT - 0.03) }];
        allAligned.push(...mapWordsIntoRegions(lineWords, effRegs));
      }
    } else {
      allAligned = mapWordsIntoRegions(parsed.words, activeRegions);
    }

    // Measure F0 & clarity score for each aligned word
    alignedWords = allAligned.map((w, idx) => {
      const f0Idx0 = Math.max(0, Math.floor(w.start / pitchTrack.hopSec));
      const f0Idx1 = Math.min(pitchTrack.f0.length - 1, Math.ceil(w.end / pitchTrack.hopSec));
      const voiced = [];
      let rmsSum = 0, rmsCnt = 0;
      for (let k = f0Idx0; k <= f0Idx1; k++) {
        if (pitchTrack.f0[k] > 65 && pitchTrack.f0[k] < 500) voiced.push(pitchTrack.f0[k]);
        rmsSum += pitchTrack.rms[k] || 0;
        rmsCnt++;
      }
      voiced.sort((a, b) => a - b);
      const medF0 = voiced.length ? voiced[voiced.length >> 1] : 0;
      const avgRms = rmsCnt ? rmsSum / rmsCnt : 0.05;
      const q = Math.max(0.35, Math.min(0.98, 0.52 + Math.min(0.35, avgRms * 2.5) + (voiced.length ? 0.10 : 0)));
      return { ...w, idx, f0: Math.round(medF0), q: +q.toFixed(2) };
    });

    buildCorpusFromAlignedWords();
    renderAlignedTable();
    drawWaveform();
    window.MarioApp.setStatus(`Aligned ${alignedWords.length} words (${builtCorpus?.tokens.length || 0} phoneme tokens)! Test or tweak below!`);
  }

  // ---------- Build Mario Talk Corpus JSON from Editable Aligned Words ----------
  function buildCorpusFromAlignedWords() {
    if (!workPcm || !workPcm.length || !alignedWords.length) {
      builtCorpus = null;
      return null;
    }
    const activeW = alignedWords.filter(w => !w.excluded && w.end > w.start + 0.03);
    if (!activeW.length) { builtCorpus = null; return null; }

    const tightness = parseFloat(document.getElementById("cc-tightness")?.value ?? 0.5);
    const avOffsetSec = (parseFloat(document.getElementById("cc-av-offset")?.value) || 0) / 1000;
    const f0Override = parseFloat(document.getElementById("cc-f0-override")?.value) || 0;

    // Group words into utterances (split when gap > 0.28s)
    const utts = [];
    let curU = [];
    for (const w of activeW) {
      if (curU.length && (w.start - curU[curU.length - 1].end) > 0.28) {
        utts.push(curU);
        curU = [];
      }
      curU.push(w);
    }
    if (curU.length) utts.push(curU);

    const tokens = [];
    const utterances = [];
    const allF0s = [];
    const visemes = { open: [], closed: [], round: [], smile: [] };
    let tokId = 0;

    // Slight trim inward if user sets tight phoneme boundaries
    const edgeTrim = tightness * 0.008;

    for (let ui = 0; ui < utts.length; ui++) {
      const uWords = utts[ui];
      const uStart = uWords[0].start;
      const uEnd = uWords[uWords.length - 1].end;
      utterances.push({
        id: ui,
        t0: +uStart.toFixed(3),
        t1: +uEnd.toFixed(3),
        text: uWords.map(x => x.word).join(" ")
      });

      let idxInUtt = 0;
      const uToks = [];
      for (const w of uWords) {
        const phs = w.phonemes;
        const weights = phs.map((p, pi) => phonemeWeight(p.ph, p.st, pi === phs.length - 1));
        const totW = weights.reduce((a, b) => a + b, 0);
        const wDur = Math.max(0.05, w.end - w.start);
        let curT = w.start;

        for (let pi = 0; pi < phs.length; pi++) {
          const p = phs[pi];
          const pDur = Math.max(0.024, (weights[pi] / totW) * wDur);
          const t0 = Math.max(0, curT + (pi === 0 ? edgeTrim : 0));
          const t1 = Math.min(workDuration, Math.max(t0 + 0.024, curT + pDur - (pi === phs.length - 1 ? edgeTrim : 0)));
          curT += pDur;

          const vt0 = Math.max(0, t0 + avOffsetSec);
          const vt1 = Math.max(vt0 + 0.02, t1 + avOffsetSec);
          const wpos = phs.length === 1 ? "S" : (pi === 0 ? "I" : (pi === phs.length - 1 ? "F" : "M"));

          const tok = {
            id: tokId++,
            ph: p.ph,
            st: p.st || 0,
            word: w.cleanWord,
            pos: wpos,
            utt: ui,
            idx: idxInUtt++,
            prev_ph: "SIL",
            next_ph: "SIL",
            prev_same_word: pi > 0,
            next_same_word: pi < phs.length - 1,
            t0: +t0.toFixed(4),
            t1: +t1.toFixed(4),
            vt0: +vt0.toFixed(4),
            vt1: +vt1.toFixed(4),
            f0: VOWELS.has(p.ph) ? (w.f0 || 0) : 0,
            q: w.q || 0.78
          };
          if (tok.f0 > 65) allF0s.push(tok.f0);
          const vis = phonemeViseme(p.ph);
          if (visemes[vis].length < 12) visemes[vis].push(+((vt0 + vt1) * 0.5).toFixed(3));
          uToks.push(tok);
        }
      }
      for (let i = 0; i < uToks.length; i++) {
        uToks[i].prev_ph = i > 0 ? uToks[i - 1].ph : "SIL";
        uToks[i].next_ph = i + 1 < uToks.length ? uToks[i + 1].ph : "SIL";
        tokens.push(uToks[i]);
      }
    }

    allF0s.sort((a, b) => a - b);
    const detectedF0 = allF0s.length ? allF0s[allF0s.length >> 1] : 165;
    const baseF0 = f0Override >= 65 ? f0Override : Math.round(detectedF0);
    const f0AutoEl = document.getElementById("cc-f0-detected");
    if (f0AutoEl) f0AutoEl.textContent = `Auto: ${Math.round(detectedF0)} Hz`;

    const idleInput = parseFloat(document.getElementById("cc-idle-sec")?.value);
    const idleT = isFinite(idleInput) && idleInput >= 0
      ? Math.min(Math.max(0, workDuration - 0.05), idleInput)
      : (activeW[0] ? Math.max(0, activeW[0].start - 0.15) : 0);

    for (const k of ["open", "closed", "round", "smile"]) {
      if (!visemes[k].length) visemes[k] = [idleT];
    }

    // Coverage stats
    const uniquePhs = new Set(tokens.map(t => t.ph));
    const uniqueWords = new Set(activeW.map(w => w.cleanWord));
    const covEl = document.getElementById("cc-coverage-badge");
    if (covEl) {
      covEl.textContent = `${uniqueWords.size} words | ${tokens.length} slices | ${uniquePhs.size}/39 phonemes | Base ${baseF0} Hz`;
    }

    builtCorpus = {
      tokens,
      utterances,
      baseF0,
      visuals: { idle: +idleT.toFixed(3), visemes },
      wordCount: uniqueWords.size
    };

    const testBtn = document.getElementById("cc-btn-test");
    const saveBtn = document.getElementById("cc-btn-save");
    if (testBtn) testBtn.disabled = false;
    if (saveBtn) saveBtn.disabled = false;
    return builtCorpus;
  }

  // ---------- Build Active Polished PCM & Visual Engine from Working Draft ----------
  function getPolishedWorkingPcm() {
    if (!workPcm) return null;
    const hpHz = parseFloat(document.getElementById("cc-hp-hz")?.value) || 0;
    const gate = (parseFloat(document.getElementById("cc-gate")?.value) || 0) / 100;
    return applyHighPassAndGate(workPcm, workSr, hpHz, gate);
  }

  function getDraftVisualEngine() {
    if (sourceMode === "separate" && visualKind === "images" && visualImages.length) {
      return {
        visualKind: "images",
        imageEngine: new window.CustomImageVisualEngine(visualImages.map(x => x.bitmap), 0),
        videoEngine: null
      };
    }
    const vList = videoClips.filter(c => c.engine && c.engine.ready);
    if (vList.length === 1) {
      return { visualKind: "video", videoEngine: vList[0].engine, imageEngine: null };
    }
    if (vList.length > 1) {
      return {
        visualKind: "video",
        videoEngine: new window.MultiClipVideoEngine(vList.map(c => ({ startSec: c.startSec || 0, endSec: c.endSec || c.duration, engine: c.engine }))),
        imageEngine: null
      };
    }
    return { visualKind: "images", videoEngine: null, imageEngine: null };
  }

  // ---------- Live Test Speak Right Inside Creator ----------
  function stopPreview() {
    if (activeSrcNode) {
      try { activeSrcNode.stop(); } catch (_) {}
      try { activeSrcNode.disconnect(); } catch (_) {}
      activeSrcNode = null;
    }
    if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
    isPreviewPlaying = false;
  }

  function playPcmSlice(pcm, sr, startSec = 0, endSec = null) {
    stopPreview();
    if (!pcm || !pcm.length) return;
    const ac = window.MarioApp.ensureAudioContext();
    const s0 = Math.max(0, Math.floor(startSec * sr));
    const s1 = endSec != null ? Math.min(pcm.length, Math.ceil(endSec * sr)) : pcm.length;
    if (s1 <= s0 + 32) return;
    const slice = pcm.subarray(s0, s1);
    const buf = ac.createBuffer(1, slice.length, sr);
    buf.getChannelData(0).set(slice);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.start(0);
    activeSrcNode = src;
  }

  function drawPreviewIdle() {
    const canvas = document.getElementById("cc-preview-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#181818";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const vis = getDraftVisualEngine();
    const idleT = builtCorpus?.visuals?.idle ?? 0;
    if (vis.imageEngine && vis.imageEngine.ready) {
      vis.imageEngine.drawIdle(ctx, canvas.width, canvas.height);
    } else if (vis.videoEngine && vis.videoEngine.ready) {
      vis.videoEngine.drawVideoTime(ctx, canvas.width, canvas.height, idleT);
    } else {
      ctx.fillStyle = "#cccccc";
      ctx.font = "bold 16px Segoe UI, Arial";
      ctx.textAlign = "center";
      ctx.fillText("Load a Video Clip or Image Visuals", canvas.width / 2, canvas.height / 2);
    }
  }

  async function runTestSpeak() {
    const corpus = buildCorpusFromAlignedWords();
    if (!corpus) { alert("Align your character's word list first!"); return; }
    const testText = (document.getElementById("cc-test-text")?.value || "").trim();
    if (!testText) { alert("Type a test sentence to hear your custom character!"); return; }

    stopPreview();
    const polishedPcm = getPolishedWorkingPcm();
    const tempId = "__cc_preview__";
    const tempPacks = new Map(window.MarioApp.voicePacks);
    tempPacks.set(tempId, {
      id: tempId,
      pcm: polishedPcm,
      sampleRate: workSr,
      baseF0: corpus.baseF0,
      utterances: corpus.utterances,
      tokens: corpus.tokens,
      isCustom: true
    });

    const settings = { ...window.MarioApp.getSettings(), voice: tempId, allowSpeakerTags: false };
    const res = window.MarioSynth.synthesize(testText, tempPacks, workSr, settings, null);
    if (!res || !res.pcm.length) return;

    const ac = window.MarioApp.ensureAudioContext();
    const buf = ac.createBuffer(1, res.pcm.length, res.sampleRate);
    buf.getChannelData(0).set(res.pcm);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.start(0);
    activeSrcNode = src;
    isPreviewPlaying = true;

    const canvas = document.getElementById("cc-preview-canvas");
    const ctx = canvas.getContext("2d");
    const vis = getDraftVisualEngine();
    const tempVisMgr = new window.MarioVisualManager();
    if (vis.imageEngine) tempVisMgr.registerCustomImages(tempId, vis.imageEngine);
    else if (vis.videoEngine) tempVisMgr.registerMp4(tempId, vis.videoEngine, corpus.visuals, 0, 0);

    const startCtx = ac.currentTime;
    const dur = res.duration;
    previewStateBag = {};

    src.onended = () => {
      if (activeSrcNode === src) {
        isPreviewPlaying = false;
        if (previewRaf) cancelAnimationFrame(previewRaf);
        drawPreviewIdle();
      }
    };

    const tick = () => {
      if (!isPreviewPlaying) return;
      const t = Math.max(0, ac.currentTime - startCtx);
      if (tempVisMgr.has(tempId)) {
        tempVisMgr.renderAtTime(ctx, canvas.width, canvas.height, Math.min(dur, t), res, settings, true, previewStateBag);
      }
      if (t < dur) previewRaf = requestAnimationFrame(tick);
    };
    previewRaf = requestAnimationFrame(tick);
    window.MarioApp.setStatus(`Testing "${document.getElementById("cc-name").value || "Custom Character"}" (${dur.toFixed(2)}s)...`);
  }

  // ---------- Save Character Permanently to IndexedDB & Register Across Mario Talk! ----------
  async function saveCharacterToMarioTalk() {
    const label = (document.getElementById("cc-name")?.value || "").trim();
    if (!label) { alert("Give your custom character a Name first!"); return; }
    const corpus = buildCorpusFromAlignedWords();
    if (!corpus || !corpus.tokens.length) {
      alert("Load clip(s), enter the word list, and click 'Build & Align Words' before saving!");
      return;
    }

    const id = editingId || (makeSafeId(label) + "_" + Math.floor(100 + Math.random() * 900));
    const tagRaw = (document.getElementById("cc-tag")?.value || "").trim() || label;
    const tag = tagRaw.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20) || id;

    window.MarioApp.showExportProgress("Saving Custom Character...", `Registering "${label}" across Mario Talk...`, 0.25);
    try {
      const polishedPcm = getPolishedWorkingPcm();
      const pcm16 = encodeFloat32ToInt16Buf(polishedPcm);

      const useImages = (sourceMode === "separate" && visualKind === "images" && visualImages.length > 0);
      const record = {
        id,
        label,
        tag,
        createdAt: Date.now(),
        sampleRate: workSr,
        pcm16,
        baseF0: corpus.baseF0,
        utterances: corpus.utterances,
        tokens: corpus.tokens,
        visuals: corpus.visuals,
        wordCount: corpus.wordCount,
        visualKind: useImages ? "images" : "video",
        videoClipsMeta: !useImages
          ? videoClips.map(c => ({ name: c.name, blob: c.blob, startSec: c.startSec || 0, endSec: c.endSec || c.duration }))
          : [],
        imageBlobs: useImages ? visualImages.map(im => im.blob) : []
      };

      window.MarioApp.updateExportProgress(0.55, "Saving locally to browser IndexedDB...");
      await dbPut(record);
      savedRecords = await dbGetAll();

      window.MarioApp.updateExportProgress(0.80, "Activating character in Classic, YTP, Lyrics & Solo Choicer...");
      await hydrateAndRegisterRecord(record);
      editingId = id;
      renderSavedCharList();

      window.MarioApp.hideExportProgress();
      window.MarioApp.setStatus(`Saved "${label}"! Available in Classic, YTP Maker, Lyric Replacer & Singleplayer Choicer Voicer (excluded from Online MP).`);
    } catch (err) {
      window.MarioApp.hideExportProgress();
      console.error("Save custom character failed:", err);
      alert("Failed to save custom character: " + err.message);
    }
  }

  // ---------- Waveform Visualization & Click-to-Exclude Speech Regions ----------
  function drawWaveform() {
    const canvas = document.getElementById("cc-wave-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    if (!workPcm || !workPcm.length || workDuration <= 0) {
      ctx.fillStyle = "#777777";
      ctx.font = "12px Segoe UI, Arial";
      ctx.textAlign = "center";
      ctx.fillText("Load a video or audio clip above to inspect its waveform & talking regions", w / 2, h / 2 + 4);
      return;
    }

    // 1. Highlight detected talking regions (Green = Active, Red = Excluded)
    for (const r of speechRegions) {
      const x0 = (r.start / workDuration) * w;
      const x1 = (r.end / workDuration) * w;
      ctx.fillStyle = r.excluded ? "rgba(210, 45, 45, 0.22)" : "rgba(40, 175, 75, 0.22)";
      ctx.fillRect(x0, 0, Math.max(2, x1 - x0), h);
      ctx.strokeStyle = r.excluded ? "#c03030" : "#1f8a3c";
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, 0.5, Math.max(1, x1 - x0 - 1), h - 1);
    }

    // 2. Draw PCM waveform peaks
    ctx.strokeStyle = "#1b5ea8";
    ctx.lineWidth = 1;
    const step = Math.max(1, Math.floor(workPcm.length / w));
    const midY = h / 2;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const s0 = x * step;
      const s1 = Math.min(workPcm.length, s0 + step);
      let mn = 0, mx = 0;
      for (let i = s0; i < s1; i += Math.max(1, step >> 4)) {
        const v = workPcm[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      ctx.moveTo(x + 0.5, midY - mx * (h * 0.44));
      ctx.lineTo(x + 0.5, midY - mn * (h * 0.44));
    }
    ctx.stroke();

    // 3. Draw aligned word divider ticks & mini labels
    ctx.font = "10px Consolas, monospace";
    ctx.textAlign = "left";
    for (const wd of alignedWords) {
      if (wd.excluded) continue;
      const x = (wd.start / workDuration) * w;
      ctx.strokeStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      if (alignedWords.length <= 40) {
        ctx.fillStyle = "#111111";
        ctx.fillText(wd.word.slice(0, 7), x + 2, 11);
      }
    }
  }

  // ---------- Render Lists & Tables ----------
  function updateCreatorStatus() {
    const el = document.getElementById("cc-clip-status");
    if (!el) return;
    const vCnt = videoClips.length;
    const aCnt = audioClips.length;
    const iCnt = visualImages.length;
    if (!workPcm) {
      el.textContent = "No clip loaded yet — upload a Video Clip (recommended) or Separate Audio + Visuals.";
      return;
    }
    const srcDesc = sourceMode === "video"
      ? `${vCnt} video clip${vCnt !== 1 ? "s" : ""} (exact frame sync)`
      : `${aCnt} audio clip${aCnt !== 1 ? "s" : ""} + ${visualKind === "images" ? `${iCnt} portrait image(s)` : `${vCnt} visual video(s)`}`;
    el.innerHTML = `<b>Loaded:</b> ${srcDesc} &middot; <b>${workDuration.toFixed(2)}s</b>` +
      (usingSeparatedVocals ? ` &middot; <span style="color:#087a24;font-weight:700">[Vocals Separated]</span>` : "");

    const hasAudio = !!workPcm;
    for (const id of ["cc-btn-sep", "cc-btn-prev-orig", "cc-btn-prev-work", "cc-btn-ai-transcribe", "cc-btn-align"]) {
      const b = document.getElementById(id);
      if (b) b.disabled = !hasAudio;
    }
    const rev = document.getElementById("cc-btn-revert-audio");
    if (rev) rev.disabled = !usingSeparatedVocals;
    drawPreviewIdle();
  }

  function renderAlignedTable() {
    const tbody = document.getElementById("cc-aligned-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";
    for (const w of alignedWords) {
      const tr = document.createElement("tr");
      if (w.excluded) tr.style.opacity = "0.45";
      tr.innerHTML = `
        <td>${w.idx + 1}</td>
        <td><b>${escapeHtml(w.word)}</b></td>
        <td style="font-family:Consolas,monospace;font-size:10px;color:#333">${w.phonemes.map(p => p.ph).join(" ")}</td>
        <td><input type="number" step="0.02" min="0" value="${w.start.toFixed(2)}" class="cc-w-s" style="width:52px"></td>
        <td><input type="number" step="0.02" min="0.02" value="${w.end.toFixed(2)}" class="cc-w-e" style="width:52px"></td>
        <td><button class="qt-mini-btn cc-w-play" type="button">&#9654;</button></td>
        <td style="text-align:center"><input type="checkbox" class="cc-w-excl"${w.excluded ? " checked" : ""}></td>
      `;
      tr.querySelector(".cc-w-s").addEventListener("change", (e) => {
        w.start = Math.max(0, Math.min(w.end - 0.03, parseFloat(e.target.value) || 0));
        buildCorpusFromAlignedWords();
        drawWaveform();
      });
      tr.querySelector(".cc-w-e").addEventListener("change", (e) => {
        w.end = Math.min(workDuration, Math.max(w.start + 0.04, parseFloat(e.target.value) || w.start + 0.1));
        buildCorpusFromAlignedWords();
        drawWaveform();
      });
      tr.querySelector(".cc-w-play").addEventListener("click", () => {
        playPcmSlice(getPolishedWorkingPcm(), workSr, w.start, w.end);
      });
      tr.querySelector(".cc-w-excl").addEventListener("change", (e) => {
        w.excluded = e.target.checked;
        tr.style.opacity = w.excluded ? "0.45" : "1";
        buildCorpusFromAlignedWords();
        drawWaveform();
      });
      tbody.appendChild(tr);
    }
  }

  function renderSavedCharList() {
    const box = document.getElementById("cc-saved-list");
    if (!box) return;
    if (!savedRecords.length) {
      box.innerHTML = `<div style="padding:6px;font-size:11px;color:#666">No custom characters saved yet. Build one on the left and click <b>Save Character to Mario Talk</b>!</div>`;
      return;
    }
    box.innerHTML = "";
    for (const rec of savedRecords) {
      const row = document.createElement("div");
      row.className = "qt-list-item";
      row.innerHTML = `
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
          <b>${escapeHtml(rec.label)}</b>
          <span style="color:#555;font-size:10px">[${escapeHtml(rec.tag)}] &middot; ${rec.wordCount || 0} words &middot; ${rec.visualKind === "images" ? "Images" : "Video"}</span>
        </span>
        <button class="qt-mini-btn primary cc-use-classic" type="button" title="Select in Classic Line Maker">Use</button>
        <button class="qt-mini-btn danger cc-del-char" type="button" title="Delete custom character">&times;</button>
      `;
      row.querySelector(".cc-use-classic").addEventListener("click", () => {
        window.MarioApp.selectVoice(rec.id);
        window.MarioApp.setMode("classic");
      });
      row.querySelector(".cc-del-char").addEventListener("click", async () => {
        if (!confirm(`Delete custom character "${rec.label}"?`)) return;
        await dbDelete(rec.id);
        window.MarioApp.unregisterCustomVoice(rec.id);
        savedRecords = await dbGetAll();
        renderSavedCharList();
      });
      box.appendChild(row);
    }
  }

  // ---------- File Importers & Music Separator ----------
  async function handleAddVideoClips(files, isSeparateVisualOnly = false) {
    if (!files || !files.length) return;
    window.MarioApp.showExportProgress("Loading Video Clip(s)...", "Decoding audio & video frames...", 0.08);
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        window.MarioApp.updateExportProgress(0.1 + 0.8 * (i / files.length), `Loading ${f.name}...`);
        const ab = await f.arrayBuffer();
        const eng = new window.MarioVideoEngine(0);
        await eng.loadFromArrayBuffer(ab.slice(0), null, 0);

        let pcmL = null, pcmR = null, sr = 44100, dur = 5.0;
        if (!isSeparateVisualOnly) {
          const dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab.slice(0));
          pcmL = dec.left; pcmR = dec.right; sr = dec.sampleRate; dur = dec.duration;
        } else if (eng.frames && eng.frames.length) {
          dur = eng.frames[eng.frames.length - 1].t + 0.1;
        }
        videoClips.push({ name: f.name, blob: f, ab, duration: dur, startSec: 0, endSec: dur, engine: eng, pcmL, pcmR, sr });
      }
      if (!isSeparateVisualOnly) {
        rebuildMasterAudioFromClips();
      } else {
        visualKind = "video";
        updateCreatorStatus();
      }
      window.MarioApp.hideExportProgress();
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Could not decode video clip: " + err.message);
    }
  }

  async function handleAddAudioClips(files) {
    if (!files || !files.length) return;
    window.MarioApp.showExportProgress("Loading Audio Clip(s)...", "Decoding audio...", 0.15);
    try {
      for (const f of files) {
        const ab = await f.arrayBuffer();
        const dec = await window.MarioApp.decodeStereoAudioArrayBuffer(ab);
        audioClips.push({ name: f.name, blob: f, duration: dec.duration, pcmL: dec.left, pcmR: dec.right, sr: dec.sampleRate });
      }
      rebuildMasterAudioFromClips();
      window.MarioApp.hideExportProgress();
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Could not decode audio clip: " + err.message);
    }
  }

  async function handleReplaceWithExternalVocals(file) {
    if (!file) return;
    window.MarioApp.showExportProgress("Loading Cleaned Vocals...", `Decoding ${file.name}...`, 0.2);
    try {
      const ab = await file.arrayBuffer();
      const dec = await window.MarioApp.decodeAudioArrayBuffer(ab);
      workPcm = resampleMono(dec.pcm, dec.sampleRate, workSr);
      workDuration = workPcm.length / workSr;
      usingSeparatedVocals = true;
      detectSpeechRegionsFromAudio();
      updateCreatorStatus();
      window.MarioApp.hideExportProgress();
      window.MarioApp.setStatus("Replaced working audio with your cleaned vocals while keeping your video frames!");
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Could not load vocals file: " + err.message);
    }
  }

  async function handleAddImages(files) {
    if (!files || !files.length) return;
    for (const f of files) {
      try {
        const bm = await createImageBitmap(f);
        visualImages.push({ name: f.name, blob: f, bitmap: bm });
      } catch (err) {
        console.warn("Could not load image:", f.name, err);
      }
    }
    visualKind = "images";
    updateCreatorStatus();
  }

  async function runAutoSeparateClipMusic() {
    if (!origPcmL || !origPcmR) { alert("Load a clip first!"); return; }
    const preset = document.getElementById("cc-sep-preset")?.value || "balanced";
    window.MarioApp.showExportProgress("Removing Background Music...", "Separating vocals from clip...", 0.08);
    try {
      const res = await window.MarioAudioSep.separateVocalsInstrumental(
        origPcmL, origPcmR, workSr, preset,
        (frac, msg) => window.MarioApp.updateExportProgress(frac, msg)
      );
      workPcm = res.vocals;
      usingSeparatedVocals = true;
      detectSpeechRegionsFromAudio();
      updateCreatorStatus();
      window.MarioApp.hideExportProgress();
      window.MarioApp.setStatus("Separated vocals from clip music! Click Preview Vocals to check, or swap in vocals from vocalremover.org/next.");
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert("Vocal separation failed: " + err.message);
    }
  }

  async function runAutoTranscribeClip() {
    if (!workPcm || !workPcm.length) { alert("Load a clip first!"); return; }
    window.MarioApp.showExportProgress("Auto-Transcribing Clip (Browser AI)...", "Loading browser Whisper AI...", 0.08);
    try {
      const lines = await window.MarioAudioSep.autoDetectLyricsAI(workPcm, workSr, (msg) => {
        window.MarioApp.updateExportProgress(0.5, msg);
      });
      window.MarioApp.hideExportProgress();
      if (!lines.length) {
        alert("Whisper AI couldn't detect clear English words — type the word list manually below!");
        return;
      }
      document.getElementById("cc-words-input").value = lines.map(l => {
        const mm = String(Math.floor(l.start / 60)).padStart(2, "0");
        const ss = (l.start % 60).toFixed(2).padStart(5, "0");
        return `[${mm}:${ss}] ${l.text}`;
      }).join("\n");
      alignWordsToAudio();
    } catch (err) {
      window.MarioApp.hideExportProgress();
      alert(`Auto-transcribe unavailable (${err.message}). Type the words your character says directly into the Word List box!`);
    }
  }

  function resetDraft() {
    stopPreview();
    editingId = null;
    for (const v of videoClips) if (v.engine?.dispose) v.engine.dispose();
    for (const im of visualImages) if (im.bitmap?.close) im.bitmap.close();
    videoClips = [];
    audioClips = [];
    visualImages = [];
    origPcmL = null; origPcmR = null; workPcm = null; workDuration = 0;
    usingSeparatedVocals = false;
    speechRegions = [];
    alignedWords = [];
    builtCorpus = null;
    if (mounted) {
      document.getElementById("cc-name").value = "";
      document.getElementById("cc-tag").value = "";
      document.getElementById("cc-words-input").value = "";
      document.getElementById("cc-coverage-badge").textContent = "Not aligned yet";
      document.getElementById("cc-btn-test").disabled = true;
      document.getElementById("cc-btn-save").disabled = true;
      renderAlignedTable();
      drawWaveform();
      updateCreatorStatus();
    }
  }

  // ---------- Build Classic Qt UI ----------
  function mountUI() {
    if (mounted) return;
    mounted = true;
    const root = document.getElementById("mode-creator");
    if (!root) return;

    root.innerHTML = `
      <div class="qt-toolbar">
        <button class="qt-mini-btn" id="cc-btn-new" type="button">New Blank Character</button>
        <span class="qt-sep-v"></span>
        <button class="qt-mini-btn primary" id="cc-btn-align" type="button" disabled>Build &amp; Align Words</button>
        <button class="qt-mini-btn primary" id="cc-btn-test" type="button" disabled>&#9654; Test Voice</button>
        <button class="qt-mini-btn primary" id="cc-btn-save" type="button" disabled>Save Character to Mario Talk</button>
        <span style="flex:1"></span>
        <span class="cv-badge" id="cc-coverage-badge">Not aligned yet</span>
      </div>

      <div class="qt-split-main">
        <!-- LEFT PANE: Source Clips, Music Removal, Word List & Alignment Settings -->
        <div class="qt-pane" style="width:475px;flex-shrink:0">
          <div class="qt-pane-header">
            <span>Custom Character Builder (Works in Classic, YTP, Lyrics &amp; Solo Choicer)</span>
          </div>
          <div class="qt-scroll">
            <div class="qt-tip">
              <b>Local Custom Characters:</b> Your custom characters save locally in your browser and work everywhere in Mario Talk <b>except Online Multiplayer</b>.
              Using a <b>Video Clip</b> as the source is recommended so lip-sync frames match the exact moments your character speaks!
            </div>

            <!-- Step 1: Character Name & Source Mode -->
            <div class="qt-box">
              <div class="qt-box-title">1. Character Name &amp; Source Clips</div>
              <div class="qt-row">
                <label style="width:68px;font-weight:600">Name:</label>
                <input type="text" id="cc-name" class="qt-input" maxlength="28" placeholder="e.g. SpongeBob, My OC..." style="flex:1">
                <label style="font-size:11px">[tag]:</label>
                <input type="text" id="cc-tag" class="qt-input" maxlength="18" placeholder="auto" style="width:82px;font-family:Consolas,monospace">
              </div>
              <div class="qt-row" style="margin-top:4px">
                <label style="font-size:11px;cursor:pointer"><input type="radio" name="cc-src-mode" value="video" checked> <b>Video Clip(s) (Recommended — Exact Frames)</b></label>
                <label style="font-size:11px;cursor:pointer"><input type="radio" name="cc-src-mode" value="separate"> Separate Audio + Video/Images</label>
              </div>

              <!-- Video Mode Upload -->
              <div id="cc-upload-video-row" class="qt-row" style="margin-top:4px">
                <button class="qt-mini-btn primary" id="cc-btn-add-vid" type="button">+ Load Video Clip(s) (.mp4/.webm)</button>
                <button class="qt-mini-btn" id="cc-btn-clear-clips" type="button">Clear Clips</button>
              </div>

              <!-- Separate Audio + Visuals Upload -->
              <div id="cc-upload-sep-row" style="display:none;margin-top:4px">
                <div class="qt-row">
                  <button class="qt-mini-btn primary" id="cc-btn-add-aud" type="button">+ Load Voice Audio (.mp3/.wav)</button>
                  <button class="qt-mini-btn" id="cc-btn-add-vis-vid" type="button">+ Visual Video</button>
                  <button class="qt-mini-btn" id="cc-btn-add-vis-img" type="button">+ Portrait Image(s)</button>
                </div>
                <div style="font-size:10px;color:#555">Tip: Upload 1 Idle image first + 1 or more talking-mouth images, or a single image for cartoon bounce!</div>
              </div>

              <div id="cc-clip-status" style="font-size:11px;color:#333;margin-top:5px">No clip loaded yet.</div>
            </div>

            <!-- Step 2: Optional Background Music Removal -->
            <div class="qt-box">
              <div class="qt-box-title">2. Background Music Removal (Optional — If Clip Has Music)</div>
              <div class="qt-row">
                <select class="qt-select" id="cc-sep-preset" style="height:22px;font-size:11px">
                  <option value="balanced">Balanced Center + HPSS</option>
                  <option value="strong_cut">Strong Karaoke Cut</option>
                  <option value="lead_focus">Lead Vocal Focus</option>
                  <option value="karaoke_phase">Fast Phase Karaoke</option>
                </select>
                <button class="qt-mini-btn primary" id="cc-btn-sep" type="button" disabled>Auto-Remove Music</button>
                <button class="qt-mini-btn" id="cc-btn-prev-orig" type="button" disabled>&#9654; Orig</button>
                <button class="qt-mini-btn" id="cc-btn-prev-work" type="button" disabled>&#9654; Clean</button>
                <button class="qt-mini-btn" id="cc-btn-revert-audio" type="button" disabled>Revert</button>
              </div>
              <div class="qt-tip" style="margin-top:5px;margin-bottom:0">
                <b>Heavy music in your clip?</b> You can separate clean vocals at
                <a href="https://vocalremover.org/next/" target="_blank" rel="noopener">https://vocalremover.org/next/</a>
                (or your preferred site) and click
                <button class="qt-mini-btn" id="cc-btn-swap-vocals" type="button" style="margin-left:3px">Swap In Cleaned Vocals...</button>
                while keeping your video's exact frames!
              </div>
            </div>

            <!-- Step 3: Word List Spoken in the Clip(s) -->
            <div class="qt-box">
              <div class="qt-box-title" style="display:flex;justify-content:space-between;align-items:center">
                <span>3. Words Your Character Says in the Clip(s)</span>
                <button class="qt-mini-btn" id="cc-btn-ai-transcribe" type="button" disabled>Auto-Transcribe (AI)</button>
              </div>
              <textarea id="cc-words-input" class="qt-textarea" rows="4" placeholder="Type all the words your character says in order (or optional [00:01.20] timestamps per line)...&#10;Example: Nice of the princess to invite us over for a picnic eh Luigi"></textarea>
              <div style="font-size:10px;color:#555;margin-top:3px">
                Every word is automatically split into exact ARPAbet phonemes (125,965-word offline dictionary) and synced to your clip's talking regions &amp; video frames!
              </div>
            </div>

            <!-- Step 4: Tuning & Alignment Settings -->
            <div class="qt-box">
              <div class="qt-box-title">4. Speech Detection, Audio Polish &amp; Lip-Sync Settings</div>
              <div class="qt-row">
                <label style="font-size:11px;width:118px">Silence Threshold:</label>
                <input type="range" id="cc-sil-db" min="-40" max="-12" step="1" value="-26" style="flex:1">
                <span id="cc-sil-db-v" style="width:42px;font-family:Consolas,monospace;font-size:11px">-26 dB</span>
              </div>
              <div class="qt-row">
                <label style="font-size:11px;width:118px">Min Pause Split:</label>
                <input type="range" id="cc-min-gap" min="0.08" max="0.60" step="0.02" value="0.22" style="flex:1">
                <span id="cc-min-gap-v" style="width:42px;font-family:Consolas,monospace;font-size:11px">0.22s</span>
              </div>
              <div class="qt-row">
                <label style="font-size:11px;width:118px">High-Pass / Gate:</label>
                <input type="range" id="cc-hp-hz" min="0" max="220" step="10" value="80" style="width:82px" title="High-pass rumble filter Hz">
                <span id="cc-hp-hz-v" style="width:36px;font-family:Consolas,monospace;font-size:10px">80Hz</span>
                <input type="range" id="cc-gate" min="0" max="100" step="5" value="15" style="flex:1" title="Background noise gate strength">
                <span id="cc-gate-v" style="width:32px;font-family:Consolas,monospace;font-size:10px">15%</span>
              </div>
              <div class="qt-row">
                <label style="font-size:11px;width:118px">Base Pitch (F0):</label>
                <input type="number" id="cc-f0-override" class="qt-input" min="0" max="420" step="5" value="0" style="width:62px" title="0 = Auto detect">
                <span id="cc-f0-detected" style="font-size:11px;color:#555">Auto (0 = detect)</span>
                <label style="font-size:11px;margin-left:auto">Trim:</label>
                <input type="number" id="cc-trim-start" class="qt-input" min="0" step="0.1" value="0" style="width:48px" title="Trim start sec">
                <span style="font-size:11px">–</span>
                <input type="number" id="cc-trim-end" class="qt-input" min="0" step="0.1" value="0" style="width:48px" title="Trim end sec (0 = full)">
              </div>
              <div class="qt-row">
                <label style="font-size:11px;width:118px">Frame Offset / Idle:</label>
                <input type="range" id="cc-av-offset" min="-250" max="250" step="10" value="0" style="flex:1" title="Lip-sync A/V offset ms">
                <span id="cc-av-offset-v" style="width:44px;font-family:Consolas,monospace;font-size:10px">0 ms</span>
                <label style="font-size:11px">Idle(s):</label>
                <input type="number" id="cc-idle-sec" class="qt-input" min="0" step="0.1" value="" placeholder="Auto" style="width:52px">
                <input type="hidden" id="cc-tightness" value="0.5">
              </div>
            </div>
          </div>
        </div>

        <!-- RIGHT PANE: Waveform, Aligned Words Table, Live Test Stage & Saved Characters -->
        <div class="qt-pane" style="flex:1;min-width:340px">
          <div class="qt-pane-header">
            <span>Waveform, Aligned Words &amp; Live Character Test Stage</span>
            <span id="cc-region-info" style="font-weight:400;color:#444"></span>
          </div>
          <div class="qt-scroll">
            <!-- Interactive Talking-Region Waveform -->
            <div class="qt-box">
              <div class="qt-box-title">Clip Waveform &amp; Talking Regions (Click Green Region to Exclude Other Voices / SFX)</div>
              <canvas id="cc-wave-canvas" width="660" height="78" style="width:100%;height:78px;border:1px solid #b5b5b5;cursor:pointer;display:block"></canvas>
            </div>

            <!-- Test Preview Stage + Saved Custom Characters -->
            <div style="display:flex;gap:8px;align-items:stretch;flex-wrap:wrap;margin-bottom:7px">
              <div class="qt-box" style="width:270px;margin-bottom:0;flex-shrink:0">
                <div class="qt-box-title">Live Character Test</div>
                <div class="qt-stage-box" style="width:100%;height:185px;margin-bottom:5px">
                  <canvas id="cc-preview-canvas" width="480" height="360"></canvas>
                </div>
                <div class="qt-row">
                  <input type="text" id="cc-test-text" class="qt-input" value="Hello! Welcome to Mario Talk!" style="flex:1;font-size:11px">
                  <button class="qt-mini-btn primary" id="cc-btn-test-inline" type="button">&#9654;</button>
                </div>
              </div>

              <div class="qt-box" style="flex:1;min-width:220px;margin-bottom:0;display:flex;flex-direction:column">
                <div class="qt-box-title">Saved Custom Characters (Persisted Locally)</div>
                <div class="qt-list" id="cc-saved-list" style="flex:1;min-height:175px;max-height:215px"></div>
              </div>
            </div>

            <!-- Interactive Aligned Word Slices Table -->
            <div class="qt-box" style="margin-bottom:0">
              <div class="qt-box-title">Aligned Word Slices (Click &#9654; to Audition, Adjust Start/End, or Check Exclude)</div>
              <div style="border:1px solid #bdbdbd;max-height:185px;overflow-y:auto;background:#fff">
                <table class="lyric-table">
                  <thead>
                    <tr>
                      <th style="width:28px">#</th>
                      <th>Word</th>
                      <th>Phonemes</th>
                      <th style="width:56px">Start</th>
                      <th style="width:56px">End</th>
                      <th style="width:36px">Play</th>
                      <th style="width:48px">Skip</th>
                    </tr>
                  </thead>
                  <tbody id="cc-aligned-tbody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Hidden File Inputs -->
      <input type="file" id="cc-file-vid" multiple accept="video/*,.mp4,.webm,.mov,.mkv" style="display:none">
      <input type="file" id="cc-file-aud" multiple accept="audio/*,.mp3,.wav,.ogg,.m4a" style="display:none">
      <input type="file" id="cc-file-vis-vid" multiple accept="video/*,.mp4,.webm,.mov" style="display:none">
      <input type="file" id="cc-file-vis-img" multiple accept="image/*,.png,.jpg,.jpeg,.webp,.gif" style="display:none">
      <input type="file" id="cc-file-swap-voc" accept="audio/*,.mp3,.wav,.ogg,.m4a" style="display:none">
    `;

    bindUIEvents();
    drawWaveform();
    drawPreviewIdle();
    renderSavedCharList();
  }

  function bindUIEvents() {
    // Source mode toggle (Video Clip vs Separate Audio + Visuals)
    document.querySelectorAll('input[name="cc-src-mode"]').forEach(r => {
      r.addEventListener("change", (e) => {
        sourceMode = e.target.value;
        document.getElementById("cc-upload-video-row").style.display = sourceMode === "video" ? "flex" : "none";
        document.getElementById("cc-upload-sep-row").style.display = sourceMode === "separate" ? "block" : "none";
        rebuildMasterAudioFromClips();
      });
    });

    const fVid = document.getElementById("cc-file-vid");
    const fAud = document.getElementById("cc-file-aud");
    const fVisVid = document.getElementById("cc-file-vis-vid");
    const fVisImg = document.getElementById("cc-file-vis-img");
    const fSwapVoc = document.getElementById("cc-file-swap-voc");

    document.getElementById("cc-btn-add-vid").addEventListener("click", () => fVid.click());
    document.getElementById("cc-btn-add-aud").addEventListener("click", () => fAud.click());
    document.getElementById("cc-btn-add-vis-vid").addEventListener("click", () => fVisVid.click());
    document.getElementById("cc-btn-add-vis-img").addEventListener("click", () => fVisImg.click());
    document.getElementById("cc-btn-swap-vocals").addEventListener("click", () => fSwapVoc.click());

    fVid.addEventListener("change", (e) => { handleAddVideoClips(Array.from(e.target.files || []), false); e.target.value = ""; });
    fAud.addEventListener("change", (e) => { handleAddAudioClips(Array.from(e.target.files || [])); e.target.value = ""; });
    fVisVid.addEventListener("change", (e) => { handleAddVideoClips(Array.from(e.target.files || []), true); e.target.value = ""; });
    fVisImg.addEventListener("change", (e) => { handleAddImages(Array.from(e.target.files || [])); e.target.value = ""; });
    fSwapVoc.addEventListener("change", (e) => { if (e.target.files[0]) handleReplaceWithExternalVocals(e.target.files[0]); e.target.value = ""; });

    document.getElementById("cc-btn-clear-clips").addEventListener("click", resetDraft);
    document.getElementById("cc-btn-new").addEventListener("click", resetDraft);

    // Music removal & audio preview buttons
    document.getElementById("cc-btn-sep").addEventListener("click", runAutoSeparateClipMusic);
    document.getElementById("cc-btn-prev-orig").addEventListener("click", () => {
      if (isPreviewPlaying || activeSrcNode) { stopPreview(); return; }
      if (origPcmL) playPcmSlice(origPcmL, workSr, 0, Math.min(8, workDuration));
    });
    document.getElementById("cc-btn-prev-work").addEventListener("click", () => {
      if (isPreviewPlaying || activeSrcNode) { stopPreview(); return; }
      if (workPcm) playPcmSlice(getPolishedWorkingPcm(), workSr, 0, Math.min(8, workDuration));
    });
    document.getElementById("cc-btn-revert-audio").addEventListener("click", () => {
      if (!origPcmL) return;
      workPcm = new Float32Array(origPcmL.length);
      for (let i = 0; i < origPcmL.length; i++) workPcm[i] = 0.5 * (origPcmL[i] + (origPcmR ? origPcmR[i] : origPcmL[i]));
      workDuration = workPcm.length / workSr;
      usingSeparatedVocals = false;
      detectSpeechRegionsFromAudio();
      updateCreatorStatus();
    });

    // Align, AI transcribe, Test, Save
    document.getElementById("cc-btn-ai-transcribe").addEventListener("click", runAutoTranscribeClip);
    document.getElementById("cc-btn-align").addEventListener("click", alignWordsToAudio);
    document.getElementById("cc-btn-test").addEventListener("click", runTestSpeak);
    document.getElementById("cc-btn-test-inline").addEventListener("click", runTestSpeak);
    document.getElementById("cc-btn-save").addEventListener("click", saveCharacterToMarioTalk);

    // Settings sliders live feedback
    document.getElementById("cc-sil-db").addEventListener("input", (e) => {
      document.getElementById("cc-sil-db-v").textContent = e.target.value + " dB";
      detectSpeechRegionsFromAudio();
    });
    document.getElementById("cc-min-gap").addEventListener("input", (e) => {
      document.getElementById("cc-min-gap-v").textContent = parseFloat(e.target.value).toFixed(2) + "s";
      detectSpeechRegionsFromAudio();
    });
    document.getElementById("cc-hp-hz").addEventListener("input", (e) => {
      document.getElementById("cc-hp-hz-v").textContent = e.target.value + "Hz";
    });
    document.getElementById("cc-gate").addEventListener("input", (e) => {
      document.getElementById("cc-gate-v").textContent = e.target.value + "%";
    });
    document.getElementById("cc-av-offset").addEventListener("input", (e) => {
      document.getElementById("cc-av-offset-v").textContent = e.target.value + " ms";
      if (alignedWords.length) buildCorpusFromAlignedWords();
    });
    for (const id of ["cc-trim-start", "cc-trim-end"]) {
      document.getElementById(id).addEventListener("change", detectSpeechRegionsFromAudio);
    }
    for (const id of ["cc-f0-override", "cc-idle-sec"]) {
      document.getElementById(id).addEventListener("change", () => {
        if (alignedWords.length) buildCorpusFromAlignedWords();
        drawPreviewIdle();
      });
    }

    // Click waveform to toggle exclude/include on any detected talking region (or click-audition!)
    const wCanvas = document.getElementById("cc-wave-canvas");
    wCanvas.addEventListener("click", (e) => {
      if (!workDuration || !speechRegions.length) return;
      const rect = wCanvas.getBoundingClientRect();
      const t = ((e.clientX - rect.left) / rect.width) * workDuration;
      const hit = speechRegions.find(r => t >= r.start && t <= r.end);
      if (hit) {
        hit.excluded = !hit.excluded;
        drawWaveform();
        const activeCnt = speechRegions.filter(r => !r.excluded).length;
        const regInfo = document.getElementById("cc-region-info");
        if (regInfo) regInfo.textContent = `${activeCnt}/${speechRegions.length} active talking regions (click any green region to mute/exclude!)`;
        if (!hit.excluded) playPcmSlice(getPolishedWorkingPcm(), workSr, hit.start, hit.end);
      }
    });
  }

  // ---------- Register Mode & Auto-Restore Saved Custom Characters on Boot ----------
  function init() {
    if (!window.MarioApp) return;
    window.MarioApp.registerModeController("creator", {
      onActivate() {
        mountUI();
        drawWaveform();
        drawPreviewIdle();
        renderSavedCharList();
      },
      onDeactivate() {
        stopPreview();
      }
    });
    // Restore any previously saved custom characters automatically from IndexedDB!
    setTimeout(restoreAllSavedCharacters, 180);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
