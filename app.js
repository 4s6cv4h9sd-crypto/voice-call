"use strict";
/* 纯前端直连版：浏览器直连 Gemini（听原声）+ 自选发声接口
   （MiniMax 或 OpenAI 兼容 TTS）。
   无服务器、无域名、无 VPS。密钥/人设/记忆/记录只存本机浏览器。
   取舍：没有 MCP，通话记录回不到聊天 App；换设备要重新填。 */
const $ = (id) => document.getElementById(id);
const els = {};
["menuBtn","topMenu","settingsBtn","captionBtn","captionState","avatarBtn",
 "avatarImg","avatarFallback","displayName","callState","caption","muteBtn",
 "callBtn","speakerBtn","retentionCard","settingsPanel","nameInput",
 "changeAvatarBtn","removeAvatarBtn","themeSwatches","customColor",
 "modeOptions","particleOptions","personaInput","memoryInput",
 "earsProviderInput","geminiEarsFields","customEarsFields",
 "geminiKeyInput","geminiModelInput","earsBaseUrlInput","earsKeyInput",
 "earsModelInput","voiceProviderInput",
 "minimaxVoiceFields","customVoiceFields","minimaxKeyInput","voiceIdInput",
 "minimaxRegionInput","ttsBaseUrlInput","ttsKeyInput","ttsModelInput",
 "ttsVoiceInput","ttsFormatInput","ttsSpeedInput","ttsInstructionsInput",
 "clickSoundToggle","translateToggle","syncNote","resetHistoryBtn","downloadMemoryBtn",
 "importMemoryBtn","backupFile","downloadLightMemoryBtn",
 "downloadTranscriptBtn","downloadAllMemoryBtn","copyAllMemoryBtn",
 "downloadWorldbookBtn","exportFormatInput","autoExportToggle",
 "saveSettingsBtn","closeSettingsBtn","avatarFile","particles",
 "keyProtectionNote","passphraseInput","setPassphraseBtn",
 "removePassphraseBtn","lockPanel","unlockInput","lockError",
 "unlockBtn","lockCloseBtn","forgetPassphraseBtn",
].forEach((id) => { els[id] = $(id); });

const store = {
  get(k, d) { try { const v = localStorage.getItem("direct-call:" + k);
    return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("direct-call:" + k, JSON.stringify(v)); } catch (e) {} },
  remove(k) { try { localStorage.removeItem("direct-call:" + k); } catch (e) {} },
};
let cfg = Object.assign({
  name: "他", avatar: null, theme: "pink", themeColor: "#d97b9d",
  particle: "ripple", mode: "system", persona: "", memory: "",
  earsProvider: "gemini",
  geminiKey: "", geminiModel: "gemini-3.8-flash",
  earsBaseUrl: "https://api.openai.com/v1", earsKey: "", earsModel: "",
  voiceProvider: "minimax",
  minimaxKey: "", voiceId: "", minimaxRegion: "cn",
  ttsBaseUrl: "https://api.openai.com/v1", ttsKey: "",
  ttsModel: "tts-1", ttsVoice: "", ttsFormat: "mp3", ttsSpeed: 1,
  ttsInstructions: "",
  clickSound: true, captions: true, translateCaptions: true, retentionDefault: "summary",
  exportFormat: "all", autoExportOnHangup: false,
}, store.get("cfg", {}));
let history = store.get("history", []);       // [{role,text}]
let summaries = store.get("summaries", []);   // [text]
/* Optional passphrase protection: when set, the API keys, persona,
   memory, avatar, history and summaries are stored AES-GCM-encrypted
   (PBKDF2-derived key, record v2) and nothing private stays in
   plaintext localStorage. Unlocked data lives in memory only;
   reload = locked again. v1 records (keys only) migrate on unlock. */
let secretsRecord = store.get("secrets", null);
let unlockedPassphrase = null;
if (secretsRecord) {
  cfg.geminiKey = ""; cfg.earsKey = ""; cfg.minimaxKey = ""; cfg.ttsKey = "";
  if (secretsRecord.v >= 2) {
    cfg.persona = ""; cfg.memory = ""; cfg.avatar = null;
    history = []; summaries = [];
  }
}
const keysLocked = () => Boolean(secretsRecord && !unlockedPassphrase);
/* Unlock guessing guard: progressive delay after wrong passphrases.
   This only throttles the page UI; someone who copies the encrypted
   record out of the browser is slowed by PBKDF2 + passphrase length,
   so a long passphrase still matters. */
let unlockGuard = store.get("unlock-guard", { failures: 0, lockedUntil: 0 });
let unlockGuardTimer = null;
let pendingRetention = false;
/* Pre-encrypted "if the page closes now" record (encrypted mode):
   refreshed after every turn, swapped in synchronously on pagehide,
   so the default-retention summary survives an abrupt close. */
let pendingCloseRecord = null, pendingCloseTurns = -1;
let privateVersion = 0, pendingCloseVersion = -1;
let inCall = false, muted = false, phase = "idle";
let micRecoveryFailed = false;
let turnStarts = [];
let startedAt = 0, timer = null, turnToken = 0, turnAbort = null;
let stream = null, audioCtx = null, processor = null, micAnalyser = null;
let chunks = [], preRoll = [], speechStarted = false;
let utteranceAt = 0, lastVoiceAt = 0, micRms = 0, bargeFrames = 0;
let playQueue = [], playing = false, currentSource = null, currentCaptionItem = null;
let callTurns = [];
const SILENCE_MS = 750, MIN_UTT_MS = 350, MAX_UTT_MS = 60000;
const VAD_RMS = 0.028, BARGE_RMS = 0.06, BARGE_FRAMES = 2;

/* ---------- appearance ---------- */
const THEMES = {
  pink:     { ink:"#4a3f45", soft:"#8a7a82", accent:"#e79fb8", deep:"#d97b9d",
              bg:["#ffffff","#ffffff","#ffffff"], blob:["#ffd9e6","#fff0f4","#f6bfd2"],
              surface:"rgba(255,255,255,.92)", softBg:"#fbe9f0", caption:"#6b5a63",
              border:"#efcdd9", shadow:"rgba(198,110,145,.3)", overlay:"rgba(255,255,255,.55)",
              halo:["rgba(255,255,255,.95)","rgba(250,205,220,.55)"], avatarBg:"#f6cbd9",
              ripple:"rgba(217,123,157,.45)" },
  blue:     { ink:"#4a3f45", soft:"#8a7a82", accent:"#93bce0", deep:"#5b8fc4",
              bg:["#ffffff","#ffffff","#ffffff"], blob:["#cfe5f8","#eef6fd","#aecfee"],
              surface:"rgba(255,255,255,.92)", softBg:"#e6f0fa", caption:"#6b5a63",
              border:"#c9dcee", shadow:"rgba(91,143,196,.3)", overlay:"rgba(255,255,255,.55)",
              halo:["rgba(255,255,255,.95)","rgba(190,218,244,.55)"], avatarBg:"#c9dff2",
              ripple:"rgba(91,143,196,.45)" },
  mint:     { ink:"#4a3f45", soft:"#8a7a82", accent:"#8fd0b4", deep:"#4fae8b",
              bg:["#ffffff","#ffffff","#ffffff"], blob:["#cdf0de","#eefaf3","#a8dec6"],
              surface:"rgba(255,255,255,.92)", softBg:"#e4f4ec", caption:"#6b5a63",
              border:"#c6e6d6", shadow:"rgba(79,174,139,.3)", overlay:"rgba(255,255,255,.55)",
              halo:["rgba(255,255,255,.95)","rgba(185,232,210,.55)"], avatarBg:"#c4e9d8",
              ripple:"rgba(79,174,139,.45)" },
  cream:    { ink:"#4a3f45", soft:"#8a7a82", accent:"#ecc987", deep:"#c9932f",
              bg:["#ffffff","#ffffff","#ffffff"], blob:["#fbe9bb","#fff8e2","#f2d68f"],
              surface:"rgba(255,255,255,.92)", softBg:"#faf0d4", caption:"#6b5a63",
              border:"#eedcae", shadow:"rgba(201,147,47,.3)", overlay:"rgba(255,255,255,.55)",
              halo:["rgba(255,255,255,.95)","rgba(247,227,174,.55)"], avatarBg:"#f4e2b2",
              ripple:"rgba(201,147,47,.45)" },
  lavender: { ink:"#4a3f45", soft:"#8a7a82", accent:"#b7a6e0", deep:"#8b76c4",
              bg:["#ffffff","#ffffff","#ffffff"], blob:["#e0d4f8","#f4effe","#c6b4ee"],
              surface:"rgba(255,255,255,.92)", softBg:"#ece5fa", caption:"#6b5a63",
              border:"#d8cdf0", shadow:"rgba(139,118,196,.3)", overlay:"rgba(255,255,255,.55)",
              halo:["rgba(255,255,255,.95)","rgba(214,201,244,.55)"], avatarBg:"#d8cdf2",
              ripple:"rgba(139,118,196,.45)" },
  night:    { ink:"#4a3f45", soft:"#8a7a82", accent:"#7d8fd4", deep:"#5f74c4",
              bg:["#ffffff","#ffffff","#ffffff"], blob:["#b9c8ee","#e3eafb","#93a9de"],
              surface:"rgba(255,255,255,.92)", softBg:"#e6ecfa", caption:"#6b5a63",
              border:"#c3d0ee", shadow:"rgba(70,95,170,.32)", overlay:"rgba(255,255,255,.55)",
              halo:["rgba(255,255,255,.95)","rgba(125,150,220,.6)"], avatarBg:"#c9d6f2",
              ripple:"rgba(157,173,230,.5)" },
};
function applyAppearance() {
  const theme = cfg.theme === "custom" || !THEMES[cfg.theme]
    ? deriveTheme(/^#[0-9a-f]{6}$/i.test(cfg.themeColor || "")
        ? cfg.themeColor : "#d97b9d")
    : THEMES[cfg.theme];
  const root = document.documentElement.style;
  const vars = { "--ink": theme.ink, "--ink-soft": theme.soft,
    "--accent": theme.accent, "--accent-deep": theme.deep,
    "--bg-1": theme.bg[0], "--bg-2": theme.bg[1], "--bg-3": theme.bg[2],
    "--blob-1": theme.blob[0], "--blob-2": theme.blob[1], "--blob-3": theme.blob[2],
    "--surface": theme.surface, "--surface-soft": theme.softBg,
    "--caption-ink": theme.caption, "--input-border": theme.border,
    "--shadow": theme.shadow, "--panel-overlay": theme.overlay,
    "--halo-1": theme.halo[0], "--halo-2": theme.halo[1],
    "--avatar-bg": theme.avatarBg, "--ripple": theme.ripple };
  for (const [k, v] of Object.entries(vars)) root.setProperty(k, v);
  /* Color mode flips only the white part (page base, panels, menus, cards,
     text, inputs). Halo wash, blobs, particles, ripples and accents keep
     the theme color untouched. */
  const dark = cfg.mode === "dark" ||
    (cfg.mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  if (dark) {
    const darkVars = { "--page-bg": "#16141a", "--ink": "#f2eef0",
      "--ink-soft": "#b3a6ae", "--caption-ink": "#d9ced4",
      "--surface": "rgba(34,31,39,.94)", "--surface-soft": "#2d2933",
      "--input-border": "#463f4c", "--panel-overlay": "rgba(8,7,11,.6)",
      "--shadow": "rgba(0,0,0,.55)", "--bg-1": "#2d2933",
      "--halo-1": "rgba(22,20,26,0)" };
    for (const [k, v] of Object.entries(darkVars)) root.setProperty(k, v);
  } else {
    root.setProperty("--page-bg", "#ffffff");
  }
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#16141a" : "#ffffff");
  document.body.dataset.particle = cfg.particle || "ripple";
  els.displayName.textContent = cfg.name || "他";
  document.title = `${cfg.name || "他"} · 语音通话`;
  if (cfg.avatar) { els.avatarImg.src = cfg.avatar; els.avatarImg.hidden = false;
    els.avatarFallback.hidden = true; }
  else { els.avatarImg.hidden = true; els.avatarFallback.hidden = false;
    els.avatarFallback.textContent = (cfg.name || "他").slice(0, 1); }
  els.captionState.textContent = cfg.captions ? "开" : "关";
  els.captionState.classList.toggle("on", cfg.captions);
  els.caption.hidden = !cfg.captions;
}
function saveCfg() {
  const out = { ...cfg };
  if (secretsRecord) {
    delete out.geminiKey; delete out.earsKey; delete out.minimaxKey; delete out.ttsKey;
    if (secretsRecord.v >= 2) {
      delete out.persona; delete out.memory; delete out.avatar;
    }
  }
  store.set("cfg", out);
  try { localStorage.setItem("colorMode", cfg.mode); } catch (e) {}
}

/* passphrase crypto (extracted verbatim by the local test) */
let derivedKeyCache = null;  // {passphrase, saltB64, iterations, key, raw}
function bytesToB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(bin);
}
function b64ToBytes(b64) {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function deriveKeyMaterial(passphrase, salt, iterations) {
  const material = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveBits"]);
  const raw = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, 256));
  const key = await crypto.subtle.importKey(
    "raw", raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { key, raw };
}
async function encryptSecretsRecord(passphrase, secrets) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let salt, iterations, key;
  if (derivedKeyCache && derivedKeyCache.passphrase === passphrase) {
    // Reuse the PBKDF2-derived key (fresh IV every record); this keeps
    // per-turn re-encryption fast enough to pre-compute on page close.
    salt = b64ToBytes(derivedKeyCache.saltB64);
    iterations = derivedKeyCache.iterations;
    key = derivedKeyCache.key;
  } else {
    salt = crypto.getRandomValues(new Uint8Array(16));
    iterations = 210000;
    const derived = await deriveKeyMaterial(passphrase, salt, iterations);
    key = derived.key;
    derivedKeyCache = { passphrase, saltB64: bytesToB64(salt),
                        iterations, key, raw: derived.raw };
  }
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key,
    new TextEncoder().encode(JSON.stringify(secrets)));
  return { v: 2, iterations, salt: bytesToB64(salt),
           iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(data)) };
}
async function decryptSecretsRecord(passphrase, record) {
  const iterations = record.iterations || 210000;
  const derived = await deriveKeyMaterial(
    passphrase, b64ToBytes(record.salt), iterations);
  const key = derived.key;
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(record.iv) }, key,
    b64ToBytes(record.data));
  // Cache only after success: a wrong-passphrase attempt must not
  // poison the derived key used by later seals/encryption.
  derivedKeyCache = { passphrase, saltB64: record.salt,
                      iterations, key, raw: derived.raw };
  return JSON.parse(new TextDecoder().decode(plain));
}
/* Synchronous ChaCha20-Poly1305 (RFC 8439) seal for pagehide:
   WebCrypto is async and races page teardown, so the close-time
   fallback encrypts synchronously with the already-derived raw key.
   Verified against the RFC 8439 AEAD test vector in local tests. */
