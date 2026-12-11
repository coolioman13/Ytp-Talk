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

  // ---------- Lazy Client-Side Browser AI Whisper Auto-Lyric Detector (Works on GitHub Pages!) ----------
  let cachedTranscriber = null;
  async function autoDetectLyricsAI(vocalPcm, sr, onProgress = null) {
    // Resample mono vocals to 16kHz Float32 for Whisper
    const targetSr = 16000;
    const outLen = Math.max(1, Math.round((vocalPcm.length * targetSr) / sr));
    const pcm16 = new Float32Array(outLen);
    const ratio = vocalPcm.length / outLen;
    for (let i = 0; i < outLen; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const i1 = Math.min(vocalPcm.length - 1, i0 + 1);
      const f = x - i0;
      pcm16[i] = vocalPcm[i0] * (1 - f) + vocalPcm[i1] * f;
    }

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

    if (onProgress) onProgress("Transcribing vocals with timestamps...");
    const result = await cachedTranscriber(pcm16, {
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
    computeToneMatchScore
  };
})(window);
