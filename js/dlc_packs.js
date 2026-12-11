// Mario Talk — DLC / Extra Content Voice Pack (.zip) Importer & Manager
// Supports:
//  - Single-character & Multi-character DLC `.mariotalk.zip` packs (format: mariotalk_dlc_v2) built with the Mario Talk Python SDK
//  - Legacy single-character `.mariotalk.zip` archives (format: mariotalk_custom_character_v1)
//  - Raw folder ZIPs containing corpus.json + audio.mp3/wav + optional video.mp4
// Imported DLC characters persist locally in IndexedDB (100% static & GitHub Pages ready)
// and work across Classic Line Maker, YTP Maker, Lyric Replacer, and Singleplayer Choicer Voicer
// (automatically excluded from Online Multiplayer so remote peers always stay in sync).

(function (global) {
  "use strict";

  const DB_NAME = "MarioTalkCustomCharsDB";
  const DB_VERSION = 1;
  const STORE_NAME = "characters";

  let savedRecords = [];

  // ---------- IndexedDB Persistence ----------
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

  // ---------- Audio / Helper Utilities ----------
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

  function makeDlcId(raw) {
    const slug = String(raw || "pack")
      .toLowerCase()
      .replace(/^dlc_/, "")
      .replace(/^custom_/, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 24) || "voice";
    return "dlc_" + slug;
  }

  // ---------- Pure-JS Standard PKZIP Parser (STORE + DEFLATE) ----------
  async function parseStandardZipArrayBuffer(ab) {
    const u8 = new Uint8Array(ab);
    const dv = new DataView(ab);
    const td = new TextDecoder();

    let eocdOff = -1;
    const minSearch = Math.max(0, u8.length - 65560);
    for (let i = u8.length - 22; i >= minSearch; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocdOff = i; break; }
    }
    if (eocdOff < 0) throw new Error("Not a valid .zip file (missing ZIP End-of-Central-Directory).");

    const entryCount = dv.getUint16(eocdOff + 10, true);
    let cdOff = dv.getUint32(eocdOff + 16, true);
    const files = new Map();

    for (let idx = 0; idx < entryCount; idx++) {
      if (cdOff + 46 > u8.length || dv.getUint32(cdOff, true) !== 0x02014b50) break;
      const method = dv.getUint16(cdOff + 10, true);
      const compSize = dv.getUint32(cdOff + 20, true);
      const nameLen = dv.getUint16(cdOff + 28, true);
      const extraLen = dv.getUint16(cdOff + 30, true);
      const commentLen = dv.getUint16(cdOff + 32, true);
      const localOff = dv.getUint32(cdOff + 42, true);
      const name = td.decode(u8.subarray(cdOff + 46, cdOff + 46 + nameLen)).replace(/\\/g, "/").replace(/^\/+/, "");
      cdOff += 46 + nameLen + extraLen + commentLen;

      if (!name || name.endsWith("/")) continue;
      if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) continue;
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataOff = localOff + 30 + lNameLen + lExtraLen;
      const rawSlice = u8.subarray(dataOff, dataOff + compSize);

      let outBytes;
      if (method === 0) {
        outBytes = rawSlice.slice();
      } else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const ds = new DecompressionStream("deflate-raw");
        const stream = new Blob([rawSlice]).stream().pipeThrough(ds);
        outBytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        throw new Error(`Unsupported ZIP compression method (${method}) for ${name}`);
      }
      files.set(name, outBytes);
    }
    return files;
  }

  function findFile(files, prefix, relName) {
    if (!relName) return null;
    const cleanRel = String(relName).replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
    const key = prefix ? `${prefix}/${cleanRel}` : cleanRel;
    if (files.has(key)) return files.get(key);
    if (files.has(cleanRel)) return files.get(cleanRel);
    const low = key.toLowerCase();
    for (const [k, v] of files.entries()) {
      if (k.toLowerCase() === low) return v;
    }
    return null;
  }

  function readJsonFile(files, prefix, relName) {
    const bytes = findFile(files, prefix, relName);
    if (!bytes) return null;
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // ---------- Hydrate & Register Stored DLC Character ----------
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
        imageEngine = new global.CustomImageVisualEngine(bitmaps, 0);
      }
    } else if (Array.isArray(rec.videoClipsMeta) && rec.videoClipsMeta.length) {
      const clipEntries = [];
      for (const vc of rec.videoClipsMeta) {
        if (!vc.blob) continue;
        try {
          const ab = await vc.blob.arrayBuffer();
          const eng = new global.MarioVideoEngine(0);
          await eng.loadFromArrayBuffer(ab, null, 0, { fastMode: true, mimeType: vc.blob.type || "video/mp4" });
          clipEntries.push({ startSec: vc.startSec || 0, endSec: vc.endSec || 60, engine: eng });
        } catch (err) {
          console.warn("Could not restore DLC video clip:", err);
        }
      }
      if (clipEntries.length === 1) {
        videoEngine = clipEntries[0].engine;
      } else if (clipEntries.length > 1) {
        videoEngine = new global.MultiClipVideoEngine(clipEntries);
      }
    }

    // Fallback clean title card if audio-only pack had no video/images
    if (!videoEngine && !imageEngine) {
      const c = document.createElement("canvas");
      c.width = 480; c.height = 360;
      const g = c.getContext("2d");
      g.fillStyle = "#243b55"; g.fillRect(0, 0, 480, 360);
      g.fillStyle = "#ffffff"; g.font = "bold 32px Segoe UI, Arial"; g.textAlign = "center";
      g.fillText(rec.label || "DLC Voice", 240, 185);
      g.fillStyle = "#bcd4ec"; g.font = "14px Segoe UI, Arial";
      g.fillText(rec.group || "Mario Talk DLC Pack", 240, 215);
      const bm = await createImageBitmap(c);
      imageEngine = new global.CustomImageVisualEngine([bm], 0);
    }

    global.MarioApp.registerCustomVoice({
      id: rec.id,
      label: rec.label,
      group: rec.group || "DLC Voice Packs",
      tag: rec.tag,
      pcm,
      sampleRate: sr,
      baseF0: rec.baseF0 || 160,
      utterances: rec.utterances || [],
      tokens: rec.tokens || [],
      wordCount: rec.wordCount || 0,
      phonemeCount: rec.phonemeCount || new Set((rec.tokens || []).map(t => t.ph)).size,
      visualKind: imageEngine ? "images" : "video",
      videoEngine,
      imageEngine,
      visuals: rec.visuals || { idle: 0, visemes: { open: [0], closed: [0], round: [0], smile: [0] } }
    });
  }

  async function restoreAllDlcCharacters() {
    try {
      savedRecords = await dbGetAll();
      for (const rec of savedRecords) {
        try {
          await hydrateAndRegisterRecord(rec);
        } catch (err) {
          console.warn(`Failed restoring DLC character "${rec.label}":`, err);
        }
      }
      renderDlcManagerList();
    } catch (err) {
      console.warn("DLC Voice Pack DB restore skipped:", err);
    }
  }

  // ---------- Import Single Character Entry From Unpacked ZIP Map ----------
  async function installSingleEntryFromZip(files, prefix, manifest, packLabel) {
    // Support v2 (manifest.json + corpus.json), v1 (character.json), or raw (corpus.json)
    let corpus = null;
    if (manifest && manifest.corpusFile) {
      corpus = readJsonFile(files, prefix, manifest.corpusFile);
    }
    if (!corpus) {
      corpus = readJsonFile(files, prefix, "corpus.json");
    }
    const meta = manifest || corpus;
    const tokens = (corpus && Array.isArray(corpus.tokens) && corpus.tokens.length)
      ? corpus.tokens
      : (meta && Array.isArray(meta.tokens) ? meta.tokens : null);
    if (!meta || !tokens || !tokens.length) {
      throw new Error(`Missing valid tokens in ${prefix || "archive"} (invalid Mario Talk pack).`);
    }

    const utterances = (corpus && Array.isArray(corpus.utterances))
      ? corpus.utterances
      : (Array.isArray(meta.utterances) ? meta.utterances : []);
    const visuals = (corpus && corpus.visuals)
      || meta.visuals
      || { idle: 0, visemes: { open: [0], closed: [0], round: [0], smile: [0] } };

    // Locate audio (supports audio.mp3 OR audio.wav)
    const audioCandidates = [
      meta.audioFile,
      "audio.mp3",
      "audio.wav"
    ].filter(Boolean);
    let audioBytes = null;
    for (const cand of audioCandidates) {
      audioBytes = findFile(files, prefix, cand);
      if (audioBytes) break;
    }
    if (!audioBytes) {
      throw new Error(`Missing voice audio (audio.mp3 or audio.wav) in ${prefix || "archive"}.`);
    }

    const label = String(meta.label || (corpus && corpus.name) || meta.id || "DLC Character").trim().slice(0, 36);
    const group = String(meta.group || (corpus && corpus.group) || packLabel || "DLC Voice Packs").trim().slice(0, 36);
    const dec = await global.MarioApp.decodeAudioArrayBuffer(
      audioBytes.buffer.slice(audioBytes.byteOffset, audioBytes.byteOffset + audioBytes.byteLength)
    );
    const sr = global.MarioApp.masterSampleRate || 44100;
    const pcmRes = resampleMono(dec.pcm, dec.sampleRate, sr);
    const pcm16 = encodeFloat32ToInt16Buf(pcmRes);

    // Locate visuals (single video.mp4, v1 clips/*, or images/*)
    const videoClipsMeta = [];
    if (meta.videoFile) {
      const vb = findFile(files, prefix, meta.videoFile);
      if (vb) {
        videoClipsMeta.push({
          name: meta.videoFile,
          blob: new Blob([vb], { type: /\.webm$/i.test(meta.videoFile) ? "video/webm" : "video/mp4" }),
          startSec: 0,
          endSec: Math.max(10, pcmRes.length / sr + 5)
        });
      }
    } else if (Array.isArray(meta.clipFiles) && meta.clipFiles.length) {
      for (const cf of meta.clipFiles) {
        const vb = findFile(files, prefix, cf.file);
        if (vb) {
          videoClipsMeta.push({
            name: cf.name || cf.file,
            blob: new Blob([vb], { type: cf.type || "video/mp4" }),
            startSec: cf.startSec || 0,
            endSec: cf.endSec || 60
          });
        }
      }
    } else {
      const defaultVid = findFile(files, prefix, "video.mp4");
      if (defaultVid) {
        videoClipsMeta.push({
          name: "video.mp4",
          blob: new Blob([defaultVid], { type: "video/mp4" }),
          startSec: 0,
          endSec: Math.max(10, pcmRes.length / sr + 5)
        });
      }
    }

    const imageBlobs = [];
    if (Array.isArray(meta.imageFiles) && meta.imageFiles.length) {
      for (const imf of meta.imageFiles) {
        const ib = findFile(files, prefix, imf.file);
        if (ib) imageBlobs.push(new Blob([ib], { type: imf.type || "image/png" }));
      }
    } else {
      // Auto-discover any images/* inside prefix
      const imgPre = prefix ? `${prefix}/images/` : "images/";
      for (const [k, v] of files.entries()) {
        if (k.startsWith(imgPre) && /\.(png|jpe?g|webp)$/i.test(k)) {
          const mime = /\.png$/i.test(k) ? "image/png" : (/\.webp$/i.test(k) ? "image/webp" : "image/jpeg");
          imageBlobs.push(new Blob([v], { type: mime }));
        }
      }
    }

    const baseId = makeDlcId(meta.id || (corpus && corpus.id) || label);
    const tag = String(meta.tag || baseId.replace(/^dlc_/, "")).toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 22) || baseId;
    const uniqueWords = new Set(tokens.map(t => t.word).filter(Boolean)).size;
    const uniquePhs = new Set(tokens.map(t => t.ph).filter(Boolean)).size;

    const record = {
      id: baseId,
      label,
      group,
      packName: packLabel || group,
      tag,
      version: String(meta.version || "1.0.0"),
      author: String(meta.author || ""),
      createdAt: Date.now(),
      sampleRate: sr,
      pcm16,
      baseF0: Number((corpus && corpus.baseF0) || meta.baseF0) || 160,
      utterances,
      tokens,
      visuals,
      wordCount: Number(meta.wordCount) || uniqueWords,
      phonemeCount: Number(meta.phonemeCoverage) || uniquePhs,
      visualKind: (meta.visualKind === "images" && imageBlobs.length) || (!videoClipsMeta.length && imageBlobs.length)
        ? "images"
        : "video",
      videoClipsMeta,
      imageBlobs
    };

    await dbPut(record);
    await hydrateAndRegisterRecord(record);
    return record;
  }

  // ---------- Import `.mariotalk.zip` (Single Character OR Multi-Character DLC Pack) ----------
  async function importDlcZipFile(file) {
    if (!file) return [];
    global.MarioApp.showExportProgress("Importing Voice Pack / DLC (.zip)...", `Reading ${file.name}...`, 0.10);
    const installed = [];
    try {
      const ab = await file.arrayBuffer();
      const files = await parseStandardZipArrayBuffer(ab);

      // Detect if everything is nested inside one top-level folder (common when manually zipped)
      let rootPrefix = "";
      if (!files.has("manifest.json") && !files.has("character.json") && !files.has("corpus.json")) {
        const firstDirs = new Set(Array.from(files.keys()).map(k => k.split("/")[0]).filter(Boolean));
        if (firstDirs.size === 1) {
          const only = Array.from(firstDirs)[0];
          if (files.has(`${only}/manifest.json`) || files.has(`${only}/character.json`) || files.has(`${only}/corpus.json`)) {
            rootPrefix = only;
          }
        }
      }

      const v2Manifest = readJsonFile(files, rootPrefix, "manifest.json");
      const v1Manifest = !v2Manifest ? readJsonFile(files, rootPrefix, "character.json") : null;

      if (v2Manifest && v2Manifest.type === "pack" && Array.isArray(v2Manifest.characters)) {
        const chars = v2Manifest.characters;
        if (!chars.length) throw new Error("DLC pack manifest contains 0 characters.");
        const packLabel = String(v2Manifest.packName || file.name.replace(/(\.mariotalk)?\.zip$/i, "")).trim();
        for (let i = 0; i < chars.length; i++) {
          const ch = chars[i];
          const subDir = (rootPrefix ? `${rootPrefix}/` : "") + String(ch.dir || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
          global.MarioApp.updateExportProgress(
            0.18 + 0.78 * (i / Math.max(1, chars.length)),
            `Installing ${ch.label || ch.id || ("character " + (i + 1))} (${i + 1}/${chars.length})...`
          );
          const subManifest = readJsonFile(files, subDir, "manifest.json") || readJsonFile(files, subDir, "character.json") || {};
          const rec = await installSingleEntryFromZip(files, subDir, subManifest, packLabel);
          installed.push(rec);
        }
      } else if (v2Manifest) {
        global.MarioApp.updateExportProgress(0.45, `Installing "${v2Manifest.label || file.name}"...`);
        const rec = await installSingleEntryFromZip(files, rootPrefix, v2Manifest, v2Manifest.group || "DLC Voice Packs");
        installed.push(rec);
      } else if (v1Manifest) {
        global.MarioApp.updateExportProgress(0.45, `Installing "${v1Manifest.label || file.name}"...`);
        const rec = await installSingleEntryFromZip(files, rootPrefix, v1Manifest, "Imported Voice Packs");
        installed.push(rec);
      } else if (findFile(files, rootPrefix, "corpus.json")) {
        global.MarioApp.updateExportProgress(0.45, `Installing character from ${file.name}...`);
        const rec = await installSingleEntryFromZip(files, rootPrefix, null, "Imported Voice Packs");
        installed.push(rec);
      } else {
        throw new Error("Archive is not a Mario Talk Voice Pack / DLC .zip (missing manifest.json, character.json, or corpus.json).");
      }

      savedRecords = await dbGetAll();
      renderDlcManagerList();
      global.MarioApp.hideExportProgress();

      if (installed.length === 1) {
        global.MarioApp.setStatus(
          `Imported DLC voice "${installed[0].label}" (${installed[0].wordCount} words, ${installed[0].phonemeCount}/39 phs)! Ready in Classic, YTP, Lyrics & Solo Choicer.`
        );
      } else {
        global.MarioApp.setStatus(
          `Imported ${installed.length} DLC voices (${installed.map(r => r.label).join(", ")})! Ready in Classic, YTP, Lyrics & Solo Choicer.`
        );
      }
      return installed;
    } catch (err) {
      global.MarioApp.hideExportProgress();
      console.error("DLC ZIP import error:", err);
      alert("Could not import Voice Pack / DLC (.zip): " + err.message);
      return [];
    }
  }

  async function importMultipleDlcFiles(fileList) {
    const files = Array.from(fileList || []);
    for (const f of files) {
      await importDlcZipFile(f);
    }
  }

  // ---------- DLC Manager Modal UI ----------
  function renderDlcManagerList() {
    const listEl = document.getElementById("dlc-pack-list");
    const clearBtn = document.getElementById("btn-dlc-clear-all");
    if (!listEl) return;

    if (clearBtn) clearBtn.style.display = savedRecords.length ? "" : "none";

    if (!savedRecords.length) {
      listEl.innerHTML =
        `<div class="dlc-empty">` +
        `No DLC / extra voice packs installed yet.<br>` +
        `Click <b>Import Voice Pack / DLC (.zip)...</b> to install single-character or multi-character <code>.mariotalk.zip</code> packs built with the Mario Talk Python SDK.` +
        `</div>`;
      return;
    }

    listEl.innerHTML = savedRecords.map(rec => {
      const phs = rec.phonemeCount || new Set((rec.tokens || []).map(t => t.ph)).size;
      const visLabel = rec.visualKind === "images" ? "Images" : "Synced Video";
      return (
        `<div class="dlc-row" data-dlc-id="${escapeHtml(rec.id)}">` +
          `<div class="dlc-row-info">` +
            `<div><b>${escapeHtml(rec.label)}</b> <span class="dlc-tag">[${escapeHtml(rec.tag)}]</span> <span class="dlc-badge">${escapeHtml(rec.group || "DLC")}</span></div>` +
            `<div class="dlc-meta">${rec.wordCount || 0} words &middot; ${phs}/39 phonemes &middot; ${(rec.tokens || []).length} tokens &middot; ${visLabel}</div>` +
          `</div>` +
          `<div class="dlc-row-actions">` +
            `<button class="win-btn dlc-btn-use" type="button">Use</button>` +
            `<button class="win-btn dlc-btn-del" type="button" title="Remove DLC voice">&times;</button>` +
          `</div>` +
        `</div>`
      );
    }).join("");

    listEl.querySelectorAll(".dlc-row").forEach(row => {
      const id = row.getAttribute("data-dlc-id");
      const rec = savedRecords.find(r => r.id === id);
      if (!rec) return;

      row.querySelector(".dlc-btn-use").addEventListener("click", () => {
        global.MarioApp.selectVoice(rec.id);
        const modal = document.getElementById("modal-dlc");
        if (modal) modal.classList.remove("open");
      });

      row.querySelector(".dlc-btn-del").addEventListener("click", async () => {
        if (!confirm(`Remove DLC voice "${rec.label}" from Mario Talk?`)) return;
        await dbDelete(rec.id);
        global.MarioApp.unregisterCustomVoice(rec.id);
        savedRecords = await dbGetAll();
        renderDlcManagerList();
      });
    });
  }

  function wireUI() {
    const fileInput = document.getElementById("file-dlc-zip-input");
    const openPicker = () => {
      if (global.MarioApp && typeof global.MarioApp.closeAllMenus === "function") {
        global.MarioApp.closeAllMenus();
      }
      if (fileInput) fileInput.click();
    };

    const actFileImport = document.getElementById("act-import-dlc-file");
    const actVoiceImport = document.getElementById("act-import-dlc-voice");
    const actManageDlc = document.getElementById("act-manage-dlc");
    const btnModalImport = document.getElementById("btn-dlc-import");
    const btnClearAll = document.getElementById("btn-dlc-clear-all");

    if (actFileImport) actFileImport.addEventListener("click", openPicker);
    if (actVoiceImport) actVoiceImport.addEventListener("click", openPicker);
    if (btnModalImport) btnModalImport.addEventListener("click", openPicker);

    if (actManageDlc) {
      actManageDlc.addEventListener("click", () => {
        if (global.MarioApp && typeof global.MarioApp.closeAllMenus === "function") {
          global.MarioApp.closeAllMenus();
        }
        renderDlcManagerList();
        const modal = document.getElementById("modal-dlc");
        if (modal) modal.classList.add("open");
      });
    }

    if (btnClearAll) {
      btnClearAll.addEventListener("click", async () => {
        if (!savedRecords.length) return;
        if (!confirm(`Remove all ${savedRecords.length} installed DLC voice(s)?`)) return;
        for (const rec of savedRecords) {
          await dbDelete(rec.id);
          global.MarioApp.unregisterCustomVoice(rec.id);
        }
        savedRecords = [];
        renderDlcManagerList();
        global.MarioApp.setStatus("Cleared all local DLC voice packs.");
      });
    }

    if (fileInput) {
      fileInput.addEventListener("change", async (e) => {
        const files = e.target.files;
        if (!files || !files.length) return;
        await importMultipleDlcFiles(files);
        e.target.value = "";
      });
    }
  }

  function init() {
    if (!global.MarioApp) return;
    wireUI();
    restoreAllDlcCharacters();
  }

  global.MarioDlcPacks = {
    importDlcZipFile,
    importMultipleDlcFiles,
    getInstalled: () => savedRecords.slice()
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