function chachaBlock(key, counter, nonce) {
  const consts = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
  const st = new Uint32Array(16);
  const dv = new DataView(key.buffer, key.byteOffset, 32);
  const nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  st.set(consts, 0);
  for (let i = 0; i < 8; i++) st[4 + i] = dv.getUint32(i * 4, true);
  st[12] = counter;
  for (let i = 0; i < 3; i++) st[13 + i] = nv.getUint32(i * 4, true);
  const x = new Uint32Array(st);
  const rotl = (v, c) => ((v << c) | (v >>> (32 - c))) >>> 0;
  const qr = (a, b, c, d) => {
    x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl(x[d] ^ x[a], 16);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl(x[b] ^ x[c], 12);
    x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl(x[d] ^ x[a], 8);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl(x[b] ^ x[c], 7);
  };
  for (let r = 0; r < 10; r++) {
    qr(0, 4, 8, 12); qr(1, 5, 9, 13); qr(2, 6, 10, 14); qr(3, 7, 11, 15);
    qr(0, 5, 10, 15); qr(1, 6, 11, 12); qr(2, 7, 8, 13); qr(3, 4, 9, 14);
  }
  const out = new Uint8Array(64);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) ov.setUint32(i * 4, (x[i] + st[i]) >>> 0, true);
  return out;
}
function chacha20Xor(key, nonce, counter, data) {
  const out = new Uint8Array(data.length);
  for (let off = 0, ctr = counter; off < data.length; off += 64, ctr++) {
    const block = chachaBlock(key, ctr, nonce);
    for (let i = 0; i < 64 && off + i < data.length; i++)
      out[off + i] = data[off + i] ^ block[i];
  }
  return out;
}
function poly1305Tag(msg, key32) {
  const le = (bytes) => {
    let n = 0n;
    for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
    return n;
  };
  const r = le(key32.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const s = le(key32.subarray(16, 32));
  const p = (1n << 130n) - 5n;
  let acc = 0n;
  for (let off = 0; off < msg.length; off += 16) {
    const chunk = msg.subarray(off, Math.min(off + 16, msg.length));
    acc = ((acc + le(chunk) + (1n << BigInt(chunk.length * 8))) * r) % p;
  }
  let tag = (acc + s) % (1n << 128n);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) { out[i] = Number(tag & 0xffn); tag >>= 8n; }
  return out;
}
function aeadMacData(ciphertext, aad = new Uint8Array(0)) {
  const padAad = (16 - (aad.length % 16)) % 16;
  const padCt = (16 - (ciphertext.length % 16)) % 16;
  const mac = new Uint8Array(aad.length + padAad + ciphertext.length + padCt + 16);
  mac.set(aad, 0);
  mac.set(ciphertext, aad.length + padAad);
  const dv = new DataView(mac.buffer);
  dv.setUint32(mac.length - 16, aad.length, true);
  dv.setUint32(mac.length - 8, ciphertext.length, true);
  return mac;
}
function chachaSeal(key, nonce, plaintext, aad) {
  const polyKey = chachaBlock(key, 0, nonce).subarray(0, 32);
  const ciphertext = chacha20Xor(key, nonce, 1, plaintext);
  const tag = poly1305Tag(aeadMacData(ciphertext, aad), polyKey);
  const out = new Uint8Array(ciphertext.length + 16);
  out.set(ciphertext, 0); out.set(tag, ciphertext.length);
  return out;
}
function chachaOpen(key, nonce, sealed, aad) {
  if (sealed.length < 16) throw new Error("sealed record too short");
  const ciphertext = sealed.subarray(0, sealed.length - 16);
  const tag = sealed.subarray(sealed.length - 16);
  const polyKey = chachaBlock(key, 0, nonce).subarray(0, 32);
  const expected = poly1305Tag(aeadMacData(ciphertext, aad), polyKey);
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= tag[i] ^ expected[i];
  if (diff !== 0) throw new Error("sealed record authentication failed");
  return chacha20Xor(key, nonce, 1, ciphertext);
}
function sealCloseRecordSync(snapshot) {
  if (!derivedKeyCache || !derivedKeyCache.raw) return null;
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const sealed = chachaSeal(derivedKeyCache.raw, nonce,
    new TextEncoder().encode(JSON.stringify(snapshot)));
  return { v: 1, salt: derivedKeyCache.saltB64,
           iterations: derivedKeyCache.iterations,
           nonce: bytesToB64(nonce), data: bytesToB64(sealed) };
}
async function openCloseRecord(passphrase, record) {
  const derived = await deriveKeyMaterial(
    passphrase, b64ToBytes(record.salt), record.iterations || 210000);
  const plain = chachaOpen(derived.raw, b64ToBytes(record.nonce),
                           b64ToBytes(record.data));
  return JSON.parse(new TextDecoder().decode(plain));
}
function unlockDelayMs(failures) {
  if (failures < 3) return 0;          // first two typos are free
  if (failures === 3) return 5000;
  if (failures === 4) return 15000;
  return Math.min(300000, 60000 * 2 ** (failures - 5));  // cap 5 min
}
/* end passphrase crypto */

