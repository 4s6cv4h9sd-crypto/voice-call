/* Independent checks for the direct-call package.
   Run: node selftest.js   (Node 18+, no dependencies, no network)
   Verifies the synchronous ChaCha20-Poly1305 seal against the
   RFC 8439 AEAD test vector, tamper/wrong-passphrase rejection,
   the AES-GCM encrypted record round-trip, unlock throttling,
   and the custom
   OpenAI-compatible TTS endpoint/audio decoding helpers. */
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
// Indirect eval so the extracted function declarations land in scope.
(0, eval)(src.slice(src.indexOf("/* passphrase crypto"),
                    src.indexOf("/* end passphrase crypto */")));

let failures = 0;
function check(name, ok) {
  console.log((ok ? "PASS " : "FAIL ") + name);
  if (!ok) failures++;
}
const hex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
const toHex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

// RFC 8439 Appendix A.5 AEAD test vector
const key = hex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
const nonce = hex("070000004041424344454647");
const aad = hex("50515253c0c1c2c3c4c5c6c7");
const plaintext = new TextEncoder().encode(
  "Ladies and Gentlemen of the class of '99: If I could offer you only " +
  "one tip for the future, sunscreen would be it.");
const sealed = chachaSeal(key, nonce, plaintext, aad);
check("RFC8439 ciphertext", toHex(sealed.subarray(0, sealed.length - 16)) ===
  "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63d" +
  "bea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692dd" +
  "bd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4de" +
  "f08e4b7a9de576d26586cec64b6116");
check("RFC8439 tag", toHex(sealed.subarray(sealed.length - 16)) ===
  "1ae10b594f09e26a7e902ecbd0600691");
check("RFC8439 decrypt", new TextDecoder().decode(
  chachaOpen(key, nonce, sealed, aad)) === new TextDecoder().decode(plaintext));
const tampered = new Uint8Array(sealed); tampered[0] ^= 1;
let tamperRejected = false;
try { chachaOpen(key, nonce, tampered, aad); } catch (e) { tamperRejected = true; }
check("tampered ciphertext rejected", tamperRejected);

check("unlock delay: first two typos free",
  unlockDelayMs(1) === 0 && unlockDelayMs(2) === 0);
check("unlock delay: progressive then capped",
  unlockDelayMs(3) === 5000 && unlockDelayMs(4) === 15000 &&
  unlockDelayMs(5) === 60000 && unlockDelayMs(20) === 300000);

// Memory backup helpers (extracted from app.js, no network)
(0, eval)(src.slice(src.indexOf("/* memory backup"),
                    src.indexOf("/* end memory backup */")));
const backup = buildMemoryBackup({
  name: "他", avatar: null, persona: "persona-x", memory: "memory-x",
  history: [{ role: "user", text: "hello" }], summaries: ["summary-x"],
  geminiKey: "must-not-export",
});
check("memory backup excludes API keys",
  !JSON.stringify(backup).includes("must-not-export"));
const restored = parseMemoryBackup(JSON.stringify(backup));
check("memory backup round-trip",
  restored.memory === "memory-x" && restored.history[0].text === "hello" &&
  restored.summaries[0] === "summary-x");
let badBackupRejected = false;
try { parseMemoryBackup('{"type":"other"}'); }
catch (e) { badBackupRejected = true; }
check("invalid memory backup rejected", badBackupRejected);
const unsafeAvatar = parseMemoryBackup(JSON.stringify({
  ...backup, avatar: "javascript:alert(1)",
}));
check("memory backup drops unsafe avatar", unsafeAvatar.avatar === null);

const lightMd = buildLightMemoryMarkdown({
  name: "他", persona: "persona-x", memory: "memory-x",
  summaries: ["summary-x"], history: [{ role: "user", text: "raw-only" }],
});
check("light memory pack has persona/memory/summary only",
  lightMd.includes("persona-x") && lightMd.includes("memory-x") &&
  lightMd.includes("summary-x") && !lightMd.includes("raw-only"));
const transcriptMd = buildTranscriptMarkdown({
  name: "他", history: [
    { role: "user", text: "hello" },
    { role: "assistant", text: "hi" },
  ],
});
check("transcript export keeps both speakers",
  transcriptMd.includes("**她：** hello") &&
  transcriptMd.includes("**他：** hi"));
check("full backup carries field readme",
  typeof backup.readme === "object" &&
  backup.readme.history.includes("需要时再检索"));

