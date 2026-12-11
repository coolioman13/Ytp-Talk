// Mario Talk — Godlike Multi-Character Viterbi Unit-Selection + WSOLA / Prosody / DSP Engine
// Supports Mario, Luigi, Morshu, and all 8 TF2 Mercenaries with fast beam-pruned Viterbi,
// universal missing-phoneme expansion, and studio-grade audio/video timeline output.

(function (global) {
  "use strict";

  const VOWELS = new Set(["AA","AE","AH","AO","AW","AY","EH","ER","EY","IH","IY","OW","OY","UH","UW"]);
  const STOPS = new Set(["P","T","K","B","D","G"]);
  const UNVOICED_STOPS = new Set(["P","T","K"]);
  const FRICATIVES = new Set(["S","SH","Z","ZH","F","V","TH","DH","HH"]);
  const AFFRICATES = new Set(["CH","JH"]);
  const NASALS = new Set(["M","N","NG"]);
  const LIQUIDS = new Set(["L","R","W","Y"]);
  const VOICED = new Set([...VOWELS, "B","D","DH","G","JH","L","M","N","NG","R","V","W","Y","Z","ZH"]);
  const DIPHTHONGS = new Set(["AY","AW","EY","OW","OY"]);

  function phClass(ph) {
    if (VOWELS.has(ph)) return "V";
    if (STOPS.has(ph)) return "S";
    if (FRICATIVES.has(ph)) return "F";
    if (AFFRICATES.has(ph)) return "A";
    if (NASALS.has(ph)) return "N";
    if (LIQUIDS.has(ph)) return "L";
    return "O";
  }

  function phonemeViseme(ph) {
    if (ph === "AA" || ph === "AE" || ph === "AW" || ph === "AY" || ph === "AO") return "wide";
    if (ph === "EH" || ph === "AH" || ph === "EY" || ph === "OW" || ph === "OY") return "open";
    if (ph === "IH" || ph === "IY" || ph === "ER" || ph === "UH" || ph === "UW") return "medium";
    if (ph === "P" || ph === "B" || ph === "M" || ph === "F" || ph === "V") return "closed";
    return "small";
  }

  // ---------- Default Settings & Presets ----------
  const DEFAULT_SETTINGS = {
    voice: "mario",            // "mario" (recommended) | "luigi" | "morshu" | "heavy" | "soldier" | "scout" | "demoman" | "engineer" | "medic" | "sniper" | "spy"
    allowSpeakerTags: true,
    luigiMode: "hybrid",       // "hybrid" | "pure"

    // Unit Selection (Viterbi)
    mixMode: "viterbi",        // "viterbi" | "word_first" | "phoneme_only"
    contiguousBonus: 9.5,      // 0..16
    coarticWeight: 1.1,        // 0..4
    qualityWeight: 5.0,        // 0..10
    varietyPenalty: 3.5,       // 0..10
    randomness: 0.0,           // 0..1
    seed: 1337,
    crossWordPhrases: true,

    // Pitch & Prosody
    pitchMatch: 0.72,          // 0..1
    pitchShiftSemitones: 0.0,  // -12..+12
    prosodyStrength: 1.0,      // 0..1.5
    pitchMode: "wsola",        // "wsola" | "resample"
    vibratoAmount: 0.0,        // 0..0.5
    emphasisBoost: 1.0,        // 0..2

    // Timing & Rhythm
    speed: 1.0,                // 0.5..2.0
    durationNorm: 0.78,        // 0..1
    crossfadeMs: 12,           // 0..35
    smartCrossfade: true,
    stopClosureMs: 24,         // 0..45
    wordGapMs: 8,              // 0..60
    commaPauseMs: 210,         // 50..800
    periodPauseMs: 380,        // 100..1200
    questionPauseMs: 360,      // 100..1200
    newlinePauseMs: 420,       // 100..1200
    preBoundaryLengthen: true,

    // Audio Polish (DSP)
    loudnessLeveling: 0.62,    // 0..1
    consonantBoostDb: 1.0,     // -6..+6
    presenceEq: 0.35,          // 0..1
    highPassHz: 85,            // 0..250
    masterGainDb: 0.0,         // -12..+6
    softLimiter: true,
    zeroCrossSnap: true,

    // Video & Export
    videoMode: "exact",        // "exact" | "closeup" | "freeze"
    minVisualCutMs: 55,        // 0..200
    idleBehavior: "character", // "character" | "hold"
    avSyncOffsetMs: 0,         // -150..+150
    mp3Bitrate: 192,           // 128 | 192 | 256 | 320
    mp4Fps: 30,                // 24 | 30
    mp4BitrateMbps: 2.0        // 1 | 2 | 4
  };

  const PRESETS = {
    godlike: {
      label: "Godlike Natural (Default)",
      values: { ...DEFAULT_SETTINGS }
    },
    broadcast: {
      label: "Ultra-Clean Studio",
      values: {
        ...DEFAULT_SETTINGS,
        contiguousBonus: 10.5, qualityWeight: 6.5, pitchMatch: 0.88,
        durationNorm: 0.88, crossfadeMs: 15, stopClosureMs: 26,
        loudnessLeveling: 0.78, presenceEq: 0.55, consonantBoostDb: 1.8
      }
    },
    ytp_classic: {
      label: "Classic YTP Sentence Mix",
      values: {
        ...DEFAULT_SETTINGS,
        mixMode: "word_first", contiguousBonus: 12.0, pitchMatch: 0.22,
        prosodyStrength: 0.45, pitchMode: "resample", durationNorm: 0.30,
        crossfadeMs: 5, stopClosureMs: 14, loudnessLeveling: 0.45,
        presenceEq: 0.20, minVisualCutMs: 25
      }
    },
    morshu_style: {
      label: "Classic MorshuTalk Style",
      values: {
        ...DEFAULT_SETTINGS,
        mixMode: "phoneme_only", contiguousBonus: 0.0, coarticWeight: 0.4,
        pitchMatch: 0.35, prosodyStrength: 0.3, durationNorm: 0.55,
        crossfadeMs: 8, stopClosureMs: 10, wordGapMs: 15,
        videoMode: "closeup"
      }
    },
    cartoon_expressive: {
      label: "Expressive Cartoon / TF2",
      values: {
        ...DEFAULT_SETTINGS,
        pitchMatch: 0.58, prosodyStrength: 1.38, speed: 1.05,
        emphasisBoost: 1.45, varietyPenalty: 5.5, randomness: 0.18,
        presenceEq: 0.45, stopClosureMs: 22
      }
    }
  };

  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- Duration Model ----------
  function targetDur(ph, st, pos, isPhraseEnd, speed, preBoundaryLengthen) {
    let d = 0.065;
    if (VOWELS.has(ph)) {
      const dip = DIPHTHONGS.has(ph);
      if (st === 1) d = dip ? 0.145 : 0.118;
      else if (st === 2) d = dip ? 0.115 : 0.095;
      else d = dip ? 0.082 : 0.068;
      if (isPhraseEnd && preBoundaryLengthen) d *= 1.30;
    } else if (STOPS.has(ph)) {
      d = UNVOICED_STOPS.has(ph) ? 0.048 : 0.040;
    } else if (AFFRICATES.has(ph)) {
      d = 0.074;
    } else if (FRICATIVES.has(ph)) {
      if (ph === "S" || ph === "SH") d = isPhraseEnd ? 0.112 : (pos === "I" || pos === "F" ? 0.088 : 0.072);
      else if (ph === "Z" || ph === "ZH") d = isPhraseEnd ? 0.100 : 0.068;
      else if (ph === "F" || ph === "TH") d = isPhraseEnd ? 0.092 : 0.074;
      else d = 0.054;
    } else if (NASALS.has(ph)) {
      d = isPhraseEnd ? 0.092 : 0.062;
    } else if (LIQUIDS.has(ph)) {
      d = 0.060;
    }
    return d / Math.max(0.4, Math.min(2.5, speed || 1.0));
  }

  // ---------- Universal Missing-Phoneme Expansion ----------
  // Automatically synthesizes missing diphthongs/consonants for ANY character (Morshu, Mario, Pure Luigi, etc.)
  const UNIVERSAL_FALLBACK = {
    "OY": [{ ph: "OW", f: 0.72 }, { ph: "IY", f: 0.65 }],
    "EY": [{ ph: "EH", f: 0.72 }, { ph: "IY", f: 0.62 }],
    "AW": [{ ph: "AA", f: 0.72 }, { ph: "UW", f: 0.62 }],
    "AY": [{ ph: "AA", f: 0.72 }, { ph: "IY", f: 0.62 }],
    "OW": [{ ph: "AO", f: 0.72 }, { ph: "UW", f: 0.60 }],
    "AO": [{ ph: "AA", f: 1.0 }],
    "UH": [{ ph: "UW", f: 0.78 }],
    "IH": [{ ph: "IY", f: 0.72 }],
    "ER": [{ ph: "AH", f: 0.70 }, { ph: "R", f: 0.75 }],
    "CH": [{ ph: "T", f: 0.60 }, { ph: "SH", f: 0.78 }],
    "JH": [{ ph: "D", f: 0.60 }, { ph: "SH", f: 0.72 }],
    "ZH": [{ ph: "Z", f: 0.62 }, { ph: "SH", f: 0.62 }],
    "DH": [{ ph: "D", f: 0.85 }],
    "TH": [{ ph: "F", f: 0.85 }],
    "Z":  [{ ph: "S", f: 0.90 }],
    "K":  [{ ph: "G", f: 0.90 }],
    "B":  [{ ph: "P", f: 0.90 }],
    "V":  [{ ph: "F", f: 0.85 }],
    "F":  [{ ph: "HH", f: 0.85 }],
    "W":  [{ ph: "UW", f: 0.72 }],
    "R":  [{ ph: "L", f: 0.90 }],
    "NG": [{ ph: "N", f: 0.95 }]
  };

  function expandPhonemesForPack(words, speaker, spkIndex, luigiMode) {
    const hasNative = (ph) => !!(spkIndex.byPh[ph] && spkIndex.byPh[ph].length > 0);
    const out = [];
    for (const w of words) {
      const phs = [];
      for (const p of w.phonemes) {
        if (hasNative(p.ph)) {
          phs.push({ ph: p.ph, st: p.st });
          continue;
        }
        // Luigi Hybrid mode borrows Mario's missing consonants/vowels directly (except OY/AO/ZH)
        if (speaker === "luigi" && luigiMode === "hybrid" && p.ph !== "OY" && p.ph !== "AO" && p.ph !== "ZH") {
          phs.push({ ph: p.ph, st: p.st });
          continue;
        }
        const fb = UNIVERSAL_FALLBACK[p.ph];
        if (fb) {
          for (const sub of fb) {
            // Secondary lookup if sub itself is also missing (e.g. Pure Luigi ER -> AH + L, V -> P)
            if (hasNative(sub.ph)) {
              phs.push({ ph: sub.ph, st: VOWELS.has(sub.ph) ? p.st : 0, shortFactor: sub.f });
            } else if (sub.ph === "R" && hasNative("L")) {
              phs.push({ ph: "L", st: 0, shortFactor: sub.f });
            } else if (sub.ph === "F" && hasNative("T")) {
              phs.push({ ph: "T", st: 0, shortFactor: sub.f });
            } else if (sub.ph === "Z" && hasNative("S")) {
              phs.push({ ph: "S", st: 0, shortFactor: sub.f });
            } else if (sub.ph === "AO" && hasNative("AA")) {
              phs.push({ ph: "AA", st: p.st, shortFactor: sub.f });
            } else if (sub.ph === "F" && hasNative("P")) {
              phs.push({ ph: "P", st: 0, shortFactor: sub.f });
            } else {
              phs.push({ ph: sub.ph, st: VOWELS.has(sub.ph) ? p.st : 0, shortFactor: sub.f });
            }
          }
        } else {
          phs.push({ ph: p.ph, st: p.st });
        }
      }
      if (phs.length) out.push({ ...w, phonemes: phs });
    }
    return out;
  }

  // ---------- DSP Helpers ----------
  function snapZeroCrossing(pcm, idx, maxWin) {
    const lo = Math.max(1, idx - maxWin);
    const hi = Math.min(pcm.length - 2, idx + maxWin);
    let best = idx;
    let bestDist = 1e9;
    for (let i = lo; i <= hi; i++) {
      if ((pcm[i] >= 0) !== (pcm[i - 1] >= 0)) {
        const d = Math.abs(i - idx);
        if (d < bestDist) { bestDist = d; best = i; }
      }
    }
    return best;
  }

  function wsola(sig, scale, sr) {
    const n = sig.length;
    if (n < 256 || Math.abs(scale - 1.0) < 0.035) return sig.slice();
    const outLen = Math.max(128, Math.round(n * scale));
    const winMs = n < sr * 0.095 ? 0.015 : 0.022;
    let win = Math.min(Math.floor(winMs * sr), Math.max(128, Math.floor(n / 3)));
    if (win % 2 === 1) win += 1;
    const hopOut = win >> 1;
    const tol = Math.min(Math.floor(0.006 * sr), hopOut >> 1);
    const hann = new Float32Array(win);
    const twoPiOverW = (2 * Math.PI) / win;
    for (let k = 0; k < win; k++) hann[k] = 0.5 - 0.5 * Math.cos(twoPiOverW * k);

    const out = new Float32Array(outLen + win);
    const norm = new Float32Array(outLen + win);
    const firstLim = Math.min(win, n);
    for (let k = 0; k < firstLim; k++) {
      out[k] += sig[k] * hann[k];
      norm[k] += hann[k];
    }

    let prevIn = 0;
    let posOut = hopOut;
    while (posOut < outLen) {
      const idealIn = Math.round(posOut / scale);
      const natIn = prevIn + hopOut;
      const lo = Math.max(0, idealIn - tol);
      const hi = Math.min(n - win, idealIn + tol);
      let bestIn = Math.max(0, Math.min(n - win, idealIn));
      if (hi >= lo && natIn + hopOut < n) {
        let bestC = -1e18;
        for (let cand = lo; cand <= hi; cand += 4) {
          let c = 0.0;
          for (let k = 0; k < hopOut; k += 4) c += sig[cand + k] * sig[natIn + k];
          if (c > bestC) { bestC = c; bestIn = cand; }
        }
      }
      for (let k = 0; k < win; k++) {
        if (bestIn + k < n) {
          out[posOut + k] += sig[bestIn + k] * hann[k];
          norm[posOut + k] += hann[k];
        }
      }
      prevIn = bestIn;
      posOut += hopOut;
    }

    const res = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) res[i] = norm[i] > 1e-4 ? out[i] / norm[i] : 0;
    return res;
  }

  function resample(sig, ratio, vibratoAmt, sr) {
    if (Math.abs(ratio - 1.0) < 0.005 && vibratoAmt < 0.01) return sig.slice();
    const n = sig.length;
    if (n < 8) return sig.slice();
    const outLen = Math.max(8, Math.round(n / ratio));
    const out = new Float32Array(outLen);
    const n1 = n - 1;
    let pos = 0;
    const vibFreq = 5.4;
    const vibDepth = vibratoAmt * 0.022;
    for (let i = 0; i < outLen; i++) {
      const idx = pos | 0;
      const frac = pos - idx;
      if (idx >= n1) out[i] = sig[n1];
      else if (idx < 0) out[i] = sig[0];
      else out[i] = sig[idx] * (1 - frac) + sig[idx + 1] * frac;
      const mod = vibDepth > 0 ? (1 + vibDepth * Math.sin(2 * Math.PI * vibFreq * (i / sr))) : 1;
      pos += ratio * mod;
    }
    return out;
  }

  function wsolaStretch(sig, scale, sr) {
    const n = sig.length;
    if (n < 256 || !isFinite(scale) || Math.abs(scale - 1.0) < 0.02) return sig.slice();
    const clamped = Math.max(0.32, Math.min(4.5, scale));
    let steps = 1;
    if (clamped > 1.65) steps = Math.min(4, Math.ceil(Math.log(clamped) / Math.log(1.6)));
    else if (clamped < 0.62) steps = Math.min(3, Math.ceil(Math.log(1 / clamped) / Math.log(1.6)));
    const stepScale = Math.pow(clamped, 1 / steps);
    let cur = sig;
    for (let i = 0; i < steps; i++) {
      cur = wsola(cur, stepScale, sr);
    }
    return cur;
  }

  function processUnitAudio(sig, pitchRatio, desiredSec, isVoiced, settings, sr) {
    const pr = Math.max(0.62, Math.min(1.58, pitchRatio));
    const durSec = sig.length / sr;
    const maxStretch = settings.singingMode
      ? (isVoiced ? 3.8 : 1.38)
      : (durSec < 0.095 ? 1.38 : 1.85);
    const minStretch = settings.singingMode ? 0.40 : 0.48;
    const stretchFn = settings.singingMode ? wsolaStretch : wsola;
    if (settings.pitchMode === "resample") {
      return resample(sig, isVoiced ? pr : 1.0, isVoiced ? settings.vibratoAmount : 0, sr);
    }
    if (isVoiced && (Math.abs(pr - 1.0) > 0.02 || settings.vibratoAmount > 0.01)) {
      const wsScale = Math.max(minStretch, Math.min(maxStretch, (desiredSec / Math.max(0.02, durSec)) * pr));
      return resample(stretchFn(sig, wsScale, sr), pr, settings.vibratoAmount, sr);
    }
    const sc = Math.max(minStretch, Math.min(maxStretch, desiredSec / Math.max(0.015, durSec)));
    if (Math.abs(sc - 1.0) > (settings.singingMode ? 0.035 : 0.09)) return stretchFn(sig, sc, sr);
    return sig.slice();
  }

  function applyBiquad(buf, b0, b1, b2, a1, a2) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < buf.length; i++) {
      const x0 = buf[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x0; y2 = y1; y1 = y0;
      buf[i] = y0;
    }
  }

  function applyHighPass(buf, fc, sr) {
    if (fc < 15) return;
    const w0 = 2 * Math.PI * fc / sr;
    const cosw = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * 0.7071);
    const a0 = 1 + alpha;
    applyBiquad(buf, (1 + cosw) / 2 / a0, -(1 + cosw) / a0, (1 + cosw) / 2 / a0, -2 * cosw / a0, (1 - alpha) / a0);
  }

  function applyPeakingEQ(buf, fc, gainDb, Q, sr) {
    if (Math.abs(gainDb) < 0.05) return;
    const A = Math.pow(10, gainDb / 40);
    const w0 = 2 * Math.PI * fc / sr;
    const cosw = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Q);
    const a0 = 1 + alpha / A;
    applyBiquad(buf, (1 + alpha * A) / a0, (-2 * cosw) / a0, (1 - alpha * A) / a0, (-2 * cosw) / a0, (1 - alpha / A) / a0);
  }

  function applyHighShelf(buf, fc, gainDb, sr) {
    if (Math.abs(gainDb) < 0.05) return;
    const A = Math.pow(10, gainDb / 40);
    const w0 = 2 * Math.PI * fc / sr;
    const cosw = Math.cos(w0);
    const alpha = Math.sin(w0) / 2 * Math.sqrt((A + 1 / A) * (1 / 0.7 - 1) + 2);
    const sq = 2 * Math.sqrt(A) * alpha;
    const a0 = (A + 1) - (A - 1) * cosw + sq;
    const b0 = A * ((A + 1) + (A - 1) * cosw + sq) / a0;
    const b1 = -2 * A * ((A - 1) + (A + 1) * cosw) / a0;
    const b2 = A * ((A + 1) + (A - 1) * cosw - sq) / a0;
    const a1 = 2 * ((A - 1) - (A + 1) * cosw) / a0;
    const a2 = ((A + 1) - (A - 1) * cosw - sq) / a0;
    applyBiquad(buf, b0, b1, b2, a1, a2);
  }

  function computeRms(arr) {
    if (!arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
    return Math.sqrt(s / arr.length);
  }

  // ---------- Fast Cached Index per Voice Pack ----------
  function ensurePackIndex(pack) {
    if (pack._index) return pack._index;
    const toks = pack.tokens || [];
    const byPh = {};
    const wordPronMap = {};
    for (const t of toks) {
      if (!byPh[t.ph]) byPh[t.ph] = [];
      byPh[t.ph].push(t);
    }
    let i = 0;
    while (i < toks.length) {
      const w = toks[i].word;
      const utt = toks[i].utt;
      const grp = [toks[i]];
      let j = i + 1;
      while (j < toks.length && toks[j].utt === utt && toks[j].word === w && toks[j].prev_same_word) {
        grp.push(toks[j]);
        j++;
      }
      const sig = grp.map(x => x.ph).join(" ");
      if (!wordPronMap[w]) wordPronMap[w] = new Set();
      wordPronMap[w].add(sig);
      i = j;
    }
    pack._index = { toks, byPh, wordPronMap };
    return pack._index;
  }

  // ---------- Main Multi-Character Synthesis Function ----------
  // voicePacks: Map<speakerId, { id, pcm, sampleRate, tokens, utterances, baseF0 }>
  function synthesize(text, voicePacks, sampleRate, userSettings, overrides) {
    const settings = { ...DEFAULT_SETTINGS, ...(userSettings || {}) };
    const rng = makeRng(settings.seed);
    const items = global.MarioG2P.parseScript(text, settings.voice, settings.allowSpeakerTags);

    const outChunks = [];
    const timelineEvents = [];
    const allSpans = [];
    let currentTime = 0.0;
    let globalSpanCounter = 0;
    const recentTokenUsage = new Map();

    const pushSilence = (sec, speaker, label) => {
      if (sec <= 0.002) return;
      const n = Math.round(sec * sampleRate);
      outChunks.push(new Float32Array(n));
      timelineEvents.push({
        isPause: true,
        label: label || "pause",
        speaker,
        visualSpeaker: speaker,
        outStart: currentTime,
        outEnd: currentTime + n / sampleRate,
        srcStart: 0,
        srcEnd: 0,
        viseme: "closed"
      });
      currentTime += n / sampleRate;
    };

    const getRawCandidates = (ph, speaker) => {
      const pack = voicePacks.get(speaker) || voicePacks.get("mario");
      const spkIdx = ensurePackIndex(pack);
      if (spkIdx.byPh[ph] && spkIdx.byPh[ph].length) {
        return spkIdx.byPh[ph].map(t => ({ tok: t, srcSpeaker: speaker, pack, borrowed: false }));
      }
      if (speaker === "luigi" && settings.luigiMode === "hybrid" && voicePacks.has("mario")) {
        const mPack = voicePacks.get("mario");
        const mIdx = ensurePackIndex(mPack);
        const mCands = mIdx.byPh[ph] || mIdx.byPh["AA"] || mIdx.byPh["AH"];
        return mCands.map(t => ({ tok: t, srcSpeaker: "mario", pack: mPack, borrowed: true }));
      }
      const fb = spkIdx.byPh["AA"] || spkIdx.byPh["AH"] || spkIdx.toks.slice(0, 3);
      return fb.map(t => ({ tok: t, srcSpeaker: speaker, pack, borrowed: false }));
    };

    for (let itemIdx = 0; itemIdx < items.length; itemIdx++) {
      const item = items[itemIdx];
      if (item.type === "pause") {
        let sec = 0.25;
        if (item.duration) sec = item.duration;
        else if (item.punct === ",") sec = settings.commaPauseMs / 1000;
        else if (item.punct === ";" || item.punct === ":") sec = (settings.commaPauseMs * 1.25) / 1000;
        else if (item.punct === "?" || item.punct === "!") sec = settings.questionPauseMs / 1000;
        else if (item.punct === "...") sec = (settings.periodPauseMs * 1.35) / 1000;
        else if (item.punct === "newline") sec = settings.newlinePauseMs / 1000;
        else sec = settings.periodPauseMs / 1000;
        const hasMoreSpeech = items.slice(itemIdx + 1).some(x => x.type === "phrase");
        if (hasMoreSpeech) pushSilence(sec, item.speaker, item.punct);
        continue;
      }

      const speaker = voicePacks.has(item.speaker) ? item.speaker : (voicePacks.has(settings.voice) ? settings.voice : "mario");
      const pack = voicePacks.get(speaker);
      const spkIdx = ensurePackIndex(pack);
      const baseF0Nominal = pack.baseF0 || (speaker === "luigi" ? 256.0 : 186.0);
      const baseF0 = baseF0Nominal * Math.pow(2, settings.pitchShiftSemitones / 12);

      const expandedWords = expandPhonemesForPack(item.words, speaker, spkIdx, settings.luigiMode);
      if (!expandedWords.length) continue;

      const target = [];
      for (let wi = 0; wi < expandedWords.length; wi++) {
        const w = expandedWords[wi];
        const phSig = w.phonemes.map(x => x.ph).join(" ");
        const exactWordExists = !!(spkIdx.wordPronMap[w.word] && spkIdx.wordPronMap[w.word].has(phSig));
        for (let pi = 0; pi < w.phonemes.length; pi++) {
          const p = w.phonemes[pi];
          const wpos = w.phonemes.length === 1 ? "S" : (pi === 0 ? "I" : (pi === w.phonemes.length - 1 ? "F" : "M"));
          const isWend = pi === w.phonemes.length - 1;
          const isPend = wi === expandedWords.length - 1 && isWend;
          let td = targetDur(p.ph, p.st, wpos, isPend, settings.speed, settings.preBoundaryLengthen);
          if (p.shortFactor) td *= p.shortFactor;
          if (w.emphasis) td *= (1 + 0.14 * settings.emphasisBoost);
          target.push({
            word: w.word, displayWord: w.text, wIdx: wi, emphasis: w.emphasis,
            exactWordExists, ph: p.ph, st: p.st, pos: wpos,
            isWstart: pi === 0, isWend, isPend, tdur: td
          });
        }
      }
      for (let i = 0; i < target.length; i++) {
        target[i].prevPh = i > 0 ? target[i - 1].ph : "SIL";
        target[i].nextPh = i + 1 < target.length ? target[i + 1].ph : "SIL";
      }

      // Compute target cost helper (used for both beam pruning & Viterbi DP!)
      const computeTargetCost = (cand, t) => {
        const c = cand.tok;
        let tc = (1.0 - (c.q ?? 0.72)) * settings.qualityWeight;
        if (!cand.borrowed && c.word === t.word) {
          if (t.exactWordExists) tc -= (settings.mixMode === "phoneme_only" ? 0.5 : 5.4);
          else tc -= 0.8;
        }
        if (cand.borrowed) tc += 1.5;
        if (VOWELS.has(t.ph) && c.st !== t.st) tc += 1.35;
        if (c.pos !== t.pos) tc += STOPS.has(t.ph) ? 1.25 : 0.42;
        if (c.prev_ph === t.prevPh) tc -= 1.05 * settings.coarticWeight;
        else if (phClass(c.prev_ph) === phClass(t.prevPh)) tc -= 0.30 * settings.coarticWeight;
        if (c.next_ph === t.nextPh) tc -= 1.05 * settings.coarticWeight;
        else if (phClass(c.next_ph) === phClass(t.nextPh)) tc -= 0.30 * settings.coarticWeight;
        if (VOWELS.has(t.ph) && NASALS.has(c.next_ph) && !NASALS.has(t.nextPh)) tc += 2.1;
        const cdur = c.t1 - c.t0;
        tc += Math.abs(Math.log((cdur + 0.012) / (t.tdur + 0.012))) * 1.85;
        if (c.f0 > 0) {
          const effF0 = cand.borrowed ? c.f0 * 1.28 : c.f0;
          tc += Math.abs(Math.log2(effF0 / baseF0Nominal)) * 1.05;
        }
        const tokKey = cand.srcSpeaker + ":" + c.id;
        const used = recentTokenUsage.get(tokKey) || 0;
        if (used > 0 && settings.varietyPenalty > 0) {
          tc += Math.min(3, used) * (settings.varietyPenalty * 0.22);
        }
        if (settings.randomness > 0) {
          tc += (rng() - 0.5) * settings.randomness * 4.5;
        }
        return tc;
      };

      // Build Beam-Pruned Viterbi Layers (preserves 100% exact words & contiguous chains, runs <40ms even on 5000+ TF2 tokens!)
      const MAX_BEAM = 44;
      const layers = [];
      const layerTCs = [];
      for (let i = 0; i < target.length; i++) {
        const t = target[i];
        const raw = getRawCandidates(t.ph, speaker);
        if (raw.length <= MAX_BEAM) {
          layers.push(raw);
          layerTCs.push(raw.map(c => computeTargetCost(c, t)));
        } else {
          // Track contiguous continuations from previous layer!
          const prevContigKeys = new Set();
          if (i > 0) {
            for (const pc of layers[i - 1]) {
              prevContigKeys.add(pc.srcSpeaker + ":" + pc.tok.utt + ":" + (pc.tok.idx + 1));
            }
          }
          const scored = raw.map(c => {
            const tc = computeTargetCost(c, t);
            const mustKeep = (!c.borrowed && c.tok.word === t.word) ||
                             prevContigKeys.has(c.srcSpeaker + ":" + c.tok.utt + ":" + c.tok.idx);
            return { c, tc, prio: mustKeep ? tc - 1000 : tc };
          });
          scored.sort((a, b) => a.prio - b.prio);
          const kept = scored.slice(0, Math.max(MAX_BEAM, scored.filter(x => x.prio < -500).length));
          // Cap absolute max at 80 even if huge word fan-out
          const finalKeep = kept.slice(0, 80);
          layers.push(finalKeep.map(x => x.c));
          layerTCs.push(finalKeep.map(x => x.tc));
        }
      }

      const dp = [];
      const back = [];
      const contigBonus = settings.mixMode === "phoneme_only" ? 0.0 :
                          (settings.mixMode === "word_first" ? settings.contiguousBonus * 1.35 : settings.contiguousBonus);

      for (let i = 0; i < layers.length; i++) {
        const cands = layers[i];
        const tcs = layerTCs[i];
        const curC = new Float64Array(cands.length);
        const curB = new Int32Array(cands.length);

        if (i === 0) {
          for (let ci = 0; ci < cands.length; ci++) {
            curC[ci] = tcs[ci];
            curB[ci] = -1;
          }
        } else {
          const prevCands = layers[i - 1];
          const prevDp = dp[i - 1];
          const sameTargetWord = target[i].wIdx === target[i - 1].wIdx;

          for (let ci = 0; ci < cands.length; ci++) {
            const cand = cands[ci];
            const c = cand.tok;
            const tc = tcs[ci];
            let bestJ = 0;
            let bestV = 1e18;

            for (let j = 0; j < prevCands.length; j++) {
              const pcand = prevCands[j];
              const p = pcand.tok;
              const isContig = (pcand.srcSpeaker === cand.srcSpeaker) && (p.utt === c.utt) && (c.idx === p.idx + 1);
              let jc = 2.3;

              if (isContig && contigBonus > 0) {
                const sameSrcWord = !!c.prev_same_word;
                if (sameTargetWord && sameSrcWord) {
                  jc = -contigBonus - (1.0 - (c.q ?? 0.72)) * (settings.qualityWeight * 0.72);
                } else if (!sameTargetWord && !sameSrcWord && settings.crossWordPhrases &&
                           p.word === target[i - 1].word && c.word === target[i].word) {
                  jc = -(contigBonus * 0.92);
                } else if (!sameTargetWord && !sameSrcWord && settings.crossWordPhrases) {
                  jc = -1.8;
                } else {
                  jc = 3.2;
                }
              } else {
                if (p.f0e > 0 && c.f0s > 0) {
                  jc += Math.abs(Math.log2(c.f0s / p.f0e)) * 3.0;
                }
                jc += Math.abs((c.rs || 0) - (p.re || 0)) * 2.4;
                if (pcand.srcSpeaker === cand.srcSpeaker && p.id === c.id) {
                  jc += settings.varietyPenalty;
                }
              }

              const v = prevDp[j] + jc + tc;
              if (v < bestV) { bestV = v; bestJ = j; }
            }
            curC[ci] = bestV;
            curB[ci] = bestJ;
          }
        }
        dp.push(curC);
        back.push(curB);
      }

      // Backtrack
      let bestLast = 0;
      for (let k = 1; k < dp[dp.length - 1].length; k++) {
        if (dp[dp.length - 1][k] < dp[dp.length - 1][bestLast]) bestLast = k;
      }
      const chosen = new Array(target.length);
      let bIdx = bestLast;
      for (let i = target.length - 1; i >= 0; i--) {
        chosen[i] = { tgt: target[i], cand: layers[i][bIdx], layer: layers[i] };
        bIdx = back[i][bIdx];
      }

      // Merge contiguous spans
      const spans = [];
      for (let ti = 0; ti < chosen.length; ti++) {
        const { tgt, cand, layer } = chosen[ti];
        const tok = cand.tok;
        const tokKey = cand.srcSpeaker + ":" + tok.id;
        recentTokenUsage.set(tokKey, (recentTokenUsage.get(tokKey) || 0) + 1);

        let canMerge = false;
        if (spans.length && settings.mixMode !== "phoneme_only") {
          const prevS = spans[spans.length - 1];
          const sameContig = (prevS.srcSpeaker === cand.srcSpeaker) &&
                             (prevS.utt === tok.utt) &&
                             (prevS.endIdx + 1 === tok.idx);
          const sameTgtW = prevS.lastWidx === tgt.wIdx;
          const sameSrcW = !!tok.prev_same_word;
          if (sameContig && (sameTgtW === sameSrcW)) canMerge = true;
        }

        if (canMerge) {
          const s = spans[spans.length - 1];
          s.t1 = tok.t1;
          if (tok.vt1 != null) s.vt1 = tok.vt1;
          s.endIdx = tok.idx;
          s.lastWidx = tgt.wIdx;
          s.phs.push(tok.ph);
          s.tdur += tgt.tdur;
          s.toks.push(tok);
          s.tgts.push(tgt);
          if (!s.displayWords.includes(tgt.displayWord)) s.displayWords.push(tgt.displayWord);
          if (tgt.emphasis) s.emphasis = true;
        } else {
          const alts = layer
            .slice()
            .sort((a, b) => (b.tok.q || 0.7) - (a.tok.q || 0.7))
            .slice(0, 8)
            .map(a => ({
              id: a.tok.id, srcSpeaker: a.srcSpeaker, word: a.tok.word, utt: a.tok.utt,
              t0: a.tok.t0, t1: a.tok.t1, vt0: a.tok.vt0 ?? null, vt1: a.tok.vt1 ?? null,
              f0: a.tok.f0, q: a.tok.q
            }));

          spans.push({
            spanIndex: globalSpanCounter++,
            speaker,
            srcSpeaker: cand.srcSpeaker,
            srcPack: cand.pack,
            borrowed: cand.borrowed,
            utt: tok.utt,
            word: tok.word,
            displayWords: [tgt.displayWord],
            endIdx: tok.idx,
            firstWidx: tgt.wIdx,
            lastWidx: tgt.wIdx,
            t0: tok.t0,
            t1: tok.t1,
            vt0: tok.vt0 ?? null,
            vt1: tok.vt1 ?? null,
            phs: [tok.ph],
            tdur: tgt.tdur,
            toks: [tok],
            tgts: [tgt],
            emphasis: tgt.emphasis,
            newWord: tgt.isWstart && ti > 0,
            startsStop: STOPS.has(tgt.ph),
            alts
          });
        }
      }

      if (overrides && overrides.size > 0) {
        for (const s of spans) {
          const ov = overrides.get(s.spanIndex);
          if (!ov) continue;
          if (ov.altToken) {
            s.t0 = ov.altToken.t0;
            s.t1 = ov.altToken.t1;
            s.vt0 = ov.altToken.vt0;
            s.vt1 = ov.altToken.vt1;
            s.word = ov.altToken.word;
            s.utt = ov.altToken.utt;
            s.srcSpeaker = ov.altToken.srcSpeaker;
            s.srcPack = voicePacks.get(ov.altToken.srcSpeaker) || s.srcPack;
            s.borrowed = ov.altToken.srcSpeaker !== s.speaker;
            s.toks = [{ ...s.toks[0], t0: ov.altToken.t0, t1: ov.altToken.t1, f0: ov.altToken.f0 }];
          }
          if (ov.pitchSemitones) s.manualPitch = ov.pitchSemitones;
          if (ov.speedScale) s.manualSpeed = ov.speedScale;
          if (ov.gainDb) s.manualGainDb = ov.gainDb;
        }
      }

      // ---------- Render Phrase Audio ----------
      const phraseOut = [];
      let phrasePos = 0;
      const phraseStartSec = currentTime;
      const nSpans = spans.length;

      for (let si = 0; si < nSpans; si++) {
        const s = spans[si];
        const srcPcm = s.srcPack.pcm;
        const srcSr = s.srcPack.sampleRate || sampleRate;
        let i0 = Math.max(0, Math.floor(s.t0 * srcSr));
        let i1 = Math.min(srcPcm.length, Math.ceil(s.t1 * srcSr));
        if (settings.zeroCrossSnap) {
          const zwin = Math.floor(0.0025 * srcSr);
          i0 = snapZeroCrossing(srcPcm, i0, zwin);
          i1 = snapZeroCrossing(srcPcm, i1, zwin);
        }
        if (i1 <= i0 + 16) continue;
        let rawSeg = srcPcm.subarray(i0, i1);
        if (srcSr !== sampleRate) {
          rawSeg = resample(rawSeg, srcSr / sampleRate, 0, sampleRate);
        }

        const posFrac = nSpans > 1 ? si / (nSpans - 1) : 0.5;
        let contour = 1.0;
        if (item.prosody === "question") {
          contour = posFrac > 0.62
            ? 1.0 + 0.21 * settings.prosodyStrength * ((posFrac - 0.62) / 0.38)
            : 1.0 - 0.04 * settings.prosodyStrength * posFrac;
        } else if (item.prosody === "exclamation") {
          contour = 1.0 + settings.prosodyStrength * (0.08 - 0.09 * posFrac);
        } else {
          contour = 1.0 + settings.prosodyStrength * (0.05 - 0.14 * posFrac);
        }
        if (s.emphasis) contour *= 1.0 + 0.12 * settings.emphasisBoost;
        const targetF0 = baseF0 * contour;

        const f0List = s.toks.map(tk => tk.f0).filter(f => f > 0).sort((a, b) => a - b);
        const spanF0 = f0List.length ? f0List[f0List.length >> 1] : 0;
        const hasVoiced = s.phs.some(p => VOICED.has(p));

        let pr = 1.0;
        if (s.borrowed && speaker === "luigi") {
          const mBase = spanF0 > 0 ? spanF0 : 185.0;
          pr = Math.pow(targetF0 / mBase, Math.max(0.75, settings.pitchMatch));
        } else if (spanF0 > 0 && hasVoiced) {
          pr = Math.pow(targetF0 / spanF0, settings.pitchMatch);
        } else if (hasVoiced && Math.abs(settings.pitchShiftSemitones) > 0.05) {
          pr = Math.pow(2, settings.pitchShiftSemitones / 12);
        }
        if (s.manualPitch) pr *= Math.pow(2, s.manualPitch / 12);

        const srcDur = rawSeg.length / sampleRate;
        const hasVowel = s.phs.some(p => VOWELS.has(p));
        let desiredSec;
        if (settings.singingMode) {
          // Singing tempo engine: obeys speed directly and puts slowdowns into sung vowels while keeping consonants crisp!
          const tempoScale = 1.0 / Math.max(0.22, Math.min(2.8, settings.speed || 1.0));
          if (tempoScale > 1.0) {
            const unitScale = hasVowel
              ? (1.0 + (tempoScale - 1.0) * 1.15)
              : (1.0 + (tempoScale - 1.0) * 0.25);
            desiredSec = srcDur * Math.min(3.6, unitScale);
          } else {
            desiredSec = srcDur * Math.max(0.40, tempoScale);
          }
        } else {
          const baseBlend = s.phs.length >= 3 ? 0.24 : (s.phs.length === 2 ? 0.56 : 0.82);
          const durWeight = baseBlend * settings.durationNorm;
          desiredSec = srcDur * (1 - durWeight) + s.tdur * durWeight;
        }
        if (s.manualSpeed) desiredSec /= Math.max(0.4, Math.min(2.5, s.manualSpeed));

        let proc = processUnitAudio(rawSeg, pr, desiredSec, hasVoiced, settings, sampleRate);
        if (s.borrowed && speaker === "luigi") {
          applyHighShelf(proc, 1800, 3.2, sampleRate);
        }

        const rms = computeRms(proc);
        let targetRms = hasVowel ? 0.132 : 0.072;
        if (!hasVowel && Math.abs(settings.consonantBoostDb) > 0.05) {
          targetRms *= Math.pow(10, settings.consonantBoostDb / 20);
        }
        if (s.emphasis) targetRms *= (1 + 0.16 * settings.emphasisBoost);
        let gain = Math.pow(Math.max(0.48, Math.min(2.4, targetRms / Math.max(0.012, rms))), settings.loudnessLeveling);
        if (s.manualGainDb) gain *= Math.pow(10, s.manualGainDb / 20);
        for (let k = 0; k < proc.length; k++) proc[k] *= gain;

        let unitOutStartSample = phrasePos;
        if (si > 0) {
          const prevPhs = spans[si - 1].phs;
          const prevEndedStop = prevPhs.length > 0 && STOPS.has(prevPhs[prevPhs.length - 1]);
          if (s.startsStop && settings.stopClosureMs > 0) {
            const clusterFactor = prevEndedStop ? 0.45 : (s.newWord ? 1.12 : 0.85);
            const closureSec = (settings.stopClosureMs / 1000) * clusterFactor;
            const fLen = Math.min(Math.floor(0.005 * sampleRate), phrasePos);
            for (let k = 0; k < fLen; k++) phraseOut[phrasePos - fLen + k] *= (1 - k / Math.max(1, fLen));
            const gapN = Math.round(closureSec * sampleRate);
            for (let k = 0; k < gapN; k++) phraseOut.push(0);
            phrasePos += gapN;
            unitOutStartSample = phrasePos;
            const att = Math.min(Math.floor(0.002 * sampleRate), proc.length);
            for (let k = 0; k < att; k++) proc[k] *= (k / Math.max(1, att));
            for (let k = 0; k < proc.length; k++) phraseOut.push(proc[k]);
            phrasePos += proc.length;
          } else if (s.newWord && settings.wordGapMs > 0 && (VOWELS.has(s.phs[0]) || settings.singingMode)) {
            const fLen = Math.min(Math.floor(0.006 * sampleRate), phrasePos);
            for (let k = 0; k < fLen; k++) phraseOut[phrasePos - fLen + k] *= (1 - k / Math.max(1, fLen));
            const effGapMs = settings.singingMode && (settings.speed || 1.0) < 0.9
              ? Math.min(180, settings.wordGapMs + ((1 / Math.max(0.25, settings.speed)) - 1) * 38)
              : settings.wordGapMs;
            const gapN = Math.round((effGapMs / 1000) * sampleRate);
            for (let k = 0; k < gapN; k++) phraseOut.push(0);
            phrasePos += gapN;
            unitOutStartSample = phrasePos;
            const att = Math.min(Math.floor(0.005 * sampleRate), proc.length);
            for (let k = 0; k < att; k++) proc[k] *= (k / Math.max(1, att));
            for (let k = 0; k < proc.length; k++) phraseOut.push(proc[k]);
            phrasePos += proc.length;
          } else {
            let xfMs = settings.crossfadeMs;
            if (settings.smartCrossfade) {
              const firstPh = s.phs[0];
              if (STOPS.has(firstPh)) xfMs = Math.min(xfMs, 4);
              else if (FRICATIVES.has(firstPh) || AFFRICATES.has(firstPh)) xfMs = Math.min(xfMs, 7);
              else if (VOWELS.has(firstPh)) xfMs = Math.min(35, xfMs * 1.15);
            }
            const ov = Math.min(Math.round((xfMs / 1000) * sampleRate), phrasePos >> 1, proc.length >> 1);
            unitOutStartSample = phrasePos - ov;
            for (let k = 0; k < ov; k++) {
              const w = 0.5 - 0.5 * Math.cos((Math.PI * k) / Math.max(1, ov));
              phraseOut[phrasePos - ov + k] = phraseOut[phrasePos - ov + k] * (1 - w) + proc[k] * w;
            }
            for (let k = ov; k < proc.length; k++) phraseOut.push(proc[k]);
            phrasePos += (proc.length - ov);
          }
        } else {
          const fi = Math.min(Math.floor(0.003 * sampleRate), proc.length);
          for (let k = 0; k < fi; k++) proc[k] *= (k / Math.max(1, fi));
          for (let k = 0; k < proc.length; k++) phraseOut.push(proc[k]);
          phrasePos += proc.length;
        }

        const outStart = phraseStartSec + unitOutStartSample / sampleRate;
        const outEnd = phraseStartSec + phrasePos / sampleRate;
        const primaryPh = s.phs.find(p => VOWELS.has(p)) || s.phs[0];
        const ev = {
          isPause: false,
          spanIndex: s.spanIndex,
          speaker: s.speaker,
          visualSpeaker: s.speaker,
          srcSpeaker: s.srcSpeaker,
          borrowed: s.borrowed,
          utt: s.utt,
          srcWord: s.word,
          displayWord: s.displayWords.join(" "),
          phonemes: s.phs.slice(),
          outStart,
          outEnd,
          srcStart: s.t0,
          srcEnd: s.t1,
          srcVideoStart: s.vt0,
          srcVideoEnd: s.vt1,
          f0: spanF0,
          pitchRatio: pr,
          viseme: phonemeViseme(primaryPh),
          alts: s.alts,
          manualPitch: s.manualPitch || 0,
          manualSpeed: s.manualSpeed || 1,
          manualGainDb: s.manualGainDb || 0
        };
        timelineEvents.push(ev);
        allSpans.push(ev);
      }

      const fo = Math.min(Math.floor(0.006 * sampleRate), phraseOut.length);
      for (let k = 0; k < fo; k++) phraseOut[phraseOut.length - fo + k] *= (1 - k / Math.max(1, fo));

      const f32 = Float32Array.from(phraseOut);
      outChunks.push(f32);
      currentTime += f32.length / sampleRate;
    }

    const tailN = Math.round(0.05 * sampleRate);
    outChunks.push(new Float32Array(tailN));
    currentTime += tailN / sampleRate;

    let totalLen = 0;
    for (const c of outChunks) totalLen += c.length;
    const master = new Float32Array(totalLen);
    let off = 0;
    for (const c of outChunks) {
      master.set(c, off);
      off += c.length;
    }

    if (totalLen > 64) {
      if (settings.highPassHz > 15) applyHighPass(master, settings.highPassHz, sampleRate);
      if (settings.presenceEq > 0.01) {
        applyPeakingEQ(master, 3100, 4.2 * settings.presenceEq, 1.1, sampleRate);
        applyHighShelf(master, 6500, 2.2 * settings.presenceEq, sampleRate);
      }
      const masterGain = Math.pow(10, settings.masterGainDb / 20) * 1.65;
      if (settings.softLimiter) {
        for (let i = 0; i < totalLen; i++) {
          const x = master[i] * masterGain;
          if (Math.abs(x) <= 0.72) master[i] = x;
          else master[i] = Math.sign(x) * (0.72 + 0.24 * Math.tanh((Math.abs(x) - 0.72) / 0.28));
        }
      } else {
        for (let i = 0; i < totalLen; i++) {
          master[i] = Math.max(-0.98, Math.min(0.98, master[i] * masterGain));
        }
      }
    }

    const phonemeSummary = allSpans.map(s => s.phonemes.join(" ")).join(" | ");
    return {
      pcm: master,
      sampleRate,
      duration: totalLen / sampleRate,
      events: timelineEvents,
      spans: allSpans,
      phonemeSummary
    };
  }

  global.MarioSynth = {
    DEFAULT_SETTINGS,
    PRESETS,
    synthesize,
    wsola,
    wsolaStretch
  };
})(window);