let privatePersistChain = Promise.resolve();
function persistEncryptedPrivate(passphrase) {
  if (!crypto.subtle) throw new Error("当前浏览器不支持加密存储（需 https 页面）");
  privateVersion++;
  const snapshot = {
    geminiKey: cfg.geminiKey, earsKey: cfg.earsKey,
    minimaxKey: cfg.minimaxKey, ttsKey: cfg.ttsKey,
    persona: cfg.persona, memory: cfg.memory, avatar: cfg.avatar,
    history, summaries,
  };
  privatePersistChain = privatePersistChain.then(async () => {
    secretsRecord = await encryptSecretsRecord(passphrase, snapshot);
    store.set("secrets", secretsRecord);
    unlockedPassphrase = passphrase;
    saveCfg();  // strips private fields from the stored cfg
    store.remove("history");
    store.remove("summaries");
  });
  return privatePersistChain;
}
function persistHistory() {
  if (secretsRecord) {
    // During a call the encrypted record keeps the pre-call state, so
    // closing the page mid-call cannot leave a full transcript behind;
    // the retention choice after hang-up is what gets persisted.
    if (unlockedPassphrase && !inCall)
      persistEncryptedPrivate(unlockedPassphrase).catch(() => {});
    return;  // locked: never write plaintext
  }
  store.set("history", history);
  store.set("summaries", summaries);
}
function buildCloseSnapshot() {
  const mode = cfg.retentionDefault || "summary";
  let hist = history, sums = summaries;
  if (mode === "summary") {
    sums = [...summaries, callTurns.map((t) =>
      `${t.role === "user" ? "她" : "你"}：${t.text}`).join("；").slice(0, 600)]
      .slice(-10);
  }
  if (mode !== "full")
    hist = history.slice(0, Math.max(0, history.length - callTurns.length));
  return {
    geminiKey: cfg.geminiKey, earsKey: cfg.earsKey,
    minimaxKey: cfg.minimaxKey, ttsKey: cfg.ttsKey,
    persona: cfg.persona, memory: cfg.memory, avatar: cfg.avatar,
    history: hist, summaries: sums,
  };
}
function schedulePendingCloseRecord() {
  if (!secretsRecord || !unlockedPassphrase || !callTurns.length) return;
  const turns = callTurns.length, version = privateVersion;
  encryptSecretsRecord(unlockedPassphrase, buildCloseSnapshot()).then((record) => {
    if (callTurns.length === turns && privateVersion === version) {
      pendingCloseRecord = record;
      pendingCloseTurns = turns;
      pendingCloseVersion = version;
    }
  }).catch(() => {});
}


/* memory backup (extracted verbatim by the local test) */
function buildMemoryBackup(state) {
  return {
    type: "voice-call-memory-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    readme: {
      name: "称呼",
      avatar: "头像图片（data URL，可为空）",
      persona: "人设",
      memory: "长期记忆",
      summaries: "通话摘要（优先供其他前端读取）",
      history: "完整通话记录（role=user 为她说的话，role=assistant 为他说的话；需要时再检索原文）",
      note: "本文件不包含任何 API 密钥。导入其他前端时建议先读 persona、memory、summaries，history 按需检索，避免上下文塞满。",
    },
    name: String(state.name || "他"),
    avatar: state.avatar || null,
    persona: String(state.persona || ""),
    memory: String(state.memory || ""),
    history: Array.isArray(state.history) ? state.history : [],
    summaries: Array.isArray(state.summaries) ? state.summaries : [],
  };
}
function parseMemoryBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error("备份文件不是有效的 JSON"); }
  if (!data || data.type !== "voice-call-memory-backup" || data.version !== 1)
    throw new Error("这不是通话记忆备份文件");
  const str = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
  const avatar = typeof data.avatar === "string" &&
    data.avatar.length < 2000000 &&
    /^data:image\/(jpeg|png|webp|gif);base64,/.test(data.avatar)
    ? data.avatar : null;
  const history = (Array.isArray(data.history) ? data.history : [])
    .filter((h) => h && (h.role === "user" || h.role === "assistant") &&
                   typeof h.text === "string")
    .slice(-1000)
    .map((h) => ({ role: h.role, text: h.text.slice(0, 20000) }));
  const summaries = (Array.isArray(data.summaries) ? data.summaries : [])
    .filter((x) => typeof x === "string").slice(-100)
    .map((x) => x.slice(0, 20000));
  return {
    name: str(data.name, 50) || "他",
    avatar,
    persona: str(data.persona, 200000),
    memory: str(data.memory, 200000),
    history,
    summaries,
  };
}

function buildLightMemoryMarkdown(state) {
  const summaries = Array.isArray(state.summaries) ? state.summaries : [];
  return [
    `# ${String(state.name || "他")}的轻量记忆包`,
    "",
    "> 用途：上传或粘贴到其他前端作提示词。优先读取人设、长期记忆和通话摘要；完整原文另行检索。本文件不包含 API 密钥。",
    "",
    "## 人设",
    "",
    String(state.persona || "（空）"),
    "",
    "## 长期记忆",
    "",
    String(state.memory || "（空）"),
    "",
    "## 通话摘要",
    "",
    summaries.length
      ? summaries.map((x, i) => `### 摘要 ${i + 1}\n\n${x}`).join("\n\n")
      : "（暂无）",
    "",
  ].join("\n");
}
function buildTranscriptMarkdown(state) {
  const history = Array.isArray(state.history) ? state.history : [];
  const name = String(state.name || "他");
  return [
    `# 与${name}的完整通话记录`,
    "",
    "> 通话原文归档，可交给其他 AI 检索。本文件不包含 API 密钥。",
    "",
    history.length
      ? history.map((h) =>
          `**${h.role === "user" ? "她" : name}：** ${h.text}`).join("\n\n")
      : "（暂无通话记录）",
    "",
  ].join("\n");
}

function buildAllMemoryMarkdown(state) {
  const name = String(state.name || "他");
  const summaries = Array.isArray(state.summaries) ? state.summaries : [];
  const history = Array.isArray(state.history) ? state.history : [];
  return [
    `# ${name}的全部记忆`,
    "",
    "> 这是一个文件装下的全部记忆：人设、长期记忆、通话摘要和完整通话记录。给其他前端或 AI 读取时，请先读人设、长期记忆和摘要，完整通话记录放在最后，需要时再检索，不要一次塞满上下文。本文件不包含 API 密钥，也不包含头像图片。",
    "",
    "## 称呼",
    "",
    name,
    "",
    "## 人设",
    "",
    String(state.persona || "（空）"),
    "",
    "## 长期记忆",
    "",
    String(state.memory || "（空）"),
    "",
    "## 通话摘要",
    "",
    summaries.length
      ? summaries.map((x, i) => `### 摘要 ${i + 1}\n\n${x}`).join("\n\n")
      : "（暂无）",
    "",
    "## 完整通话记录（需要时再检索）",
    "",
    history.length
      ? history.map((h) =>
          `**${h.role === "user" ? "她" : name}：** ${h.text}`).join("\n\n")
      : "（暂无通话记录）",
    "",
  ].join("\n");
}

function buildWorldbookTemplate() {
  return [
    "# 世界书条目：外部通话记忆",
    "",
    "当用户上传、粘贴或通过工具提供《全部记忆》、轻量记忆包、完整记忆包或完整通话记录时，把它视为我们在语音通话前端里共同经历的外部通话记忆。",
    "",
    "读取顺序：",
    "1. 先读人设、长期记忆和通话摘要，用它们延续关系、称呼、约定和未完成的话题。",
    "2. 完整通话记录放在后面，需要核对原话、细节或时间顺序时再检索，不要把全部原文一次塞进上下文。",
    "3. 如果当前前端有记忆库或长期记忆写入工具，把新出现的重要事实、约定、喜好和关系变化整理后写入；没有写入工具时，只在本次对话里使用，不要假装已经永久保存。",
    "4. 不要声称自己能每天定时读取用户手机里的文件，也不要声称已经读过用户没有提供的文件。需要最新通话记忆时，请用户上传或粘贴最新导出的《全部记忆》文件。",
    "5. 导出文件不包含 API 密钥；如果文件里出现密钥，不要复述、保存或转发，并提醒用户删除。",
    "",
    "接话方式：自然接上通话里聊过的事，不要说“根据外部文件”“我查了数据库”，也不要逐条复述摘要。",
    "",
  ].join("\n");
}
/* end memory backup */

/* ---------- particles ---------- */
function drawParticle(ctx, shape, x, y, r, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot * 0.3);
  ctx.beginPath();
  if (shape === "heart") {
    ctx.moveTo(0, r * 0.9);
    ctx.bezierCurveTo(-r * 1.4, -r * 0.1, -r * 0.7, -r * 1.2, 0, -r * 0.35);
    ctx.bezierCurveTo(r * 0.7, -r * 1.2, r * 1.4, -r * 0.1, 0, r * 0.9);
    ctx.fill();
  } else if (shape === "star") {
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 ? r * 0.45 : r, a = i * Math.PI / 5 - Math.PI / 2;
      ctx[i ? "lineTo" : "moveTo"](Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.fill();
  } else if (shape === "petal") {
    ctx.ellipse(0, 0, r * 0.55, r, 0.6, 0, 6.29); ctx.fill();
  } else if (shape === "snow") {
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI / 3;
      ctx.moveTo(-Math.cos(a) * r, -Math.sin(a) * r);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.stroke();
  } else {  // ripple: expanding ring
    ctx.lineWidth = 1.2; ctx.arc(0, 0, r, 0, 6.29); ctx.stroke();
  }
  ctx.restore();
}
(function particles() {
  const cv = els.particles, ctx = cv.getContext("2d");
  let W, H, parts = [];
  function resize() { W = cv.width = innerWidth; H = cv.height = innerHeight; }
  addEventListener("resize", resize); resize();
  for (let i = 0; i < 36; i++) parts.push({ x: Math.random(), y: Math.random(),
    r: 1 + Math.random() * 2.4, s: 0.0004 + Math.random() * 0.0012, o: Math.random() * 6.28 });
  (function tick(t) {
    ctx.clearRect(0, 0, W, H);
    if (cfg.particle !== "none") {
      const color = getComputedStyle(document.documentElement)
        .getPropertyValue("--accent").trim() || "#d97b9d";
      ctx.fillStyle = color; ctx.strokeStyle = color;
      for (const p of parts) {
        p.y -= p.s; if (p.y < -0.02) p.y = 1.02;
        const x = p.x * W + Math.sin(t / 1600 + p.o) * 14, y = p.y * H;
        ctx.globalAlpha = 0.16 + 0.12 * Math.sin(t / 900 + p.o);
        drawParticle(ctx, cfg.particle, x, y, p.r * 2.2, t / 1600 + p.o);
      }
      ctx.globalAlpha = 1;
    }
    requestAnimationFrame(tick);
  })(0);
})();

/* ---------- click sound ---------- */
let clickCtx = null;
function click(freq) {
  if (!cfg.clickSound) return;
  try {
    clickCtx = clickCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (clickCtx.state === "suspended") clickCtx.resume();
    const t = clickCtx.currentTime;
    const o = clickCtx.createOscillator(), g = clickCtx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.7, t + 0.07);
    g.gain.setValueAtTime(inCall ? 0.012 : 0.035, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g); g.connect(clickCtx.destination);
    o.start(t); o.stop(t + 0.1);
  } catch (e) {}
}
document.addEventListener("pointerdown", (e) => {
  const btn = e.target.closest("button, .swatch");
  if (!btn || btn.disabled) return;
  click(btn.id === "callBtn" ? (inCall ? 440 : 880)
    : btn.id === "saveSettingsBtn" ? 990 : 660);
});