const allMd = buildAllMemoryMarkdown({
  name: "他", persona: "persona-x", memory: "memory-x",
  summaries: ["summary-x"],
  history: [{ role: "user", text: "hello" },
            { role: "assistant", text: "hi" }],
});
check("all-in-one memory file contains everything",
  allMd.includes("persona-x") && allMd.includes("memory-x") &&
  allMd.includes("summary-x") && allMd.includes("**她：** hello") &&
  allMd.includes("**他：** hi") && allMd.includes("不包含 API 密钥"));

const worldbook = buildWorldbookTemplate();
check("worldbook template reads summary before transcript",
  worldbook.includes("先读人设、长期记忆和通话摘要") &&
  worldbook.includes("需要核对原话"));
check("worldbook template does not fake phone file access",
  worldbook.includes("不要声称自己能每天定时读取用户手机里的文件"));

// Streaming sentence extraction (extracted from app.js, no network)
(0, eval)(src.slice(src.indexOf("/* streaming sentence extraction"),
                    src.indexOf("/* end streaming sentence extraction */")));
const [streamed, streamRest] =
  extractCompleteSentences("第一句。第二句还没说完");
check("streaming emits complete sentence early",
  streamed.length === 1 && streamed[0] === "第一句。" &&
  streamRest.includes("第二句"));
const parsedReply = parseGeminiReply("她说：你好\n\n我听见了。");
check("streaming reply parse keeps heard line",
  parsedReply.heard === "你好" && parsedReply.reply === "我听见了。");
// Translation captions: markers stripped, Chinese hidden, malformed safe
const trParsed = parseGeminiReply(
  "她说：hi\n\nI missed you.〔译：我想你了。〕晚安。〔译：晚安。〕");
check("translate: reply text original only",
  trParsed.reply === "I missed you.晚安。" &&
  trParsed.translations.length === 2);
check("translate: English sentence keeps translation",
  usableTranslation("I missed you.", "我想你了。") === "我想你了。");
check("translate: Chinese sentence hides translation",
  usableTranslation("晚安，早点休息。", "晚安，早点休息。") === "");
check("translate: same-text translation hidden",
  usableTranslation("Hello there.", "Hello there") === "");
const stripper = makeTranslationStripper();
const part1 = stripper.feed("I missed you so much.〔译：我好想");
const part2 = stripper.feed("你。〕Sleep well.〔译：睡个好觉。〕");
check("translate: marker split across chunks stripped",
  part1.length === 1 && part1[0].text === "I missed you so much." &&
  part2.map((x) => x.kind + ":" + x.text).join("|") ===
    "translation:我好想你。|text:Sleep well.|translation:睡个好觉。");
const badStripper = makeTranslationStripper();
const badPart = badStripper.feed("I am here.〔译：我在这");
badStripper.flush();
check("translate: unterminated marker never spoken",
  badPart.length === 1 && badPart[0].text === "I am here.");
const [enSentences] = extractCompleteSentences("I missed you. Sleep well");
check("streaming cuts English full stop",
  enSentences.length === 1 && enSentences[0] === "I missed you.");

// Custom TTS helpers (extracted from app.js, no network)
global.cfg = { voiceProvider: "openai",
               ttsBaseUrl: "https://gateway.example.com/v1/",
               ttsModel: "custom-tts", ttsVoice: "voice-1" };
(0, eval)(src.slice(src.indexOf("function customTtsEndpoint"),
                    src.indexOf("async function synthCustomSentence")));
check("custom TTS endpoint appends /audio/speech",
  customTtsEndpoint() === "https://gateway.example.com/v1/audio/speech");
global.cfg.ttsBaseUrl = "https://gateway.example.com/custom/audio/speech";
check("custom TTS full endpoint kept",
  customTtsEndpoint() ===
    "https://gateway.example.com/custom/audio/speech");
global.cfg.ttsBaseUrl = "http://gateway.example.com/v1";
let remoteHttpRejected = false;
try { customTtsEndpoint(); } catch (e) { remoteHttpRejected = true; }
check("custom TTS remote http rejected", remoteHttpRejected);
global.cfg.ttsBaseUrl = "https://gateway.example.com/v1?api_key=secret";
let queryRejected = false;
try { customTtsEndpoint(); } catch (e) { queryRejected = true; }
check("custom TTS key-in-url rejected", queryRejected);
global.cfg.ttsBaseUrl = "http://localhost:8880/v1";
check("custom TTS localhost http allowed",
  customTtsEndpoint() === "http://localhost:8880/v1/audio/speech" &&
  voiceConfigured() === true);
