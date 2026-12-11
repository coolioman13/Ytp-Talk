// Mario Talk — Client-Side Audio Separation, Pitch Tracking, Lyrics & Tone-Match Judge Engine
// 100% pure browser JavaScript (works natively on GitHub Pages AND localhost with zero backend!)

(function (global) {
  "use strict";

  // ---------- Fast Radix-2 FFT (In-Place) ----------
  function fft(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sign = inverse ? 1 : -1;
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (2 * Math.PI / len) * sign;
      const wlenR = Math.cos(ang);
      const wlenI = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let wR = 1, wI = 0;
        for (let j = 0; j < half; j++) {
          const uR = re[i + j], uI = im[i + j];
          const vR = re[i + j + half] * wR - im[i + j + half] * wI;
          const vI = re[i + j + half] * wI + im[i + j + half] * wR;
          re[i + j] = uR + vR;
          im[i + j] = uI + vI;
          re[i + j + half] = uR - vR;
          im[i + j + half] = uI - vI;
          const nextWR = wR * wlenR - wI * wlenI;
          wI = wR * wlenI + wI * wlenR;
          wR = nextWR;
        }
      }
    }
    if (inverse) {
      for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] /= n;
      }
    }
  }

  function makeHann(n) {
    const w = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
    }
    return w;
  }

  function medianOf(arr, len) {
    const tmp = arr.slice(0, len).sort((a, b) => a - b);
    return tmp[len >> 1];
  }

  // ---------- STFT Stereo Center + Harmonic-Percussive Vocal/Instrumental Separator ----------
  // Presets: "balanced" | "strong_cut" | "lead_focus" | "karaoke_phase"
  async function separateVocalsInstrumental(audioBuffer, options = {}, onProgress = null) {
    const sr = audioBuffer.sampleRate;
    const len = audioBuffer.length;
    const isStereo = audioBuffer.numberOfChannels >= 2;
    const L = audioBuffer.getChannelData(0);
    const R = isStereo ? audioBuffer.getChannelData(1) : L;
    const preset = options.preset || "balanced";
    const strength = typeof options.strength === "number" ? options.strength : 1.0;

    // Fast path: classic Karaoke phase-invert with sub-bass preservation (<160Hz)
    if (preset === "karaoke_phase" && isStereo) {
      return await separateKaraokeFast(L, R, sr, onProgress);
    }

    const N = 2048;
    const hop = 512;
    const bins = (N >> 1) + 1;
    const win = makeHann(N);
    const nFrames = Math.max(1, Math.ceil((len - N) / hop) + 1);

    // Precompute frequency vocal band weights
    // Sub-bass (<130Hz) = kick/bass -> always Instrumental
    // Core vocal formants (160Hz - 5800Hz) -> strong Vocal eligibility
    // Air/cymbals (>7500Hz) -> lean Instrumental
    const freqPrior = new Float32Array(bins);
    for (let k = 0; k < bins; k++) {
      const f = (k * sr) / N;
      let p = 1.0;
      if (f < 110) p = 0.0;
      else if (f < 185) p = (f - 110) / 75;
      else if (f > 6200 && f < 9500) p = 1.0 - 0.72 * ((f - 6200) / 3300);
      else if (f >= 9500) p = 0.22;
      freqPrior[k] = p;
    }

    const vocOut = new Float32Array(len);
    const instL = new Float32Array(len);
    const instR = new Float32Array(len);
    const normAcc = new Float32Array(len);

    // Sliding time-window ring buffer for lightweight HPSS (7 frames ~80ms)
    const H_WIN = 7;
    const magHist = [];
    for (let i = 0; i < H_WIN; i++) magHist.push(new Float32Array(bins));
    const colBuf = new Float32Array(H_WIN);

    const reL = new Float32Array(N), imL = new Float32Array(N);
    const reR = new Float32Array(N), imR = new Float32Array(N);
    const reV = new Float32Array(N), imV = new Float32Array(N);
    const reIL = new Float32Array(N), imIL = new Float32Array(N);
    const reIR = new Float32Array(N), imIR = new Float32Array(N);

    const cutPow = preset === "strong_cut" ? 1.55 : (preset === "lead_focus" ? 2.4 : 1.9);
    const instCutBoost = preset === "strong_cut" ? 1.32 : (preset === "lead_focus" ? 0.92 : 1.08);
    const batchFrames = 96;

    for (let fIdx = 0; fIdx < nFrames; fIdx++) {
      const pos = fIdx * hop;
      reL.fill(0); imL.fill(0);
      reR.fill(0); imR.fill(0);
      const copyLen = Math.min(N, len - pos);
      for (let i = 0; i < copyLen; i++) {
        const w = win[i];
        reL[i] = L[pos + i] * w;
        reR[i] = R[pos + i] * w;
      }
      fft(reL, imL, false);
      if (isStereo) fft(reR, imR, false);
      else { reR.set(reL); imR.set(imL); }

      const histSlot = magHist[fIdx % H_WIN];
      for (let k = 0; k < bins; k++) {
        const mR = 0.5 * (reL[k] + reR[k]);
        const mI = 0.5 * (imL[k] + imR[k]);
        histSlot[k] = Math.hypot(mR, mI);
      }

      const validHist = Math.min(fIdx + 1, H_WIN);

      for (let k = 0; k < bins; k++) {
        const lR = reL[k], lI = imL[k];
        const rR = reR[k], rI = imR[k];
        const midR = 0.5 * (lR + rR), midI = 0.5 * (lI + rI);
        const sideR = 0.5 * (lR - rR), sideI = 0.5 * (lI - rI);

        const pL = lR * lR + lI * lI;
        const pR = rR * rR + rI * rI;
        const pMid = midR * midR + midI * midI;
        const pSide = sideR * sideR + sideI * sideI;
        const denom = pL + pR + 1e-12;

        // Stereo center coherence: +1 when identical in L&R, <=0 when panned or out-of-phase
        const crossRe = lR * rR + lI * rI;
        const coh = Math.max(0, (2 * crossRe) / denom);
        // Magnitude balance between L and R (panning penalty)
        const magL = Math.sqrt(pL), magR = Math.sqrt(pR);
        const sym = (2 * magL * magR) / denom;
        const centerScore = isStereo ? Math.pow(coh * sym, cutPow) : 0.72;

        // Lightweight Harmonic vs Percussive mask (vocals are sustained harmonic ridges, drums are vertical spikes)
        let hpssScore = 0.7;
        if (validHist >= 5 && k >= 3 && k < bins - 3) {
          for (let h = 0; h < validHist; h++) colBuf[h] = magHist[h][k];
          const medT = medianOf(colBuf, validHist);
          // Frequency median across +-3 bins for percussive verticality
          let fSum = 0;
          for (let dk = -3; dk <= 3; dk++) fSum += histSlot[k + dk];
          const avgF = fSum / 7;
          const harm = (medT * medT) / (medT * medT + avgF * avgF + 1e-12);
          hpssScore = 0.35 + 0.65 * Math.min(1, harm * 1.45);
        }

        // Combined vocal probability mask
        let mVoc = freqPrior[k] * centerScore * hpssScore * strength;
        if (isStereo) {
          // Soft Wiener center-vs-side dominance
          const wiener = pMid / (pMid + pSide * (preset === "lead_focus" ? 2.8 : 1.8) + 1e-12);
          mVoc *= wiener;
        }
        mVoc = Math.max(0, Math.min(1, mVoc));

        // Instrumental mask removes center vocal component cleanly while keeping stereo side & bass!
        const mCut = Math.max(0, Math.min(0.98, mVoc * instCutBoost));

        reV[k] = midR * mVoc;
        imV[k] = midI * mVoc;

        // Subtract vocal estimate from both L and R channels to form stereo instrumental
        reIL[k] = lR - midR * mCut;
        imIL[k] = lI - midI * mCut;
        reIR[k] = rR - midR * mCut;
        imIR[k] = rI - midI * mCut;

        if (k > 0 && k < bins - 1) {
          const mirror = N - k;
          reV[mirror] = reV[k]; imV[mirror] = -imV[k];
          reIL[mirror] = reIL[k]; imIL[mirror] = -imIL[k];
          reIR[mirror] = reIR[k]; imIR[mirror] = -imIR[k];
        }
      }

      fft(reV, imV, true);
      fft(reIL, imIL, true);
      fft(reIR, imIR, true);

      for (let i = 0; i < copyLen; i++) {
        const w = win[i];
        const idx = pos + i;
        vocOut[idx] += reV[i] * w;
        instL[idx] += reIL[i] * w;
        instR[idx] += reIR[i] * w;
        normAcc[idx] += w * w;
      }

      if ((fIdx & (batchFrames - 1)) === 0) {
        if (onProgress) onProgress(fIdx / nFrames);
        await new Promise(r => setTimeout(r, 0));
      }
    }

    for (let i = 0; i < len; i++) {
      const d = normAcc[i] > 1e-6 ? normAcc[i] : 1.0;
      vocOut[i] = Math.max(-0.98, Math.min(0.98, vocOut[i] / d));
      instL[i] = Math.max(-0.98, Math.min(0.98, instL[i] / d));
      instR[i] = Math.max(-0.98, Math.min(0.98, instR[i] / d));
    }

    if (onProgress) onProgress(1.0);
    return {
      sampleRate: sr,
      duration: len / sr,
      vocals: vocOut,
      instrumentalL: instL,
      instrumentalR: instR,
      instrumentalMono: mixToMono(instL, instR)
    };
  }

  async function separateKaraokeFast(L, R, sr, onProgress) {
    const len = L.length;
    const voc = new Float32Array(len);
    const iL = new Float32Array(len);
    const iR = new Float32Array(len);
    // 1-pole lowpass at 150Hz to preserve bass/kick in instrumental
    const rc = 1 / (2 * Math.PI * 150);
    const dt = 1 / sr;
    const alpha = dt / (rc + dt);
    let lpMid = 0;
    for (let i = 0; i < len; i++) {
      const mid = 0.5 * (L[i] + R[i]);
      const side = 0.5 * (L[i] - R[i]);
      lpMid += alpha * (mid - lpMid);
      const hiMid = mid - lpMid;
      voc[i] = hiMid;
      iL[i] = Math.max(-0.98, Math.min(0.98, lpMid + side));
      iR[i] = Math.max(-0.98, Math.min(0.98, lpMid - side));
    }
    if (onProgress) onProgress(1.0);
    return {
      sampleRate: sr,
      duration: len / sr,
      vocals: voc,
      instrumentalL: iL,
      instrumentalR: iR,
      instrumentalMono: mixToMono(iL, iR)
    };
  }

  function mixToMono(L, R) {
    const out = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) out[i] = 0.5 * (L[i] + R[i]);
    return out;
  }

  // ---------- Fast YIN Pitch & RMS Envelope Trackers ----------
  function computeRmsEnvelope(pcm, sr, hopSec = 0.02) {
    const hop = Math.max(64, Math.round(sr * hopSec));
    const n = Math.max(1, Math.floor(pcm.length / hop));
    const env = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s0 = i * hop;
      const s1 = Math.min(pcm.length, s0 + hop);
      let acc = 0;
      for (let j = s0; j < s1; j++) acc += pcm[j] * pcm[j];
      env[i] = Math.sqrt(acc / Math.max(1, s1 - s0));
    }
    return { env, hopSec, count: n };
  }

  function estimateFrameF0(pcm, start, winLen, sr, fMin = 75, fMax = 520) {
    const end = Math.min(pcm.length, start + winLen);
    const n = end - start;
    if (n < 256) return 0;
    let energy = 0;
    for (let i = 0; i < n; i++) energy += pcm[start + i] * pcm[start + i];
    if (Math.sqrt(energy / n) < 0.015) return 0;

    // Downsample by 2 for speed
    const dsN = n >> 1;
    const dsr = sr * 0.5;
    const minLag = Math.max(4, Math.floor(dsr / fMax));
    const maxLag = Math.min((dsN >> 1) - 1, Math.ceil(dsr / fMin));
    if (maxLag <= minLag + 2) return 0;

    const W = dsN - maxLag;
    let cum = 0;
    let bestTau = -1;
    let bestVal = 1.0;
    for (let tau = 1; tau <= maxLag; tau++) {
      let diff = 0;
      for (let i = 0; i < W; i++) {
        const d = pcm[start + (i << 1)] - pcm[start + ((i + tau) << 1)];
        diff += d * d;
      }
      cum += diff;
      const cmnd = cum > 1e-12 ? (diff * tau) / cum : 1.0;
      if (tau >= minLag) {
        if (cmnd < bestVal) {
          bestVal = cmnd;
          bestTau = tau;
        }
        if (cmnd < 0.16 && bestTau === tau) break;
      }
    }
    if (bestTau < 0 || bestVal > 0.36) return 0;
    return dsr / bestTau;
  }

  function extractPitchTrack(pcm, sr, hopSec = 0.03) {
    const hop = Math.max(128, Math.round(sr * hopSec));
    const winLen = Math.max(512, Math.round(sr * 0.045));
    const n = Math.max(1, Math.floor((pcm.length - winLen) / hop) + 1);
    const f0 = new Float32Array(n);
    const rms = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s0 = i * hop;
      const s1 = Math.min(pcm.length, s0 + winLen);
      let acc = 0;
      for (let j = s0; j < s1; j++) acc += pcm[j] * pcm[j];
      rms[i] = Math.sqrt(acc / Math.max(1, s1 - s0));
      f0[i] = rms[i] >= 0.018 ? estimateFrameF0(pcm, s0, winLen, sr) : 0;
    }
    // 3-point median smooth on voiced frames to remove octave glitches
    const smooth = new Float32Array(f0);
    for (let i = 1; i < n - 1; i++) {
      if (f0[i - 1] > 0 && f0[i] > 0 && f0[i + 1] > 0) {
        const a = f0[i - 1], b = f0[i], c = f0[i + 1];
        smooth[i] = a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
      }
    }
    return { f0: smooth, rms, hopSec, count: n };
  }

  // ---------- Voice-Band (250Hz - 3200Hz) RMS Envelope (ignores kick drums, bass & hi-hats!) ----------
  function computeVoiceBandEnvelope(pcm, sr, hopSec = 0.01) {
    if (!pcm || !pcm.length) return { env: new Float32Array(0), hopSec };
    // Lightweight 2-pole Butterworth HPF @ 250Hz + LPF @ 3200Hz
    const n = pcm.length;
    const filt = new Float32Array(n);
    const wHp = 2 * Math.PI * 250 / sr;
    const cosHp = Math.cos(wHp), alphaHp = Math.sin(wHp) / Math.SQRT2, a0Hp = 1 + alphaHp;
    const b0Hp = ((1 + cosHp) / 2) / a0Hp, b1Hp = (-(1 + cosHp)) / a0Hp, b2Hp = b0Hp;
    const a1Hp = (-2 * cosHp) / a0Hp, a2Hp = (1 - alphaHp) / a0Hp;

    const wLp = 2 * Math.PI * Math.min(3200, sr * 0.42) / sr;
    const cosLp = Math.cos(wLp), alphaLp = Math.sin(wLp) / Math.SQRT2, a0Lp = 1 + alphaLp;
    const b0Lp = ((1 - cosLp) / 2) / a0Lp, b1Lp = (1 - cosLp) / a0Lp, b2Lp = b0Lp;
    const a1Lp = (-2 * cosLp) / a0Lp, a2Lp = (1 - alphaLp) / a0Lp;

    let hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0;
    let lx1 = 0, lx2 = 0, ly1 = 0, ly2 = 0;
    for (let i = 0; i < n; i++) {
      const x = pcm[i];
      const yh = b0Hp * x + b1Hp * hx1 + b2Hp * hx2 - a1Hp * hy1 - a2Hp * hy2;
      hx2 = hx1; hx1 = x; hy2 = hy1; hy1 = yh;
      const yl = b0Lp * yh + b1Lp * lx1 + b2Lp * lx2 - a1Lp * ly1 - a2Lp * ly2;
      lx2 = lx1; lx1 = yh; ly2 = ly1; ly1 = yl;
      filt[i] = yl;
    }
    return computeRmsEnvelope(filt, sr, hopSec);
  }

  // ---------- Vocal Phrase Onset / Activity Detector ----------
  function detectVocalPhrases(vocalPcm, sr, opts = {}) {
    const hopSec = 0.025;
    const { env } = computeVoiceBandEnvelope(vocalPcm, sr, hopSec);
    const sorted = Array.from(env).sort((a, b) => a - b);
    const p20 = sorted[Math.floor(sorted.length * 0.20)] || 0;
    const p90 = sorted[Math.floor(sorted.length * 0.90)] || 0.1;
    const thresh = Math.max(0.012, p20 + (p90 - p20) * (opts.sensitivity || 0.22));
    const minPauseSec = opts.minPauseSec || 0.35;
    const minDurSec = opts.minDurSec || 0.45;
    const maxDurSec = opts.maxDurSec || 6.5;

    const rawSegs = [];
    let inVoice = false;
    let segStart = 0;
    let silentCount = 0;
    const maxSilentFrames = Math.round(minPauseSec / hopSec);

    for (let i = 0; i < env.length; i++) {
      if (env[i] >= thresh) {
        if (!inVoice) {
          inVoice = true;
          segStart = i;
        }
        silentCount = 0;
      } else if (inVoice) {
        silentCount++;
        if (silentCount >= maxSilentFrames) {
          const endFrame = i - silentCount;
          if ((endFrame - segStart) * hopSec >= minDurSec) {
            rawSegs.push({ start: segStart * hopSec, end: endFrame * hopSec });
          }
          inVoice = false;
          silentCount = 0;
        }
      }
    }
    if (inVoice) {
      const endFrame = env.length - 1;
      if ((endFrame - segStart) * hopSec >= minDurSec) {
        rawSegs.push({ start: segStart * hopSec, end: endFrame * hopSec });
      }
    }

    // Split overly long vocal blocks at lowest-energy valleys
    const phrases = [];
    for (const seg of rawSegs) {
      const dur = seg.end - seg.start;
      if (dur <= maxDurSec) {
        phrases.push({ start: +seg.start.toFixed(2), end: +seg.end.toFixed(2) });
      } else {
        const parts = Math.ceil(dur / 4.2);
        const step = dur / parts;
        let cur = seg.start;
        for (let p = 1; p < parts; p++) {
          const target = seg.start + p * step;
          // Search +-0.6s for lowest RMS dip
          const fLo = Math.max(0, Math.floor((target - 0.6) / hopSec));
          const fHi = Math.min(env.length - 1, Math.ceil((target + 0.6) / hopSec));
          let bestF = Math.round(target / hopSec);
          let bestE = Infinity;
          for (let f = fLo; f <= fHi; f++) {
            if (env[f] < bestE) { bestE = env[f]; bestF = f; }
          }
          const splitT = bestF * hopSec;
          if (splitT > cur + 0.4) {
            phrases.push({ start: +cur.toFixed(2), end: +splitT.toFixed(2) });
            cur = splitT;
          }
        }
        if (seg.end > cur + 0.35) {
          phrases.push({ start: +cur.toFixed(2), end: +seg.end.toFixed(2) });
        }
      }
    }
    return phrases;
  }

  // ---------- LRCLIB Online Synced Lyrics Search (CORS * for GitHub Pages!) ----------
  async function searchLyricsByName(query) {
    const q = (query || "").trim();
    if (!q) return [];
    const url = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
    const resp = await fetch(url, { headers: { "Accept": "application/json" } });
    if (!resp.ok) throw new Error(`Lyrics API HTTP ${resp.status}`);
    const list = await resp.json();
    if (!Array.isArray(list)) return [];
    return list.slice(0, 12).map(item => ({
      id: item.id,
      trackName: item.trackName || item.name || "Unknown Track",
      artistName: item.artistName || "Unknown Artist",
      albumName: item.albumName || "",
      duration: item.duration || 0,
      syncedLyrics: item.syncedLyrics || "",
      plainLyrics: item.plainLyrics || ""
    }));
  }

  // Parse LRC timestamps "[mm:ss.xx] line" OR align plain lyrics to vocal phrases
  function parseLrcOrPlain(rawText, vocalPhrases, totalDur) {
    const lines = (rawText || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return [];

    // Check if LRC timestamped format
    const lrcRe = /^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/;
    const lrcHits = [];
    for (const ln of lines) {
      const m = ln.match(lrcRe);
      if (m) {
        const t = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
        const txt = m[3].trim();
        if (txt && !/^\[.*\]$/.test(txt)) {
          lrcHits.push({ start: +t.toFixed(2), end: 0, text: txt });
        }
      }
    }
    if (lrcHits.length >= 2) {
      lrcHits.sort((a, b) => a.start - b.start);
      for (let i = 0; i < lrcHits.length; i++) {
        const curStart = lrcHits[i].start;
        const nextT = (i + 1 < lrcHits.length)
          ? lrcHits[i + 1].start
          : Math.min(totalDur || (curStart + 7.5), curStart + 8.0);
        const avail = Math.max(0.55, nextT - curStart - 0.05);

        // If vocal phrases were detected from the real song vocals, snap each LRC line's end
        // directly to the actual sung vocal activity inside [curStart, nextT - 0.05] while NEVER
        // stealing the next line's pickup syllable right before nextT!
        let chosenEnd = 0;
        if (vocalPhrases && vocalPhrases.length > 0) {
          let lastOverlapEnd = 0;
          for (const p of vocalPhrases) {
            if (p.end <= curStart + 0.06) continue;
            if (p.start >= nextT - 0.05) break;
            // Ignore any disconnected burst after a >=0.50s gap that sits right before nextT (pickup of next line!)
            if (lastOverlapEnd > 0 && p.start - lastOverlapEnd >= 0.45 && (nextT - p.start) < 0.65) break;
            // Ignore a phrase that starts only after a big instrumental gap (>1.1s) from previous vocal
            if (lastOverlapEnd > 0 && p.start - lastOverlapEnd > 1.1) break;
            const clippedEnd = Math.min(p.end, nextT - 0.05);
            if (clippedEnd > lastOverlapEnd) lastOverlapEnd = clippedEnd;
          }
          if (lastOverlapEnd > curStart + 0.45) {
            chosenEnd = lastOverlapEnd;
          }
        }
        if (!chosenEnd) {
          // Generous singing window: keep full LRC slot up to next line (capped only on long instrumental breaks)
          const words = Math.max(1, lrcHits[i].text.split(/\s+/).length);
          const maxSingSlot = Math.min(9.5, Math.max(4.5, words * 0.95));
          chosenEnd = curStart + Math.min(avail, maxSingSlot);
        }
        lrcHits[i].end = +Math.max(curStart + 0.45, chosenEnd).toFixed(2);
      }
      return lrcHits;
    }

    // Plain lyrics -> align cleanly onto detected vocalPhrases WITHOUT spanning across big instrumental breaks!
    const cleanLines = lines.filter(l => !/^\[.*\]$/.test(l));
    if (!cleanLines.length) return [];

    if (vocalPhrases && vocalPhrases.length > 0) {
      const totalVocalSec = vocalPhrases.reduce((s, p) => s + (p.end - p.start), 0);
      const weights = cleanLines.map(l => Math.max(2, l.split(/\s+/).length));
      const totalW = weights.reduce((a, b) => a + b, 0);

      const vocalToPhrasePos = (vt) => {
        let acc = 0;
        for (let pi = 0; pi < vocalPhrases.length; pi++) {
          const p = vocalPhrases[pi];
          const d = p.end - p.start;
          if (vt <= acc + d) return { pi, t: p.start + (vt - acc), remInPhrase: (acc + d) - vt };
          acc += d;
        }
        const last = vocalPhrases[vocalPhrases.length - 1];
        return { pi: vocalPhrases.length - 1, t: last.end, remInPhrase: 0 };
      };

      const out = [];
      let wAcc = 0;
      for (let i = 0; i < cleanLines.length; i++) {
        const vt0 = (wAcc / totalW) * totalVocalSec;
        wAcc += weights[i];
        const vt1 = (wAcc / totalW) * totalVocalSec;
        const p0 = vocalToPhrasePos(vt0);
        const p1 = vocalToPhrasePos(vt1);

        let s0 = p0.t;
        let s1 = p1.t;
        // Prevent a single lyric line from bridging across a big (>1.1s) instrumental gap!
        if (p1.pi > p0.pi) {
          const gap = vocalPhrases[p0.pi + 1].start - vocalPhrases[p0.pi].end;
          if (gap > 1.1) {
            if (p0.remInPhrase < 0.65) {
              // Start cleanly at the new phrase instead of dangling at the tail of the old phrase
              s0 = vocalPhrases[p0.pi + 1].start;
              s1 = Math.max(s0 + 0.55, p1.t);
            } else {
              // Finish cleanly at the end of the current phrase before the instrumental break
              s1 = vocalPhrases[p0.pi].end;
            }
          }
        }
        out.push({ start: +s0.toFixed(2), end: +Math.max(s0 + 0.45, s1).toFixed(2), text: cleanLines[i] });
      }
      return out;
    }

    // Fallback even spacing across song duration
    const dur = Math.max(cleanLines.length * 2.5, totalDur || cleanLines.length * 3.0);
    const startPad = Math.min(2.0, dur * 0.04);
    const usable = Math.max(1.0, dur - startPad * 2);
    const step = usable / cleanLines.length;
    return cleanLines.map((txt, i) => ({
      start: +(startPad + i * step).toFixed(2),
      end: +(startPad + (i + 0.92) * step).toFixed(2),
      text: txt
    }));
  }

  // ---------- Lazy Client-Side Browser AI Whisper (Works on GitHub Pages!) ----------
  let cachedTranscriber = null;

  function resampleTo16k(pcm, sr) {
    const targetSr = 16000;
    const outLen = Math.max(1, Math.round((pcm.length * targetSr) / sr));
    const pcm16 = new Float32Array(outLen);
    const ratio = pcm.length / outLen;
    for (let i = 0; i < outLen; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const i1 = Math.min(pcm.length - 1, i0 + 1);
      const f = x - i0;
      pcm16[i] = pcm[i0] * (1 - f) + pcm[i1] * f;
    }
    return pcm16;
  }

  async function ensureWhisperTranscriber(onProgress = null) {
    if (!cachedTranscriber) {
      if (onProgress) onProgress("Loading browser Whisper AI model (first time only ~40MB)...");
      const mod = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/dist/transformers.min.js");
      mod.env.allowLocalModels = false;
      cachedTranscriber = await mod.pipeline(
        "automatic-speech-recognition",
        "Xenova/whisper-tiny.en",
        {
          dtype: "q8",
          progress_callback: (p) => {
            if (onProgress && p && typeof p.progress === "number") {
              onProgress(`Downloading Whisper AI... ${Math.round(p.progress)}%`);
            }
          }
        }
      );
    }
    return cachedTranscriber;
  }

  async function autoDetectLyricsAI(vocalPcm, sr, onProgress = null) {
    const pcm16 = resampleTo16k(vocalPcm, sr);
    const pipe = await ensureWhisperTranscriber(onProgress);
    if (onProgress) onProgress("Transcribing vocals with timestamps...");
    const result = await pipe(pcm16, {
      chunk_length_s: 28,
      stride_length_s: 4,
      return_timestamps: true
    });

    const chunks = Array.isArray(result.chunks) ? result.chunks : [];
    const lines = [];
    for (const ch of chunks) {
      const txt = (ch.text || "").trim();
      if (!txt || /^\[.*\]$/.test(txt) || /^\(.*\)$/.test(txt)) continue;
      const t0 = Array.isArray(ch.timestamp) && typeof ch.timestamp[0] === "number" ? ch.timestamp[0] : 0;
      const t1 = Array.isArray(ch.timestamp) && typeof ch.timestamp[1] === "number" ? ch.timestamp[1] : (t0 + 2.5);
      if (t1 > t0 + 0.15) {
        lines.push({ start: +t0.toFixed(2), end: +t1.toFixed(2), text: txt });
      }
    }
    if (!lines.length && result.text && result.text.trim()) {
      const phrases = detectVocalPhrases(vocalPcm, sr);
      return parseLrcOrPlain(result.text.trim(), phrases, vocalPcm.length / sr);
    }
    return lines;
  }

  // Word-level timestamp transcription for Custom Character Creator (uses Whisper word DTW timestamps!)
  async function transcribeWordsAI(pcm, sr, onProgress = null) {
    const pcm16 = resampleTo16k(pcm, sr);
    const totalDur = pcm.length / sr;
    const pipe = await ensureWhisperTranscriber(onProgress);
    if (onProgress) onProgress("Detecting exact word timestamps with browser Whisper AI...");

    let result;
    let wordLevel = true;
    try {
      result = await pipe(pcm16, {
        chunk_length_s: 28,
        stride_length_s: 5,
        return_timestamps: "word"
      });
    } catch (_) {
      wordLevel = false;
      result = await pipe(pcm16, {
        chunk_length_s: 28,
        stride_length_s: 5,
        return_timestamps: true
      });
    }

    const rawChunks = Array.isArray(result && result.chunks) ? result.chunks : [];
    const words = [];
    const sentenceChunks = [];
    let curSent = null;

    const pushWordsFromSpan = (text, t0, t1) => {
      const toks = String(text || "").trim().replace(/\[[^\]]*\]|\([^)]*\)/g, " ").split(/\s+/).filter(Boolean);
      if (!toks.length) return;
      const cleanDur = Math.max(0.08, Math.min(t1 - t0, toks.length * 0.95));
      if (toks.length === 1) {
        const clean = toks[0].toLowerCase().replace(/[^a-z0-9']/g, "");
        if (!clean) return;
        const wEnd = Math.min(totalDur, Math.max(t0 + 0.06, Math.min(t1, t0 + 1.35)));
        words.push({ text: toks[0], clean, start: +t0.toFixed(3), end: +wEnd.toFixed(3) });
      } else {
        const weights = toks.map(tk => Math.max(1, tk.replace(/[^a-zA-Z0-9]/g, "").length));
        const totW = weights.reduce((a, b) => a + b, 0);
        let acc = 0;
        for (let i = 0; i < toks.length; i++) {
          const w0 = t0 + (acc / totW) * cleanDur;
          acc += weights[i];
          const w1 = t0 + (acc / totW) * cleanDur;
          const clean = toks[i].toLowerCase().replace(/[^a-z0-9']/g, "");
          if (clean) {
            words.push({ text: toks[i], clean, start: +w0.toFixed(3), end: +Math.min(totalDur, Math.max(w0 + 0.06, w1)).toFixed(3) });
          }
        }
      }
    };

    for (const ch of rawChunks) {
      const txt = (ch.text || "").trim();
      if (!txt || /^\[.*\]$/.test(txt) || /^\(.*\)$/.test(txt)) continue;
      const t0 = Array.isArray(ch.timestamp) && typeof ch.timestamp[0] === "number" ? Math.max(0, ch.timestamp[0]) : 0;
      const t1 = Array.isArray(ch.timestamp) && typeof ch.timestamp[1] === "number" ? Math.min(totalDur, ch.timestamp[1]) : Math.min(totalDur, t0 + 0.45);
      if (t1 <= t0 + 0.02) continue;

      pushWordsFromSpan(txt, t0, t1);

      // Group adjacent words into clean sentence utterances for UI display
      if (!curSent || t0 - curSent.end > 0.65 || (curSent.end - curSent.start) > 6.5) {
        curSent = { start: +t0.toFixed(2), end: +t1.toFixed(2), text: txt };
        sentenceChunks.push(curSent);
      } else {
        curSent.end = +t1.toFixed(2);
        curSent.text += " " + txt;
      }
    }

    words.sort((a, b) => a.start - b.start);
    return { words, chunks: sentenceChunks, wordLevel };
  }

  // ---------- Phonetic Fuzzy Semi-Global Dialogue Aligner (1-to-1, 1-to-2, 2-to-1 DP!) ----------
  // Matches user-typed character dialogue (NO timestamps needed!) onto Whisper word timestamps,
  // automatically skipping other characters' voices, SFX, and music with ZERO drift!
  const PH_GROUPS = [
    new Set(["P","B"]), new Set(["T","D","DX"]), new Set(["K","G"]),
    new Set(["F","V","TH","DH"]), new Set(["S","Z","SH","ZH"]), new Set(["CH","JH"]),
    new Set(["M","N","NG"]), new Set(["L","R","W","Y"]),
    new Set(["AA","AO","AH","AW"]), new Set(["AE","EH","EY","AY"]),
    new Set(["IH","IY","EY"]), new Set(["UH","UW","OW","OY"]), new Set(["ER","R"])
  ];

  function phSubCost(a, b) {
    if (a === b) return 0;
    for (let i = 0; i < PH_GROUPS.length; i++) {
      if (PH_GROUPS[i].has(a) && PH_GROUPS[i].has(b)) return 0.35;
    }
    return 1.0;
  }

  function phoneticSimilarity(phsA, phsB, strA = "", strB = "") {
    if (strA && strB && strA === strB) return 1.0;
    const a = phsA || [];
    const b = phsB || [];
    const m = a.length, n = b.length;
    if (!m && !n) return 0;
    if (!m || !n) {
      // Fallback string similarity if G2P empty
      if (strA && strB && (strA.includes(strB) || strB.includes(strA))) return 0.72;
      return 0;
    }
    const prev = new Float32Array(n + 1);
    const cur = new Float32Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        const sub = prev[j - 1] + phSubCost(a[i - 1], b[j - 1]);
        const del = prev[j] + 0.85;
        const ins = cur[j - 1] + 0.85;
        cur[j] = sub < del ? (sub < ins ? sub : ins) : (del < ins ? del : ins);
      }
      prev.set(cur);
    }
    const dist = prev[n];
    const maxLen = Math.max(m, n);
    let sim = Math.max(0, 1 - dist / maxLen);
    // Boost strong spelling prefix/containment matches (e.g. "bonerific" vs "boneriffic")
    if (strA && strB && strA.length >= 3 && strB.length >= 3) {
      if (strA.startsWith(strB) || strB.startsWith(strA)) sim = Math.max(sim, 0.82);
    }
    return sim;
  }

  function alignUserDialogueToWords(userWordsRaw, clipWordsRaw, wordToPhsFn, opts = {}) {
    // userWordsRaw: [{ raw, clean }] | clipWordsRaw: [{ text, clean, start, end }]
    const toPhList = (clean) => {
      try {
        const arr = wordToPhsFn ? wordToPhsFn(clean) : [];
        return (arr || []).map(x => typeof x === "string" ? x : x.ph);
      } catch (_) { return []; }
    };

    const U = (userWordsRaw || []).map((u, idx) => {
      const clean = (u.clean || String(u.raw || u).toLowerCase().replace(/[^a-z0-9']/g, ""));
      const key = clean.replace(/'/g, "");
      return { idx, raw: u.raw || u, clean, key, phs: toPhList(clean) };
    }).filter(u => u.key.length > 0);

    const W = (clipWordsRaw || []).map((w, idx) => {
      const clean = (w.clean || String(w.text || "").toLowerCase().replace(/[^a-z0-9']/g, ""));
      const key = clean.replace(/'/g, "");
      return { idx, text: w.text || clean, clean, key, start: w.start, end: w.end, phs: toPhList(clean) };
    }).filter(w => w.key.length > 0 && w.end > w.start);

    const M = U.length, N = W.length;
    if (!M || !N) return { aligned: [], matchedCount: 0, totalCount: M };

    const COMMON_SHORT = new Set(["a","i","to","of","in","on","at","is","it","me","my","so","no","oh","be","we","he","do","go","up","the","and","for","you","are","not","but","was","all","can","had","her","his","one","our","out","its"]);

    // Pair scoring helper: positive only for genuine exact or strong phonetic matches!
    const scorePair = (uPhs, wPhs, uKey, wKey) => {
      if (uKey === wKey) return COMMON_SHORT.has(uKey) ? 6.5 : (uKey.length <= 2 ? 7.5 : 12.5);
      const sim = phoneticSimilarity(uPhs, wPhs, uKey, wKey);
      if (sim >= 0.80) return 9.5 * sim;
      if (sim >= 0.56) return 6.8 * sim;
      if (sim >= 0.44 && Math.max(uKey.length, wKey.length) >= 5) return 3.6 * sim;
      return -5.5;
    };

    // DP tables: rows = M+1 (user words), cols = N+1 (clip words)
    // Moves:
    //  1 = skip clip word W[j-1] (0 penalty! Effortlessly skips Sans/Frisk/music/other scenes!)
    //  2 = skip user word U[i-1] (-1.6 penalty)
    //  3 = 1-to-1 match U[i-1] <-> W[j-1]
    //  4 = 1-to-2 match U[i-1] <-> W[j-2..j-1] (e.g. "Undyne" <-> "I'm dying", "nobody" <-> "no body", "capture" <-> "tap to"!)
    //  5 = 2-to-1 match U[i-2..i-1] <-> W[j-1] (e.g. "no body" <-> "nobody"!)
    const cols = N + 1;
    const dp = new Float32Array((M + 1) * cols);
    const bt = new Uint8Array((M + 1) * cols);

    for (let i = 1; i <= M; i++) {
      dp[i * cols] = -1.6 * i;
      bt[i * cols] = 2;
    }
    for (let j = 1; j <= N; j++) {
      dp[j] = 0; // Free start anywhere in clip!
      bt[j] = 1;
    }

    for (let i = 1; i <= M; i++) {
      const ui = U[i - 1];
      const uPrev = i >= 2 ? U[i - 2] : null;
      const rowOff = i * cols;
      const prevRowOff = (i - 1) * cols;
      const prev2RowOff = i >= 2 ? (i - 2) * cols : 0;

      for (let j = 1; j <= N; j++) {
        const wj = W[j - 1];

        // 1. Skip clip word (ZERO penalty — skips other characters cleanly!)
        let best = dp[rowOff + j - 1];
        let bestMove = 1;

        // 2. Skip user word
        const skipU = dp[prevRowOff + j] - 1.6;
        if (skipU > best) { best = skipU; bestMove = 2; }

        // Continuity bonus if previous DP cell matched right before this clip word!
        const prevBt = bt[prevRowOff + j - 1];
        const contigBonus = (prevBt >= 3 && j >= 2 && (wj.start - W[j - 2].end) < 0.90) ? 2.4 : 0;

        // 3. 1-to-1 match (with duration-plausibility guard so long words don't latch onto tiny 0.15s syllable shards!)
        let s11 = scorePair(ui.phs, wj.phs, ui.key, wj.key);
        if (s11 > 0) {
          const wDur = wj.end - wj.start;
          if (ui.phs.length >= 6 && wDur < ui.phs.length * 0.032) s11 -= 3.2;
          const val = dp[prevRowOff + j - 1] + s11 + contigBonus;
          if (val > best) { best = val; bestMove = 3; }
        }

        // 4. 1-to-2 match (1 user word == 2 adjacent Whisper words, e.g. "Undyne" <-> "I'm dying", "bonerific" <-> "bone rific")
        if (j >= 2 && (wj.start - W[j - 2].end) < 0.48 && ui.key.length >= 4) {
          const wPrev = W[j - 2];
          const combStr = wPrev.key + wj.key;
          const combPhs = wPrev.phs.concat(wj.phs);
          const s12 = scorePair(ui.phs, combPhs, ui.key, combStr);
          if (s12 >= 3.8) {
            const pBt2 = bt[prevRowOff + j - 2];
            const cBon = (pBt2 >= 3) ? 1.8 : 0;
            const val = dp[prevRowOff + j - 2] + s12 + cBon + 1.1;
            if (val > best) { best = val; bestMove = 4; }
          }
        }

        // 6. 1-to-3 match (1 long/cartoon word split into 3 tokens by Whisper, e.g. "bonerific" <-> "bone er ific")
        if (j >= 3 && (wj.start - W[j - 3].end) < 0.85 && ui.key.length >= 6) {
          const w0 = W[j - 3], w1 = W[j - 2];
          const combStr3 = w0.key + w1.key + wj.key;
          const combPhs3 = w0.phs.concat(w1.phs, wj.phs);
          const s13 = scorePair(ui.phs, combPhs3, ui.key, combStr3);
          if (s13 >= 5.0) {
            const pBt3 = bt[prevRowOff + j - 3];
            const cBon = (pBt3 >= 3) ? 1.8 : 0;
            const val = dp[prevRowOff + j - 3] + s13 + cBon + 1.5;
            if (val > best) { best = val; bestMove = 6; }
          }
        }

        // 5. 2-to-1 match (2 user words == 1 Whisper word, e.g. "no body" <-> "nobody")
        if (uPrev && wj.key.length >= 4) {
          const combU = uPrev.key + ui.key;
          const combUPhs = uPrev.phs.concat(ui.phs);
          const s21 = scorePair(combUPhs, wj.phs, combU, wj.key);
          if (s21 >= 4.0) {
            const val = dp[prev2RowOff + j - 1] + s21 + 0.8;
            if (val > best) { best = val; bestMove = 5; }
          }
        }

        dp[rowOff + j] = best;
        bt[rowOff + j] = bestMove;
      }
    }

    // Backtrack from best ending j (free end anywhere in clip!)
    let bestJ = N;
    let bestScore = dp[M * cols + N];
    for (let j = 0; j < N; j++) {
      if (dp[M * cols + j] > bestScore) {
        bestScore = dp[M * cols + j];
        bestJ = j;
      }
    }

    const anchors = new Array(M).fill(null);
    let ci = M, cj = bestJ;
    while (ci > 0 && cj >= 0) {
      const mv = bt[ci * cols + cj];
      if (mv === 1) {
        cj--;
      } else if (mv === 2) {
        ci--;
      } else if (mv === 3) {
        const w = W[cj - 1];
        anchors[ci - 1] = { start: w.start, end: w.end, matched: true, conf: 1.0, matchedText: w.text };
        ci--; cj--;
      } else if (mv === 4) {
        const w0 = W[cj - 2], w1 = W[cj - 1];
        anchors[ci - 1] = { start: w0.start, end: w1.end, matched: true, conf: 0.92, matchedText: w0.text + " " + w1.text };
        ci--; cj -= 2;
      } else if (mv === 6) {
        const w0 = W[cj - 3], w2 = W[cj - 1];
        anchors[ci - 1] = { start: w0.start, end: w2.end, matched: true, conf: 0.90, matchedText: w0.text + " " + W[cj - 2].text + " " + w2.text };
        ci--; cj -= 3;
      } else if (mv === 5) {
        const w = W[cj - 1];
        const w1Len = Math.max(1, U[ci - 2].phs.length);
        const w2Len = Math.max(1, U[ci - 1].phs.length);
        const mid = w.start + (w.end - w.start) * (w1Len / (w1Len + w2Len));
        anchors[ci - 2] = { start: w.start, end: mid, matched: true, conf: 0.9, matchedText: w.text };
        anchors[ci - 1] = { start: mid, end: w.end, matched: true, conf: 0.9, matchedText: w.text };
        ci -= 2; cj--;
      } else {
        break;
      }
    }

    // Isolated Stop-Word Jump Guard:
    // If a tiny common word ("a", "the", "you", "to") jumped alone into another character's line
    // (>1.6s away from BOTH its left and right sentence neighbors), relocate it right next to its
    // phrase neighbor if there's an exact match in W there, otherwise clear it so it won't pull in another voice!
    for (let k = 0; k < M; k++) {
      const a = anchors[k];
      if (!a || !COMMON_SHORT.has(U[k].key)) continue;
      const prevA = k > 0 ? anchors[k - 1] : null;
      const nextA = k + 1 < M ? anchors[k + 1] : null;
      const gapL = prevA ? (a.start - prevA.end) : 99;
      const gapR = nextA ? (nextA.start - a.end) : 99;
      if (gapL > 1.6 && gapR > 1.6) {
        // Look for same word right beside nextA or prevA in W (within 1.0s)
        let relocated = null;
        if (nextA) {
          const cand = W.find(w => w.key === U[k].key && w.end <= nextA.start + 0.08 && (nextA.start - w.end) < 0.95);
          if (cand) relocated = { start: cand.start, end: cand.end, matched: true, conf: 0.95, matchedText: cand.text };
        }
        if (!relocated && prevA) {
          const cand = W.find(w => w.key === U[k].key && w.start >= prevA.end - 0.08 && (w.start - prevA.end) < 0.95);
          if (cand) relocated = { start: cand.start, end: cand.end, matched: true, conf: 0.95, matchedText: cand.text };
        }
        anchors[k] = relocated;
      }
    }

    // Interpolate ONLY small gaps of unmatched words tightly sandwiched between two valid anchors!
    // NEVER stretch across big multi-second gaps (other speakers / cut scenes)!
    let i = 0;
    while (i < M) {
      if (anchors[i]) { i++; continue; }
      let runEnd = i;
      while (runEnd < M && !anchors[runEnd]) runEnd++;
      const count = runEnd - i;
      const leftA = i > 0 ? anchors[i - 1] : null;
      const rightA = runEnd < M ? anchors[runEnd] : null;

      if (leftA && rightA) {
        const gap = rightA.start - leftA.end;
        const maxReasonableGap = count * 1.15 + 0.55;
        if (gap >= count * 0.08 && gap <= maxReasonableGap) {
          const weights = [];
          let totW = 0;
          for (let k = i; k < runEnd; k++) {
            const w = Math.max(1, U[k].phs.length);
            weights.push(w);
            totW += w;
          }
          let acc = 0;
          for (let k = i; k < runEnd; k++) {
            const s = leftA.end + (acc / totW) * gap;
            acc += weights[k - i];
            const e = leftA.end + (acc / totW) * gap;
            anchors[k] = { start: +s.toFixed(3), end: +Math.max(s + 0.06, e).toFixed(3), matched: true, interpolated: true, conf: 0.6 };
          }
        }
      }
      i = runEnd;
    }

    // Build final aligned output with strict max-word-duration guard (prevents ANY word from swallowing a sentence!)
    let matchedCount = 0;
    const aligned = U.map((u, idx) => {
      const a = anchors[idx];
      if (!a) {
        return { raw: u.raw, clean: u.clean, start: 0, end: 0, matched: false, interpolated: false, conf: 0 };
      }
      matchedCount++;
      const maxWordDur = Math.min(1.55, Math.max(0.42, Math.max(2, u.phs.length) * 0.22));
      let st = a.start;
      let en = a.end;
      if (en - st > maxWordDur) {
        // Keep tight center-right portion (Whisper sometimes includes leading silence on phrase starts)
        st = Math.max(st, en - maxWordDur);
      }
      return {
        raw: u.raw,
        clean: u.clean,
        start: +st.toFixed(3),
        end: +Math.max(st + 0.06, en).toFixed(3),
        matched: true,
        interpolated: !!a.interpolated,
        conf: a.conf || 0.8
      };
    });

    return { aligned, matchedCount, totalCount: M };
  }

  // ---------- Multi-Voice Speaker Clustering by Vocal Pitch (Separates High/Mid/Low Voices!) ----------
  function clusterSpeechRegionsByVoice(regions, pcm, sr) {
    if (!regions || !regions.length || !pcm || !pcm.length) return { clusters: [], assignments: [] };
    const pt = extractPitchTrack(pcm, sr, 0.03);
    const features = [];
    for (let ri = 0; ri < regions.length; ri++) {
      const r = regions[ri];
      const f0 = Math.max(0, Math.floor(r.start / pt.hopSec));
      const f1 = Math.min(pt.f0.length - 1, Math.ceil(r.end / pt.hopSec));
      const vals = [];
      for (let k = f0; k <= f1; k++) {
        if (pt.f0[k] > 70 && pt.f0[k] < 540) vals.push(pt.f0[k]);
      }
      vals.sort((a, b) => a - b);
      const medF0 = vals.length >= 2 ? vals[vals.length >> 1] : 0;
      const logF0 = medF0 > 0 ? 12 * Math.log2(medF0 / 100) : null;
      features.push({ ri, medF0, logF0 });
    }

    const valid = features.filter(f => f.logF0 !== null);
    if (valid.length < 4) return { clusters: [], assignments: regions.map(() => 0) };

    const logs = valid.map(v => v.logF0).sort((a, b) => a - b);
    const spreadSemi = logs[Math.floor(logs.length * 0.90)] - logs[Math.floor(logs.length * 0.10)];
    if (spreadSemi < 5.0) {
      // Single consistent speaker voice!
      const medHz = Math.round(100 * Math.pow(2, logs[logs.length >> 1] / 12));
      return {
        clusters: [{ id: 0, label: `Main Voice (~${medHz} Hz)`, medHz, count: regions.length }],
        assignments: regions.map(() => 0)
      };
    }

    // 2 or 3 clusters via 1D k-means in semitone space
    const k = spreadSemi >= 10.5 && valid.length >= 9 ? 3 : 2;
    let centers = [];
    for (let c = 0; c < k; c++) {
      centers.push(logs[Math.floor(((c + 0.5) / k) * logs.length)]);
    }
    const assign = new Int32Array(regions.length);
    for (let iter = 0; iter < 12; iter++) {
      const sums = new Float64Array(k);
      const cnts = new Int32Array(k);
      for (const f of features) {
        if (f.logF0 === null) { assign[f.ri] = 0; continue; }
        let bestC = 0, bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const d = Math.abs(f.logF0 - centers[c]);
          if (d < bestD) { bestD = d; bestC = c; }
        }
        assign[f.ri] = bestC;
        sums[bestC] += f.logF0;
        cnts[bestC]++;
      }
      for (let c = 0; c < k; c++) {
        if (cnts[c] > 0) centers[c] = sums[c] / cnts[c];
      }
    }

    // Sort clusters from highest pitch to lowest pitch for super intuitive labels (e.g. Papyrus High vs Sans Low!)
    const order = centers.map((val, idx) => ({ idx, val })).sort((a, b) => b.val - a.val);
    const remap = new Int32Array(k);
    order.forEach((o, newIdx) => { remap[o.idx] = newIdx; });
    const finalAssign = Array.from(assign, a => remap[a]);
    const names = k === 3 ? ["High Voice", "Mid Voice", "Low Voice"] : ["High Voice", "Low Voice"];
    const clusters = order.map((o, newIdx) => {
      const medHz = Math.round(100 * Math.pow(2, o.val / 12));
      const count = finalAssign.filter(a => a === newIdx).length;
      const sampleRegion = regions[finalAssign.indexOf(newIdx)] || null;
      return { id: newIdx, label: `${names[newIdx]} (~${medHz} Hz)`, medHz, count, sampleRegion };
    }).filter(c => c.count > 0);

    return { clusters, assignments: finalAssign };
  }

  // ---------- 5ms Acoustic Viterbi Phoneme Forced Aligner (Locks Every Vowel/Fricative/Stop to Real Audio!) ----------
  const ALN_VOWELS = new Set(["AA","AE","AH","AO","AW","AY","EH","ER","EY","IH","IY","OW","OY","UH","UW"]);
  const ALN_DIPHTH = new Set(["AW","AY","EY","OW","OY"]);
  const ALN_SONORANT = new Set(["M","N","NG","L","R","W","Y"]);
  const ALN_UNV_FRIC = new Set(["S","SH","F","TH","HH"]);
  const ALN_V_FRIC = new Set(["Z","ZH","V","DH"]);
  const ALN_STOPS = new Set(["P","B","T","D","K","G"]);
  const ALN_AFFRIC = new Set(["CH","JH"]);

  function alignPhonemesAcoustically(pcm, sr, wordStart, wordEnd, phonemes) {
    const K = phonemes ? phonemes.length : 0;
    if (!K) return [];
    const totalDur = Math.max(0.03, wordEnd - wordStart);
    if (!pcm || !pcm.length || K === 1 || totalDur < 0.045) {
      return phonemes.map((p, i) => ({
        t0: wordStart + (i / K) * totalDur,
        t1: wordStart + ((i + 1) / K) * totalDur,
        acousticQ: 0.72
      }));
    }

    const hopSec = 0.005; // 5ms = 200 fps precision!
    const hop = Math.max(32, Math.round(sr * hopSec));
    const win = Math.max(hop * 2, Math.round(sr * 0.014));
    const s0 = Math.max(0, Math.floor(wordStart * sr));
    const s1 = Math.min(pcm.length, Math.ceil(wordEnd * sr));
    const T = Math.max(K + 1, Math.floor((s1 - s0) / hop));
    if (T <= K + 1 || T > 450) {
      // Fallback weight-proportional if ultra-short or >2.25s
      const ws = phonemes.map(p => ALN_DIPHTH.has(p.ph) ? 1.6 : (ALN_VOWELS.has(p.ph) ? 1.35 : (ALN_STOPS.has(p.ph) ? 0.45 : 0.72)));
      const sw = ws.reduce((a, b) => a + b, 0);
      let acc = 0;
      return phonemes.map((p, i) => {
        const a = wordStart + (acc / sw) * totalDur;
        acc += ws[i];
        const b = wordStart + (acc / sw) * totalDur;
        return { t0: a, t1: b, acousticQ: 0.65 };
      });
    }

    // Extract 5ms acoustic features: relE, lowRatio (<=1200Hz), zcr, flux
    const rmsArr = new Float32Array(T);
    const lowRat = new Float32Array(T);
    const zcrArr = new Float32Array(T);
    const lpAlpha = Math.min(0.45, (2 * Math.PI * 1200) / (sr + 2 * Math.PI * 1200));

    for (let t = 0; t < T; t++) {
      const iStart = s0 + t * hop;
      const iEnd = Math.min(pcm.length, iStart + win);
      const cnt = Math.max(1, iEnd - iStart);
      let eTot = 0, eLow = 0, zc = 0;
      let lp = pcm[iStart] || 0;
      let prev = lp;
      for (let i = iStart; i < iEnd; i++) {
        const x = pcm[i];
        lp += lpAlpha * (x - lp);
        eTot += x * x;
        eLow += lp * lp;
        if (i > iStart && ((x >= 0) !== (prev >= 0))) zc++;
        prev = x;
      }
      rmsArr[t] = Math.sqrt(eTot / cnt);
      lowRat[t] = eTot > 1e-10 ? Math.min(1, eLow / eTot) : 0.5;
      zcrArr[t] = zc / cnt;
    }

    const sortedRms = Array.from(rmsArr).sort((a, b) => a - b);
    const refRms = Math.max(0.015, sortedRms[Math.floor(T * 0.88)] || 0.05);
    const relE = new Float32Array(T);
    const flux = new Float32Array(T);
    for (let t = 0; t < T; t++) {
      relE[t] = Math.min(1.6, rmsArr[t] / refRms);
      flux[t] = t > 0 ? Math.max(0, relE[t] - relE[t - 1]) : relE[t];
    }

    // Expected cumulative proportional center for each phoneme (gentle positional anchor)
    const expW = phonemes.map((p, i) => {
      let w = 0.68;
      if (ALN_DIPHTH.has(p.ph)) w = 1.65;
      else if (ALN_VOWELS.has(p.ph)) w = p.st === 1 ? 1.48 : 1.15;
      else if (ALN_UNV_FRIC.has(p.ph) || ALN_AFFRIC.has(p.ph)) w = 0.85;
      else if (ALN_STOPS.has(p.ph)) w = 0.48;
      if (i === K - 1 && ALN_VOWELS.has(p.ph)) w *= 1.15;
      return w;
    });
    const totExpW = expW.reduce((a, b) => a + b, 0);
    const expCenter = new Float32Array(K);
    let accW = 0;
    for (let p = 0; p < K; p++) {
      expCenter[p] = ((accW + expW[p] * 0.5) / totExpW) * T;
      accW += expW[p];
    }

    // Acoustic emission score for placing phoneme p at frame t
    const emit = new Float32Array(K * T);
    for (let p = 0; p < K; p++) {
      const ph = phonemes[p].ph;
      const isVow = ALN_VOWELS.has(ph);
      const isSon = ALN_SONORANT.has(ph);
      const isUF = ALN_UNV_FRIC.has(ph);
      const isVF = ALN_V_FRIC.has(ph);
      const isStop = ALN_STOPS.has(ph);
      const isAff = ALN_AFFRIC.has(ph);
      const rowOff = p * T;
      const ctr = expCenter[p];
      const posTol = Math.max(6, T * 0.28);

      for (let t = 0; t < T; t++) {
        const e = relE[t];
        const lr = lowRat[t];
        const z = zcrArr[t];
        const fl = flux[t];
        let sc = 0;

        if (isVow) {
          // Vowels: strong energy + strong low-band periodicity + low ZCR
          sc = (e >= 0.22 ? 1.45 * Math.min(1.1, e) : -1.8) + (lr - 0.45) * 1.9 - Math.max(0, z - 0.13) * 8.0;
        } else if (isSon) {
          // Nasals/Liquids/Glides: medium-high energy + very high low-band + low ZCR
          sc = (e >= 0.10 ? 0.95 * Math.min(1.0, e) : -1.1) + (lr - 0.55) * 2.1 - Math.max(0, z - 0.11) * 7.5;
        } else if (isUF) {
          // Unvoiced Fricatives (S, SH, F, TH, HH): high ZCR + low low-band + non-zero hiss
          sc = (e >= 0.03 ? 0.55 : -0.9) + Math.min(1.6, z * 7.5) + (0.58 - lr) * 2.2 - (e > 0.75 && lr > 0.72 ? 1.8 : 0);
        } else if (isVF) {
          // Voiced Fricatives (Z, ZH, V, DH): moderate energy + moderate ZCR
          sc = (e >= 0.06 ? 0.65 : -0.9) + Math.min(1.0, z * 4.5) + (0.65 - Math.abs(lr - 0.48)) * 1.1;
        } else if (isAff) {
          // Affricates (CH, JH): burst flux + high ZCR
          sc = (e >= 0.05 ? 0.5 : -0.7) + fl * 2.2 + Math.min(1.3, z * 6.0) + (0.55 - lr) * 1.5;
        } else if (isStop) {
          // Stops (P, B, T, D, K, G): closure dip OR sharp release burst, NOT sustained vowel middle
          const burstBonus = fl > 0.14 ? 1.65 : 0;
          const closureBonus = e < 0.26 ? 0.85 : -0.55;
          sc = burstBonus + closureBonus + (0.62 - lr) * 0.9;
        }

        // Gentle positional prior keeps phonemes well-ordered without preventing acoustic snapping!
        const dist = (t - ctr) / posTol;
        sc -= 0.45 * dist * dist;
        emit[rowOff + t] = sc;
      }
    }

    // Monotonic Viterbi DP over states 0..K-1 across frames 0..T-1
    // Enforces minimum frame dwell per phoneme via standard segment DP!
    const NEG_INF = -1e15;
    // Prefix sums of emit[p][0..T] for O(1) segment score!
    const pref = new Float32Array(K * (T + 1));
    for (let p = 0; p < K; p++) {
      const rE = p * T;
      const rP = p * (T + 1);
      for (let t = 0; t < T; t++) pref[rP + t + 1] = pref[rP + t] + emit[rE + t];
    }

    const minF = new Int32Array(K);
    const maxF = new Int32Array(K);
    let minSum = 0;
    for (let p = 0; p < K; p++) {
      const isV = ALN_VOWELS.has(phonemes[p].ph);
      minF[p] = isV ? 4 : 2;
      maxF[p] = isV ? 60 : 28;
      minSum += minF[p];
    }
    if (minSum > T) {
      for (let p = 0; p < K; p++) minF[p] = 1;
    }

    const dp = new Float32Array(K * (T + 1));
    const back = new Int32Array(K * (T + 1));
    dp.fill(NEG_INF);

    // Base case: phoneme 0 spans [0..t)
    for (let t = minF[0]; t <= Math.min(T, maxF[0]); t++) {
      dp[t] = pref[t];
      back[t] = 0;
    }

    for (let p = 1; p < K; p++) {
      const rDP = p * (T + 1);
      const prevDP = (p - 1) * (T + 1);
      const rPref = p * (T + 1);
      const mn = minF[p], mx = maxF[p];
      for (let t = mn; t <= T; t++) {
        let best = NEG_INF, bestS = -1;
        const sLo = Math.max(0, t - mx);
        const sHi = t - mn;
        for (let s = sLo; s <= sHi; s++) {
          const prevVal = dp[prevDP + s];
          if (prevVal <= NEG_INF * 0.5) continue;
          const val = prevVal + (pref[rPref + t] - pref[rPref + s]);
          if (val > best) { best = val; bestS = s; }
        }
        dp[rDP + t] = best;
        back[rDP + t] = bestS;
      }
    }

    // Backtrack exact frame boundaries!
    const bounds = new Int32Array(K + 1);
    bounds[K] = T;
    let curT = T;
    let validPath = dp[(K - 1) * (T + 1) + T] > NEG_INF * 0.5;
    if (validPath) {
      for (let p = K - 1; p >= 0; p--) {
        const s = back[p * (T + 1) + curT];
        if (s < 0) { validPath = false; break; }
        bounds[p] = s;
        curT = s;
      }
    }
    if (!validPath) {
      // Safe proportional fallback if totalDur > sum(maxF)
      let acc = 0;
      for (let p = 0; p < K; p++) {
        bounds[p] = Math.round((acc / totExpW) * T);
        acc += expW[p];
      }
      bounds[K] = T;
    }

    // Compute exact timestamps + per-phoneme Acoustic Clarity Score!
    const out = [];
    for (let p = 0; p < K; p++) {
      const f0 = bounds[p];
      const f1 = Math.max(f0 + 1, bounds[p + 1]);
      const t0 = wordStart + f0 * hopSec;
      const t1 = Math.min(wordEnd, Math.max(t0 + 0.02, wordStart + f1 * hopSec));
      let sumE = 0, sumLR = 0, sumZ = 0;
      const cnt = Math.max(1, f1 - f0);
      for (let f = f0; f < f1 && f < T; f++) {
        sumE += relE[f];
        sumLR += lowRat[f];
        sumZ += zcrArr[f];
      }
      const avgE = sumE / cnt;
      const avgLR = sumLR / cnt;
      const avgZ = sumZ / cnt;
      const ph = phonemes[p].ph;

      let q = 0.72;
      if (ALN_VOWELS.has(ph)) {
        // Real vowel must have energy + low-band harmonic content (NOT hiss or silence!)
        q = avgE < 0.08 ? 0.12 : Math.max(0.20, Math.min(0.98, 0.45 + Math.min(0.32, avgE * 0.45) + (avgLR - 0.35) * 0.45 - Math.max(0, avgZ - 0.16) * 2.0));
      } else if (ALN_UNV_FRIC.has(ph)) {
        q = avgE < 0.02 ? 0.18 : Math.max(0.28, Math.min(0.96, 0.55 + Math.min(0.30, avgZ * 2.0) + (0.65 - avgLR) * 0.35));
      } else {
        q = avgE < 0.03 ? 0.25 : Math.max(0.32, Math.min(0.95, 0.58 + Math.min(0.30, avgE * 0.45)));
      }
      out.push({ t0: +t0.toFixed(4), t1: +t1.toFixed(4), acousticQ: +q.toFixed(2) });
    }
    return out;
  }

  // ---------- Authentic "The Choicer Voicer" Signal-Analyzer Tone Match Judge ----------
  function trimSilence(pcm, sr, relThresh = 0.08) {
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      const a = Math.abs(pcm[i]);
      if (a > peak) peak = a;
    }
    if (peak < 1e-4) return pcm.subarray(0, Math.min(pcm.length, sr));
    const th = peak * relThresh;
    let s0 = 0, s1 = pcm.length - 1;
    while (s0 < pcm.length - 1 && Math.abs(pcm[s0]) < th) s0++;
    while (s1 > s0 + 1 && Math.abs(pcm[s1]) < th) s1--;
    const pad = Math.round(sr * 0.04);
    s0 = Math.max(0, s0 - pad);
    s1 = Math.min(pcm.length, s1 + pad);
    return pcm.subarray(s0, Math.max(s0 + 256, s1));
  }

  function resampleCurve(arr, targetLen) {
    const out = new Float32Array(targetLen);
    if (!arr.length) return out;
    for (let i = 0; i < targetLen; i++) {
      const x = (i / Math.max(1, targetLen - 1)) * (arr.length - 1);
      const i0 = Math.floor(x);
      const i1 = Math.min(arr.length - 1, i0 + 1);
      const f = x - i0;
      out[i] = arr[i0] * (1 - f) + arr[i1] * f;
    }
    return out;
  }

  function pearsonCorr(a, b) {
    const n = Math.min(a.length, b.length);
    if (n < 3) return 0;
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      const x = a[i] - ma, y = b[i] - mb;
      num += x * y; da += x * x; db += y * y;
    }
    if (da < 1e-9 || db < 1e-9) return 0;
    return num / Math.sqrt(da * db);
  }

  function computeToneMatchScore(refPcm, userPcm, sr) {
    const rTrim = trimSilence(refPcm, sr, 0.07);
    const uTrim = trimSilence(userPcm, sr, 0.08);
    const rDur = rTrim.length / sr;
    const uDur = uTrim.length / sr;

    // Detect near-silent user recording
    let uPeak = 0;
    for (let i = 0; i < uTrim.length; i++) uPeak = Math.max(uPeak, Math.abs(uTrim[i]));
    if (uPeak < 0.012 || uDur < 0.18) {
      return {
        total: 0, cadence: 0, pitch: 0, energy: 0, grade: "F",
        refEnv: new Float32Array(64), userEnv: new Float32Array(64),
        comments: {
          cadence: "Judge Cadence: Hello? Is your microphone plugged in?!",
          pitch: "Judge Pitch: Silence is not a pitch!",
          energy: "Judge Energy: Zero decibels detected."
        }
      };
    }

    const BINS = 80;
    const rEnvRaw = computeRmsEnvelope(rTrim, sr, 0.02).env;
    const uEnvRaw = computeRmsEnvelope(uTrim, sr, 0.02).env;
    const rEnv = resampleCurve(rEnvRaw, BINS);
    const uEnv = resampleCurve(uEnvRaw, BINS);

    // Normalize envelopes to [0..1]
    const normEnv = (arr) => {
      let mx = 1e-6;
      for (let i = 0; i < arr.length; i++) if (arr[i] > mx) mx = arr[i];
      const o = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i++) o[i] = arr[i] / mx;
      return o;
    };
    const rEnvN = normEnv(rEnv);
    const uEnvN = normEnv(uEnv);

    // 1. Cadence & Timing Judge (duration match + best lagged envelope correlation + active speech rhythm!)
    const durRatio = Math.min(rDur, uDur) / Math.max(rDur, uDur, 0.01);
    let bestEnvCorr = -1;
    for (let lag = -5; lag <= 5; lag++) {
      const a = [], b = [];
      for (let i = 0; i < BINS; i++) {
        const j = i + lag;
        if (j >= 0 && j < BINS) { a.push(rEnvN[i]); b.push(uEnvN[j]); }
      }
      const c = pearsonCorr(a, b);
      if (c > bestEnvCorr) bestEnvCorr = c;
    }
    // Pause-activity overlap
    let actMatch = 0;
    for (let i = 0; i < BINS; i++) {
      if ((rEnvN[i] > 0.18) === (uEnvN[i] > 0.18)) actMatch++;
    }
    const actFrac = actMatch / BINS;
    const cadence = Math.round(Math.max(5, Math.min(100,
      durRatio * 42 + Math.max(0, bestEnvCorr) * 38 + actFrac * 24
    )));

    // 2. Pitch & Tone Judge (register proximity + pitch contour correlation)
    const rPitch = extractPitchTrack(rTrim, sr, 0.025).f0;
    const uPitch = extractPitchTrack(uTrim, sr, 0.025).f0;
    const medOfVoiced = (arr) => {
      const v = [];
      for (let i = 0; i < arr.length; i++) if (arr[i] > 65) v.push(arr[i]);
      if (!v.length) return 150;
      v.sort((a, b) => a - b);
      return v[v.length >> 1];
    };
    const rMedF0 = medOfVoiced(rPitch);
    const uMedF0 = medOfVoiced(uPitch);
    const semiDiff = Math.abs(12 * Math.log2(Math.max(50, uMedF0) / Math.max(50, rMedF0)));
    const regScore = Math.max(0, 1 - semiDiff / 14);

    // Fill unvoiced gaps with median for contour correlation
    const fillF0 = (arr, med) => {
      const o = new Float32Array(arr.length);
      let last = med;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] > 65) last = arr[i];
        o[i] = Math.log2(last);
      }
      return o;
    };
    const rF0Curve = resampleCurve(fillF0(rPitch, rMedF0), BINS);
    const uF0Curve = resampleCurve(fillF0(uPitch, uMedF0), BINS);
    const f0Corr = Math.max(0, pearsonCorr(rF0Curve, uF0Curve));
    const pitch = Math.round(Math.max(10, Math.min(100, regScore * 58 + f0Corr * 48 + 8)));

    // 3. Energy & Dynamics Judge (dynamic swell shape + peakiness)
    let mae = 0;
    for (let i = 0; i < BINS; i++) mae += Math.abs(rEnvN[i] - uEnvN[i]);
    mae /= BINS;
    const energy = Math.round(Math.max(10, Math.min(100, (1 - mae * 1.45) * 90 + 18)));

    // Weighted total (like real The Choicer Voicer: Cadence 45%, Pitch 30%, Energy 25%)
    const total = Math.round(cadence * 0.45 + pitch * 0.30 + energy * 0.25);
    const grade = total >= 90 ? "S" : total >= 80 ? "A" : total >= 68 ? "B" : total >= 54 ? "C" : total >= 40 ? "D" : "F";

    const comments = {
      cadence: cadence >= 82 ? "Spot-on rhythm and pause timing!" : (durRatio < 0.72 ? (uDur < rDur ? "Way too fast — slow down to match the cadence!" : "Too slow — match the punchy timing!") : "Catch the exact pauses and emphasis beats!"),
      pitch: pitch >= 80 ? "Uncanny pitch & vocal tone match!" : (uMedF0 > rMedF0 * 1.25 ? "A bit too high-pitched for this character!" : (uMedF0 < rMedF0 * 0.8 ? "Go higher in pitch to nail the impression!" : "Follow the rising & falling melody more closely!")),
      energy: energy >= 80 ? "Perfect loudness swells and punch!" : "Match the loud emphasis peaks and quiet drops!"
    };

    return {
      total, cadence, pitch, energy, grade,
      refDur: +rDur.toFixed(2), userDur: +uDur.toFixed(2),
      refMedF0: Math.round(rMedF0), userMedF0: Math.round(uMedF0),
      refEnv: rEnvN, userEnv: uEnvN, comments
    };
  }

  global.MarioAudioSep = {
    separateVocalsInstrumental,
    computeRmsEnvelope,
    computeVoiceBandEnvelope,
    extractPitchTrack,
    detectVocalPhrases,
    searchLyricsByName,
    parseLrcOrPlain,
    autoDetectLyricsAI,
    transcribeWordsAI,
    phoneticSimilarity,
    alignUserDialogueToWords,
    clusterSpeechRegionsByVoice,
    alignPhonemesAcoustically,
    computeToneMatchScore
  };
})(window);