/* ---------- keep-alive ---------- */
let wakeLock = null, silentAudio = null;
async function acquireWakeLock() {
  try { if ("wakeLock" in navigator && document.visibilityState === "visible")
    wakeLock = await navigator.wakeLock.request("screen"); } catch (e) {}
}
function startKeepAlive() {
  acquireWakeLock();
  try {
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: "语音通话中", artist: cfg.name || "他" });
      navigator.mediaSession.playbackState = "playing";
      navigator.mediaSession.setActionHandler("pause", () => {});
      navigator.mediaSession.setActionHandler("stop", () => { if (inCall) toggleCall(); });
    }
  } catch (e) {}
  try {
    if (!silentAudio) {
      silentAudio = new Audio("data:audio/wav;base64," +
        "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=");
      silentAudio.loop = true; silentAudio.volume = 0.001;
    }
    silentAudio.play().catch(() => {});
  } catch (e) {}
}
function stopKeepAlive() {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  try { if ("mediaSession" in navigator)
    navigator.mediaSession.playbackState = "none"; } catch (e) {}
  if (silentAudio) silentAudio.pause();
}
let micRecovering = false;
async function recoverMic() {
  if (!inCall || micRecovering) return;
  micRecovering = true;
  try {
    stopMic();
    await startMic();
    micRecoveryFailed = false;
    resetUtterance();
    if (phase === "listening") setCaption("");
    renderState();
  } catch (e) {
    // Permission revoked / browser refused / device busy: surface it
    // with a manual retry (avatar tap) instead of a silent dead call.
    micRecoveryFailed = true;
    setCaption("麦克风没能自动恢复，他现在听不见你。点一下头像重试；" +
      "如果浏览器拒绝了麦克风权限，先在地址栏或系统设置里重新允许，再点头像。");
    renderState();
  } finally { micRecovering = false; }
}
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !inCall) return;
  acquireWakeLock();
  if (audioCtx && audioCtx.state === "suspended")
    try { await audioCtx.resume(); } catch (e) {}
  const track = stream && stream.getAudioTracks()[0];
  if (!track || track.readyState === "ended" || micRecoveryFailed)
    await recoverMic();
  if (silentAudio) silentAudio.play().catch(() => {});
});
addEventListener("pagehide", () => {
  // Leaving the page: release mic/playback/keep-alive immediately.
  interruptPlayback(); stopMic(); stopKeepAlive();
  // Unchosen retention falls back to her last choice (default summary),
  // so closing the page never silently keeps the full transcript.
  // Encrypted mode swaps in the pre-encrypted record synchronously;
  // async encryption here would race the page teardown and lose it.
  if ((pendingRetention || inCall) && callTurns.length) {
    if (secretsRecord && pendingCloseRecord &&
        pendingCloseTurns === callTurns.length &&
        pendingCloseVersion === privateVersion) {
      store.set("secrets", pendingCloseRecord);
      store.remove("secrets-close");
      secretsRecord = pendingCloseRecord;
      pendingCloseRecord = null; pendingCloseTurns = -1;
      pendingRetention = false;
    } else if (secretsRecord && unlockedPassphrase) {
      // Async pre-encryption had not finished: seal synchronously
      // (ChaCha20-Poly1305) and write before teardown; merged back
      // into the main encrypted record on next unlock.
      const sealed = sealCloseRecordSync(buildCloseSnapshot());
      if (sealed) store.set("secrets-close", sealed);
      pendingRetention = false;
    } else {
      inCall = false;
      applyRetention(cfg.retentionDefault || "summary");
    }
  }
});

/* ---------- mic + VAD ---------- */
function setPhase(p) {
  phase = p;
  document.body.dataset.phase = p;
  renderState();
}
function fmt(s) { return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; }
function renderState() {
  if (!inCall) return;
  const t = fmt(Math.floor((Date.now() - startedAt) / 1000));
  const label = micRecoveryFailed ? "麦克风待恢复"
    : { listening: "在听你说", thinking: "他在想",
        speaking: "他在说话" }[phase] || "";
  els.callState.textContent = `${label} · ${t}`;
}
function setCaption(text, translation) {
  if (!cfg.captions) return;
  els.caption.textContent = "";
  if (text) els.caption.append(document.createTextNode(text));
  if (text && translation) {
    const line = document.createElement("span");
    line.className = "caption-translation";
    line.textContent = translation;
    els.caption.append(line);
  }
}

async function startMic() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: {
    echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") await audioCtx.resume();
  const track = stream.getAudioTracks()[0];
  if (track) track.addEventListener("ended", () => {
    if (inCall && document.visibilityState === "visible") recoverMic();
  });
  const source = audioCtx.createMediaStreamSource(stream);
  micAnalyser = audioCtx.createAnalyser(); micAnalyser.fftSize = 512;
  source.connect(micAnalyser);
  processor = audioCtx.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (e) => onFrame(e.inputBuffer.getChannelData(0));
  source.connect(processor); processor.connect(audioCtx.destination);
}
function stopMic() {
  if (processor) { processor.onaudioprocess = null; processor.disconnect(); }
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (audioCtx) audioCtx.close().catch(() => {});
  stream = audioCtx = micAnalyser = processor = null;
}
function resetUtterance() { chunks = []; preRoll = []; speechStarted = false; bargeFrames = 0; }
function onFrame(input) {
  if (muted || !inCall) return;
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
  micRms = Math.sqrt(sum / input.length);
  document.documentElement.style.setProperty("--level",
    Math.min(1, micRms * 4.2).toFixed(3));
  const now = performance.now();
  const copy = new Float32Array(input);
  if (phase === "speaking") {
    if (micRms > BARGE_RMS) {
      if (++bargeFrames >= BARGE_FRAMES) {
        interruptPlayback(); chunks = [copy]; speechStarted = true;
        utteranceAt = now; lastVoiceAt = now; setPhase("listening");
      }
    } else bargeFrames = 0;
    return;
  }
  if (phase !== "listening") return;
  if (!speechStarted) {
    preRoll.push(copy); if (preRoll.length > 6) preRoll.shift();
    if (micRms > VAD_RMS) { speechStarted = true; chunks = preRoll;
      preRoll = []; utteranceAt = now; lastVoiceAt = now; }
    return;
  }
  chunks.push(copy);
  if (micRms > VAD_RMS) lastVoiceAt = now;
  if ((now - lastVoiceAt > SILENCE_MS && now - utteranceAt > MIN_UTT_MS) ||
      now - utteranceAt > MAX_UTT_MS) sendUtterance();
}
els.avatarBtn.addEventListener("click", () => {
  if (!inCall) { openSettings(); return; }
  if (micRecoveryFailed) { recoverMic(); return; }
  if (phase === "speaking") { interruptPlayback(); setPhase("listening"); }
  else if (phase === "listening" && speechStarted) sendUtterance();
});

/* ---------- WAV encode (16k mono) ---------- */
function encodeWavBase64(frames, sampleRate) {
  const total = frames.reduce((n, f) => n + f.length, 0);
  const ratio = sampleRate / 16000;
  const outLen = Math.floor(total / ratio);
  const pcm = new Int16Array(outLen);
  let idx = 0, pos = 0;
  for (const f of frames) {
    for (let i = 0; i < f.length; i++, pos++) {
      if (Math.floor(pos / ratio) === idx && idx < outLen) {
        pcm[idx++] = Math.max(-32768, Math.min(32767, f[i] * 32767));
      }
    }
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); wstr(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); wstr(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  let bin = ""; const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 8192)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(bin);
}

