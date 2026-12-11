// Mario Talk — Multi-Character Main Application Controller

(function () {
  "use strict";

  const STORAGE_KEY = "mariotalk_settings_v2";
  const VOCALS_URL = "./Intro [vocals].mp3";
  const VIDEO_URL = "./video playing.mp4";

  const VOICE_CATALOG = {
    mario:    { label: "Mario",             type: "builtin" },
    luigi:    { label: "Luigi",             type: "builtin" },
    morshu:   { label: "Morshu",            type: "pack", corpusUrl: "./assets/morshu/corpus.json" },
    king:     { label: "King Harkinian",    type: "pack", corpusUrl: "./assets/king/corpus.json" },
    link:     { label: "Link (CD-i)",       type: "pack", corpusUrl: "./assets/link/corpus.json" },
    gwonam:   { label: "Gwonam",            type: "pack", corpusUrl: "./assets/gwonam/corpus.json" },
    ganon:    { label: "Ganon (CD-i)",      type: "pack", corpusUrl: "./assets/ganon/corpus.json" },
    robotnik: { label: "Dr. Robotnik",      type: "pack", corpusUrl: "./assets/robotnik/corpus.json" },
    scratch:  { label: "Scratch",           type: "pack", corpusUrl: "./assets/scratch/corpus.json" },
    grounder: { label: "Grounder",          type: "pack", corpusUrl: "./assets/grounder/corpus.json" },
    coconuts: { label: "Coconuts",          type: "pack", corpusUrl: "./assets/coconuts/corpus.json" },
    gman:     { label: "G-Man",             type: "pack", corpusUrl: "./assets/valve/gman_corpus.json" },
    breen:    { label: "Wallace Breen",     type: "pack", corpusUrl: "./assets/valve/breen_corpus.json" },
    kleiner:  { label: "Dr. Isaac Kleiner", type: "pack", corpusUrl: "./assets/valve/kleiner_corpus.json" },
    barney:   { label: "Barney Calhoun",    type: "pack", corpusUrl: "./assets/valve/barney_corpus.json" },
    grigori:  { label: "Father Grigori",    type: "pack", corpusUrl: "./assets/valve/grigori_corpus.json" },
    coach:    { label: "Coach",             type: "pack", corpusUrl: "./assets/valve/coach_corpus.json" },
    nick:     { label: "Nick",              type: "pack", corpusUrl: "./assets/valve/nick_corpus.json" },
    cave:     { label: "Cave Johnson",      type: "pack", corpusUrl: "./assets/valve/cave_corpus.json" },
    glados:   { label: "GLaDOS",            type: "pack", corpusUrl: "./assets/valve/glados_corpus.json" },
    wheatley: { label: "Wheatley",          type: "pack", corpusUrl: "./assets/valve/wheatley_corpus.json" },
    zomboss:  { label: "Dr. Zomboss",       type: "pack", corpusUrl: "./assets/zomboss/corpus.json" },
    papyrus:  { label: "Papyrus (Realistic Undertale)", type: "pack", corpusUrl: "./assets/papyrus/corpus.json" },
    sans:     { label: "Sans (Realistic Undertale)",    type: "pack", corpusUrl: "./assets/sans/corpus.json" },
    heavy:    { label: "Heavy",             type: "pack", corpusUrl: "./assets/tf2/heavy_corpus.json" },
    soldier:  { label: "Soldier",           type: "pack", corpusUrl: "./assets/tf2/soldier_corpus.json" },
    scout:    { label: "Scout",             type: "pack", corpusUrl: "./assets/tf2/scout_corpus.json" },
    demoman:  { label: "Demoman",           type: "pack", corpusUrl: "./assets/tf2/demoman_corpus.json" },
    engineer: { label: "Engineer",          type: "pack", corpusUrl: "./assets/tf2/engineer_corpus.json" },
    medic:    { label: "Medic",             type: "pack", corpusUrl: "./assets/tf2/medic_corpus.json" },
    sniper:   { label: "Sniper",            type: "pack", corpusUrl: "./assets/tf2/sniper_corpus.json" },
    spy:      { label: "Spy",               type: "pack", corpusUrl: "./assets/tf2/spy_corpus.json" }
  };

  // ---------- App State ----------
  let settings = loadSavedSettings();
  let audioCtx = null;
  const masterSampleRate = 44100;

  // Map<speakerId, { id, pcm, sampleRate, tokens, utterances, baseF0 }>
  const voicePacks = new Map();
  const customVoices = new Map(); // id -> { id, label, tag, isCustom: true, wordCount, tokenCount, visualKind }
  const loadingPromises = new Map();
  const visualManager = new window.MarioVisualManager();
  let hotelMarioVideoEngine = new window.MarioVideoEngine(7.05);
  let baseMediaReady = false;
  let busyLoading = false;

  let currentResult = null;
  let currentAudioBuffer = null;
  let lastLoadedKey = "";
  let manualOverrides = new Map();

  // Playback State
  let isPlaying = false;
  let activeSourceNode = null;
  let playStartCtxTime = 0;
  let playOffsetSec = 0;
  let rafId = 0;
  const visualStateBag = { lastVideoTime: -1, lastSpanTime: -1, lastSpeaker: "mario", lastTf2Beat: -1, lastFrameIdx: -1 };

  // DOM References
  const canvas = document.getElementById("viewport");
  const ctx = canvas.getContext("2d");
  const stageArea = document.getElementById("stage-area");
  const phonemeBar = document.getElementById("phoneme-bar");
  const dialogueInput = document.getElementById("dialogue-input");
  const btnLoad = document.getElementById("btn-load");
  const btnPlay = document.getElementById("btn-play");
  const seekSlider = document.getElementById("seek-slider");
  const timeReadout = document.getElementById("time-readout");
  const menuStatus = document.getElementById("menu-status");

  // ---------- Settings Persistence ----------
  function loadSavedSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("mariotalk_settings_v1");
      if (raw) {
        const parsed = { ...window.MarioSynth.DEFAULT_SETTINGS, ...JSON.parse(raw) };
        if (!VOICE_CATALOG[parsed.voice]) parsed.voice = "mario";
        return parsed;
      }
    } catch (_) {}
    return { ...window.MarioSynth.DEFAULT_SETTINGS };
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function ensureAudioContext() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC({ sampleRate: masterSampleRate });
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function setStatus(msg) {
    menuStatus.textContent = msg || "";
  }

  function formatTime(sec) {
    return Math.max(0, sec || 0).toFixed(2);
  }

  function updateTimeDisplay(cur, total) {
    timeReadout.textContent = `${formatTime(cur)} / ${formatTime(total)}`;
  }

  async function decodeAudioArrayBuffer(ab) {
    const ac = ensureAudioContext();
    const decoded = await ac.decodeAudioData(ab.slice(0));
    let pcm;
    if (decoded.numberOfChannels === 1) {
      pcm = new Float32Array(decoded.getChannelData(0));
    } else {
      const L = decoded.getChannelData(0);
      const R = decoded.getChannelData(1);
      pcm = new Float32Array(L.length);
      for (let i = 0; i < L.length; i++) pcm[i] = 0.5 * (L[i] + R[i]);
    }
    return { pcm, sampleRate: decoded.sampleRate, audioBuffer: decoded };
  }

  async function decodeStereoAudioArrayBuffer(ab) {
    const ac = ensureAudioContext();
    const decoded = await ac.decodeAudioData(ab.slice(0));
    const L = new Float32Array(decoded.getChannelData(0));
    const R = decoded.numberOfChannels >= 2 ? new Float32Array(decoded.getChannelData(1)) : new Float32Array(L);
    return { left: L, right: R, sampleRate: decoded.sampleRate, duration: decoded.duration, audioBuffer: decoded };
  }

  // ---------- Built-in Hotel Mario Startup Load ----------
  async function initHotelMarioAuto() {
    btnLoad.disabled = true;
    setStatus("Loading Hotel Mario media...");
    try {
      const [audioResp, videoResp] = await Promise.all([
        fetch(encodeURI(VOCALS_URL)),
        fetch(encodeURI(VIDEO_URL))
      ]);
      if (!audioResp.ok || !videoResp.ok) throw new Error(`HTTP ${audioResp.status} / ${videoResp.status}`);
      const [audioAb, videoAb] = await Promise.all([audioResp.arrayBuffer(), videoResp.arrayBuffer()]);
      await finishHotelMarioInit(audioAb, videoAb);
      // If user previously saved another voice (e.g. morshu or heavy), preload it cleanly too!
      if (settings.voice !== "mario" && settings.voice !== "luigi") {
        await ensureVoiceLoaded(settings.voice);
      }
      renderIdleFrame();
    } catch (err) {
      console.warn("Auto-load failed (likely file:// protocol):", err);
      setStatus("Select media files...");
      btnLoad.disabled = false;
      drawPlaceholderCanvas("Select Intro [vocals].mp3 & video playing.mp4\n(or run Start Mario Talk.bat)");
      openModal("modal-media");
    }
  }

  async function finishHotelMarioInit(audioAb, videoAb) {
    setStatus("Decoding vocals...");
    const { pcm, sampleRate } = await decodeAudioArrayBuffer(audioAb);
    setStatus("Indexing video frames...");
    const info = await hotelMarioVideoEngine.loadFromArrayBuffer(videoAb, (p) => {
      setStatus(`Indexing video frames... ${Math.round(p * 100)}%`);
    }, 7.05);

    const corp = window.MARIO_CORPUS;
    voicePacks.set("mario", {
      id: "mario", pcm, sampleRate, baseF0: 186.0,
      utterances: corp.mario.utterances, tokens: corp.mario.tokens
    });
    voicePacks.set("luigi", {
      id: "luigi", pcm, sampleRate, baseF0: 256.0,
      utterances: corp.luigi.utterances, tokens: corp.luigi.tokens
    });
    visualManager.registerMp4("mario", hotelMarioVideoEngine, corp.visuals.mario, corp.visuals.videoOffset, 7.05);
    visualManager.registerMp4("luigi", hotelMarioVideoEngine, corp.visuals.luigi, corp.visuals.videoOffset, 7.05);

    window.MarioG2P.ensureDict();
    baseMediaReady = true;
    btnLoad.disabled = false;
    setStatus("");
    console.log(`Mario Talk ready! Hotel Mario video: ${info.mode} (${info.uniqueFrames} unique frames)`);
    renderIdleFrame();
    window.dispatchEvent(new CustomEvent("mariotalk:baseready"));
  }

  // ---------- Lazy Multi-Character Voice Pack Loader (Morshu + All 8 TF2 Mercenaries) ----------
  async function ensureVoiceLoaded(speakerId) {
    const id = VOICE_CATALOG[speakerId] ? speakerId : "mario";
    if (VOICE_CATALOG[id].type === "custom") return voicePacks.has(id);
    if (voicePacks.has(id) && visualManager.has(id)) return true;
    if (VOICE_CATALOG[id].type === "builtin") {
      return baseMediaReady;
    }
    if (loadingPromises.has(id)) return await loadingPromises.get(id);

    const p = (async () => {
      const label = VOICE_CATALOG[id].label;
      setStatus(`Loading ${label}...`);
      try {
        const corpResp = await fetch(encodeURI(VOICE_CATALOG[id].corpusUrl));
        if (!corpResp.ok) throw new Error(`HTTP ${corpResp.status} for ${VOICE_CATALOG[id].corpusUrl}`);
        const packJson = await corpResp.json();

        // Fetch audio & visual asset in parallel!
        const audioFetch = fetch(encodeURI(packJson.audioUrl)).then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status} for ${packJson.audioUrl}`);
          return r.arrayBuffer();
        });

        let visualPromise;
        if (packJson.videoType === "mp4") {
          const minSec = (typeof packJson.videoMinSec === "number") ? packJson.videoMinSec : 0;
          const vEng = new window.MarioVideoEngine(minSec);
          visualPromise = fetch(encodeURI(packJson.videoUrl))
            .then(r => {
              if (!r.ok) throw new Error(`HTTP ${r.status} for ${packJson.videoUrl}`);
              return r.arrayBuffer();
            })
            .then(ab => vEng.loadFromArrayBuffer(ab, (prog) => {
              setStatus(`Loading ${label} video... ${Math.round(prog * 100)}%`);
            }, minSec))
            .then(() => {
              visualManager.registerMp4(id, vEng, packJson.visuals, 0, minSec);
            });
        } else if (packJson.videoType === "spritesheet" && packJson.frameSheet) {
          const sheetEng = new window.TF2FrameSheetEngine(packJson.frameSheet);
          visualPromise = sheetEng.load().then(() => {
            visualManager.registerSpriteSheet(id, sheetEng);
          });
        } else {
          visualPromise = Promise.resolve();
        }

        const [audioAb] = await Promise.all([audioFetch, visualPromise]);
        setStatus(`Decoding ${label} audio...`);
        const { pcm, sampleRate } = await decodeAudioArrayBuffer(audioAb);

        voicePacks.set(id, {
          id,
          pcm,
          sampleRate,
          baseF0: packJson.baseF0 || 150.0,
          utterances: packJson.utterances,
          tokens: packJson.tokens
        });

        console.log(`Loaded voice pack "${label}": ${packJson.tokens.length} tokens, ${(pcm.length / sampleRate).toFixed(1)}s audio`);
        setStatus("");
        return true;
      } catch (err) {
        console.error(`Failed to load voice pack ${id}:`, err);
        setStatus("");
        alert(`Could not load ${label} voice pack (${err.message}). Make sure you launch Mario Talk via Start Mario Talk.bat.`);
        return false;
      } finally {
        loadingPromises.delete(id);
      }
    })();

    loadingPromises.set(id, p);
    return await p;
  }

  function drawPlaceholderCanvas(msg) {
    ctx.fillStyle = "#f5f5f5";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#444444";
    ctx.font = "14px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign = "center";
    const lines = msg.split("\n");
    lines.forEach((line, i) => {
      ctx.fillText(line, canvas.width / 2, canvas.height / 2 + (i - (lines.length - 1) / 2) * 22);
    });
  }

  function renderIdleFrame() {
    visualManager.drawIdle(ctx, canvas.width, canvas.height, settings.voice);
  }

  // ---------- Synthesis (Load) ----------
  async function runLoad(keepOverrides) {
    if (busyLoading) return false;
    if (!baseMediaReady) {
      openModal("modal-media");
      return false;
    }
    stopPlayback(false);
    const text = dialogueInput.value.trim();
    if (!text) return false;

    busyLoading = true;
    btnLoad.disabled = true;
    try {
      // Determine all speakers used in this dialogue (active voice + any inline [character] tags!)
      const needed = window.MarioG2P.getRequiredSpeakers(text, settings.voice, settings.allowSpeakerTags);
      for (const spk of needed) {
        const ok = await ensureVoiceLoaded(spk);
        if (!ok) return false;
      }

      const loadKey = settings.voice + "|" + text;
      if (!keepOverrides || loadKey !== lastLoadedKey) {
        manualOverrides.clear();
      }
      lastLoadedKey = loadKey;

      setStatus("Mixing...");
      // Let browser paint status before synthesis
      await new Promise(r => setTimeout(r, 0));

      const t0 = performance.now();
      const res = window.MarioSynth.synthesize(
        text,
        voicePacks,
        masterSampleRate,
        settings,
        manualOverrides
      );
      const elapsed = Math.round(performance.now() - t0);
      currentResult = res;

      const ac = ensureAudioContext();
      const abuf = ac.createBuffer(1, Math.max(1, res.pcm.length), res.sampleRate);
      abuf.getChannelData(0).set(res.pcm);
      currentAudioBuffer = abuf;

      playOffsetSec = 0;
      seekSlider.min = 0;
      seekSlider.max = Math.max(0.01, res.duration);
      seekSlider.value = 0;
      seekSlider.disabled = false;
      btnPlay.disabled = false;
      btnPlay.textContent = "Play";
      updateTimeDisplay(0, res.duration);

      const activeLabel = VOICE_CATALOG[settings.voice]?.label || settings.voice;
      phonemeBar.textContent = `[${activeLabel.toUpperCase()}] (${res.spans.length} units, ${elapsed}ms): ${res.phonemeSummary}`;
      visualStateBag.lastVideoTime = -1;
      visualStateBag.lastSpanTime = -1;
      visualStateBag.lastTf2Beat = -1;
      visualStateBag.lastFrameIdx = -1;
      renderAtTime(0, false);
      setStatus("");
      refreshInspectorTable();
      return true;
    } catch (err) {
      console.error("Synthesis failed:", err);
      setStatus("Mix error");
      alert("Error synthesizing dialogue: " + err.message);
      return false;
    } finally {
      busyLoading = false;
      btnLoad.disabled = false;
    }
  }

  // ---------- Playback Engine ----------
  function renderAtTime(t, playing) {
    visualManager.renderAtTime(ctx, canvas.width, canvas.height, t, currentResult, settings, playing, visualStateBag);
  }

  async function startPlayback() {
    if (!currentAudioBuffer || !currentResult) {
      const ok = await runLoad(true);
      if (!ok) return;
    }
    const ac = ensureAudioContext();
    if (playOffsetSec >= currentResult.duration - 0.03) {
      playOffsetSec = 0;
    }
    stopSourceOnly();

    const src = ac.createBufferSource();
    src.buffer = currentAudioBuffer;
    src.connect(ac.destination);
    activeSourceNode = src;
    playStartCtxTime = ac.currentTime - playOffsetSec;
    isPlaying = true;
    btnPlay.textContent = "Stop";

    src.onended = () => {
      if (activeSourceNode === src && isPlaying) {
        isPlaying = false;
        activeSourceNode = null;
        playOffsetSec = 0;
        seekSlider.value = 0;
        btnPlay.textContent = "Play";
        updateTimeDisplay(0, currentResult.duration);
        cancelAnimationFrame(rafId);
        renderIdleFrame();
      }
    };

    src.start(0, playOffsetSec);
    visualStateBag.lastSpanTime = -1;
    visualStateBag.lastTf2Beat = -1;
    tickPlayback();
  }

  function stopSourceOnly() {
    if (activeSourceNode) {
      try {
        activeSourceNode.onended = null;
        activeSourceNode.stop();
        activeSourceNode.disconnect();
      } catch (_) {}
      activeSourceNode = null;
    }
    cancelAnimationFrame(rafId);
  }

  function stopPlayback(resetToZero = true) {
    isPlaying = false;
    stopSourceOnly();
    btnPlay.textContent = "Play";
    if (resetToZero && currentResult) {
      playOffsetSec = 0;
      seekSlider.value = 0;
      updateTimeDisplay(0, currentResult.duration);
      renderIdleFrame();
    }
  }

  function tickPlayback() {
    if (!isPlaying || !audioCtx || !currentResult) return;
    const cur = Math.min(currentResult.duration, Math.max(0, audioCtx.currentTime - playStartCtxTime));
    playOffsetSec = cur;
    seekSlider.value = cur;
    updateTimeDisplay(cur, currentResult.duration);
    renderAtTime(cur, true);
    rafId = requestAnimationFrame(tickPlayback);
  }

  function playSoloSpan(span) {
    const pack = voicePacks.get(span.srcSpeaker);
    if (!pack || !pack.pcm) return;
    const ac = ensureAudioContext();
    const sr = pack.sampleRate || masterSampleRate;
    const i0 = Math.max(0, Math.floor(span.srcStart * sr));
    const i1 = Math.min(pack.pcm.length, Math.ceil(span.srcEnd * sr));
    if (i1 <= i0) return;
    const seg = pack.pcm.subarray(i0, i1);
    const ab = ac.createBuffer(1, seg.length, sr);
    ab.getChannelData(0).set(seg);
    const src = ac.createBufferSource();
    src.buffer = ab;
    src.connect(ac.destination);
    src.start();
  }

  // ---------- Classic Desktop Menu Bar Behavior ----------
  const menuRoots = Array.from(document.querySelectorAll(".menu-root"));
  let openMenuRoot = null;

  function closeAllMenus() {
    menuRoots.forEach(r => r.classList.remove("open"));
    openMenuRoot = null;
  }

  menuRoots.forEach(root => {
    const trigger = root.querySelector(".menu-trigger");
    const hasDropdown = !!root.querySelector(".menu-dropdown");
    trigger.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (!hasDropdown) { closeAllMenus(); return; }
      if (openMenuRoot === root) closeAllMenus();
      else {
        closeAllMenus();
        root.classList.add("open");
        openMenuRoot = root;
      }
    });
    trigger.addEventListener("mouseenter", () => {
      if (openMenuRoot && openMenuRoot !== root && hasDropdown) {
        closeAllMenus();
        root.classList.add("open");
        openMenuRoot = root;
      }
    });
  });

  document.addEventListener("mousedown", (e) => {
    if (!e.target.closest(".menubar")) closeAllMenus();
  });

  // ---------- Modal Helpers ----------
  function openModal(id) {
    closeAllMenus();
    document.getElementById(id).classList.add("open");
  }

  function closeModal(id) {
    document.getElementById(id).classList.remove("open");
  }

  document.querySelectorAll("[data-close]").forEach(btn => {
    btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
  });

  document.addEventListener("keydown", async (e) => {
    if (e.key === "Escape") {
      closeAllMenus();
      ["modal-settings", "modal-inspector", "modal-about", "modal-media", "modal-dlc"].forEach(closeModal);
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if (await runLoad(true)) startPlayback();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "m") {
      e.preventDefault();
      handleExport("mp3");
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
      e.preventDefault();
      handleExport("mp4");
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
      e.preventDefault();
      refreshInspectorTable();
      openModal("modal-inspector");
    } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      e.preventDefault();
      syncSettingsUI();
      openModal("modal-settings");
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
      e.preventDefault();
      document.getElementById("file-txt-input").click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveTextFile();
    }
  });

  // ---------- Voice Switching ----------
  async function selectVoice(voiceId) {
    if (!VOICE_CATALOG[voiceId]) return;
    settings.voice = voiceId;
    saveSettings();
    syncSettingsUI();
    if (baseMediaReady) {
      await ensureVoiceLoaded(voiceId);
      if (!isPlaying) renderIdleFrame();
    }
  }

  document.querySelectorAll("[data-voice]").forEach(btn => {
    btn.addEventListener("click", () => {
      closeAllMenus();
      selectVoice(btn.getAttribute("data-voice"));
    });
  });

  // ---------- Settings Dialog Binding ----------
  const RANGE_FORMATTERS = {
    contiguousBonus: v => v.toFixed(1),
    coarticWeight: v => v.toFixed(1),
    qualityWeight: v => v.toFixed(2),
    varietyPenalty: v => v.toFixed(2),
    randomness: v => Math.round(v * 100) + "%",
    pitchMatch: v => Math.round(v * 100) + "%",
    pitchShiftSemitones: v => (v > 0 ? "+" : "") + v.toFixed(1) + " st",
    prosodyStrength: v => Math.round(v * 100) + "%",
    emphasisBoost: v => Math.round(v * 100) + "%",
    vibratoAmount: v => Math.round(v * 100) + "%",
    speed: v => v.toFixed(2) + "x",
    durationNorm: v => Math.round(v * 100) + "%",
    crossfadeMs: v => v + " ms",
    stopClosureMs: v => v + " ms",
    wordGapMs: v => v + " ms",
    commaPauseMs: v => v + " ms",
    periodPauseMs: v => v + " ms",
    questionPauseMs: v => v + " ms",
    newlinePauseMs: v => v + " ms",
    loudnessLeveling: v => Math.round(v * 100) + "%",
    consonantBoostDb: v => (v > 0 ? "+" : "") + v.toFixed(1) + " dB",
    presenceEq: v => Math.round(v * 100) + "%",
    highPassHz: v => v + " Hz",
    masterGainDb: v => (v > 0 ? "+" : "") + v.toFixed(1) + " dB",
    minVisualCutMs: v => v + " ms",
    avSyncOffsetMs: v => (v > 0 ? "+" : "") + v + " ms"
  };

  const SELECT_KEYS = ["voice", "luigiMode", "mixMode", "pitchMode", "videoMode", "idleBehavior", "mp3Bitrate", "mp4Fps", "mp4BitrateMbps"];
  const CHECK_KEYS = ["crossWordPhrases", "allowSpeakerTags", "smartCrossfade", "preBoundaryLengthen", "softLimiter", "zeroCrossSnap"];

  function syncVoiceMenuChecks() {
    document.querySelectorAll("[data-vchk]").forEach(el => {
      el.innerHTML = el.getAttribute("data-vchk") === settings.voice ? "&#9679;" : "";
    });
    document.getElementById("chk-tags").innerHTML = settings.allowSpeakerTags ? "&#10003;" : "";
  }

  function syncSettingsUI() {
    for (const [key, fmt] of Object.entries(RANGE_FORMATTERS)) {
      const el = document.getElementById("set-" + key);
      const valEl = document.getElementById("val-" + key);
      if (el) el.value = settings[key];
      if (valEl) valEl.textContent = fmt(Number(settings[key]));
    }
    for (const key of SELECT_KEYS) {
      const el = document.getElementById("set-" + key);
      if (el) el.value = String(settings[key]);
    }
    for (const key of CHECK_KEYS) {
      const el = document.getElementById("set-" + key);
      if (el) el.checked = !!settings[key];
    }
    syncVoiceMenuChecks();
  }

  for (const [key, fmt] of Object.entries(RANGE_FORMATTERS)) {
    const el = document.getElementById("set-" + key);
    const valEl = document.getElementById("val-" + key);
    if (!el) continue;
    el.addEventListener("input", () => {
      const num = parseFloat(el.value);
      settings[key] = num;
      if (valEl) valEl.textContent = fmt(num);
      saveSettings();
    });
  }
  for (const key of SELECT_KEYS) {
    const el = document.getElementById("set-" + key);
    if (!el) continue;
    el.addEventListener("change", () => {
      const numericKeys = new Set(["mp3Bitrate", "mp4Fps", "mp4BitrateMbps"]);
      const val = numericKeys.has(key) ? parseFloat(el.value) : el.value;
      if (key === "voice") {
        selectVoice(val);
      } else {
        settings[key] = val;
        saveSettings();
        syncVoiceMenuChecks();
      }
    });
  }
  for (const key of CHECK_KEYS) {
    const el = document.getElementById("set-" + key);
    if (!el) continue;
    el.addEventListener("change", () => {
      settings[key] = el.checked;
      saveSettings();
      syncVoiceMenuChecks();
    });
  }

  document.querySelectorAll("#settings-tabs .qt-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#settings-tabs .qt-tab").forEach(t => t.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(tab.getAttribute("data-tab")).classList.add("active");
    });
  });

  document.getElementById("set-preset").addEventListener("change", (e) => {
    const p = window.MarioSynth.PRESETS[e.target.value];
    if (!p) return;
    const keepVoice = settings.voice;
    settings = { ...p.values, voice: keepVoice };
    saveSettings();
    syncSettingsUI();
  });

  document.getElementById("btn-reroll-seed").addEventListener("click", () => {
    settings.seed = (Math.random() * 1e9) | 0;
    if (settings.randomness < 0.15) settings.randomness = 0.28;
    saveSettings();
    syncSettingsUI();
    if (baseMediaReady && dialogueInput.value.trim()) runLoad(false);
  });

  document.getElementById("btn-reset-settings").addEventListener("click", () => {
    const keepVoice = settings.voice;
    settings = { ...window.MarioSynth.DEFAULT_SETTINGS, voice: keepVoice };
    document.getElementById("set-preset").value = "godlike";
    saveSettings();
    syncSettingsUI();
  });

  document.getElementById("btn-apply-settings").addEventListener("click", () => {
    closeModal("modal-settings");
    if (baseMediaReady && dialogueInput.value.trim()) runLoad(false);
  });

  // ---------- Mix Inspector Dialog ----------
  function refreshInspectorTable() {
    const tbody = document.getElementById("inspector-tbody");
    const summary = document.getElementById("inspector-summary");
    tbody.innerHTML = "";
    if (!currentResult || !currentResult.spans.length) {
      summary.textContent = "Click Load first to inspect and tweak individual spliced clips.";
      return;
    }
    const spans = currentResult.spans;
    summary.textContent = `${spans.length} synthesized units | Total: ${currentResult.duration.toFixed(2)}s | Default Voice: ${(VOICE_CATALOG[settings.voice]?.label || settings.voice).toUpperCase()}`;

    for (const sp of spans) {
      const tr = document.createElement("tr");
      if (sp.borrowed) tr.className = "borrowed";
      const ov = manualOverrides.get(sp.spanIndex) || {};

      let takeCellHtml = "";
      if (sp.phonemes.length === 1 && sp.alts && sp.alts.length > 1) {
        const opts = sp.alts.map((a, idx) => {
          const sel = (Math.abs(a.t0 - sp.srcStart) < 0.004 && a.utt === sp.utt) ? "selected" : "";
          const durMs = Math.round((a.t1 - a.t0) * 1000);
          return `<option value="${idx}" ${sel}>${a.word} (${a.utt}, ${durMs}ms)</option>`;
        }).join("");
        takeCellHtml = `<select class="qt-select ins-take" style="height:20px;font-size:11px;max-width:170px;">${opts}</select>`;
      } else {
        const tag = sp.borrowed ? " [pitch-matched]" : "";
        takeCellHtml = `<b>${sp.srcWord}</b> (${sp.utt})${tag}`;
      }

      const durMs = Math.round((sp.outEnd - sp.outStart) * 1000);
      tr.innerHTML = `
        <td>${sp.spanIndex + 1}</td>
        <td>${escapeHtml(sp.displayWord)}</td>
        <td style="font-family:Consolas,monospace;">${sp.phonemes.join(" ")}</td>
        <td>${takeCellHtml}</td>
        <td>${durMs}ms</td>
        <td><input type="number" class="inspector-num ins-pitch" step="0.5" min="-12" max="12" value="${ov.pitchSemitones ?? sp.manualPitch ?? 0}"></td>
        <td><input type="number" class="inspector-num ins-speed" step="0.05" min="0.5" max="2.0" value="${ov.speedScale ?? sp.manualSpeed ?? 1}"></td>
        <td><input type="number" class="inspector-num ins-gain" step="0.5" min="-12" max="12" value="${ov.gainDb ?? sp.manualGainDb ?? 0}"></td>
        <td><button type="button" class="inspector-mini-btn ins-solo">&#9654;</button></td>
      `;

      const takeSel = tr.querySelector(".ins-take");
      const pitchIn = tr.querySelector(".ins-pitch");
      const speedIn = tr.querySelector(".ins-speed");
      const gainIn = tr.querySelector(".ins-gain");
      const soloBtn = tr.querySelector(".ins-solo");

      const writeOverride = () => {
        const cur = manualOverrides.get(sp.spanIndex) || {};
        cur.pitchSemitones = parseFloat(pitchIn.value) || 0;
        cur.speedScale = parseFloat(speedIn.value) || 1;
        cur.gainDb = parseFloat(gainIn.value) || 0;
        if (takeSel) {
          const alt = sp.alts[parseInt(takeSel.value, 10)];
          if (alt) cur.altToken = alt;
        }
        manualOverrides.set(sp.spanIndex, cur);
      };

      if (takeSel) takeSel.addEventListener("change", writeOverride);
      pitchIn.addEventListener("change", writeOverride);
      speedIn.addEventListener("change", writeOverride);
      gainIn.addEventListener("change", writeOverride);
      soloBtn.addEventListener("click", () => playSoloSpan(sp));
      tbody.appendChild(tr);
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  document.getElementById("btn-clear-overrides").addEventListener("click", () => {
    manualOverrides.clear();
    if (baseMediaReady && dialogueInput.value.trim()) runLoad(false);
  });

  document.getElementById("btn-apply-inspector").addEventListener("click", () => {
    if (baseMediaReady && dialogueInput.value.trim()) runLoad(true);
  });

  // ---------- Export Actions (MP3, MP4, WAV) ----------
  async function handleExport(kind) {
    closeAllMenus();
    if (activeMode !== "classic") {
      const ctrl = modeControllers.get(activeMode);
      if (ctrl && typeof ctrl.onExport === "function") {
        ctrl.onExport(kind);
        return;
      }
    }
    if (!baseMediaReady) { openModal("modal-media"); return; }
    const text = dialogueInput.value.trim();
    if (!text) { alert("Please type some dialogue first!"); return; }
    const expectedKey = settings.voice + "|" + text;
    if (!currentResult || lastLoadedKey !== expectedKey) {
      const ok = await runLoad(true);
      if (!ok) return;
    }
    stopPlayback(false);

    if (kind === "wav") {
      window.MarioExporter.exportWAV(currentResult.pcm, currentResult.sampleRate, text, settings.voice);
      return;
    }

    const titleEl = document.getElementById("export-title");
    const statusEl = document.getElementById("export-status");
    const fillEl = document.getElementById("export-fill");
    titleEl.textContent = kind === "mp3" ? "Saving Dialogue as MP3..." : "Saving Dialogue as MP4...";
    statusEl.textContent = "Starting export...";
    fillEl.style.width = "0%";
    openModal("modal-export");

    try {
      const onProg = (frac, msg) => {
        fillEl.style.width = Math.round(frac * 100) + "%";
        if (msg) statusEl.textContent = msg;
      };
      if (kind === "mp3") {
        await window.MarioExporter.exportMP3(
          currentResult.pcm, currentResult.sampleRate, settings.mp3Bitrate, text, settings.voice, onProg
        );
      } else {
        await window.MarioExporter.exportMP4(
          currentResult, visualManager, settings, text, onProg
        );
      }
      setTimeout(() => closeModal("modal-export"), 220);
    } catch (err) {
      closeModal("modal-export");
      console.error("Export error:", err);
      alert(`Export failed: ${err.message}`);
    }
  }

  function saveTextFile() {
    const blob = new Blob([dialogueInput.value], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mario_talk_script.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Wire All Menu & Button Handlers ----------
  document.getElementById("act-save-mp3").addEventListener("click", () => handleExport("mp3"));
  document.getElementById("act-save-mp4").addEventListener("click", () => handleExport("mp4"));
  document.getElementById("act-save-wav").addEventListener("click", () => handleExport("wav"));
  document.getElementById("act-open-txt").addEventListener("click", () => {
    closeAllMenus();
    document.getElementById("file-txt-input").click();
  });
  document.getElementById("act-save-txt").addEventListener("click", () => {
    closeAllMenus();
    saveTextFile();
  });
  document.getElementById("act-load-media").addEventListener("click", () => openModal("modal-media"));

  document.getElementById("act-toggle-video").addEventListener("click", () => {
    closeAllMenus();
    const hidden = stageArea.classList.toggle("hidden");
    document.getElementById("chk-video").innerHTML = hidden ? "" : "&#10003;";
  });
  document.getElementById("act-toggle-phonemes").addEventListener("click", () => {
    closeAllMenus();
    const vis = phonemeBar.classList.toggle("visible");
    document.getElementById("chk-phonemes").innerHTML = vis ? "&#10003;" : "";
  });
  document.getElementById("act-open-inspector").addEventListener("click", () => {
    refreshInspectorTable();
    openModal("modal-inspector");
  });

  document.getElementById("act-toggle-tags").addEventListener("click", () => {
    closeAllMenus();
    settings.allowSpeakerTags = !settings.allowSpeakerTags;
    saveSettings();
    syncSettingsUI();
  });

  document.getElementById("act-open-settings").addEventListener("click", () => {
    syncSettingsUI();
    openModal("modal-settings");
  });
  document.getElementById("act-open-about").addEventListener("click", () => openModal("modal-about"));

  btnLoad.addEventListener("click", () => { runLoad(false); });
  btnPlay.addEventListener("click", () => {
    if (isPlaying) stopPlayback(false);
    else startPlayback();
  });

  seekSlider.addEventListener("input", () => {
    if (!currentResult) return;
    const t = parseFloat(seekSlider.value) || 0;
    playOffsetSec = t;
    updateTimeDisplay(t, currentResult.duration);
    renderAtTime(t, true);
    if (isPlaying) startPlayback();
  });

  document.getElementById("file-txt-input").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    dialogueInput.value = await f.text();
    e.target.value = "";
  });

  const mediaInput = document.getElementById("file-media-input");
  document.getElementById("btn-pick-media").addEventListener("click", () => mediaInput.click());
  mediaInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    const mp3 = files.find(f => /\.mp3$/i.test(f.name) || f.type.startsWith("audio/"));
    const mp4 = files.find(f => /\.mp4$/i.test(f.name) || f.type.startsWith("video/"));
    if (!mp3 || !mp4) {
      alert("Please select BOTH Intro [vocals].mp3 AND video playing.mp4 together (hold Ctrl while clicking both files).");
      return;
    }
    closeModal("modal-media");
    try {
      const [audioAb, videoAb] = await Promise.all([mp3.arrayBuffer(), mp4.arrayBuffer()]);
      await finishHotelMarioInit(audioAb, videoAb);
    } catch (err) {
      alert("Failed to load selected media files: " + err.message);
    }
  });

  // ---------- Multi-Mode Hub (Classic, YTP Maker, Lyric Replacer, Choicer Voicer) ----------
  let activeMode = "classic";
  const modeControllers = new Map();

  function setMode(modeId) {
    const valid = ["classic", "ytp", "lyrics", "choicer"];
    if (!valid.includes(modeId)) modeId = "classic";
    if (activeMode === modeId) {
      closeAllMenus();
      return;
    }
    // Pause playback in outgoing mode
    if (activeMode === "classic") {
      stopPlayback(false);
    } else {
      const prevCtrl = modeControllers.get(activeMode);
      if (prevCtrl && typeof prevCtrl.onDeactivate === "function") prevCtrl.onDeactivate();
    }

    activeMode = modeId;
    document.querySelectorAll(".mode-view").forEach(el => {
      el.classList.toggle("active", el.id === "mode-" + modeId);
    });
    document.querySelectorAll("[data-mchk]").forEach(el => {
      el.innerHTML = el.getAttribute("data-mchk") === modeId ? "&#9679;" : "";
    });
    const badge = document.getElementById("mode-badge");
    const modeNames = {
      classic: "Classic Line Maker",
      ytp: "YTP Maker & Editor",
      lyrics: "Lyric Replacer & MV",
      choicer: "Choicer Voicer"
    };
    if (badge) badge.textContent = modeId === "classic" ? "" : ("Mode: " + modeNames[modeId]);
    if (baseMediaReady) setStatus("");
    closeAllMenus();

    const nextCtrl = modeControllers.get(modeId);
    if (nextCtrl && typeof nextCtrl.onActivate === "function") nextCtrl.onActivate();
    else if (modeId === "classic") renderIdleFrame();
  }

  document.querySelectorAll("[data-mode]").forEach(btn => {
    btn.addEventListener("click", () => setMode(btn.getAttribute("data-mode")));
  });

  // ---------- Dynamic DLC / Imported Voice Pack Registry (Works Everywhere Except Online Multiplayer!) ----------
  function refreshCustomVoiceMenus() {
    // 1. Update top Voice dropdown menu
    const slot = document.getElementById("voice-menu-custom-slot");
    if (slot) {
      if (customVoices.size === 0) {
        slot.innerHTML = "";
      } else {
        let html = `<div class="menu-sep"></div><div class="menu-group-label">DLC / Extra Voice Packs (Local)</div>`;
        for (const cv of customVoices.values()) {
          html += `<button class="menu-item" data-voice="${escapeHtml(cv.id)}" type="button">` +
                  `<span class="check" data-vchk="${escapeHtml(cv.id)}"></span>` +
                  `<span>${escapeHtml(cv.label)} (DLC)</span></button>`;
        }
        slot.innerHTML = html;
        slot.querySelectorAll("[data-voice]").forEach(btn => {
          btn.addEventListener("click", () => {
            closeAllMenus();
            selectVoice(btn.getAttribute("data-voice"));
          });
        });
      }
    }

    // 2. Update Settings Active Voice dropdown
    const setVoiceSel = document.getElementById("set-voice");
    if (setVoiceSel) {
      const oldGroup = setVoiceSel.querySelector('optgroup[data-custom-group="1"]');
      if (oldGroup) oldGroup.remove();
      if (customVoices.size > 0) {
        const og = document.createElement("optgroup");
        og.label = "DLC / Extra Voice Packs (Local)";
        og.setAttribute("data-custom-group", "1");
        for (const cv of customVoices.values()) {
          const opt = document.createElement("option");
          opt.value = cv.id;
          opt.textContent = `${cv.label} (DLC — ${cv.wordCount || 0} words)`;
          og.appendChild(opt);
        }
        setVoiceSel.appendChild(og);
      }
      setVoiceSel.value = settings.voice;
    }

    syncVoiceMenuChecks();
    window.dispatchEvent(new CustomEvent("mariotalk:voiceschanged"));
  }

  function registerCustomVoice(spec) {
    if (!spec || !spec.id || !spec.pcm || !spec.tokens) {
      throw new Error("Invalid DLC voice payload");
    }
    const id = spec.id;
    const label = String(spec.label || id).trim();
    const tag = String(spec.tag || id.replace(/^(dlc_|custom_)/, "")).toLowerCase().replace(/[^a-z0-9_]/g, "");

    // Dispose prior visual engine if overwriting an existing DLC character
    visualManager.unregister(id);

    VOICE_CATALOG[id] = { label, type: "dlc", isCustom: true, isDlc: true, tag };
    voicePacks.set(id, {
      id,
      pcm: spec.pcm,
      sampleRate: spec.sampleRate || masterSampleRate,
      baseF0: spec.baseF0 || 160,
      utterances: spec.utterances || [],
      tokens: spec.tokens || [],
      isCustom: true,
      isDlc: true
    });

    if (spec.visualKind === "images" && spec.imageEngine) {
      visualManager.registerCustomImages(id, spec.imageEngine);
    } else if (spec.videoEngine) {
      visualManager.registerMp4(id, spec.videoEngine, spec.visuals || { idle: 0, visemes: { open: [0], closed: [0], round: [0], smile: [0] } }, 0, 0);
    }

    if (window.MarioG2P && window.MarioG2P.SPEAKER_ALIASES) {
      const canClaimAlias = (k) => {
        if (!k) return false;
        const cur = window.MarioG2P.SPEAKER_ALIASES[k];
        return !cur || (VOICE_CATALOG[cur] && VOICE_CATALOG[cur].isCustom);
      };
      if (canClaimAlias(id.toLowerCase())) window.MarioG2P.SPEAKER_ALIASES[id.toLowerCase()] = id;
      if (canClaimAlias(tag)) window.MarioG2P.SPEAKER_ALIASES[tag] = id;
      const labelKey = label.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (canClaimAlias(labelKey)) window.MarioG2P.SPEAKER_ALIASES[labelKey] = id;
    }

    customVoices.set(id, {
      id,
      label,
      group: spec.group || "DLC Voice Packs",
      tag,
      isCustom: true,
      isDlc: true,
      wordCount: spec.wordCount || 0,
      tokenCount: (spec.tokens || []).length,
      visualKind: spec.visualKind || "video",
      videoBlobs: spec.videoBlobs || null
    });

    refreshCustomVoiceMenus();
    if (activeMode === "classic" && settings.voice === id && !isPlaying) renderIdleFrame();
  }

  function unregisterCustomVoice(id) {
    if (!customVoices.has(id)) return;
    const info = customVoices.get(id);
    customVoices.delete(id);
    delete VOICE_CATALOG[id];
    voicePacks.delete(id);
    visualManager.unregister(id);

    if (window.MarioG2P && window.MarioG2P.SPEAKER_ALIASES) {
      for (const [k, v] of Object.entries(window.MarioG2P.SPEAKER_ALIASES)) {
        if (v === id) delete window.MarioG2P.SPEAKER_ALIASES[k];
      }
    }
    if (settings.voice === id) {
      settings.voice = "mario";
      saveSettings();
    }
    refreshCustomVoiceMenus();
    if (activeMode === "classic" && !isPlaying) renderIdleFrame();
    setStatus(`Removed DLC voice "${info.label}".`);
  }

  async function ensureVoicesForScript(text, defaultVoice, allowTags = true) {
    const req = window.MarioG2P.getRequiredSpeakers(text, defaultVoice || settings.voice, allowTags);
    for (const spk of req) {
      if (spk === "mario" || spk === "luigi") continue;
      const ok = await ensureVoiceLoaded(spk);
      if (!ok) return false;
    }
    if ((req.includes("mario") || req.includes("luigi")) && !baseMediaReady) {
      // Wait briefly if Hotel Mario is still decoding
      for (let i = 0; i < 40 && !baseMediaReady; i++) {
        await new Promise(r => setTimeout(r, 100));
      }
    }
    return true;
  }

  async function synthesizeLine(text, voiceId, overrideSettings = null) {
    const v = VOICE_CATALOG[voiceId] ? voiceId : settings.voice;
    const allowTags = overrideSettings && typeof overrideSettings.allowSpeakerTags === "boolean"
      ? overrideSettings.allowSpeakerTags : true;
    const ok = await ensureVoicesForScript(text, v, allowTags);
    if (!ok) throw new Error("Failed to load required character voice.");
    const merged = { ...settings, ...(overrideSettings || {}), voice: v, allowSpeakerTags: allowTags };
    return window.MarioSynth.synthesize(text, voicePacks, masterSampleRate, merged, null);
  }

  function buildVoiceSelectOptionsHtml(selectedId = "mario", opts = {}) {
    const includeCustom = opts.includeCustom !== false;
    const groups = [
      { label: "Hotel Mario", ids: ["mario", "luigi"] },
      { label: "CD-i Zelda", ids: ["morshu", "king", "link", "gwonam", "ganon"] },
      { label: "Sonic (AoStH)", ids: ["robotnik", "scratch", "grounder", "coconuts"] },
      { label: "Half-Life 2", ids: ["gman", "breen", "kleiner", "barney", "grigori"] },
      { label: "Left 4 Dead 2", ids: ["coach", "nick"] },
      { label: "Portal 2", ids: ["cave", "glados", "wheatley"] },
      { label: "Plants vs. Zombies", ids: ["zomboss"] },
      { label: "If Undertale Was Realistic", ids: ["papyrus", "sans"] },
      { label: "Team Fortress 2", ids: ["heavy", "soldier", "scout", "demoman", "engineer", "medic", "sniper", "spy"] }
    ];
    if (includeCustom && customVoices.size > 0) {
      groups.unshift({
        label: "DLC / Extra Voice Packs",
        ids: Array.from(customVoices.keys())
      });
    }
    return groups.map(g =>
      `<optgroup label="${escapeHtml(g.label)}">` +
      g.ids.map(id => {
        const lbl = VOICE_CATALOG[id]?.label || id;
        const suffix = VOICE_CATALOG[id]?.isCustom ? " (DLC)" : "";
        return `<option value="${escapeHtml(id)}"${id === selectedId ? " selected" : ""}>${escapeHtml(lbl + suffix)}</option>`;
      }).join("") +
      `</optgroup>`
    ).join("");
  }

  function showExportProgress(title, status, frac = 0) {
    document.getElementById("export-title").textContent = title || "Exporting...";
    document.getElementById("export-status").textContent = status || "Working...";
    document.getElementById("export-fill").style.width = Math.round((frac || 0) * 100) + "%";
    openModal("modal-export");
  }
  function updateExportProgress(frac, status) {
    document.getElementById("export-fill").style.width = Math.round(Math.max(0, Math.min(1, frac || 0)) * 100) + "%";
    if (status) document.getElementById("export-status").textContent = status;
  }
  function hideExportProgress() {
    closeModal("modal-export");
  }

  window.MarioApp = {
    VOICE_CATALOG,
    voicePacks,
    visualManager,
    masterSampleRate,
    getSettings: () => ({ ...settings }),
    selectVoice,
    ensureAudioContext,
    decodeAudioArrayBuffer,
    decodeStereoAudioArrayBuffer,
    ensureVoiceLoaded,
    ensureVoicesForScript,
    synthesizeLine,
    buildVoiceSelectOptionsHtml,
    registerCustomVoice,
    unregisterCustomVoice,
    getCustomVoices: () => Array.from(customVoices.values()),
    isCustomVoice: (id) => !!(VOICE_CATALOG[id] && VOICE_CATALOG[id].isCustom),
    setStatus,
    setMode,
    getMode: () => activeMode,
    closeAllMenus,
    registerModeController: (id, ctrl) => { modeControllers.set(id, ctrl); },
    showExportProgress,
    updateExportProgress,
    hideExportProgress,
    isBaseReady: () => baseMediaReady
  };

  // ---------- Boot ----------
  syncSettingsUI();
  initHotelMarioAuto();

  // Support direct invite/deep-link query params (e.g., ?mode=choicer&room=MT-1234 on GitHub Pages!)
  try {
    const qp = new URLSearchParams(window.location.search);
    const m = qp.get("mode");
    if (m && ["classic", "ytp", "lyrics", "choicer"].includes(m)) {
      setTimeout(() => setMode(m), 50);
    }
  } catch (_) {}
})();
