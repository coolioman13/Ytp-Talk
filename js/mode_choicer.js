// Mario Talk — Mode 4: Choicer Voicer (Singleplayer & GitHub Pages Online Multiplayer)
// Inspired by The Choicer Voicer: generate surprise character memes, match their tone/cadence/energy
// on mic, get judged by real signal-analyzer judges, watch your dub over the character, & export!
// Online Multiplayer uses PeerJS WebRTC P2P (zero backend!) and unlocks on GitHub Pages (*.github.io).

(function (global) {
  "use strict";

  const MEME_LIMITS = {
    short:    { id: "short",    label: "Short Meme (70 chars / 14 words / 6.5s max)",    maxChars: 70,  maxWords: 14, maxSec: 6.5  },
    standard: { id: "standard", label: "Standard Meme (120 chars / 22 words / 10s max)", maxChars: 120, maxWords: 22, maxSec: 10.0 },
    long:     { id: "long",     label: "Long Meme (170 chars / 32 words / 14s max)",     maxChars: 170, maxWords: 32, maxSec: 14.0 }
  };

  const TONE_CARDS = [
    { id: "exact",      name: "MATCH EXACT",        desc: "Match the character's exact rhythm, pitch, and energy!",            speedMul: 1.0,  pitchAdd: 0   },
    { id: "furious",    name: "FURIOUS RAGE",       desc: "Deliver it like you are losing your absolute mind!",                speedMul: 1.08, pitchAdd: 1.5 },
    { id: "villain",    name: "DRAMATIC VILLAIN",   desc: "Over-the-top theatrical cartoon supervillain monologue!",           speedMul: 0.92, pitchAdd: -2  },
    { id: "whisper",    name: "CONSPIRACY WHISPER", desc: "Sneaky, urgent secret whisper — nail the pauses!",                  speedMul: 0.96, pitchAdd: -1  },
    { id: "gameshow",   name: "GAME SHOW HOST",     desc: "Booming retro TV announcer selling a ridiculous prize!",            speedMul: 1.05, pitchAdd: 2   },
    { id: "panic",      name: "TERRIFIED PANIC",    desc: "Breathless frantic panic — keep up with the cadence!",              speedMul: 1.14, pitchAdd: 2.5 },
    { id: "deadpan",    name: "DEADPAN SERIOUS",    desc: "Dead-serious news anchor reading pure nonsense!",                   speedMul: 0.95, pitchAdd: -1.5},
    { id: "hype",       name: "MAXIMUM HYPE",       desc: "Unstoppable cartoon excitement and wild dynamic swings!",           speedMul: 1.10, pitchAdd: 1.5 }
  ];

  // 32 curated surprise YTP/meme challenges spanning all 30 voices!
  const MYSTERY_MEMES = [
    { voice: "mario",    text: "Nice of the princess to invite us over for a picnic, eh Luigi?" },
    { voice: "mario",    text: "Remember, where there is smoke, they pinch back! Check the enclosed instruction book!" },
    { voice: "luigi",    text: "I hope she made lotsa spaghetti! Oh no, Bowser stole all the toasters!" },
    { voice: "morshu",   text: "Lamp oil, rope, bombs? You want it? It is yours my friend, as long as you have enough rupees!" },
    { voice: "morshu",   text: "Sorry Link, I cannot give credit! Come back when you are a little richer!" },
    { voice: "king",     text: "Mah boi, this peace is what all true warriors strive for! I wonder what is for dinner?" },
    { voice: "link",     text: "Gee, it sure is boring around here! I just wonder what Ganon is up to!" },
    { voice: "gwonam",   text: "Your majesty, Ganon and his minions have seized the island of Koridai!" },
    { voice: "ganon",    text: "Join me Link, and I will make your face the greatest in Koridai, or else you will die!" },
    { voice: "robotnik", text: "Snooping as usual, I see! I hate that hedgehog so much, give yourself a promotion!" },
    { voice: "scratch",  text: "Ha ha ha! Sonic will never escape our brilliant trap this time, Dr. Robotnik!" },
    { voice: "grounder", text: "Wait a second Scratch, I think I accidentally ate the secret master plan!" },
    { voice: "coconuts", text: "I am tired of scrubbing floors! I will catch that blue hedgehog all by myself!" },
    { voice: "gman",     text: "Rise and shine, Mister Freeman. Wake up and smell the spaghetti!" },
    { voice: "breen",    text: "Welcome to City Seventeen. You have chosen, or been chosen, to eat the finest toaster!" },
    { voice: "kleiner",  text: "Great Scott! Gordon, stay away from the microwave casserole immediately!" },
    { voice: "barney",   text: "Hey Gordon, about that beer I owed you! Catch me later, I will buy you a pizza!" },
    { voice: "grigori",  text: "Look out brother! We do not go to Ravenholm without extra lamp oil!" },
    { voice: "coach",    text: "I could go for a barbecue bacon burger, a large order of fries, and an orange soda!" },
    { voice: "nick",     text: "Great, now I got zombie goo all over my three thousand dollar suit!" },
    { voice: "cave",     text: "When life gives you lemons, do not make lemonade! Demand to see life's manager!" },
    { voice: "glados",   text: "Congratulations. The test results are back: you are a horrible person. Also there is cake." },
    { voice: "wheatley", text: "Hello! Look, I am not a moron! Could a moron punch you into this pit? Huh?" },
    { voice: "zomboss",  text: "Attention homeowners! We are coming for your brains, and also your free wifi password!" },
    { voice: "papyrus",  text: "I'm going back to my puzzles now! They're pretty bonerific if I do say so myself, human!" },
    { voice: "papyrus",  text: "You see, I actually like giraffes! Would you like to hang out sometime, you cool dude?" },
    { voice: "sans",     text: "All I'm gonna tell you mate, is that if you keep going on the way you're going, you are gonna have a bad time!" },
    { voice: "sans",     text: "Hey, why couldn't the skeleton go to the prom? Nah mate, 'cause he was ugly, fat, and no one liked him!" },
    { voice: "heavy",    text: "Who touched my gun?! Sandvich makes me strong, cry some more!" },
    { voice: "soldier",  text: "If fighting is sure to result in victory, then you must fight! Sun Tzu said that!" },
    { voice: "scout",    text: "Think fast chucklenuts! Grass grows, birds fly, and brother, I hurt people!" },
    { voice: "demoman",  text: "What makes me a good demoman? If I were a bad demoman, I would not be sitting here!" },
    { voice: "engineer", text: "Hey look buddy, I am an engineer. That means I solve practical problems!" },
    { voice: "medic",    text: "Anyway, that is how I lost my medical license! Now let us go practice medicine!" },
    { voice: "sniper",   text: "Professionals have standards: be polite, be efficient, and have a plan to meme everyone!" },
    { voice: "spy",      text: "Gentlemen. The spy has already breached our defenses, and worst of all, he could be any one of us!" }
  ];

  // ---------- GitHub Pages Detection ----------
  function detectHostCapabilities() {
    const host = (global.location && global.location.hostname || "").toLowerCase();
    const qp = new URLSearchParams(global.location ? global.location.search : "");
    const isGitHubPages = /\.github\.io$/i.test(host);
    const forceMp = qp.get("mp") === "1"; // Internal QA hook; normal local users stay in clean Singleplayer
    const inviteRoom = (qp.get("room") || "").trim().toUpperCase();
    return {
      host,
      isGitHubPages,
      mpEnabled: isGitHubPages || forceMp,
      inviteRoom
    };
  }

  // ---------- Hard Meme Length Limit Enforcement (4-Layer Protection) ----------
  function getLimitSpec(limitId) {
    return MEME_LIMITS[limitId] || MEME_LIMITS.standard;
  }

  function countWords(text) {
    const clean = String(text || "").replace(/\[[^\]]*\]/g, " ").trim();
    if (!clean) return 0;
    return clean.split(/\s+/).filter(Boolean).length;
  }

  function sanitizeAndLimitMeme(rawText, limitId) {
    const lim = getLimitSpec(limitId);
    let s = String(rawText || "").replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();

    // Prevent giant [pause:999] movie-length exploit: clamp each pause <= 1.0s and max 2 pauses total!
    let pauseSeen = 0;
    s = s.replace(/\[pause:([^\]]+)\]/gi, (_, val) => {
      pauseSeen++;
      if (pauseSeen > 2) return " ";
      const sec = Math.max(0.1, Math.min(1.0, parseFloat(val) || 0.3));
      return `[pause:${sec.toFixed(1)}]`;
    });

    // Enforce hard char limit
    if (s.length > lim.maxChars) {
      s = s.slice(0, lim.maxChars).trim();
    }

    // Enforce hard word limit
    const tokens = s.split(/\s+/).filter(Boolean);
    const outToks = [];
    let wCount = 0;
    for (const tok of tokens) {
      if (/^\[[^\]]+\]$/.test(tok)) {
        outToks.push(tok);
      } else {
        if (wCount >= lim.maxWords) break;
        outToks.push(tok);
        wCount++;
      }
    }
    return outToks.join(" ").trim();
  }

  function capSynthResultDuration(res, maxSec) {
    if (!res || !res.pcm || !maxSec || res.duration <= maxSec) return res;
    const sr = res.sampleRate || 44100;
    const maxSamples = Math.max(1024, Math.floor(maxSec * sr));
    const sliced = new Float32Array(maxSamples);
    sliced.set(res.pcm.subarray(0, maxSamples));
    // Smooth 75ms fade-out so cutoff never clicks
    const fadeN = Math.min(Math.floor(sr * 0.075), maxSamples);
    for (let i = 0; i < fadeN; i++) {
      sliced[maxSamples - 1 - i] *= i / fadeN;
    }
    const trimmedEvents = (res.events || [])
      .filter(ev => ev.outStart < maxSec)
      .map(ev => ({ ...ev, outEnd: Math.min(ev.outEnd, maxSec) }));
    return {
      ...res,
      pcm: sliced,
      duration: maxSamples / sr,
      events: trimmedEvents,
      wasCapped: true
    };
  }

  function getToneCard(toneId) {
    return TONE_CARDS.find(t => t.id === toneId) || TONE_CARDS[0];
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function arrayBufferToBase64(ab) {
    const bytes = new Uint8Array(ab);
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function randomRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return "MT-" + code;
  }

  // ---------- Main Controller State ----------
  let initialized = false;
  let hostCaps = null;
  let activeSubTab = "sp"; // "mp" | "sp"

  // Shared Stage & Playback State
  let stageCanvas = null;
  let stageCtx = null;
  let waveCanvas = null;
  let waveCtx = null;
  let currentMeme = null;      // { voiceId, text, toneId, speed, pitch, limitId, actorName, directorName }
  let currentRefResult = null; // SynthResult
  let currentUserPcm = null;   // Float32Array at masterSampleRate
  let currentScore = null;     // Result of computeToneMatchScore
  let currentSecretHidden = false;

  // Audio playback
  let activeSource = null;
  let playbackRaf = 0;
  let isPlayingStage = false;
  let playMode = "ref"; // "ref" | "dub"
  let playStartCtxTime = 0;
  let playDurSec = 0;
  let stageStateBag = {};

  // Microphone recording
  let isRecording = false;
  let recCountdownTimer = 0;
  let recMaxTimer = 0;
  let recStream = null;
  let recSource = null;
  let recProc = null;
  let recChunks = [];
  let recSampleRate = 44100;
  let recStartTime = 0;
  let recAutoStopSec = 10;
  let recOnDoneCb = null;

  // Singleplayer tracking
  let spSubMode = "mystery"; // "mystery" | "custom"
  let spPendingMystery = null;
  let spBestScore = 0;
  let spRoundsPlayed = 0;
  let spTotalScore = 0;
  let spLastMysteryIdx = -1;

  // Online Multiplayer (PeerJS Star Topology) State
  const PEER_PREFIX = "mariotalk-cv-";
  let peer = null;
  let isHost = false;
  let myPeerId = "";
  let myName = "Player";
  let roomCode = "";
  let hostConn = null;        // For guests: connection to host
  let guestConns = new Map(); // For host: peerId -> DataConnection

  // Authoritative Room State (synced from Host -> all clients)
  let roomState = {
    connected: false,
    phase: "lobby", // "lobby" | "secret_write" | "reveal_record" | "judging" | "gameover"
    limitId: "standard",
    totalRounds: 5,
    round: 0,
    players: [],    // [{ id, name, score, isHost }]
    directorId: "",
    actorId: "",
    meme: null,     // Revealed only in reveal_record / judging!
    score: null,    // Signal-analyzer judge result
    votes: {},      // voterPeerId -> bonusPts (5..20)
    roundAwarded: false
  };

  // ---------- Build Classic Qt UI ----------
  function buildUI() {
    const root = document.getElementById("mode-choicer");
    if (!root) return;
    hostCaps = detectHostCapabilities();
    activeSubTab = hostCaps.mpEnabled ? "mp" : "sp";

    // IMPORTANT: Custom characters work in Singleplayer ONLY — strictly excluded from Online Multiplayer!
    const mpVoiceOptionsHtml = window.MarioApp.buildVoiceSelectOptionsHtml("mario", { includeCustom: false });
    const spVoiceOptionsHtml = window.MarioApp.buildVoiceSelectOptionsHtml("mario", { includeCustom: true });
    const toneOptionsHtml = TONE_CARDS.map(t => `<option value="${t.id}">${t.name}</option>`).join("");
    const limitOptionsHtml = Object.values(MEME_LIMITS).map(l =>
      `<option value="${l.id}"${l.id === "standard" ? " selected" : ""}>${l.label}</option>`
    ).join("");

    const subTabBar = hostCaps.mpEnabled
      ? `
        <button class="qt-mini-btn primary" id="cv-tab-mp" type="button">Online Multiplayer (Recommended)</button>
        <button class="qt-mini-btn" id="cv-tab-sp" type="button">Singleplayer (Solo Practice)</button>
        <span class="qt-sep-v"></span>
        <span class="cv-badge" id="cv-host-badge">GitHub Pages Online P2P Ready</span>
      `
      : `
        <span class="cv-badge">Singleplayer Mode (Local)</span>
        <span style="font-size:11px;color:#444">Online Multiplayer unlocks on <b>GitHub Pages (*.github.io)</b></span>
      `;

    root.innerHTML = `
      <!-- Top Mode Toolbar -->
      <div class="qt-toolbar">
        ${subTabBar}
        <span style="flex:1"></span>
        <button class="qt-mini-btn" id="cv-btn-export-mp4" type="button" disabled>Export Dub MP4</button>
        <button class="qt-mini-btn" id="cv-btn-export-mp3" type="button" disabled>Export Dub MP3</button>
      </div>

      <!-- Main Split Workspace -->
      <div class="qt-split-main">
        <!-- LEFT PANE: Lobby / Challenge Builder / Turn Controls -->
        <div class="qt-pane" style="width:410px; flex-shrink:0;">
          <div class="qt-pane-header">
            <span id="cv-left-title">${hostCaps.mpEnabled ? "Online Multiplayer Room (Blind Surprise Mode)" : "Choicer Voicer — Singleplayer Studio"}</span>
            <span id="cv-streak-badge" style="font-weight:400;color:#444"></span>
          </div>
          <div class="qt-scroll" id="cv-left-scroll">
            ${!hostCaps.mpEnabled ? `
              <div class="qt-tip">
                <b>Tip — Even More Fun Online!</b> Choicer Voicer recommends <b>Online Multiplayer</b> so you can't see what your friend is generating until the surprise reveal!
                Host this Mario Talk folder on <b>GitHub Pages</b> (<code>https://&lt;user&gt;.github.io/...</code>) to automatically unlock zero-server P2P multiplayer rooms with enforced meme length limits.
              </div>
            ` : ""}

            <!-- ===== ONLINE MULTIPLAYER VIEW (GitHub Pages Only) ===== -->
            <div id="cv-mp-view" style="display:${hostCaps.mpEnabled ? "block" : "none"}">
              <div class="qt-tip" id="cv-mp-intro-tip">
                <b>How Online Multiplayer Works:</b> Each round, the <b>Director</b> secretly generates a Mario Talk meme (with a strict length cap so nobody makes a movie!).
                The <b>Voice Actor</b> sees <b>NOTHING</b> until it locks in — then the surprise script &amp; character reveal, and they must match the tone on mic for the Signal Judges!
              </div>

              <!-- MP Connect Box -->
              <div class="qt-box" id="cv-mp-connect-box">
                <div class="qt-box-title">1. Enter Name &amp; Host or Join a Room</div>
                <div class="qt-row">
                  <label style="width:82px">Your Name:</label>
                  <input type="text" id="cv-mp-name" class="qt-input" maxlength="18" value="Player" style="flex:1">
                </div>
                <div class="qt-row">
                  <label style="width:82px">Meme Limit:</label>
                  <select id="cv-mp-limit" class="qt-select" style="flex:1">${limitOptionsHtml}</select>
                </div>
                <div class="qt-row">
                  <label style="width:82px">Rounds:</label>
                  <select id="cv-mp-rounds" class="qt-select" style="width:80px">
                    <option value="3">3 Rounds</option>
                    <option value="5" selected>5 Rounds</option>
                    <option value="8">8 Rounds</option>
                  </select>
                  <button class="qt-mini-btn primary" id="cv-mp-host-btn" type="button" style="flex:1">Host Online Room</button>
                </div>
                <div style="border-top:1px solid #e2e2e2; margin:8px 0;"></div>
                <div class="qt-row">
                  <label style="width:82px">Room Code:</label>
                  <input type="text" id="cv-mp-join-code" class="qt-input" maxlength="10" placeholder="e.g. MT-4K9P" value="${escapeHtml(hostCaps.inviteRoom)}" style="flex:1;text-transform:uppercase;font-family:Consolas,monospace;font-weight:700">
                  <button class="qt-mini-btn primary" id="cv-mp-join-btn" type="button">Join Room</button>
                </div>
                <div id="cv-mp-conn-status" style="font-size:11px;color:#555;margin-top:4px"></div>
              </div>

              <!-- MP Active Room Panel -->
              <div id="cv-mp-room-box" style="display:none">
                <div class="qt-box">
                  <div class="qt-box-title" style="display:flex;justify-content:space-between;align-items:center">
                    <span>Room Info &amp; Enforced Limit</span>
                    <button class="qt-mini-btn danger" id="cv-mp-leave-btn" type="button">Leave Room</button>
                  </div>
                  <div class="qt-row">
                    <span class="cv-room-code" id="cv-mp-room-code">MT-XXXX</span>
                    <button class="qt-mini-btn primary" id="cv-mp-copy-link" type="button">Copy Invite Link</button>
                    <span class="cv-badge" id="cv-mp-round-badge">Lobby</span>
                  </div>
                  <div style="font-size:11px;color:#333;margin-top:4px" id="cv-mp-limit-display"></div>
                </div>

                <!-- Players & Scoreboard -->
                <div class="qt-box">
                  <div class="qt-box-title">Players &amp; Scoreboard</div>
                  <div class="qt-list" id="cv-mp-players-list" style="max-height:125px"></div>
                  <div class="qt-row" id="cv-mp-host-lobby-ctrls" style="margin-top:6px;display:none">
                    <button class="qt-mini-btn primary" id="cv-mp-start-btn" type="button" style="flex:1">Start Blind Surprise Match!</button>
                  </div>
                  <div id="cv-mp-lobby-hint" style="font-size:11px;color:#555;margin-top:4px"></div>
                </div>

                <!-- MP Phase Action Box -->
                <div class="qt-box" id="cv-mp-phase-box" style="display:none">
                  <div class="qt-box-title" id="cv-mp-phase-title">Round Phase</div>
                  <div id="cv-mp-phase-body"></div>
                </div>

                <!-- MP Secret Director Meme Builder (VISIBLE ONLY TO DIRECTOR DURING secret_write!) -->
                <div class="qt-box" id="cv-mp-director-box" style="display:none; border-color:#2b7cd3; background:#f7fbff;">
                  <div class="qt-box-title">TOP SECRET — Only YOU Can See This! (Built-in 30 Voices)</div>
                  <div class="qt-row">
                    <label style="width:66px">Character:</label>
                    <select id="cv-mp-dir-voice" class="qt-select" style="flex:1">${mpVoiceOptionsHtml}</select>
                    <button class="qt-mini-btn" id="cv-mp-dir-rand" type="button" title="Random hilarious meme idea">Random</button>
                  </div>
                  <div class="qt-row">
                    <label style="width:66px">Tone Card:</label>
                    <select id="cv-mp-dir-tone" class="qt-select" style="flex:1">${toneOptionsHtml}</select>
                  </div>
                  <div class="qt-row">
                    <label style="width:66px">Speed:</label>
                    <input type="range" id="cv-mp-dir-speed" min="0.75" max="1.45" step="0.05" value="1.0" style="flex:1">
                    <span id="cv-mp-dir-speed-val" style="width:36px;font-family:Consolas,monospace;font-size:11px">1.00x</span>
                    <label>Pitch:</label>
                    <input type="range" id="cv-mp-dir-pitch" min="-5" max="5" step="0.5" value="0" style="width:68px">
                    <span id="cv-mp-dir-pitch-val" style="width:34px;font-family:Consolas,monospace;font-size:11px">0st</span>
                  </div>
                  <textarea id="cv-mp-dir-text" class="qt-textarea" rows="3" maxlength="120" placeholder="Type a short unexpected meme line for the Voice Actor to match!"></textarea>
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin:4px 0 6px 0">
                    <span id="cv-mp-dir-counter" style="font-family:Consolas,monospace;color:#222">0 / 120 chars | 0 / 22 words</span>
                    <span style="color:#666" id="cv-mp-dir-cap-note">Max 10.0s</span>
                  </div>
                  <div class="qt-row">
                    <button class="qt-mini-btn" id="cv-mp-dir-preview" type="button">Secret Preview (Only Me)</button>
                    <button class="qt-mini-btn primary" id="cv-mp-dir-lock" type="button" style="flex:1">Lock In &amp; Reveal Surprise!</button>
                  </div>
                </div>
              </div>
            </div>

            <!-- ===== SINGLEPLAYER VIEW ===== -->
            <div id="cv-sp-view" style="display:${hostCaps.mpEnabled ? "none" : "block"}">
              <div class="qt-row" style="margin-bottom:7px">
                <button class="qt-mini-btn primary" id="cv-sp-mode-mystery" type="button" style="flex:1">Mystery Blind Challenge</button>
                <button class="qt-mini-btn" id="cv-sp-mode-custom" type="button" style="flex:1">Generate Custom Meme</button>
              </div>

              <!-- Mystery Blind Sub-Panel -->
              <div class="qt-box" id="cv-sp-mystery-box">
                <div class="qt-box-title">Blind Surprise Meme Challenge</div>
                <p style="font-size:11px;margin:0 0 6px 0;color:#333;line-height:1.4">
                  Roll a random character, secret meme line, and Tone Card — it stays <b>hidden</b> until you click <b>Reveal &amp; Play</b>, then match the tone on mic!
                </p>
                <div class="qt-row">
                  <button class="qt-mini-btn primary" id="cv-sp-roll-btn" type="button" style="flex:1">1. Roll Hidden Mystery Meme</button>
                  <button class="qt-mini-btn primary" id="cv-sp-reveal-btn" type="button" disabled>2. Reveal &amp; Play!</button>
                </div>
              </div>

              <!-- Custom Meme Sub-Panel -->
              <div class="qt-box" id="cv-sp-custom-box" style="display:none">
                <div class="qt-box-title">Generate Your Own Meme to Match</div>
                <div class="qt-row">
                  <label style="width:66px">Character:</label>
                  <select id="cv-sp-voice" class="qt-select" style="flex:1">${spVoiceOptionsHtml}</select>
                  <button class="qt-mini-btn" id="cv-sp-rand-idea" type="button">Idea</button>
                </div>
                <div class="qt-row">
                  <label style="width:66px">Tone Card:</label>
                  <select id="cv-sp-tone" class="qt-select" style="flex:1">${toneOptionsHtml}</select>
                </div>
                <div class="qt-row">
                  <label style="width:66px">Speed:</label>
                  <input type="range" id="cv-sp-speed" min="0.75" max="1.45" step="0.05" value="1.0" style="flex:1">
                  <span id="cv-sp-speed-val" style="width:36px;font-family:Consolas,monospace;font-size:11px">1.00x</span>
                  <label>Pitch:</label>
                  <input type="range" id="cv-sp-pitch" min="-5" max="5" step="0.5" value="0" style="width:68px">
                  <span id="cv-sp-pitch-val" style="width:34px;font-family:Consolas,monospace;font-size:11px">0st</span>
                </div>
                <textarea id="cv-sp-text" class="qt-textarea" rows="3" maxlength="170" placeholder="Type any meme dialogue to voice-match...">Nice of the princess to invite us over for a picnic, eh Luigi?</textarea>
                <div style="display:flex;justify-content:space-between;font-size:11px;margin:4px 0 6px 0">
                  <span id="cv-sp-counter" style="font-family:Consolas,monospace;color:#222">62 / 170 chars | 12 / 32 words</span>
                  <span style="color:#666">Max 14.0s</span>
                </div>
                <div class="qt-row">
                  <button class="qt-mini-btn primary" id="cv-sp-gen-btn" type="button" style="flex:1">Generate &amp; Play Meme</button>
                </div>
              </div>

              <!-- Singleplayer Mic Recording Controls -->
              <div class="qt-box" id="cv-sp-rec-box">
                <div class="qt-box-title">Voice Actor Recording Booth</div>
                <div class="qt-row">
                  <button class="qt-mini-btn" id="cv-btn-replay-orig" type="button" disabled>Replay Character</button>
                  <button class="qt-mini-btn primary" id="cv-btn-record" type="button" disabled style="flex:1">Record Impression (Mic)</button>
                  <button class="qt-mini-btn danger" id="cv-btn-stop-rec" type="button" style="display:none">Stop Recording</button>
                </div>
                <div class="qt-row" style="margin-top:5px">
                  <span style="font-size:11px;width:62px">Mic Level:</span>
                  <div class="cv-meter-track" style="flex:1"><div class="cv-meter-fill" id="cv-mic-meter" style="width:0%;background:#18a038"></div></div>
                  <span id="cv-rec-timer" style="font-family:Consolas,monospace;font-size:11px;width:72px;text-align:right">0.0 / 0.0s</span>
                </div>
                <div id="cv-rec-status" style="font-size:11px;color:#444;margin-top:4px">Generate or reveal a meme first, listen closely, then record your voice!</div>
                <div class="qt-row" style="margin-top:6px">
                  <button class="qt-mini-btn" id="cv-btn-play-dub" type="button" disabled>Play My Dub Over Character</button>
                  <button class="qt-mini-btn" id="cv-btn-demo-take" type="button" disabled title="No mic connected? Simulate a take to test the judges!">No-Mic Test Take</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- RIGHT PANE: Synced Character Stage, Secret Curtain / Revealed Script, & The 3 Signal Judges -->
        <div class="qt-pane" style="flex:1; min-width:340px;">
          <div class="qt-pane-header">
            <span id="cv-stage-title">Choicer Voicer Stage</span>
            <span id="cv-stage-sub" style="font-weight:400;color:#444">Ready</span>
          </div>
          <div class="qt-scroll">
            <!-- Character Video Canvas -->
            <div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;margin-bottom:8px">
              <div class="qt-stage-box" style="width:320px;height:240px;flex-shrink:0;">
                <canvas id="cv-stage-canvas" width="480" height="360"></canvas>
              </div>
              <!-- Revealed Script & Tone Direction Card OR Secret Blind Curtain -->
              <div style="flex:1;min-width:220px;">
                <div id="cv-secret-curtain" class="cv-secret-cover" style="display:none;min-height:240px;">
                  <div style="font-size:28px;font-weight:800;color:#333">? ? ?</div>
                  <div style="font-weight:700;font-size:13px;color:#1f4f82" id="cv-curtain-headline">SECRET MEME LOCKED IN</div>
                  <div style="font-size:11px;color:#555;max-width:280px" id="cv-curtain-sub">
                    You cannot see the character, tone, or script until the reveal!
                  </div>
                </div>

                <div id="cv-script-panel" style="display:flex;flex-direction:column;gap:6px;min-height:240px;">
                  <div class="qt-box" style="margin-bottom:0">
                    <div class="qt-box-title">Character &amp; Tone Direction</div>
                    <div class="qt-row">
                      <span class="cv-badge" id="cv-char-badge">Character: —</span>
                      <span class="cv-badge" id="cv-tone-badge" style="background:#fff4d6;color:#664400;border-color:#c8a440">Tone: —</span>
                    </div>
                    <div id="cv-tone-desc" style="font-size:11px;color:#444;margin-top:4px">Roll a Mystery Challenge, create a custom meme, or start an Online Multiplayer round!</div>
                  </div>
                  <div class="cv-script-reveal" id="cv-script-text" style="flex:1;display:flex;align-items:center;">
                    (Your surprise meme script will appear here once revealed!)
                  </div>
                  <div class="qt-row" id="cv-stage-playbar">
                    <button class="qt-mini-btn" id="cv-stage-replay" type="button" disabled>&#9654; Play Character</button>
                    <button class="qt-mini-btn" id="cv-stage-playdub" type="button" disabled>&#9654; Play Dubbed Take</button>
                    <button class="qt-mini-btn" id="cv-stage-stop" type="button">Stop</button>
                    <label style="font-size:11px;margin-left:auto"><input type="checkbox" id="cv-show-captions" checked> Meme Subtitles</label>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3 SIGNAL-ANALYZER JUDGES (Like The Choicer Voicer!) -->
            <div class="qt-box" id="cv-judges-box">
              <div class="qt-box-title" style="display:flex;justify-content:space-between;align-items:center">
                <span>The Choicer Voicer Signal Judges (Tone / Cadence / Energy Match)</span>
                <span id="cv-judge-summary" style="font-weight:400;color:#555">Record a take to get scored!</span>
              </div>
              <div style="display:flex;gap:12px;align-items:center;margin-bottom:8px">
                <div class="cv-grade-box" id="cv-grade-box">—</div>
                <div style="flex:1">
                  <div class="qt-row" style="margin-bottom:3px">
                    <span style="width:128px;font-size:11px;font-weight:600">Cadence &amp; Timing (45%)</span>
                    <div class="cv-meter-track" style="flex:1"><div class="cv-meter-fill" id="cv-bar-cadence" style="width:0%"></div></div>
                    <span id="cv-val-cadence" style="width:36px;text-align:right;font-family:Consolas,monospace;font-size:11px">0</span>
                  </div>
                  <div class="qt-row" style="margin-bottom:3px">
                    <span style="width:128px;font-size:11px;font-weight:600">Pitch &amp; Tone (30%)</span>
                    <div class="cv-meter-track" style="flex:1"><div class="cv-meter-fill" id="cv-bar-pitch" style="width:0%;background:#8a3ab9"></div></div>
                    <span id="cv-val-pitch" style="width:36px;text-align:right;font-family:Consolas,monospace;font-size:11px">0</span>
                  </div>
                  <div class="qt-row" style="margin-bottom:0">
                    <span style="width:128px;font-size:11px;font-weight:600">Energy &amp; Punch (25%)</span>
                    <div class="cv-meter-track" style="flex:1"><div class="cv-meter-fill" id="cv-bar-energy" style="width:0%;background:#d97706"></div></div>
                    <span id="cv-val-energy" style="width:36px;text-align:right;font-family:Consolas,monospace;font-size:11px">0</span>
                  </div>
                </div>
                <div style="text-align:center;min-width:74px;border:1px solid #ccc;background:#f8f8f8;padding:6px">
                  <div style="font-size:10px;color:#555;text-transform:uppercase">Total</div>
                  <div id="cv-total-score" style="font-size:22px;font-weight:800;font-family:Consolas,monospace">0</div>
                </div>
              </div>

              <!-- Judge Comments -->
              <div id="cv-judge-comments" style="font-size:11px;color:#333;background:#f7f7f7;border:1px solid #ddd;padding:5px 7px;line-height:1.45;margin-bottom:6px">
                Waiting for your voice impression...
              </div>

              <!-- Reference vs Impression Envelope Overlay -->
              <div style="display:flex;justify-content:space-between;font-size:10px;color:#555;margin-bottom:2px">
                <span>Speech Envelope Comparison: <b style="color:#1b6ec2">Blue = Original Character</b> vs <b style="color:#d95f02">Orange = Your Voice</b></span>
                <span id="cv-dur-compare"></span>
              </div>
              <canvas id="cv-wave-canvas" width="600" height="72" style="width:100%;height:72px;background:#ffffff;border:1px solid #c0c0c0;display:block"></canvas>
            </div>
          </div>
        </div>
      </div>
    `;

    stageCanvas = document.getElementById("cv-stage-canvas");
    stageCtx = stageCanvas.getContext("2d");
    waveCanvas = document.getElementById("cv-wave-canvas");
    waveCtx = waveCanvas.getContext("2d");

    bindEvents();
    drawStageIdle("mario");
    drawEmptyWave();
    updateCounters();
  }

  // ---------- Stage & Waveform Drawing ----------
  function drawStageIdle(voiceId) {
    if (!stageCtx) return;
    stageCtx.fillStyle = "#111111";
    stageCtx.fillRect(0, 0, stageCanvas.width, stageCanvas.height);
    if (window.MarioApp.visualManager.has(voiceId)) {
      window.MarioApp.visualManager.drawIdle(stageCtx, stageCanvas.width, stageCanvas.height, voiceId);
    } else if (window.MarioApp.visualManager.has("mario")) {
      window.MarioApp.visualManager.drawIdle(stageCtx, stageCanvas.width, stageCanvas.height, "mario");
    } else {
      stageCtx.fillStyle = "#dddddd";
      stageCtx.font = "bold 18px Segoe UI, Arial";
      stageCtx.textAlign = "center";
      stageCtx.fillText("Mario Talk — Choicer Voicer", stageCanvas.width / 2, stageCanvas.height / 2);
    }
  }

  function drawStageSubtitle(ctx, w, h, text, label) {
    if (!document.getElementById("cv-show-captions")?.checked) return;
    ctx.save();
    if (label) {
      ctx.font = "bold 14px Segoe UI, Arial";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(0,0,0,0.68)";
      const tw = ctx.measureText(label).width + 14;
      ctx.fillRect(8, 8, tw, 24);
      ctx.fillStyle = "#ffeb3b";
      ctx.fillText(label, 15, 25);
    }
    const clean = String(text || "").replace(/\[[^\]]*\]/g, "").trim().toUpperCase();
    if (clean) {
      ctx.font = "900 24px Impact, Arial Black, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineJoin = "round";
      // Wrap into up to 2 lines
      const words = clean.split(/\s+/);
      const lines = [];
      let cur = "";
      for (const wd of words) {
        const test = cur ? (cur + " " + wd) : wd;
        if (ctx.measureText(test).width > w - 26 && cur) {
          lines.push(cur);
          cur = wd;
        } else cur = test;
      }
      if (cur) lines.push(cur);
      const showLines = lines.slice(0, 2);
      for (let i = 0; i < showLines.length; i++) {
        const y = h - 10 - (showLines.length - 1 - i) * 28;
        ctx.lineWidth = 6;
        ctx.strokeStyle = "#000000";
        ctx.strokeText(showLines[i], w / 2, y);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(showLines[i], w / 2, y);
      }
    }
    ctx.restore();
  }

  function drawEmptyWave() {
    if (!waveCtx) return;
    const w = waveCanvas.width, h = waveCanvas.height;
    waveCtx.fillStyle = "#ffffff";
    waveCtx.fillRect(0, 0, w, h);
    waveCtx.strokeStyle = "#e0e0e0";
    waveCtx.beginPath();
    waveCtx.moveTo(0, h - 10);
    waveCtx.lineTo(w, h - 10);
    waveCtx.stroke();
  }

  function drawComparisonWave(refEnv, userEnv) {
    if (!waveCtx || !refEnv || !userEnv) return;
    const w = waveCanvas.width, h = waveCanvas.height;
    waveCtx.fillStyle = "#ffffff";
    waveCtx.fillRect(0, 0, w, h);

    // Subtle grid
    waveCtx.strokeStyle = "#eeeeee";
    for (let y = 16; y < h; y += 16) {
      waveCtx.beginPath();
      waveCtx.moveTo(0, y);
      waveCtx.lineTo(w, y);
      waveCtx.stroke();
    }

    const plot = (env, stroke, fill) => {
      const n = env.length;
      if (!n) return;
      waveCtx.beginPath();
      waveCtx.moveTo(0, h - 4);
      for (let i = 0; i < n; i++) {
        const x = (i / Math.max(1, n - 1)) * w;
        const y = h - 4 - Math.min(1, env[i]) * (h - 12);
        waveCtx.lineTo(x, y);
      }
      waveCtx.lineTo(w, h - 4);
      waveCtx.closePath();
      waveCtx.fillStyle = fill;
      waveCtx.fill();

      waveCtx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = (i / Math.max(1, n - 1)) * w;
        const y = h - 4 - Math.min(1, env[i]) * (h - 12);
        if (i === 0) waveCtx.moveTo(x, y);
        else waveCtx.lineTo(x, y);
      }
      waveCtx.strokeStyle = stroke;
      waveCtx.lineWidth = 2;
      waveCtx.stroke();
    };

    plot(refEnv, "#1b6ec2", "rgba(27,110,194,0.18)");
    plot(userEnv, "#d95f02", "rgba(217,95,2,0.18)");
  }

  // ---------- Audio Playback (Original Character OR Dubbed Voice Over Character Video!) ----------
  function stopStagePlayback() {
    if (activeSource) {
      try { activeSource.stop(); } catch (_) {}
      try { activeSource.disconnect(); } catch (_) {}
      activeSource = null;
    }
    if (playbackRaf) {
      cancelAnimationFrame(playbackRaf);
      playbackRaf = 0;
    }
    isPlayingStage = false;
  }

  function playStageAudio(mode) {
    stopStagePlayback();
    if (!currentRefResult) return;
    const pcm = (mode === "dub" && currentUserPcm) ? currentUserPcm : currentRefResult.pcm;
    if (!pcm || !pcm.length) return;

    const ac = window.MarioApp.ensureAudioContext();
    const sr = currentRefResult.sampleRate || window.MarioApp.masterSampleRate;
    const buf = ac.createBuffer(1, pcm.length, sr);
    buf.getChannelData(0).set(pcm);

    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.start(0);

    activeSource = src;
    isPlayingStage = true;
    playMode = mode;
    playStartCtxTime = ac.currentTime;
    playDurSec = pcm.length / sr;
    stageStateBag = {};

    const settingsForRender = {
      ...window.MarioApp.getSettings(),
      voice: currentMeme ? currentMeme.voiceId : "mario"
    };
    const badgeLabel = mode === "dub"
      ? `DUBBED BY: ${(currentMeme && currentMeme.actorName) || "YOU"}`
      : `ORIGINAL: ${window.MarioApp.VOICE_CATALOG[settingsForRender.voice]?.label || settingsForRender.voice}`;

    src.onended = () => {
      if (activeSource === src) {
        isPlayingStage = false;
        if (playbackRaf) cancelAnimationFrame(playbackRaf);
        drawStageIdle(settingsForRender.voice);
      }
    };

    const tick = () => {
      if (!isPlayingStage) return;
      const elapsed = Math.max(0, ac.currentTime - playStartCtxTime);
      // Map dub time proportionally across character's lip-sync timeline so character mouth moves to your dub!
      const refTime = (mode === "dub" && playDurSec > 0.05)
        ? (elapsed / playDurSec) * currentRefResult.duration
        : elapsed;
      window.MarioApp.visualManager.renderAtTime(
        stageCtx, stageCanvas.width, stageCanvas.height,
        Math.min(currentRefResult.duration, refTime),
        currentRefResult, settingsForRender, true, stageStateBag
      );
      if (currentMeme) {
        drawStageSubtitle(stageCtx, stageCanvas.width, stageCanvas.height, currentMeme.text, badgeLabel);
      }
      if (elapsed < playDurSec) {
        playbackRaf = requestAnimationFrame(tick);
      }
    };
    playbackRaf = requestAnimationFrame(tick);
  }

  // ---------- Synthesize Meme with Hard Limit Cap ----------
  async function generateMemeSynthesis(voiceId, rawText, toneId, speed, pitch, limitId) {
    const lim = getLimitSpec(limitId);
    const safeText = sanitizeAndLimitMeme(rawText, limitId);
    if (!safeText) throw new Error("Meme dialogue is empty!");
    const tone = getToneCard(toneId);
    const effSpeed = Math.max(0.65, Math.min(1.65, (speed || 1.0) * tone.speedMul));
    const effPitch = Math.max(-9, Math.min(9, (pitch || 0) + tone.pitchAdd));

    await window.MarioApp.ensureVoiceLoaded(voiceId);
    let res = await window.MarioApp.synthesizeLine(safeText, voiceId, {
      speed: effSpeed,
      pitchShiftSemitones: effPitch,
      allowSpeakerTags: false // Keep single surprise character consistent
    });
    res = capSynthResultDuration(res, lim.maxSec);
    return { res, safeText };
  }

  // ---------- Stage Curtain / Reveal UI Helpers ----------
  function showSecretCurtain(headline, subtext) {
    currentSecretHidden = true;
    document.getElementById("cv-secret-curtain").style.display = "flex";
    document.getElementById("cv-script-panel").style.display = "none";
    document.getElementById("cv-curtain-headline").textContent = headline || "SECRET MEME LOCKED IN";
    document.getElementById("cv-curtain-sub").textContent = subtext || "You will not see the character or script until reveal!";
    // Draw mystery question marks over canvas
    if (stageCtx) {
      stageCtx.fillStyle = "#181818";
      stageCtx.fillRect(0, 0, stageCanvas.width, stageCanvas.height);
      stageCtx.fillStyle = "#ffdd55";
      stageCtx.font = "900 72px Impact, Arial Black, sans-serif";
      stageCtx.textAlign = "center";
      stageCtx.textBaseline = "middle";
      stageCtx.fillText("? ? ?", stageCanvas.width / 2, stageCanvas.height / 2 - 14);
      stageCtx.fillStyle = "#cccccc";
      stageCtx.font = "bold 16px Segoe UI, Arial";
      stageCtx.fillText("SURPRISE CHARACTER HIDDEN", stageCanvas.width / 2, stageCanvas.height / 2 + 44);
    }
  }

  function revealMemeOnStage(meme, synthRes, autoPlay = true) {
    currentSecretHidden = false;
    currentMeme = meme;
    currentRefResult = synthRes;
    currentUserPcm = null;
    currentScore = null;

    document.getElementById("cv-secret-curtain").style.display = "none";
    document.getElementById("cv-script-panel").style.display = "flex";

    const vLabel = window.MarioApp.VOICE_CATALOG[meme.voiceId]?.label || meme.voiceId;
    const tone = getToneCard(meme.toneId);
    document.getElementById("cv-char-badge").textContent = `Character: ${vLabel}`;
    document.getElementById("cv-tone-badge").textContent = `Tone: ${tone.name}`;
    document.getElementById("cv-tone-desc").textContent = tone.desc + (synthRes.wasCapped ? ` (Auto-capped at ${synthRes.duration.toFixed(1)}s limit!)` : "");
    document.getElementById("cv-script-text").textContent = `"${meme.text}"`;
    document.getElementById("cv-stage-sub").textContent = `${vLabel} | ${synthRes.duration.toFixed(2)}s`;

    // Enable stage buttons
    document.getElementById("cv-stage-replay").disabled = false;
    document.getElementById("cv-stage-playdub").disabled = true;
    document.getElementById("cv-btn-export-mp4").disabled = false;
    document.getElementById("cv-btn-export-mp3").disabled = false;

    const spReplay = document.getElementById("cv-btn-replay-orig");
    const spRec = document.getElementById("cv-btn-record");
    const spDemo = document.getElementById("cv-btn-demo-take");
    const spDub = document.getElementById("cv-btn-play-dub");
    if (spReplay) spReplay.disabled = false;
    if (spRec) spRec.disabled = false;
    if (spDemo) spDemo.disabled = false;
    if (spDub) spDub.disabled = true;

    resetJudgeDisplay();
    drawStageIdle(meme.voiceId);
    if (autoPlay) playStageAudio("ref");
  }

  function resetJudgeDisplay() {
    document.getElementById("cv-grade-box").textContent = "—";
    document.getElementById("cv-grade-box").style.background = "#fff9d6";
    document.getElementById("cv-bar-cadence").style.width = "0%";
    document.getElementById("cv-bar-pitch").style.width = "0%";
    document.getElementById("cv-bar-energy").style.width = "0%";
    document.getElementById("cv-val-cadence").textContent = "0";
    document.getElementById("cv-val-pitch").textContent = "0";
    document.getElementById("cv-val-energy").textContent = "0";
    document.getElementById("cv-total-score").textContent = "0";
    document.getElementById("cv-judge-summary").textContent = "Record a take to get judged!";
    document.getElementById("cv-judge-comments").textContent = "Listen to the character, then match their cadence, pitch, and energy on mic!";
    document.getElementById("cv-dur-compare").textContent = "";
    drawEmptyWave();
  }

  function displayJudgeScore(score, actorLabel = "Your Take") {
    currentScore = score;
    const gBox = document.getElementById("cv-grade-box");
    gBox.textContent = score.grade || "C";
    const bgMap = { S: "#d4ffd6", A: "#dff5ff", B: "#fff9d6", C: "#ffeed6", D: "#ffe0d6", F: "#ffd6d6" };
    gBox.style.background = bgMap[score.grade] || "#fff9d6";

    document.getElementById("cv-bar-cadence").style.width = `${score.cadence}%`;
    document.getElementById("cv-bar-pitch").style.width = `${score.pitch}%`;
    document.getElementById("cv-bar-energy").style.width = `${score.energy}%`;
    document.getElementById("cv-val-cadence").textContent = String(score.cadence);
    document.getElementById("cv-val-pitch").textContent = String(score.pitch);
    document.getElementById("cv-val-energy").textContent = String(score.energy);
    document.getElementById("cv-total-score").textContent = String(score.total);
    document.getElementById("cv-judge-summary").textContent = `${actorLabel}: Grade ${score.grade} (${score.total}/100)`;

    const c = score.comments || {};
    document.getElementById("cv-judge-comments").innerHTML = `
      <div><b>Cadence Judge:</b> ${escapeHtml(c.cadence || "")}</div>
      <div><b>Pitch Judge:</b> ${escapeHtml(c.pitch || "")}</div>
      <div><b>Energy Judge:</b> ${escapeHtml(c.energy || "")}</div>
    `;
    if (score.refDur != null && score.userDur != null) {
      document.getElementById("cv-dur-compare").textContent =
        `Orig: ${score.refDur}s (${score.refMedF0}Hz) | Dub: ${score.userDur}s (${score.userMedF0}Hz)`;
    }
    if (score.refEnv && score.userEnv) {
      drawComparisonWave(score.refEnv, score.userEnv);
    }
    document.getElementById("cv-stage-playdub").disabled = !currentUserPcm;
    const spDub = document.getElementById("cv-btn-play-dub");
    if (spDub) spDub.disabled = !currentUserPcm;
  }

  // ---------- Real Microphone PCM Recorder ----------
  function cleanupMicNodes() {
    if (recCountdownTimer) { clearInterval(recCountdownTimer); recCountdownTimer = 0; }
    if (recMaxTimer) { clearTimeout(recMaxTimer); recMaxTimer = 0; }
    if (recProc) { try { recProc.disconnect(); } catch (_) {} recProc = null; }
    if (recSource) { try { recSource.disconnect(); } catch (_) {} recSource = null; }
    if (recStream) {
      try { recStream.getTracks().forEach(t => t.stop()); } catch (_) {}
      recStream = null;
    }
    isRecording = false;
  }

  function resampleLinear(input, inSr, outSr) {
    if (inSr === outSr) return input;
    const outLen = Math.max(1, Math.round((input.length * outSr) / inSr));
    const out = new Float32Array(outLen);
    const ratio = input.length / outLen;
    for (let i = 0; i < outLen; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const i1 = Math.min(input.length - 1, i0 + 1);
      const f = x - i0;
      out[i] = input[i0] * (1 - f) + input[i1] * f;
    }
    return out;
  }

  async function startMicRecording(maxDurationSec, statusSetter, meterEl, timerEl, onComplete) {
    stopStagePlayback();
    cleanupMicNodes();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      statusSetter("Microphone API unavailable in this browser context. Use 'No-Mic Test Take' or open over HTTPS / localhost!");
      return;
    }

    let stream;
    try {
      statusSetter("Requesting microphone access...");
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    } catch (err) {
      statusSetter(`Mic blocked/unavailable (${err.message}). Allow mic permission or click 'No-Mic Test Take'!`);
      return;
    }

    recStream = stream;
    recAutoStopSec = Math.max(3.0, Math.min(18.0, maxDurationSec || 10.0));
    recOnDoneCb = onComplete;

    // 3-2-1 visual countdown so actor can get ready!
    let count = 3;
    statusSetter(`Get ready... ${count}`);
    recCountdownTimer = setInterval(() => {
      count--;
      if (count > 0) {
        statusSetter(`Get ready... ${count}`);
      } else {
        clearInterval(recCountdownTimer);
        recCountdownTimer = 0;
        beginActualCapture(statusSetter, meterEl, timerEl);
      }
    }, 550);
  }

  function beginActualCapture(statusSetter, meterEl, timerEl) {
    if (!recStream) return;
    const ac = window.MarioApp.ensureAudioContext();
    recSampleRate = ac.sampleRate;
    recChunks = [];
    recSource = ac.createMediaStreamSource(recStream);
    // ScriptProcessor works universally across all Chromium/Firefox/Safari browsers on GitHub Pages
    recProc = ac.createScriptProcessor(4096, 1, 1);
    const zeroGain = ac.createGain();
    zeroGain.gain.value = 0;

    isRecording = true;
    recStartTime = performance.now();
    statusSetter("RECORDING! Match the character's tone & timing! Click Stop when finished.");

    recProc.onaudioprocess = (ev) => {
      if (!isRecording) return;
      const ch = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(ch.length);
      copy.set(ch);
      recChunks.push(copy);

      // Update VU meter & timer
      let peak = 0;
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i]);
        if (a > peak) peak = a;
      }
      if (meterEl) meterEl.style.width = `${Math.min(100, Math.round(peak * 180))}%`;
      const elapsed = (performance.now() - recStartTime) / 1000;
      if (timerEl) timerEl.textContent = `${elapsed.toFixed(1)} / ${recAutoStopSec.toFixed(1)}s`;
      if (elapsed >= recAutoStopSec) {
        finishMicRecording(statusSetter, meterEl);
      }
    };

    recSource.connect(recProc);
    recProc.connect(zeroGain);
    zeroGain.connect(ac.destination);
  }

  function finishMicRecording(statusSetter, meterEl) {
    if (!isRecording && !recCountdownTimer) return;
    const chunks = recChunks.slice();
    const inSr = recSampleRate;
    const cb = recOnDoneCb;
    cleanupMicNodes();
    if (meterEl) meterEl.style.width = "0%";

    if (!chunks.length) {
      if (statusSetter) statusSetter("Recording cancelled before audio started.");
      return;
    }

    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    const merged = new Float32Array(totalLen);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.length; }

    // Normalize gently so quiet mics still sound awesome when dubbed over the character!
    let peak = 0;
    for (let i = 0; i < merged.length; i++) peak = Math.max(peak, Math.abs(merged[i]));
    if (peak > 0.015) {
      const gain = Math.min(3.5, 0.88 / peak);
      for (let i = 0; i < merged.length; i++) merged[i] = Math.max(-0.98, Math.min(0.98, merged[i] * gain));
    }

    const targetSr = (currentRefResult && currentRefResult.sampleRate) || window.MarioApp.masterSampleRate;
    const resampled = resampleLinear(merged, inSr, targetSr);
    if (statusSetter) statusSetter(`Recorded ${(resampled.length / targetSr).toFixed(2)}s take! Judging impression...`);
    if (cb) cb(resampled, targetSr);
  }

  // Simulate a slightly varied voice take when user has no mic connected (great for testing!)
  function createDemoTestTake() {
    if (!currentRefResult) return null;
    const ref = currentRefResult.pcm;
    const sr = currentRefResult.sampleRate || window.MarioApp.masterSampleRate;
    // Slight speed & pitch wobble (~0.95x speed) so Signal Judges produce an organic ~72-86 score!
    const rate = 0.94 + Math.random() * 0.12;
    const outLen = Math.max(512, Math.round(ref.length / rate));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const x = i * rate;
      const i0 = Math.floor(x);
      const i1 = Math.min(ref.length - 1, i0 + 1);
      const f = x - i0;
      out[i] = (ref[i0] * (1 - f) + ref[i1] * f) * 0.85;
    }
    return { pcm: out, sr };
  }

  // ---------- Singleplayer Logic ----------
  function updateCounters() {
    // SP custom counter
    const spTxt = document.getElementById("cv-sp-text");
    const spCnt = document.getElementById("cv-sp-counter");
    if (spTxt && spCnt) {
      const lim = MEME_LIMITS.long;
      const chars = spTxt.value.length;
      const words = countWords(spTxt.value);
      spCnt.textContent = `${chars} / ${lim.maxChars} chars | ${words} / ${lim.maxWords} words`;
      spCnt.style.color = (chars > lim.maxChars || words > lim.maxWords) ? "#b00" : "#222";
    }

    // MP Director counter (strictly synced to roomState.limitId!)
    const mpTxt = document.getElementById("cv-mp-dir-text");
    const mpCnt = document.getElementById("cv-mp-dir-counter");
    const mpCap = document.getElementById("cv-mp-dir-cap-note");
    if (mpTxt && mpCnt) {
      const lim = getLimitSpec(roomState.limitId);
      mpTxt.maxLength = lim.maxChars;
      const chars = mpTxt.value.length;
      const words = countWords(mpTxt.value);
      mpCnt.textContent = `${chars} / ${lim.maxChars} chars | ${words} / ${lim.maxWords} words`;
      const over = chars > lim.maxChars || words > lim.maxWords;
      mpCnt.style.color = over ? "#c00000" : "#155724";
      if (mpCap) mpCap.textContent = `Hard Cap: ${lim.maxSec.toFixed(1)}s`;
    }
  }

  async function spRollMystery() {
    stopStagePlayback();
    let idx = Math.floor(Math.random() * MYSTERY_MEMES.length);
    if (idx === spLastMysteryIdx) idx = (idx + 1) % MYSTERY_MEMES.length;
    spLastMysteryIdx = idx;
    const pick = MYSTERY_MEMES[idx];
    const tone = TONE_CARDS[Math.floor(Math.random() * TONE_CARDS.length)];

    showSecretCurtain(
      "MYSTERY MEME LOCKED IN!",
      "Synthesizing surprise character in secret... Click '2. Reveal & Play!' when ready!"
    );
    document.getElementById("cv-sp-reveal-btn").disabled = true;
    document.getElementById("cv-sp-roll-btn").disabled = true;
    window.MarioApp.setStatus("Choicer Voicer: Preparing secret mystery meme...");

    try {
      const { res, safeText } = await generateMemeSynthesis(pick.voice, pick.text, tone.id, 1.0, 0, "standard");
      spPendingMystery = {
        meme: { voiceId: pick.voice, text: safeText, toneId: tone.id, speed: 1.0, pitch: 0, limitId: "standard", actorName: "YOU" },
        res
      };
      document.getElementById("cv-curtain-sub").textContent =
        "Surprise character & tone are ready! Click '2. Reveal & Play!' to lift the curtain and hear it!";
      document.getElementById("cv-sp-reveal-btn").disabled = false;
      window.MarioApp.setStatus("Mystery meme ready! Click Reveal & Play.");
    } catch (err) {
      alert("Failed to prepare mystery meme: " + err.message);
    } finally {
      document.getElementById("cv-sp-roll-btn").disabled = false;
    }
  }

  function spRevealMystery() {
    if (!spPendingMystery) return;
    const { meme, res } = spPendingMystery;
    spPendingMystery = null;
    document.getElementById("cv-sp-reveal-btn").disabled = true;
    revealMemeOnStage(meme, res, true);
    document.getElementById("cv-rec-status").textContent = "Surprise revealed! Listen carefully, then click Record Impression (Mic)!";
  }

  async function spGenerateCustom() {
    const voiceId = document.getElementById("cv-sp-voice").value;
    const toneId = document.getElementById("cv-sp-tone").value;
    const speed = parseFloat(document.getElementById("cv-sp-speed").value) || 1.0;
    const pitch = parseFloat(document.getElementById("cv-sp-pitch").value) || 0;
    const raw = document.getElementById("cv-sp-text").value;
    if (!raw.trim()) { alert("Type a meme line first!"); return; }

    const btn = document.getElementById("cv-sp-gen-btn");
    btn.disabled = true;
    btn.textContent = "Generating...";
    try {
      const { res, safeText } = await generateMemeSynthesis(voiceId, raw, toneId, speed, pitch, "long");
      document.getElementById("cv-sp-text").value = safeText;
      updateCounters();
      revealMemeOnStage(
        { voiceId, text: safeText, toneId, speed, pitch, limitId: "long", actorName: "YOU" },
        res, true
      );
      document.getElementById("cv-rec-status").textContent = "Meme ready! Click Record Impression (Mic) to match the tone!";
    } catch (err) {
      alert("Generation failed: " + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Generate & Play Meme";
    }
  }

  function handleSpTakeComplete(userPcm, sr) {
    currentUserPcm = userPcm;
    const score = window.MarioAudioSep.computeToneMatchScore(currentRefResult.pcm, userPcm, sr);
    spRoundsPlayed++;
    spTotalScore += score.total;
    if (score.total > spBestScore) spBestScore = score.total;
    const avg = Math.round(spTotalScore / spRoundsPlayed);
    document.getElementById("cv-streak-badge").textContent = `Best: ${spBestScore} | Avg: ${avg} (${spRoundsPlayed} takes)`;

    displayJudgeScore(score, "Your Impression");
    document.getElementById("cv-rec-status").textContent =
      `Judged! Grade ${score.grade} (${score.total}/100) — playing your voice dubbed over the character!`;
    playStageAudio("dub");
  }

  // ---------- Online Multiplayer (PeerJS WebRTC P2P) ----------
  function setMpConnStatus(msg, isError = false) {
    const el = document.getElementById("cv-mp-conn-status");
    if (!el) return;
    el.textContent = msg || "";
    el.style.color = isError ? "#b00000" : "#1f5a99";
  }

  function broadcastToGuests(msg) {
    for (const conn of guestConns.values()) {
      if (conn.open) {
        try { conn.send(msg); } catch (_) {}
      }
    }
  }

  function sendToHost(msg) {
    if (isHost) {
      handleHostMessage(myPeerId, msg);
    } else if (hostConn && hostConn.open) {
      hostConn.send(msg);
    }
  }

  function syncStateToAll() {
    if (!isHost) return;
    // Strip secret meme from sync packet during secret_write just in case!
    const safeState = {
      ...roomState,
      meme: roomState.phase === "secret_write" ? null : roomState.meme
    };
    broadcastToGuests({ type: "state_sync", state: safeState });
    renderMpUI();
  }

  function leaveMpRoom(silent = false) {
    stopStagePlayback();
    cleanupMicNodes();
    for (const c of guestConns.values()) { try { c.close(); } catch (_) {} }
    guestConns.clear();
    if (hostConn) { try { hostConn.close(); } catch (_) {} hostConn = null; }
    if (peer) { try { peer.destroy(); } catch (_) {} peer = null; }

    isHost = false;
    roomCode = "";
    roomState = {
      connected: false, phase: "lobby", limitId: "standard", totalRounds: 5, round: 0,
      players: [], directorId: "", actorId: "", meme: null, score: null, votes: {}, roundAwarded: false
    };
    document.getElementById("cv-mp-connect-box").style.display = "block";
    document.getElementById("cv-mp-room-box").style.display = "none";
    document.getElementById("cv-mp-director-box").style.display = "none";
    document.getElementById("cv-secret-curtain").style.display = "none";
    document.getElementById("cv-script-panel").style.display = "flex";
    if (!silent) setMpConnStatus("Left room.");
  }

  function hostOnlineRoom() {
    if (typeof window.Peer === "undefined") {
      setMpConnStatus("PeerJS library failed to load!", true);
      return;
    }
    leaveMpRoom(true);
    myName = (document.getElementById("cv-mp-name").value || "Host").trim().slice(0, 18) || "Host";
    const limitId = document.getElementById("cv-mp-limit").value || "standard";
    const totalRounds = parseInt(document.getElementById("cv-mp-rounds").value, 10) || 5;
    roomCode = randomRoomCode();
    const peerId = PEER_PREFIX + roomCode;

    setMpConnStatus(`Creating online room ${roomCode}...`);
    peer = new window.Peer(peerId);

    peer.on("open", (id) => {
      isHost = true;
      myPeerId = id;
      roomState = {
        connected: true,
        phase: "lobby",
        limitId,
        totalRounds,
        round: 0,
        players: [{ id, name: myName, score: 0, isHost: true }],
        directorId: "",
        actorId: "",
        meme: null,
        score: null,
        votes: {},
        roundAwarded: false
      };
      document.getElementById("cv-mp-connect-box").style.display = "none";
      document.getElementById("cv-mp-room-box").style.display = "block";
      setMpConnStatus("");
      renderMpUI();
      window.MarioApp.setStatus(`Choicer Voicer Room ${roomCode} open!`);
    });

    peer.on("connection", (conn) => {
      conn.on("open", () => {
        if (roomState.players.length >= 6) {
          conn.send({ type: "room_error", message: "Room is full (max 6 players)." });
          setTimeout(() => conn.close(), 200);
          return;
        }
        guestConns.set(conn.peer, conn);
      });
      conn.on("data", (data) => handleHostMessage(conn.peer, data));
      conn.on("close", () => {
        guestConns.delete(conn.peer);
        roomState.players = roomState.players.filter(p => p.id !== conn.peer);
        syncStateToAll();
      });
    });

    peer.on("error", (err) => {
      setMpConnStatus(`Online room error: ${err.type || err.message}`, true);
    });
  }

  function joinOnlineRoom() {
    if (typeof window.Peer === "undefined") {
      setMpConnStatus("PeerJS library failed to load!", true);
      return;
    }
    const rawCode = (document.getElementById("cv-mp-join-code").value || "").trim().toUpperCase();
    if (!rawCode) { setMpConnStatus("Enter a Room Code (e.g. MT-4K9P) first!", true); return; }
    const normCode = rawCode.startsWith("MT-") ? rawCode : ("MT-" + rawCode);

    leaveMpRoom(true);
    myName = (document.getElementById("cv-mp-name").value || "Player").trim().slice(0, 18) || "Player";
    roomCode = normCode;
    setMpConnStatus(`Connecting to room ${roomCode}...`);

    peer = new window.Peer();
    peer.on("open", (id) => {
      myPeerId = id;
      isHost = false;
      hostConn = peer.connect(PEER_PREFIX + roomCode, { reliable: true });
      hostConn.on("open", () => {
        hostConn.send({ type: "hello", name: myName });
        document.getElementById("cv-mp-connect-box").style.display = "none";
        document.getElementById("cv-mp-room-box").style.display = "block";
        setMpConnStatus("");
      });
      hostConn.on("data", (data) => handleClientMessage(data));
      hostConn.on("close", () => {
        alert("Disconnected from Host.");
        leaveMpRoom(true);
      });
      hostConn.on("error", (err) => {
        setMpConnStatus(`Connection failed: ${err.message}`, true);
      });
    });
    peer.on("error", (err) => {
      setMpConnStatus(`Could not join ${roomCode}: ${err.type || err.message}`, true);
    });
  }

  // Host authoritative message processor
  function handleHostMessage(senderId, msg) {
    if (!isHost || !msg || typeof msg !== "object") return;

    if (msg.type === "hello") {
      const cleanName = String(msg.name || "Player").trim().slice(0, 18) || "Player";
      if (!roomState.players.some(p => p.id === senderId)) {
        roomState.players.push({ id: senderId, name: cleanName, score: 0, isHost: false });
      }
      syncStateToAll();
      return;
    }

    if (msg.type === "director_submit") {
      if (roomState.phase !== "secret_write" || senderId !== roomState.directorId) return;
      // HARD SERVER/HOST-SIDE ENFORCEMENT OF MEME LENGTH LIMIT & BUILT-IN VOICES ONLY (NO CUSTOM CHARS IN MP)!
      const safeText = sanitizeAndLimitMeme(msg.text, roomState.limitId);
      if (!safeText) return;
      const voiceId = (window.MarioApp.VOICE_CATALOG[msg.voiceId] && !window.MarioApp.isCustomVoice(msg.voiceId))
        ? msg.voiceId : "mario";
      const toneId = getToneCard(msg.toneId).id;
      const speed = Math.max(0.75, Math.min(1.45, parseFloat(msg.speed) || 1.0));
      const pitch = Math.max(-5, Math.min(5, parseFloat(msg.pitch) || 0));
      const director = roomState.players.find(p => p.id === roomState.directorId);
      const actor = roomState.players.find(p => p.id === roomState.actorId);

      roomState.meme = {
        voiceId, text: safeText, toneId, speed, pitch,
        limitId: roomState.limitId,
        directorName: director ? director.name : "Director",
        actorName: actor ? actor.name : "Actor"
      };
      roomState.phase = "reveal_record";
      roomState.score = null;
      roomState.votes = {};
      roomState.roundAwarded = false;

      const revealPkt = { type: "round_reveal", state: { ...roomState } };
      broadcastToGuests(revealPkt);
      handleClientMessage(revealPkt);
      return;
    }

    if (msg.type === "actor_take") {
      if (roomState.phase !== "reveal_record" || senderId !== roomState.actorId) return;
      // Cap transfer size defensively (~400KB base64 max)
      const b64 = typeof msg.dubMp3B64 === "string" && msg.dubMp3B64.length < 420000 ? msg.dubMp3B64 : "";
      const sc = msg.score || { total: 0, cadence: 0, pitch: 0, energy: 0, grade: "F", comments: {} };
      roomState.phase = "judging";
      roomState.score = sc;
      roomState.votes = {};
      if (!roomState.roundAwarded) {
        const actor = roomState.players.find(p => p.id === roomState.actorId);
        if (actor) actor.score += Math.max(0, Math.min(100, Math.round(sc.total || 0)));
        roomState.roundAwarded = true;
      }
      const judgePkt = { type: "round_judged", state: { ...roomState }, dubMp3B64: b64 };
      broadcastToGuests(judgePkt);
      handleClientMessage(judgePkt);
      return;
    }

    if (msg.type === "bonus_vote") {
      if (roomState.phase !== "judging" || senderId === roomState.actorId) return;
      if (roomState.votes[senderId] != null) return; // One vote per spectator!
      const pts = Math.max(5, Math.min(20, parseInt(msg.points, 10) || 10));
      roomState.votes[senderId] = pts;
      const actor = roomState.players.find(p => p.id === roomState.actorId);
      if (actor) actor.score += pts;
      syncStateToAll();
      return;
    }
  }

  function hostStartNextRound() {
    if (!isHost) return;
    if (roomState.players.length < 2) {
      alert("Invite at least 1 friend using the Room Code or Invite Link before starting!");
      return;
    }
    if (roomState.round >= roomState.totalRounds) {
      roomState.phase = "gameover";
      syncStateToAll();
      return;
    }
    roomState.round++;
    const n = roomState.players.length;
    const dirIdx = (roomState.round - 1) % n;
    const actIdx = roomState.round % n;
    roomState.directorId = roomState.players[dirIdx].id;
    roomState.actorId = roomState.players[actIdx].id;
    roomState.phase = "secret_write";
    roomState.meme = null;
    roomState.score = null;
    roomState.votes = {};
    roomState.roundAwarded = false;

    const pkt = { type: "round_secret_start", state: { ...roomState } };
    broadcastToGuests(pkt);
    handleClientMessage(pkt);
  }

  async function handleClientMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "room_error") {
      alert(msg.message || "Room error");
      leaveMpRoom(true);
      return;
    }
    if (msg.state) {
      roomState = msg.state;
      roomState.connected = true;
    }

    if (msg.type === "state_sync") {
      renderMpUI();
      return;
    }

    if (msg.type === "round_secret_start") {
      stopStagePlayback();
      cleanupMicNodes();
      currentRefResult = null;
      currentUserPcm = null;
      currentScore = null;
      resetJudgeDisplay();
      renderMpUI();

      const dir = roomState.players.find(p => p.id === roomState.directorId);
      const act = roomState.players.find(p => p.id === roomState.actorId);
      if (myPeerId === roomState.directorId) {
        // Clear previous secret text for fresh round
        const ta = document.getElementById("cv-mp-dir-text");
        if (ta) ta.value = "";
        updateCounters();
        showSecretCurtain(
          "YOU ARE THE DIRECTOR!",
          `Secretly pick a character, tone, & short meme for ${act ? act.name : "the Voice Actor"} — they can't see anything until you lock it in!`
        );
      } else {
        showSecretCurtain(
          `TOP SECRET — ${dir ? dir.name : "Director"} IS COOKING!`,
          `${dir ? dir.name : "Director"} is secretly generating an unexpected meme for ${act ? act.name : "Actor"}. Stay tuned for the surprise reveal!`
        );
      }
      return;
    }

    if (msg.type === "round_reveal" && roomState.meme) {
      renderMpUI();
      const m = roomState.meme;
      window.MarioApp.setStatus("SURPRISE REVEAL! Synthesizing meme...");
      try {
        const { res } = await generateMemeSynthesis(m.voiceId, m.text, m.toneId, m.speed, m.pitch, m.limitId);
        revealMemeOnStage(m, res, true);
        renderMpUI();
      } catch (err) {
        console.error("MP Reveal synth error:", err);
      }
      return;
    }

    if (msg.type === "round_judged") {
      renderMpUI();
      if (msg.dubMp3B64) {
        try {
          const ab = base64ToArrayBuffer(msg.dubMp3B64);
          const dec = await window.MarioApp.decodeAudioArrayBuffer(ab);
          currentUserPcm = dec.pcm;
        } catch (err) {
          console.warn("Could not decode actor dub MP3:", err);
        }
      }
      if (roomState.score) {
        const actor = roomState.players.find(p => p.id === roomState.actorId);
        displayJudgeScore(roomState.score, `${actor ? actor.name : "Actor"}'s Impression`);
      }
      if (currentUserPcm && currentRefResult) {
        playStageAudio("dub");
      }
      return;
    }
  }

  function renderMpUI() {
    if (!roomState.connected) return;
    const lim = getLimitSpec(roomState.limitId);
    document.getElementById("cv-mp-room-code").textContent = roomCode;
    document.getElementById("cv-mp-round-badge").textContent =
      roomState.phase === "lobby" ? "Lobby"
        : roomState.phase === "gameover" ? "Match Over"
        : `Round ${roomState.round} / ${roomState.totalRounds}`;
    document.getElementById("cv-mp-limit-display").innerHTML =
      `<b>Enforced Meme Limit:</b> ${lim.maxChars} chars &middot; ${lim.maxWords} words &middot; ${lim.maxSec.toFixed(1)}s max`;

    // Player Roster
    const list = document.getElementById("cv-mp-players-list");
    list.innerHTML = "";
    const sorted = roomState.players.slice().sort((a, b) => b.score - a.score);
    for (const p of sorted) {
      const badges = [];
      if (p.id === myPeerId) badges.push("YOU");
      if (p.isHost) badges.push("HOST");
      if (roomState.phase !== "lobby" && roomState.phase !== "gameover") {
        if (p.id === roomState.directorId) badges.push("DIRECTOR");
        if (p.id === roomState.actorId) badges.push("VOICE ACTOR");
      }
      const div = document.createElement("div");
      div.className = "qt-list-item" + (p.id === myPeerId ? " selected" : "");
      div.innerHTML = `
        <span><b>${escapeHtml(p.name)}</b> <span style="color:#1f5a99;font-size:10px">${badges.length ? "[" + badges.join(" | ") + "]" : ""}</span></span>
        <span style="font-family:Consolas,monospace;font-weight:700">${p.score} pts</span>
      `;
      list.appendChild(div);
    }

    // Lobby controls
    const hostLobby = document.getElementById("cv-mp-host-lobby-ctrls");
    const lobbyHint = document.getElementById("cv-mp-lobby-hint");
    const phaseBox = document.getElementById("cv-mp-phase-box");
    const dirBox = document.getElementById("cv-mp-director-box");
    const phaseTitle = document.getElementById("cv-mp-phase-title");
    const phaseBody = document.getElementById("cv-mp-phase-body");

    if (roomState.phase === "lobby") {
      hostLobby.style.display = isHost ? "flex" : "none";
      const startBtn = document.getElementById("cv-mp-start-btn");
      startBtn.disabled = roomState.players.length < 2;
      lobbyHint.textContent = roomState.players.length < 2
        ? "Share the Invite Link or Room Code — need at least 2 players to start!"
        : (isHost ? "Everyone's here! Click Start Blind Surprise Match!" : "Waiting for Host to start the match...");
      phaseBox.style.display = "none";
      dirBox.style.display = "none";
      return;
    }

    hostLobby.style.display = "none";
    lobbyHint.textContent = "";
    phaseBox.style.display = "block";

    const dir = roomState.players.find(p => p.id === roomState.directorId);
    const act = roomState.players.find(p => p.id === roomState.actorId);
    const amDirector = myPeerId === roomState.directorId;
    const amActor = myPeerId === roomState.actorId;

    if (roomState.phase === "secret_write") {
      phaseTitle.textContent = `Round ${roomState.round}: Secret Blind Generation`;
      if (amDirector) {
        dirBox.style.display = "block";
        updateCounters();
        phaseBody.innerHTML = `<div style="font-size:11px"><b>You are the Director!</b> Build a secret meme below for <b>${escapeHtml(act?.name || "Actor")}</b>. They cannot see it until you lock it in!</div>`;
      } else {
        dirBox.style.display = "none";
        phaseBody.innerHTML = `
          <div style="font-size:11px;line-height:1.45">
            <b>${escapeHtml(dir?.name || "Director")}</b> is secretly generating a meme for <b>${escapeHtml(act?.name || "Actor")}</b>!<br>
            ${amActor ? "<b>YOU ARE UP NEXT!</b> Get your microphone ready — you'll hear the surprise line when they lock it in!" : "Spectating blindly until the surprise reveal!"}
          </div>
        `;
      }
      return;
    }

    dirBox.style.display = "none";

    if (roomState.phase === "reveal_record") {
      phaseTitle.textContent = `Round ${roomState.round}: Surprise Reveal & Recording!`;
      if (amActor) {
        phaseBody.innerHTML = `
          <div style="font-size:11px;margin-bottom:6px"><b>IT'S YOUR TURN!</b> Listen to the surprise meme on the right, then record your impression to match the tone!</div>
          <div class="qt-row">
            <button class="qt-mini-btn primary" id="cv-mp-rec-start" type="button" style="flex:1">Record Impression (Mic)</button>
            <button class="qt-mini-btn danger" id="cv-mp-rec-stop" type="button" style="display:none">Stop &amp; Submit</button>
            <button class="qt-mini-btn" id="cv-mp-rec-demo" type="button" title="No mic? Submit a simulated test take">No-Mic Test</button>
          </div>
          <div class="qt-row" style="margin-top:4px">
            <div class="cv-meter-track" style="flex:1"><div class="cv-meter-fill" id="cv-mp-mic-meter" style="width:0%;background:#18a038"></div></div>
            <span id="cv-mp-rec-timer" style="font-family:Consolas,monospace;font-size:11px;width:72px;text-align:right">0.0s</span>
          </div>
          <div id="cv-mp-rec-status" style="font-size:11px;color:#444;margin-top:4px">Ready to record!</div>
        `;
        wireMpActorRecordingButtons();
      } else {
        phaseBody.innerHTML = `
          <div style="font-size:11px;line-height:1.45">
            <b>SURPRISE REVEALED!</b> Waiting for <b>${escapeHtml(act?.name || "Actor")}</b> to record their voice impression...<br>
            You can replay the meme on the right while they record!
          </div>
        `;
      }
      return;
    }

    if (roomState.phase === "judging") {
      phaseTitle.textContent = `Round ${roomState.round}: Judges & Audience Bonus Vote`;
      const myVoted = roomState.votes && roomState.votes[myPeerId] != null;
      const voteCount = Object.keys(roomState.votes || {}).length;
      let html = `
        <div style="font-size:11px;margin-bottom:6px">
          <b>${escapeHtml(act?.name || "Actor")}</b> scored <b>${roomState.score?.total || 0}/100 (Grade ${roomState.score?.grade || "—"})</b> from the Signal Judges!
        </div>
      `;
      if (!amActor && !myVoted) {
        html += `
          <div style="font-size:11px;margin-bottom:4px"><b>Audience Impression / Comedy Bonus Vote:</b></div>
          <div class="qt-row" id="cv-mp-vote-row">
            <button class="qt-mini-btn" data-vote="5" type="button">+5 Meh</button>
            <button class="qt-mini-btn" data-vote="10" type="button">+10 Good</button>
            <button class="qt-mini-btn primary" data-vote="15" type="button">+15 Hilarious</button>
            <button class="qt-mini-btn primary" data-vote="20" type="button">+20 Spot-On!</button>
          </div>
        `;
      } else if (!amActor && myVoted) {
        html += `<div style="font-size:11px;color:#087a24;margin-bottom:4px">Voted +${roomState.votes[myPeerId]} bonus pts! (${voteCount} votes cast)</div>`;
      } else {
        html += `<div style="font-size:11px;color:#555;margin-bottom:4px">Audience bonus votes received: ${voteCount}</div>`;
      }
      if (isHost) {
        const nextLabel = roomState.round >= roomState.totalRounds ? "Show Final Podium!" : `Start Round ${roomState.round + 1} →`;
        html += `<div class="qt-row" style="margin-top:6px"><button class="qt-mini-btn primary" id="cv-mp-next-round" type="button" style="flex:1">${nextLabel}</button></div>`;
      } else {
        html += `<div style="font-size:11px;color:#666;margin-top:4px">Waiting for Host to advance to next round...</div>`;
      }
      phaseBody.innerHTML = html;

      phaseBody.querySelectorAll("[data-vote]").forEach(btn => {
        btn.addEventListener("click", () => {
          sendToHost({ type: "bonus_vote", points: parseInt(btn.getAttribute("data-vote"), 10) });
        });
      });
      const nextBtn = document.getElementById("cv-mp-next-round");
      if (nextBtn) nextBtn.addEventListener("click", hostStartNextRound);
      return;
    }

    if (roomState.phase === "gameover") {
      phaseTitle.textContent = "Final Podium — Match Complete!";
      const winner = sorted[0];
      let html = `
        <div style="font-size:13px;font-weight:700;color:#1f4f82;margin-bottom:6px">
          Winner: ${escapeHtml(winner ? winner.name : "Nobody")} (${winner ? winner.score : 0} pts)!
        </div>
      `;
      if (isHost) {
        html += `<button class="qt-mini-btn primary" id="cv-mp-play-again" type="button" style="width:100%">Play Again (Reset Scores)</button>`;
      }
      phaseBody.innerHTML = html;
      const again = document.getElementById("cv-mp-play-again");
      if (again) {
        again.addEventListener("click", () => {
          roomState.players.forEach(p => { p.score = 0; });
          roomState.round = 0;
          roomState.phase = "lobby";
          syncStateToAll();
        });
      }
    }
  }

  function wireMpActorRecordingButtons() {
    const startBtn = document.getElementById("cv-mp-rec-start");
    const stopBtn = document.getElementById("cv-mp-rec-stop");
    const demoBtn = document.getElementById("cv-mp-rec-demo");
    const meterEl = document.getElementById("cv-mp-mic-meter");
    const timerEl = document.getElementById("cv-mp-rec-timer");
    const stEl = document.getElementById("cv-mp-rec-status");
    const setSt = (m) => { if (stEl) stEl.textContent = m; };

    const submitActorPcm = async (userPcm, sr) => {
      if (!currentRefResult) return;
      currentUserPcm = userPcm;
      setSt("Scoring impression & compressing dub to MP3 for room...");
      const score = window.MarioAudioSep.computeToneMatchScore(currentRefResult.pcm, userPcm, sr);
      let b64 = "";
      try {
        const blob = await window.MarioExporter.encodePcmToMp3Blob(userPcm, null, sr, 64);
        const ab = await blob.arrayBuffer();
        b64 = arrayBufferToBase64(ab);
      } catch (err) {
        console.warn("MP3 dub encode error:", err);
      }
      // Trim Float32Arrays to regular arrays so PeerJS JSON serialization stays clean & compact
      const cleanScore = {
        ...score,
        refEnv: Array.from(score.refEnv || []).map(v => +v.toFixed(3)),
        userEnv: Array.from(score.userEnv || []).map(v => +v.toFixed(3))
      };
      sendToHost({ type: "actor_take", score: cleanScore, dubMp3B64: b64 });
    };

    if (startBtn) {
      startBtn.addEventListener("click", () => {
        if (!currentRefResult) return;
        const lim = getLimitSpec(roomState.limitId);
        const capSec = Math.min(lim.maxSec + 3.0, Math.max(4.5, currentRefResult.duration + 2.8));
        startBtn.style.display = "none";
        stopBtn.style.display = "inline-block";
        startMicRecording(capSec, setSt, meterEl, timerEl, (pcm, sr) => {
          startBtn.style.display = "inline-block";
          stopBtn.style.display = "none";
          submitActorPcm(pcm, sr);
        });
      });
    }
    if (stopBtn) {
      stopBtn.addEventListener("click", () => finishMicRecording(setSt, meterEl));
    }
    if (demoBtn) {
      demoBtn.addEventListener("click", () => {
        const take = createDemoTestTake();
        if (take) submitActorPcm(take.pcm, take.sr);
      });
    }
  }

  // ---------- Export Dub / Meme as MP4 or MP3 ----------
  async function exportCurrentTake(kind) {
    if (!currentRefResult || !currentMeme) {
      alert("Generate or reveal a Choicer Voicer meme first!");
      return;
    }
    stopStagePlayback();
    const useDub = !!currentUserPcm;
    const pcm = useDub ? currentUserPcm : currentRefResult.pcm;
    const sr = currentRefResult.sampleRate || window.MarioApp.masterSampleRate;
    const dur = pcm.length / sr;
    const safeSlug = (currentMeme.voiceId || "choicer") + (useDub ? "_dub" : "_meme");

    if (kind === "wav") {
      window.MarioExporter.exportWAV(pcm, sr, currentMeme.text, safeSlug);
      return;
    }

    const settings = window.MarioApp.getSettings();
    if (kind === "mp3") {
      window.MarioApp.showExportProgress("Exporting Choicer Voicer MP3...", "Encoding MP3...", 0.05);
      try {
        await window.MarioExporter.exportStereoMP3(
          pcm, null, sr, settings.mp3Bitrate || 192,
          `choicer_voicer_${safeSlug}.mp3`,
          (f, m) => window.MarioApp.updateExportProgress(f, m)
        );
      } finally {
        setTimeout(() => window.MarioApp.hideExportProgress(), 200);
      }
      return;
    }

    // MP4 Export (Character video lip-synced to your voice dub + subtitles!)
    window.MarioApp.showExportProgress("Exporting Choicer Voicer MP4...", "Preparing frames...", 0.02);
    const renderSettings = { ...settings, voice: currentMeme.voiceId };
    const bag = {};
    const label = useDub
      ? `DUBBED BY: ${currentMeme.actorName || "YOU"}${currentScore ? ` (Grade ${currentScore.grade} - ${currentScore.total}/100)` : ""}`
      : `CHOICER VOICER: ${window.MarioApp.VOICE_CATALOG[currentMeme.voiceId]?.label || currentMeme.voiceId}`;

    try {
      await window.MarioExporter.exportCustomMP4({
        width: 480,
        height: 360,
        fps: settings.mp4Fps || 30,
        duration: dur,
        sampleRate: sr,
        pcmLeft: pcm,
        pcmRight: pcm,
        bitrateMbps: settings.mp4BitrateMbps || 2,
        filename: `choicer_voicer_${safeSlug}.mp4`,
        onProgress: (f, m) => window.MarioApp.updateExportProgress(f, m),
        renderFrame: async (ctx, w, h, t) => {
          const refT = useDub && dur > 0.05 ? (t / dur) * currentRefResult.duration : t;
          await window.MarioApp.visualManager.renderAtTimeAsync(
            ctx, w, h, Math.min(currentRefResult.duration, refT),
            currentRefResult, renderSettings, bag
          );
          drawStageSubtitle(ctx, w, h, currentMeme.text, label);
        }
      });
    } catch (err) {
      alert("MP4 Export failed: " + err.message);
    } finally {
      setTimeout(() => window.MarioApp.hideExportProgress(), 220);
    }
  }

  // ---------- Wire All UI Event Listeners ----------
  function bindEvents() {
    // Sub-tab switching (when on GitHub Pages)
    const tabMp = document.getElementById("cv-tab-mp");
    const tabSp = document.getElementById("cv-tab-sp");
    const switchSubTab = (tab) => {
      activeSubTab = tab;
      document.getElementById("cv-mp-view").style.display = tab === "mp" ? "block" : "none";
      document.getElementById("cv-sp-view").style.display = tab === "sp" ? "block" : "none";
      document.getElementById("cv-left-title").textContent =
        tab === "mp" ? "Online Multiplayer Room (Blind Surprise Mode)" : "Choicer Voicer — Singleplayer Studio";
      if (tabMp) tabMp.classList.toggle("primary", tab === "mp");
      if (tabSp) tabSp.classList.toggle("primary", tab === "sp");
    };
    if (tabMp) tabMp.addEventListener("click", () => switchSubTab("mp"));
    if (tabSp) tabSp.addEventListener("click", () => switchSubTab("sp"));

    // Singleplayer sub-modes
    const spMystBtn = document.getElementById("cv-sp-mode-mystery");
    const spCustBtn = document.getElementById("cv-sp-mode-custom");
    spMystBtn.addEventListener("click", () => {
      spSubMode = "mystery";
      spMystBtn.classList.add("primary");
      spCustBtn.classList.remove("primary");
      document.getElementById("cv-sp-mystery-box").style.display = "block";
      document.getElementById("cv-sp-custom-box").style.display = "none";
    });
    spCustBtn.addEventListener("click", () => {
      spSubMode = "custom";
      spCustBtn.classList.add("primary");
      spMystBtn.classList.remove("primary");
      document.getElementById("cv-sp-mystery-box").style.display = "none";
      document.getElementById("cv-sp-custom-box").style.display = "block";
    });

    // Singleplayer Mystery & Custom buttons
    document.getElementById("cv-sp-roll-btn").addEventListener("click", spRollMystery);
    document.getElementById("cv-sp-reveal-btn").addEventListener("click", spRevealMystery);
    document.getElementById("cv-sp-gen-btn").addEventListener("click", spGenerateCustom);
    document.getElementById("cv-sp-rand-idea").addEventListener("click", () => {
      const p = MYSTERY_MEMES[Math.floor(Math.random() * MYSTERY_MEMES.length)];
      document.getElementById("cv-sp-voice").value = p.voice;
      document.getElementById("cv-sp-text").value = p.text;
      updateCounters();
    });

    document.getElementById("cv-sp-speed").addEventListener("input", (e) => {
      document.getElementById("cv-sp-speed-val").textContent = parseFloat(e.target.value).toFixed(2) + "x";
    });
    document.getElementById("cv-sp-pitch").addEventListener("input", (e) => {
      document.getElementById("cv-sp-pitch-val").textContent = e.target.value + "st";
    });
    document.getElementById("cv-sp-text").addEventListener("input", updateCounters);

    // Singleplayer Recording Controls
    const spRecBtn = document.getElementById("cv-btn-record");
    const spStopBtn = document.getElementById("cv-btn-stop-rec");
    const spStEl = document.getElementById("cv-rec-status");
    const spMeter = document.getElementById("cv-mic-meter");
    const spTimer = document.getElementById("cv-rec-timer");
    const setSpStatus = (m) => { if (spStEl) spStEl.textContent = m; };

    document.getElementById("cv-btn-replay-orig").addEventListener("click", () => playStageAudio("ref"));
    document.getElementById("cv-btn-play-dub").addEventListener("click", () => playStageAudio("dub"));
    spRecBtn.addEventListener("click", () => {
      if (!currentRefResult) return;
      const cap = Math.min(16.0, Math.max(4.5, currentRefResult.duration + 3.0));
      spRecBtn.style.display = "none";
      spStopBtn.style.display = "inline-block";
      startMicRecording(cap, setSpStatus, spMeter, spTimer, (pcm, sr) => {
        spRecBtn.style.display = "inline-block";
        spStopBtn.style.display = "none";
        handleSpTakeComplete(pcm, sr);
      });
    });
    spStopBtn.addEventListener("click", () => finishMicRecording(setSpStatus, spMeter));
    document.getElementById("cv-btn-demo-take").addEventListener("click", () => {
      const take = createDemoTestTake();
      if (take) handleSpTakeComplete(take.pcm, take.sr);
    });

    // Stage playback & Export
    document.getElementById("cv-stage-replay").addEventListener("click", () => playStageAudio("ref"));
    document.getElementById("cv-stage-playdub").addEventListener("click", () => playStageAudio("dub"));
    document.getElementById("cv-stage-stop").addEventListener("click", stopStagePlayback);
    document.getElementById("cv-btn-export-mp4").addEventListener("click", () => exportCurrentTake("mp4"));
    document.getElementById("cv-btn-export-mp3").addEventListener("click", () => exportCurrentTake("mp3"));

    // Online Multiplayer Controls
    document.getElementById("cv-mp-host-btn").addEventListener("click", hostOnlineRoom);
    document.getElementById("cv-mp-join-btn").addEventListener("click", joinOnlineRoom);
    document.getElementById("cv-mp-leave-btn").addEventListener("click", () => leaveMpRoom(false));
    document.getElementById("cv-mp-start-btn").addEventListener("click", hostStartNextRound);
    document.getElementById("cv-mp-copy-link").addEventListener("click", async () => {
      const url = `${location.origin}${location.pathname}?mode=choicer&room=${encodeURIComponent(roomCode)}`;
      try {
        await navigator.clipboard.writeText(url);
        window.MarioApp.setStatus(`Copied Invite Link for ${roomCode}!`);
      } catch (_) {
        prompt("Copy this Invite Link for your friends:", url);
      }
    });

    // MP Secret Director Builder Controls
    document.getElementById("cv-mp-dir-speed").addEventListener("input", (e) => {
      document.getElementById("cv-mp-dir-speed-val").textContent = parseFloat(e.target.value).toFixed(2) + "x";
    });
    document.getElementById("cv-mp-dir-pitch").addEventListener("input", (e) => {
      document.getElementById("cv-mp-dir-pitch-val").textContent = e.target.value + "st";
    });
    document.getElementById("cv-mp-dir-text").addEventListener("input", updateCounters);
    document.getElementById("cv-mp-dir-rand").addEventListener("click", () => {
      const lim = getLimitSpec(roomState.limitId);
      const p = MYSTERY_MEMES[Math.floor(Math.random() * MYSTERY_MEMES.length)];
      document.getElementById("cv-mp-dir-voice").value = p.voice;
      document.getElementById("cv-mp-dir-text").value = sanitizeAndLimitMeme(p.text, lim.id);
      document.getElementById("cv-mp-dir-tone").value = TONE_CARDS[Math.floor(Math.random() * TONE_CARDS.length)].id;
      updateCounters();
    });

    // Secret local preview for Director ONLY (does not broadcast!)
    document.getElementById("cv-mp-dir-preview").addEventListener("click", async () => {
      const voiceId = document.getElementById("cv-mp-dir-voice").value;
      const toneId = document.getElementById("cv-mp-dir-tone").value;
      const speed = parseFloat(document.getElementById("cv-mp-dir-speed").value) || 1.0;
      const pitch = parseFloat(document.getElementById("cv-mp-dir-pitch").value) || 0;
      const raw = document.getElementById("cv-mp-dir-text").value;
      if (!raw.trim()) { alert("Type a short meme first!"); return; }
      const btn = document.getElementById("cv-mp-dir-preview");
      btn.disabled = true;
      btn.textContent = "Previewing...";
      try {
        const { res } = await generateMemeSynthesis(voiceId, raw, toneId, speed, pitch, roomState.limitId);
        const ac = window.MarioApp.ensureAudioContext();
        const buf = ac.createBuffer(1, res.pcm.length, res.sampleRate);
        buf.getChannelData(0).set(res.pcm);
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.connect(ac.destination);
        src.start(0);
      } catch (err) {
        alert("Preview failed: " + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "Secret Preview (Only Me)";
      }
    });

    // Lock In & Reveal to Room (enforcing room meme length limit!)
    document.getElementById("cv-mp-dir-lock").addEventListener("click", () => {
      const lim = getLimitSpec(roomState.limitId);
      const raw = document.getElementById("cv-mp-dir-text").value;
      if (!raw.trim()) { alert("Type a meme line for the Voice Actor first!"); return; }
      if (raw.length > lim.maxChars || countWords(raw) > lim.maxWords) {
        alert(`Meme exceeds the room limit (${lim.maxChars} chars / ${lim.maxWords} words max)! Shorten it so it isn't movie-length.`);
        return;
      }
      const safeText = sanitizeAndLimitMeme(raw, lim.id);
      sendToHost({
        type: "director_submit",
        voiceId: document.getElementById("cv-mp-dir-voice").value,
        toneId: document.getElementById("cv-mp-dir-tone").value,
        speed: parseFloat(document.getElementById("cv-mp-dir-speed").value) || 1.0,
        pitch: parseFloat(document.getElementById("cv-mp-dir-pitch").value) || 0,
        text: safeText
      });
    });
  }

  // ---------- Register Mode Controller ----------
  function register() {
    if (!window.MarioApp) return;
    window.addEventListener("mariotalk:baseready", () => {
      if (initialized && !currentMeme && !currentSecretHidden) {
        drawStageIdle("mario");
      }
    });
    // Live-refresh Singleplayer voice list with Custom Characters (NEVER Online Multiplayer!)
    window.addEventListener("mariotalk:voiceschanged", () => {
      const spSel = document.getElementById("cv-sp-voice");
      if (!spSel) return;
      const cur = spSel.value || "mario";
      spSel.innerHTML = window.MarioApp.buildVoiceSelectOptionsHtml(cur, { includeCustom: true });
      if (window.MarioApp.VOICE_CATALOG[cur]) spSel.value = cur;
    });
    window.MarioApp.registerModeController("choicer", {
      onActivate() {
        if (!initialized) {
          buildUI();
          initialized = true;
        }
        if (currentMeme && !currentSecretHidden) {
          drawStageIdle(currentMeme.voiceId);
        } else if (!currentSecretHidden) {
          drawStageIdle("mario");
        }
      },
      onDeactivate() {
        stopStagePlayback();
        cleanupMicNodes();
      },
      onExport(kind) {
        exportCurrentTake(kind);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", register);
  } else {
    register();
  }
})(window);