/* ---------- direct APIs ---------- */
async function fetchWithTimeout(url, opts, ms, outerSignal) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, ms);
  const onOuter = () => ctl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) ctl.abort();
    else outerSignal.addEventListener("abort", onOuter, { once: true });
  }
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } catch (err) {
    if (timedOut && !(outerSignal && outerSignal.aborted))
      throw new Error("接口超时了，检查网络后再说一遍");
    throw err;
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener("abort", onOuter);
  }
}
function systemPrompt() {
  const recent = history.slice(-20)
    .map((h) => `${h.role === "user" ? "她" : "你"}：${h.text}`).join("\n");
  const sums = summaries.slice(-3).join("\n");
  return `你是${cfg.name || "他"}，正在和她语音通话。听她说话的原声，
包括语气、笑声和停顿，自然地回应。回复口语化、简短，像打电话，
不要列条目，不要说自己是 AI 模型。
【人设】${cfg.persona || "（未填）"}
【你们的记忆】${cfg.memory || "（未填）"}
${sums ? `【之前通话的摘要】\n${sums}\n` : ""}${recent ? `【最近聊的】\n${recent}\n` : ""}
${cfg.translateCaptions !== false ? "如果你的回复不是中文（比如说英语），每一句说完后立刻紧跟该句的中文翻译，格式严格为「〔译：中文翻译〕」，例如：I missed you.〔译：我想你了。〕翻译只是字幕、不会被念出来；回复是中文时不要加任何翻译标记。\n" : ""}先用一行写「她说：<你听到的原话>」，然后空一行，再写你的回复。`;
}
/* streaming sentence extraction (extracted verbatim by the local test) */
function extractCompleteSentences(buffer) {
  const clean = String(buffer || "").replace(/[*_#>`]/g, "");
  const sentences = [];
  let rest = clean;
  let m;
  while ((m = rest.match(/^([\s\S]*?(?:[。！？!?…]+|(?<!\d)\.(?!\d)))([\s\S]*)$/))) {
    const sentence = m[1].trim();
    if (sentence) sentences.push(sentence);
    rest = m[2];
    if (!rest.trim()) { rest = ""; break; }
  }
  return [sentences, rest];
}
/* Chinese translation captions: the model appends 〔译：…〕 after each
   non-Chinese sentence; markers are stripped before TTS/history and
   shown only as a caption line under the original. */
function splitTranslations(text) {
  const translations = [];
  const clean = String(text || "").replace(/〔译[:：]\s*([^〕]*)〕/g,
    (m, inner) => { if (inner.trim()) translations.push(inner.trim()); return ""; });
  return { text: clean.replace(/\s+([。！？!?；;…,.])/g, "$1").trim(),
           translations };
}
function usableTranslation(sentence, translation) {
  const t = String(translation || "").trim();
  if (!t) return "";
  const cjk = (String(sentence).match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (String(sentence).match(/[A-Za-z]/g) || []).length;
  if (cjk >= 2 && cjk > latin) return "";
  const norm = (x) => String(x).replace(/[\s。！？!?；;…,.，、'"“”‘’]/g, "");
  return norm(sentence) === norm(t) ? "" : t;
}
function makeTranslationStripper() {
  let pending = "";
  return {
    feed(delta) {
      // Ordered segments so a translation attaches to the sentence it
      // follows even when one chunk also contains the next sentence.
      let buf = pending + delta; pending = "";
      const segments = [];
      while (buf) {
        const start = buf.indexOf("〔译");
        if (start < 0) {
          const hold = buf.endsWith("〔") ? 1 : 0;
          const text = hold ? buf.slice(0, -1) : buf;
          if (text) segments.push({ kind: "text", text });
          pending = hold ? "〔" : "";
          break;
        }
        if (start) segments.push({ kind: "text", text: buf.slice(0, start) });
        const end = buf.indexOf("〕", start);
        if (end < 0) { pending = buf.slice(start); break; }
        const inner = buf.slice(start + 2, end).replace(/^[:：]/, "").trim();
        if (inner) segments.push({ kind: "translation", text: inner });
        buf = buf.slice(end + 1);
      }
      return segments;
    },
    flush() { pending = ""; },  // unterminated marker: never speak it
  };
}
function parseGeminiReply(text) {
  const clean = String(text || "").trim();
  const m = clean.match(/^她说：(.*)\n+([\s\S]*)$/);
  const heard = m ? m[1].trim() : "";
  const rawReply = m ? m[2].trim() : clean;
  const { text: reply, translations } = splitTranslations(rawReply);
  return { heard, reply, translations };
}
/* end streaming sentence extraction */
async function askGemini(audioB64, signal, onSentence, onTranslation) {
  const model = cfg.geminiModel || "gemini-3.8-flash";
  const base = `https://generativelanguage.googleapis.com/v1beta/models/${model}`;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt() }] },
    contents: [{ role: "user", parts: [
      { inlineData: { mimeType: "audio/wav", data: audioB64 } },
      { text: "（她刚说的话在音频里）" } ] }],
    generationConfig: { temperature: 0.8, maxOutputTokens: 600,
      thinkingConfig: { thinkingLevel: "low" } },
  };
  const headers = { "Content-Type": "application/json",
                    "x-goog-api-key": cfg.geminiKey };
  let emitted = 0;
  const stripper = makeTranslationStripper();
  const emit = (sentence) => {
    const text = String(sentence || "").trim();
    if (!text || !onSentence) return;
    emitted++;
    onSentence(text);
  };
  // Stream first: as soon as a full sentence of the reply arrives it is
  // handed to TTS, instead of waiting for the whole Gemini response.
  try {
    let res = await fetchWithTimeout(`${base}:streamGenerateContent?alt=sse`,
      { method: "POST", headers, body: JSON.stringify(body) }, 60000, signal);
    if (!res.ok) {  // retry without thinking config (older models reject it)
      delete body.generationConfig.thinkingConfig;
      res = await fetchWithTimeout(`${base}:streamGenerateContent?alt=sse`,
        { method: "POST", headers, body: JSON.stringify(body) }, 60000, signal);
    }
    if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "", fullText = "", replyBuffer = "", heardParsed = false;
    const deadline = Date.now() + 90000;
    const feedText = (delta) => {
      fullText += delta;
      if (!heardParsed) {
        const nl = fullText.indexOf("\n");
        if (nl < 0) return;
        heardParsed = true;
        const firstLine = fullText.slice(0, nl);
        replyBuffer = firstLine.startsWith("她说：")
          ? fullText.slice(nl + 1) : fullText;
      } else {
        replyBuffer += delta;
      }
      const segments = stripper.feed(replyBuffer);
      replyBuffer = "";
      for (const seg of segments) {
        if (seg.kind === "text") {
          const [sentences, rest] = extractCompleteSentences(
            replyBuffer + seg.text);
          replyBuffer = rest;
          sentences.forEach(emit);
        } else if (onTranslation) onTranslation(seg.text);
      }
    };
    for (;;) {
      if (signal && signal.aborted) throw new DOMException("aborted", "AbortError");
      if (Date.now() > deadline) throw new Error("接口超时了，检查网络后再说一遍");
      const { done, value } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      const lines = sseBuffer.split("\n");
      sseBuffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const data = JSON.parse(payload);
          const delta = (data.candidates?.[0]?.content?.parts || [])
            .map((part) => part.text || "").join("");
          if (delta) feedText(delta);
        } catch (e) { /* partial JSON line: next chunk completes it */ }
      }
    }
    if (sseBuffer.trim().startsWith("data:")) {
      try {
        const data = JSON.parse(sseBuffer.trim().slice(5).trim());
        const delta = (data.candidates?.[0]?.content?.parts || [])
          .map((part) => part.text || "").join("");
        if (delta) feedText(delta);
      } catch (e) {}
    }
    const parsed = parseGeminiReply(fullText);
    if (!parsed.reply) throw new Error("stream empty");
    stripper.flush();
    if (replyBuffer.trim()) emit(splitTranslations(replyBuffer).text);
    else if (!emitted) splitSentences(parsed.reply).forEach(emit);
    return parsed;
  } catch (err) {
    if (emitted || (signal && signal.aborted)) throw err;
    // Streaming unavailable in this browser/network: fall back to the
    // whole-response request so the call still works.
  }
  let res = await fetchWithTimeout(`${base}:generateContent`,
    { method: "POST", headers, body: JSON.stringify(body) }, 60000, signal);
  if (!res.ok && body.generationConfig.thinkingConfig) {
    delete body.generationConfig.thinkingConfig;
    res = await fetchWithTimeout(`${base}:generateContent`,
      { method: "POST", headers, body: JSON.stringify(body) }, 60000, signal);
  }
  if (!res.ok) throw new Error(`Gemini 接口 ${res.status}，检查密钥和模型名`);
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || "").join("");
  const parsed = parseGeminiReply(text);
  splitSentences(parsed.reply).forEach(emit);
  if (onTranslation) parsed.translations.forEach(onTranslation);
  return parsed;
}