check("custom TTS JSON audio extraction",
  extractEncodedAudio({ data: [{ b64_json: "QUJD" }] }) === "QUJD");
check("custom TTS base64 audio decode",
  new TextDecoder().decode(decodeEncodedAudio("QUJD")) === "ABC");
check("custom TTS hex audio decode",
  new TextDecoder().decode(
    decodeEncodedAudio("4142434445464748494a4b4c4d4e4f50")) ===
    "ABCDEFGHIJKLMNOP");

(async () => {
  const record = await encryptSecretsRecord("long passphrase", {
    geminiKey: "gk-secret", persona: "persona-secret",
    history: [{ role: "user", text: "history-secret" }],
  });
  check("AES-GCM record has no plaintext",
    !JSON.stringify(record).includes("secret"));
  const opened = await decryptSecretsRecord("long passphrase", record);
  check("AES-GCM round-trip", opened.persona === "persona-secret" &&
    opened.history[0].text === "history-secret");
  let wrongRejected = false;
  try { await decryptSecretsRecord("wrong passphrase", record); }
  catch (e) { wrongRejected = true; }
  check("AES-GCM wrong passphrase rejected", wrongRejected);

  const snapshot = { history: [{ role: "user", text: "old" }],
                     summaries: ["close-summary-secret"] };
  const close = sealCloseRecordSync(snapshot);
  check("close seal has no plaintext",
    !JSON.stringify(close).includes("close-summary-secret"));
  const closeOpened = await openCloseRecord("long passphrase", close);
  check("close seal round-trip",
    closeOpened.summaries[0] === "close-summary-secret");
  let closeWrongRejected = false;
  try { await openCloseRecord("wrong passphrase", close); }
  catch (e) { closeWrongRejected = true; }
  check("close seal wrong passphrase rejected", closeWrongRejected);

  check("theme applies halo/blob/ripple/input vars",
  src.includes('"--halo-2": theme.halo[1]') &&
  src.includes('"--blob-1": theme.blob[0]') &&
  src.includes('"--ripple": theme.ripple') &&
  src.includes('"--input-border": theme.border'));
check("dark mode flips page/panel/input vars",
  src.includes('"--page-bg": "#16141a"') &&
  src.includes('"--surface": "rgba(34,31,39,.94)"') &&
  src.includes('"--input-border": "#463f4c"'));
check("click sound bound once, softer in call",
  (src.match(/document\.addEventListener\("pointerdown"/g) || []).length === 1 &&
  src.includes("inCall ? 0.012 : 0.035") &&
  !src.includes('click(inCall ? 440 : 880); toggleCall'));
check("VAD threshold matches computer edition",
  src.includes("const VAD_RMS = 0.028"));
check("export blob URL kept for slow save dialogs",
  src.includes("revokeObjectURL(url), 40000"));

check("direct ears support OpenAI-compatible audio",
  src.includes('earsProvider: "gemini"') &&
  src.includes('type: "input_audio"') &&
  src.includes('cfg.earsProvider === "openai"'));
check("custom ears key joins passphrase encryption",
  src.includes("earsKey: cfg.earsKey") &&
  src.includes("delete out.earsKey"));
let earsCfg = { earsBaseUrl: "https://example.com/v1" };
global.cfg = earsCfg;
(0, eval)(
  src.slice(src.indexOf("function customEarsEndpoint()"),
            src.indexOf("function earsConfigured()")));
check("custom ears endpoint appends /chat/completions",
  customEarsEndpoint() === "https://example.com/v1/chat/completions");
earsCfg.earsBaseUrl = "https://example.com/v1/chat/completions";
check("custom ears full endpoint kept",
  customEarsEndpoint() === "https://example.com/v1/chat/completions");
earsCfg.earsBaseUrl = "http://example.com/v1";
let earsHttpRejected = false;
try { customEarsEndpoint(); } catch (e) { earsHttpRejected = true; }
check("custom ears remote http rejected", earsHttpRejected);

console.log(failures ? `SELFTEST FAIL (${failures})` : "SELFTEST ALL PASS");
  process.exit(failures ? 1 : 0);
})();