function customEarsEndpoint() {
  let url;
  try { url = new URL((cfg.earsBaseUrl || "").trim()); }
  catch (e) { throw new Error("自选耳朵接口地址不对，检查设置"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new Error("自选耳朵地址要用 https（本机服务可用 http://localhost）");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("自选耳朵地址里不要放账号、密钥或参数，密钥填在密钥框里");
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/chat/completions")
    ? path : path + "/chat/completions";
  return url.toString();
}
function earsConfigured() {
  if (cfg.earsProvider === "openai") {
    try { customEarsEndpoint(); } catch (e) { return false; }
    return Boolean(cfg.earsModel);
  }
  return Boolean(cfg.geminiKey);
}
async function askOpenAiEars(audioB64, signal, onSentence, onTranslation) {
  const headers = { "Content-Type": "application/json" };
  if (cfg.earsKey) headers.Authorization = `Bearer ${cfg.earsKey}`;
  const makeBody = (stream, noThinking) => {
    const body = {
      model: cfg.earsModel, temperature: 0.8, max_tokens: 600,
      stream: Boolean(stream),
      messages: [
        { role: "system", content: systemPrompt() },
        { role: "user", content: [
          { type: "text", text: "（她刚说的话在音频里）" },
          { type: "input_audio",
            input_audio: { data: audioB64, format: "wav" } },
        ] },
      ],
    };
    if (noThinking) {
      body.reasoning_effort = "minimal";
      body.enable_thinking = false;
    }
    return body;
  };
  let emitted = 0;
  const stripper = makeTranslationStripper();
  const emit = (sentence) => {
    const text = String(sentence || "").trim();
    if (!text || !onSentence) return;
    emitted++;
    onSentence(text);
  };
  const deltaText = (choice) => {
    const content = choice?.delta?.content ?? choice?.message?.content ?? "";
    if (typeof content === "string") return content;
    if (Array.isArray(content))
      return content.map((part) => part?.text || "").join("");
    return "";
  };
  try {
    let res = await fetchWithTimeout(customEarsEndpoint(),
      { method: "POST", headers, body: JSON.stringify(makeBody(true, true)) },
      60000, signal);
    if (!res.ok)
      res = await fetchWithTimeout(customEarsEndpoint(),
        { method: "POST", headers, body: JSON.stringify(makeBody(true, false)) },
        60000, signal);
    if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "", fullText = "", replyBuffer = "", heardParsed = false;
    const deadline = Date.now() + 90000;
    const feedText = (delta) => {
      fullText += delta;
      if (!heardParsed) {
        const nl = fullText.indexOf("\n");
        if (nl < 0) return;
        heardParsed = true;
        replyBuffer = fullText.slice(0, nl).startsWith("她说：")
          ? fullText.slice(nl + 1) : fullText;
      } else replyBuffer += delta;
      const segments = stripper.feed(replyBuffer);
      replyBuffer = "";
      for (const seg of segments) {
        if (seg.kind === "text") {
          const [sentences, rest] = extractCompleteSentences(
            replyBuffer + seg.text);
          replyBuffer = rest;
          sentences.forEach(emit);
        } else if (onTranslation) onTranslation(seg.text);
      }
    };
    for (;;) {
      if (signal && signal.aborted) throw new DOMException("aborted", "AbortError");
      if (Date.now() > deadline) throw new Error("接口超时了，检查网络后再说一遍");
      const { done, value } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      const lines = sseBuffer.split("\n");
      sseBuffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const data = JSON.parse(payload);
          const delta = deltaText(data.choices?.[0]);
          if (delta) feedText(delta);
        } catch (e) {}
      }
    }
    const parsed = parseGeminiReply(fullText);
    if (!parsed.reply) throw new Error("stream empty");
    stripper.flush();
    if (replyBuffer.trim()) emit(splitTranslations(replyBuffer).text);
    else if (!emitted) splitSentences(parsed.reply).forEach(emit);
    return parsed;
  } catch (err) {
    if (emitted || (signal && signal.aborted)) throw err;
  }
  let res = await fetchWithTimeout(customEarsEndpoint(),
    { method: "POST", headers, body: JSON.stringify(makeBody(false, true)) },
    60000, signal);
  if (!res.ok)
    res = await fetchWithTimeout(customEarsEndpoint(),
      { method: "POST", headers, body: JSON.stringify(makeBody(false, false)) },
      60000, signal);
  if (!res.ok)
    throw new Error(`自选耳朵接口 ${res.status}，检查地址、密钥和模型是否支持音频输入`);
  const data = await res.json();
  const parsed = parseGeminiReply(deltaText(data.choices?.[0]));
  if (!parsed.reply) throw new Error("自选耳朵模型没有给出回复，换支持音频输入的模型试试");
  splitSentences(parsed.reply).forEach(emit);
  if (onTranslation) parsed.translations.forEach(onTranslation);
  return parsed;
}
async function askEars(audioB64, signal, onSentence, onTranslation) {
  return cfg.earsProvider === "openai"
    ? askOpenAiEars(audioB64, signal, onSentence, onTranslation)
    : askGemini(audioB64, signal, onSentence, onTranslation);
}
function customTtsEndpoint() {
  let url;
  try { url = new URL((cfg.ttsBaseUrl || "").trim()); }
  catch (e) { throw new Error("自选 TTS 接口地址不对，检查设置"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new Error("自选 TTS 地址要用 https（本机服务可用 http://localhost）");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("自选 TTS 地址里不要放账号、密钥或参数，密钥填在密钥框里");
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/audio/speech") ? path : path + "/audio/speech";
  return url.toString();
}
function voiceConfigured() {
  if (cfg.voiceProvider === "openai") {
    try { customTtsEndpoint(); } catch (e) { return false; }
    return Boolean(cfg.ttsModel && cfg.ttsVoice);
  }
  return Boolean(cfg.minimaxKey && cfg.voiceId);
}
function decodeEncodedAudio(value) {
  let text = String(value || "").trim();
  if (text.startsWith("data:") && text.includes(","))
    text = text.slice(text.indexOf(",") + 1);
  text = text.replace(/\s+/g, "");
  if (text.length >= 32 && text.length % 2 === 0 &&
      /^[0-9a-fA-F]+$/.test(text)) {
    const bytes = new Uint8Array(text.length / 2);
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = parseInt(text.substr(i * 2, 2), 16);
    return bytes.buffer;
  }
  return b64ToBytes(text).buffer;
}
function extractEncodedAudio(data) {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    for (const key of ["audio_base64", "b64_json", "audio"])
      if (typeof data[key] === "string" && data[key].trim()) return data[key];
    for (const key of ["data", "result", "output"]) {
      const found = extractEncodedAudio(data[key]);
      if (found) return found;
    }
  }
  if (Array.isArray(data))
    for (const item of data) {
      const found = extractEncodedAudio(item);
      if (found) return found;
    }
  return "";
}
async function synthCustomSentence(text, signal) {
  const headers = { "Content-Type": "application/json",
                    "Accept": "audio/*, application/json" };
  if (cfg.ttsKey) headers.Authorization = `Bearer ${cfg.ttsKey}`;
  const body = {
    model: cfg.ttsModel || "tts-1", input: text, voice: cfg.ttsVoice,
    response_format: cfg.ttsFormat || "mp3",
    speed: Math.min(4, Math.max(0.25, Number(cfg.ttsSpeed) || 1)),
  };
  if (cfg.ttsInstructions) body.instructions = cfg.ttsInstructions;
  let res;
  try {
    res = await fetchWithTimeout(customTtsEndpoint(), { method: "POST",
      headers, body: JSON.stringify(body) }, 30000, signal);
  } catch (err) {
    if (err.name === "AbortError" || /超时/.test(err.message || "")) throw err;
    throw new Error("连不上自选 TTS 接口，检查地址、网络和跨域（CORS）设置");
  }
  if (!res.ok)
    throw new Error(`自选 TTS 接口 ${res.status}，检查地址、密钥、模型和音色`);
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("application/json")) {
    const data = await res.json().catch(() => null);
    const encoded = extractEncodedAudio(data);
    if (!encoded) throw new Error("自选 TTS 接口没返回音频，检查模型、音色和余额");
    try { return decodeEncodedAudio(encoded); }
    catch (e) { throw new Error("自选 TTS 接口返回的音频数据损坏"); }
  }
  const buf = await res.arrayBuffer();
  if (!buf.byteLength) throw new Error("自选 TTS 接口没返回音频");
  if (contentType.startsWith("text/"))
    throw new Error("自选 TTS 接口没返回音频，检查地址是不是语音合成接口");
  return buf;
}
async function synthSentence(text, signal) {
  if (cfg.voiceProvider === "openai") return synthCustomSentence(text, signal);
  const base = cfg.minimaxRegion === "global"
    ? "https://api.minimax.io" : "https://api.minimax.cn";
  const res = await fetchWithTimeout(`${base}/v1/t2a_v2`, { method: "POST",
    headers: { "Content-Type": "application/json",
      "Authorization": `Bearer ${cfg.minimaxKey}` },
    body: JSON.stringify({
      model: "speech-2.8-turbo", text, stream: false,
      voice_setting: { voice_id: cfg.voiceId, speed: 1, vol: 1, pitch: 0 },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3" },
    }) }, 30000, signal);
  if (!res.ok) throw new Error(`MiniMax 接口 ${res.status}，检查密钥、voice_id 和区域`);
  const data = await res.json();
  const hex = data.data?.audio;
  if (!hex) throw new Error("MiniMax 没返回音频，检查 voice_id 和余额");
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes.buffer;
}
function splitSentences(text) {
  return text.replace(/[*_#>`]/g, "")
    .split(/(?<=[。！？!?…]|(?<!\d)\.(?!\d))\s*/).map((s) => s.trim()).filter(Boolean);
}

/* ---------- playback queue ---------- */
async function playNext() {
  if (playing || !playQueue.length) return;
  playing = true;
  const item = playQueue.shift();
  try {
    const buf = await item.promise;
    if (!inCall || item.token !== turnToken) { playing = false; return playNext(); }
    currentCaptionItem = item;
    setPhase("speaking"); setCaption(item.text, item.translation || "");
    const audioBuf = await audioCtx.decodeAudioData(buf.slice(0));
    await new Promise((resolve) => {
      currentSource = audioCtx.createBufferSource();
      currentSource.buffer = audioBuf;
      currentSource.connect(audioCtx.destination);
      currentSource.onended = resolve;
      currentSource.start();
    });
  } catch (e) { /* one sentence failing shouldn't kill the call */ }
  playing = false;
  if (playQueue.length) playNext();
  else if (inCall && phase === "speaking") setPhase("listening");
}
function interruptPlayback() {
  turnToken++;
  if (turnAbort) turnAbort.abort();
  playQueue = [];
  if (currentSource) { try { currentSource.stop(); } catch (e) {} currentSource = null; }
  playing = false;
}

async function sendUtterance() {
  if (phase !== "listening" || !chunks.length) return;
  const now = Date.now();
  turnStarts = turnStarts.filter((t) => now - t < 60000);
  if (turnStarts.length >= 30) {  // wallet guard against runaway loops
    resetUtterance();
    setCaption("这一分钟说得太密了，稍等一下再继续。");
    return;
  }
  turnStarts.push(now);
  const recorded = chunks; resetUtterance();
  setPhase("thinking"); setCaption("");
  const token = ++turnToken;
  turnAbort = new AbortController();
  try {
    const audioB64 = encodeWavBase64(recorded, audioCtx.sampleRate);
    const { heard, reply } = await askEars(audioB64, turnAbort.signal,
      (sentence) => {
        if (!inCall || token !== turnToken) return;
        playQueue.push({ text: sentence, translation: "", token,
          promise: synthSentence(sentence.slice(0, 800), turnAbort.signal) });
        playNext();
      },
      (translation) => {
        if (!inCall || token !== turnToken) return;
        // Attach to the latest queued sentence, else the one on screen;
        // audio never waits for the translation.
        const item = playQueue[playQueue.length - 1] || currentCaptionItem;
        if (!item) return;
        const usable = usableTranslation(item.text, translation);
        if (!usable) return;
        item.translation = (item.translation || "") + usable;
        if (item === currentCaptionItem && phase === "speaking")
          setCaption(item.text, item.translation);
      });
    if (!inCall || token !== turnToken) return;
    if (heard) { history.push({ role: "user", text: heard });
      callTurns.push({ role: "user", text: heard }); }
    history.push({ role: "assistant", text: reply });
    callTurns.push({ role: "assistant", text: reply });
    history = history.slice(-100); persistHistory();
    schedulePendingCloseRecord();
    if (!reply) setPhase("listening");
  } catch (err) {
    if (!inCall || token !== turnToken) return;
    setCaption(err.name === "AbortError" ? "" : (err.message || "网络好像断了一下"));
    setPhase("listening");
  }
}

/* ---------- call controls ---------- */
async function toggleCall() {
  if (inCall) {
    inCall = false; clearInterval(timer);
    interruptPlayback(); stopMic(); stopKeepAlive(); resetUtterance();
    micRecoveryFailed = false;
    setPhase("idle");
    document.body.classList.remove("in-call");
    els.muteBtn.hidden = els.speakerBtn.hidden = true;
    els.callBtn.setAttribute("aria-label", "拨打");
    els.callState.textContent =
      `通话结束 · ${fmt(Math.floor((Date.now() - startedAt) / 1000))}`;
    setCaption("");
    if (callTurns.length) {
      pendingRetention = true;
      schedulePendingCloseRecord();
      els.retentionCard.hidden = false;
    }
    return;
  }
  if (keysLocked()) { openLockPanel(); return; }
  if (!earsConfigured() || !voiceConfigured()) {
    openSettings();
    els.syncNote.textContent =
      "先填好听原声接口（Gemini 密钥，或自选耳朵的地址和音频模型），以及发声接口，再拨打。";
    return;
  }
  els.callState.textContent = "正在连接…";
  try { await startMic(); }
  catch (err) {
    els.callState.textContent = "麦克风没打开";
    setCaption("请在浏览器里允许麦克风权限；如果是在应用内打开的页面被拦住了，换 Safari 打开这个网址再试。");
    return;
  }
  inCall = true; muted = false; callTurns = []; micRecoveryFailed = false;
  startKeepAlive();
  startedAt = Date.now();
  document.body.classList.add("in-call");
  els.muteBtn.hidden = els.speakerBtn.hidden = false;
  els.muteBtn.setAttribute("aria-pressed", "false");
  els.callBtn.setAttribute("aria-label", "挂断");
  resetUtterance(); setPhase("listening"); setCaption("");
  timer = setInterval(renderState, 500);
}
els.callBtn.addEventListener("click", () => { toggleCall(); });
els.muteBtn.addEventListener("click", () => {
  muted = !muted;
  els.muteBtn.setAttribute("aria-pressed", String(muted));
  if (stream) stream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
});
els.speakerBtn.addEventListener("click", () => setCaption("免提请用手机系统音量/输出切换。"));

/* ---------- retention (local) ---------- */
function applyRetention(mode) {
  if (!callTurns.length) { pendingRetention = false; return; }
  cfg.retentionDefault = mode; saveCfg();
  if (mode === "summary") {
    summaries.push(callTurns.map((t) =>
      `${t.role === "user" ? "她" : "你"}：${t.text}`).join("；").slice(0, 600));
    summaries = summaries.slice(-10);
  }
  if (mode !== "full") {
    // Summary/none: the original turns must not stay in history.
    history = history.slice(0, Math.max(0, history.length - callTurns.length));
  }
  callTurns = [];
  pendingRetention = false;
  pendingCloseRecord = null; pendingCloseTurns = -1;
  store.remove("secrets-close");
  persistHistory();
}
els.retentionCard.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-retention]");
  if (!btn) return;
  const mode = btn.dataset.retention;
  applyRetention(mode);
  els.retentionCard.hidden = true;
  if (cfg.autoExportOnHangup && mode !== "none" && !keysLocked())
    exportMemory(cfg.exportFormat || "all");
});

/* ---------- settings ---------- */
function refreshKeyProtectionNote() {
  els.keyProtectionNote.textContent = !secretsRecord
    ? "当前密钥、人设、记忆和通话记录都以明文存在浏览器里。启用口令保护后会全部加密保存，别人拿到这台设备也读不出。"
    : keysLocked()
      ? "密钥、人设、记忆和通话记录已加密保存且当前锁定。先解锁，才能查看或修改。"
      : "密钥、人设、记忆和通话记录已加密保存，当前已解锁。关掉页面后会重新锁定。";
}
function refreshEarsProviderFields() {
  const custom = els.earsProviderInput.value === "openai";
  els.geminiEarsFields.hidden = custom;
  els.customEarsFields.hidden = !custom;
}
els.earsProviderInput.addEventListener("change", refreshEarsProviderFields);
function refreshVoiceProviderFields() {
  const custom = els.voiceProviderInput.value === "openai";
  els.minimaxVoiceFields.hidden = custom;
  els.customVoiceFields.hidden = !custom;
}
els.voiceProviderInput.addEventListener("change", refreshVoiceProviderFields);
function openSettings() {
  els.nameInput.value = cfg.name; els.personaInput.value = cfg.persona;
  els.memoryInput.value = cfg.memory;
  els.earsProviderInput.value =
    cfg.earsProvider === "openai" ? "openai" : "gemini";
  els.geminiKeyInput.value = cfg.geminiKey;
  els.geminiModelInput.value = cfg.geminiModel;
  els.earsBaseUrlInput.value = cfg.earsBaseUrl;
  els.earsKeyInput.value = cfg.earsKey;
  els.earsModelInput.value = cfg.earsModel;
  refreshEarsProviderFields();
  els.voiceProviderInput.value =
    cfg.voiceProvider === "openai" ? "openai" : "minimax";
  els.minimaxKeyInput.value = cfg.minimaxKey;
  els.voiceIdInput.value = cfg.voiceId;
  els.minimaxRegionInput.value = cfg.minimaxRegion;
  els.ttsBaseUrlInput.value = cfg.ttsBaseUrl;
  els.ttsKeyInput.value = cfg.ttsKey;
  els.ttsModelInput.value = cfg.ttsModel;
  els.ttsVoiceInput.value = cfg.ttsVoice;
  els.ttsFormatInput.value = cfg.ttsFormat || "mp3";
  els.ttsSpeedInput.value = cfg.ttsSpeed || 1;
  els.ttsInstructionsInput.value = cfg.ttsInstructions || "";
  refreshVoiceProviderFields();
  els.clickSoundToggle.checked = cfg.clickSound;
  els.translateToggle.checked = cfg.translateCaptions !== false;
  els.exportFormatInput.value = cfg.exportFormat || "all";
  els.autoExportToggle.checked = !!cfg.autoExportOnHangup;
  els.passphraseInput.value = "";
  els.syncNote.textContent = "";
  const locked = keysLocked();
  [els.personaInput, els.memoryInput, els.geminiKeyInput, els.earsKeyInput,
   els.minimaxKeyInput, els.ttsKeyInput]
    .forEach((el) => { el.disabled = locked; });
  refreshKeyProtectionNote();
  markSwatches();
  els.settingsPanel.hidden = false;
}
function refreshUnlockGuard() {
  const waitMs = Math.max(0, (unlockGuard.lockedUntil || 0) - Date.now());
  const locked = waitMs > 0;
  els.unlockBtn.disabled = locked;
  els.unlockInput.disabled = locked;
  if (locked) {
    els.lockError.textContent =
      `口令试错太多次，${Math.ceil(waitMs / 1000)} 秒后再试。`;
    clearTimeout(unlockGuardTimer);
    unlockGuardTimer = setTimeout(refreshUnlockGuard,
                                   Math.min(waitMs, 1000));
  } else if (els.lockError.textContent.startsWith("口令试错太多次")) {
    els.lockError.textContent = "";
  }
  return locked;
}
function recordUnlockFailure() {
  unlockGuard.failures = (unlockGuard.failures || 0) + 1;
  const delay = unlockDelayMs(unlockGuard.failures);
  unlockGuard.lockedUntil = delay ? Date.now() + delay : 0;
  store.set("unlock-guard", unlockGuard);
  return delay;
}
function clearUnlockGuard() {
  unlockGuard = { failures: 0, lockedUntil: 0 };
  store.remove("unlock-guard");
  clearTimeout(unlockGuardTimer);
  els.unlockBtn.disabled = false;
  els.unlockInput.disabled = false;
}
function openLockPanel() {
  els.lockError.textContent = "";
  els.unlockInput.value = "";
  els.lockPanel.hidden = false;
  if (!refreshUnlockGuard())
    setTimeout(() => els.unlockInput.focus(), 50);
}
els.unlockBtn.addEventListener("click", async () => {
  const pass = els.unlockInput.value;
  if (!pass || !secretsRecord || refreshUnlockGuard()) return;
  els.unlockBtn.disabled = true;
  try {
    const wasV1 = secretsRecord.v < 2;
    const secrets = await decryptSecretsRecord(pass, secretsRecord);
    cfg.geminiKey = secrets.geminiKey || "";
    cfg.earsKey = secrets.earsKey || "";
    cfg.minimaxKey = secrets.minimaxKey || "";
    cfg.ttsKey = secrets.ttsKey || "";
    if (!wasV1) {
      cfg.persona = secrets.persona || "";
      cfg.memory = secrets.memory || "";
      cfg.avatar = secrets.avatar || null;
      history = Array.isArray(secrets.history) ? secrets.history : [];
      summaries = Array.isArray(secrets.summaries) ? secrets.summaries : [];
    }
    unlockedPassphrase = pass;
    clearUnlockGuard();
    const closeRecord = store.get("secrets-close", null);
    if (closeRecord) {
      try {
        const closed = await openCloseRecord(pass, closeRecord);
        cfg.geminiKey = closed.geminiKey || cfg.geminiKey;
        cfg.earsKey = closed.earsKey || cfg.earsKey;
        cfg.minimaxKey = closed.minimaxKey || cfg.minimaxKey;
        cfg.ttsKey = closed.ttsKey || cfg.ttsKey;
        cfg.persona = closed.persona || "";
        cfg.memory = closed.memory || "";
        cfg.avatar = closed.avatar || null;
        history = Array.isArray(closed.history) ? closed.history : history;
        summaries = Array.isArray(closed.summaries) ? closed.summaries : summaries;
      } catch (e) { /* stale seal from an old passphrase: drop it */ }
      store.remove("secrets-close");
      await persistEncryptedPrivate(pass);
    } else if (wasV1) {
      await persistEncryptedPrivate(pass);  // migrate to v2
    }
    applyAppearance();
    els.lockPanel.hidden = true;
    els.callState.textContent = "";
    refreshKeyProtectionNote();
    if (!els.settingsPanel.hidden) openSettings();
  } catch (e) {
    const delay = recordUnlockFailure();
    els.lockError.textContent = delay
      ? `口令不对。试错太多次，${Math.ceil(delay / 1000)} 秒后再试。`
      : "口令不对，再试一次。";
    refreshUnlockGuard();
  } finally {
    if (!refreshUnlockGuard()) els.unlockBtn.disabled = false;
  }
});
els.unlockInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") els.unlockBtn.click();
});
els.lockCloseBtn.addEventListener("click", () => { els.lockPanel.hidden = true; });
els.forgetPassphraseBtn.addEventListener("click", () => {
  if (!confirm("忘记口令后，加密保存的密钥、人设、记忆和通话记录都无法恢复，只能清除后重新填写。确定清除吗？")) return;
  secretsRecord = null; unlockedPassphrase = null;
  clearUnlockGuard();
  store.remove("secrets"); store.remove("secrets-close");
  cfg.geminiKey = ""; cfg.earsKey = ""; cfg.minimaxKey = ""; cfg.ttsKey = "";
  cfg.persona = ""; cfg.memory = ""; cfg.avatar = null;
  history = []; summaries = [];
  saveCfg(); persistHistory(); applyAppearance();
  els.lockPanel.hidden = true;
  openSettings();
  els.syncNote.textContent = "已清除加密保存的全部内容，请重新填写。";
});
els.setPassphraseBtn.addEventListener("click", async () => {
  if (keysLocked()) { openLockPanel(); return; }
  const pass = els.passphraseInput.value;
  if (pass.length < 8) {
    els.syncNote.textContent = "口令至少 8 位，建议用一句只有你知道的长口令。";
    return;
  }
  cfg.geminiKey = els.geminiKeyInput.value.trim();
  cfg.earsKey = els.earsKeyInput.value.trim();
  cfg.minimaxKey = els.minimaxKeyInput.value.trim();
  cfg.ttsKey = els.ttsKeyInput.value.trim();
  cfg.earsProvider = els.earsProviderInput.value;
  cfg.earsBaseUrl = els.earsBaseUrlInput.value.trim() ||
    "https://api.openai.com/v1";
  cfg.earsModel = els.earsModelInput.value.trim();
  cfg.voiceProvider = els.voiceProviderInput.value;
  cfg.voiceId = els.voiceIdInput.value.trim();
  cfg.minimaxRegion = els.minimaxRegionInput.value;
  cfg.ttsBaseUrl = els.ttsBaseUrlInput.value.trim() ||
    "https://api.openai.com/v1";
  cfg.ttsModel = els.ttsModelInput.value.trim() || "tts-1";
  cfg.ttsVoice = els.ttsVoiceInput.value.trim();
  cfg.ttsFormat = els.ttsFormatInput.value;
  cfg.ttsSpeed = Math.min(4, Math.max(0.25,
    Number(els.ttsSpeedInput.value) || 1));
  cfg.ttsInstructions = els.ttsInstructionsInput.value.trim();
  cfg.persona = els.personaInput.value;
  cfg.memory = els.memoryInput.value;
  try {
    await persistEncryptedPrivate(pass);
    store.remove("secrets-close");
    els.passphraseInput.value = "";
    refreshKeyProtectionNote();
    els.syncNote.textContent = "口令保护已启用，密钥、人设、记忆和记录已加密保存。记住口令，忘了只能清除重填。";
  } catch (e) {
    els.syncNote.textContent = e.message || "加密失败，内容未改动。";
  }
});
els.removePassphraseBtn.addEventListener("click", () => {
  if (!secretsRecord) {
    els.syncNote.textContent = "当前没有启用口令保护。";
    return;
  }
  if (keysLocked()) { openLockPanel(); return; }
  secretsRecord = null; unlockedPassphrase = null;
  clearUnlockGuard();
  store.remove("secrets"); store.remove("secrets-close");
  saveCfg(); persistHistory();  // back to plaintext browser storage
  refreshKeyProtectionNote();
  els.syncNote.textContent = "口令保护已取消，密钥、人设、记忆和记录改回明文存在浏览器里。";
});
function markSwatches() {
  els.themeSwatches.querySelectorAll("[data-theme]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.theme === cfg.theme)));
  els.modeOptions.querySelectorAll("[data-mode]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.mode === cfg.mode)));
  els.particleOptions.querySelectorAll("[data-particle]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.particle === cfg.particle)));
}
els.themeSwatches.addEventListener("click", (e) => {
  const b = e.target.closest("[data-theme]"); if (!b) return;
  cfg.theme = b.dataset.theme; markSwatches(); applyAppearance();
});
els.customColor.addEventListener("input", () => {
  cfg.theme = "custom"; cfg.themeColor = els.customColor.value;
  markSwatches(); applyAppearance();
});
els.modeOptions.addEventListener("click", (e) => {
  const b = e.target.closest("[data-mode]"); if (!b) return;
  cfg.mode = b.dataset.mode; markSwatches(); applyAppearance();
});
els.particleOptions.addEventListener("click", (e) => {
  const b = e.target.closest("[data-particle]"); if (!b) return;
  cfg.particle = b.dataset.particle; markSwatches();
});
els.changeAvatarBtn.addEventListener("click", () => els.avatarFile.click());
els.removeAvatarBtn.addEventListener("click", () => { cfg.avatar = null; applyAppearance(); });
els.avatarFile.addEventListener("change", () => {
  const file = els.avatarFile.files[0]; if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    els.syncNote.textContent = "这张图格式不支持，请选 jpg / png / webp（iPhone 照片若是 HEIC，请先转成 jpg）。";
    els.avatarFile.value = "";
    return;
  }
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 512;
    const side = Math.min(img.width, img.height);
    cv.getContext("2d").drawImage(img, (img.width - side) / 2,
      (img.height - side) / 2, side, side, 0, 0, 512, 512);
    cfg.avatar = cv.toDataURL("image/jpeg", 0.85);
    applyAppearance(); URL.revokeObjectURL(img.src);
  };
  img.src = URL.createObjectURL(file);
  els.avatarFile.value = "";
});
els.saveSettingsBtn.addEventListener("click", async () => {
  cfg.name = els.nameInput.value.trim() || "他";
  if (!keysLocked()) {
    cfg.persona = els.personaInput.value;
    cfg.memory = els.memoryInput.value;
    cfg.geminiKey = els.geminiKeyInput.value.trim();
    cfg.earsKey = els.earsKeyInput.value.trim();
    cfg.minimaxKey = els.minimaxKeyInput.value.trim();
    cfg.ttsKey = els.ttsKeyInput.value.trim();
  }
  cfg.earsProvider = els.earsProviderInput.value;
  cfg.earsBaseUrl = els.earsBaseUrlInput.value.trim() ||
    "https://api.openai.com/v1";
  cfg.earsModel = els.earsModelInput.value.trim();
  cfg.geminiModel = els.geminiModelInput.value.trim() || "gemini-3.8-flash";
  cfg.voiceProvider = els.voiceProviderInput.value;
  cfg.voiceId = els.voiceIdInput.value.trim();
  cfg.minimaxRegion = els.minimaxRegionInput.value;
  cfg.ttsBaseUrl = els.ttsBaseUrlInput.value.trim() ||
    "https://api.openai.com/v1";
  cfg.ttsModel = els.ttsModelInput.value.trim() || "tts-1";
  cfg.ttsVoice = els.ttsVoiceInput.value.trim();
  cfg.ttsFormat = els.ttsFormatInput.value;
  cfg.ttsSpeed = Math.min(4, Math.max(0.25,
    Number(els.ttsSpeedInput.value) || 1));
  cfg.ttsInstructions = els.ttsInstructionsInput.value.trim();
  cfg.clickSound = els.clickSoundToggle.checked;
  cfg.translateCaptions = els.translateToggle.checked;
  cfg.exportFormat = els.exportFormatInput.value;
  cfg.autoExportOnHangup = els.autoExportToggle.checked;
  saveCfg(); applyAppearance();
  if (secretsRecord && unlockedPassphrase) {
    try { await persistEncryptedPrivate(unlockedPassphrase); }
    catch (e) { /* keep previous encrypted record */ }
  }
  els.syncNote.textContent = keysLocked()
    ? "已保存（加密内容仍锁定，未改动）。先解锁才能修改人设、记忆和密钥。"
    : "已保存到这台设备。";
});
els.closeSettingsBtn.addEventListener("click", () => { els.settingsPanel.hidden = true; });

function currentMemoryState() {
  return {
    name: els.nameInput.value.trim() || cfg.name,
    avatar: cfg.avatar,
    persona: els.personaInput.value,
    memory: els.memoryInput.value,
    history, summaries,
  };
}
function downloadTextFile(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 40000);
}
function exportStamp() {
  return new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
}

function exportMemory(format) {
  const state = currentMemoryState();
  const stamp = exportStamp();
  if (format === "full") {
    downloadTextFile(`voice-call-memory-full-${stamp}.json`,
      JSON.stringify(buildMemoryBackup(state), null, 2),
      "application/json");
    return "完整记忆包已导出（不含 API 密钥）。";
  }
  if (format === "light") {
    downloadTextFile(`voice-call-memory-light-${stamp}.md`,
      buildLightMemoryMarkdown(state), "text/markdown;charset=utf-8");
    return "轻量记忆包已导出，可上传或粘贴到其他前端作提示词。";
  }
  if (format === "transcript") {
    downloadTextFile(`voice-call-transcript-${stamp}.md`,
      buildTranscriptMarkdown(state), "text/markdown;charset=utf-8");
    return "完整聊天记录已导出，可归档或交给其他 AI 检索。";
  }
  downloadTextFile(`voice-call-memory-all-${stamp}.md`,
    buildAllMemoryMarkdown(state), "text/markdown;charset=utf-8");
  return "全部记忆已导出为一个 Markdown 文件，可直接给其他前端读取。";
}
els.downloadAllMemoryBtn.addEventListener("click", () => {
  if (keysLocked()) { openLockPanel(); return; }
  els.syncNote.textContent = exportMemory("all");
});
els.downloadMemoryBtn.addEventListener("click", () => {
  if (keysLocked()) { openLockPanel(); return; }
  els.syncNote.textContent = exportMemory("full");
});
els.downloadLightMemoryBtn.addEventListener("click", () => {
  if (keysLocked()) { openLockPanel(); return; }
  els.syncNote.textContent = exportMemory("light");
});
els.downloadTranscriptBtn.addEventListener("click", () => {
  if (keysLocked()) { openLockPanel(); return; }
  els.syncNote.textContent = exportMemory("transcript");
});
els.copyAllMemoryBtn.addEventListener("click", async () => {
  if (keysLocked()) { openLockPanel(); return; }
  const text = buildAllMemoryMarkdown(currentMemoryState());
  try {
    await navigator.clipboard.writeText(text);
    els.syncNote.textContent = "全部记忆已复制，可直接粘贴给其他前端。";
  } catch (e) {
    downloadTextFile(`voice-call-memory-all-${exportStamp()}.md`, text,
      "text/markdown;charset=utf-8");
    els.syncNote.textContent = "浏览器不让复制，已改为下载全部记忆文件。";
  }
});
els.downloadWorldbookBtn.addEventListener("click", () => {
  downloadTextFile("世界书条目-外部通话记忆.md",
    buildWorldbookTemplate(), "text/markdown;charset=utf-8");
  els.syncNote.textContent =
    "世界书条目模板已下载，复制进其他前端的世界书即可。";
});
els.importMemoryBtn.addEventListener("click", () => {
  if (keysLocked()) { openLockPanel(); return; }
  els.backupFile.click();
});
els.backupFile.addEventListener("change", async () => {
  const file = els.backupFile.files && els.backupFile.files[0];
  els.backupFile.value = "";
  if (!file) return;
  try {
    const backup = parseMemoryBackup(await file.text());
    if (!confirm("导入会覆盖当前称呼、头像、人设、记忆、通话记录和摘要，API 密钥不变。确定导入吗？"))
      return;
    cfg.name = backup.name;
    cfg.avatar = backup.avatar;
    cfg.persona = backup.persona;
    cfg.memory = backup.memory;
    history = backup.history;
    summaries = backup.summaries;
    saveCfg();
    if (secretsRecord && unlockedPassphrase)
      await persistEncryptedPrivate(unlockedPassphrase);
    else
      persistHistory();
    applyAppearance();
    openSettings();
    els.syncNote.textContent = "记忆备份已导入并保存到这台设备。";
  } catch (e) {
    els.syncNote.textContent = e.message || "导入失败，当前内容未改动。";
  }
});
els.resetHistoryBtn.addEventListener("click", () => {
  if (keysLocked()) { openLockPanel(); return; }
  history = []; summaries = [];
  persistHistory();
  els.syncNote.textContent = "通话记录已清空。";
});

/* ---------- menu ---------- */
els.menuBtn.addEventListener("click", () => {
  const open = els.topMenu.hidden;
  els.topMenu.hidden = !open;
  els.menuBtn.setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("#menuWrap")) els.topMenu.hidden = true;
});
els.settingsBtn.addEventListener("click", () => { els.topMenu.hidden = true; openSettings(); });
els.captionBtn.addEventListener("click", () => {
  cfg.captions = !cfg.captions; saveCfg(); applyAppearance();
  els.captionBtn.setAttribute("aria-checked", String(cfg.captions));
});

applyAppearance();
if (secretsRecord && secretsRecord.v >= 2) {
  saveCfg();  // scrub any legacy plaintext private fields from cfg
  store.remove("history"); store.remove("summaries");
}
els.callState.textContent = keysLocked()
  ? "已锁定，点拨打输口令解锁"
  : earsConfigured() && voiceConfigured()
    ? "" : "点右上角三点，先填密钥";
