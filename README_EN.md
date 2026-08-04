# 🍼 Parents Story Machine (Pure Static PWA)

> 中文版 / Chinese version: [README.md](README.md)

A free little app that reads stories and sings nursery rhymes to your baby **in Mom & Dad's own voice**. Runs on Mac and phone as a web page you can install to the home screen like a real app.

- ✅ No backend, no pip, no monthly fee
- ✅ Browser connects directly to MiniMax (CORS verified); your API key stays only in your local browser
- ✅ Story reading = MiniMax T2A cloned voice; singing = MiniMax music-2.6 auto-composition
- ✅ Built-in system male/female voices as fallback; also clone parents' real voice from an upload
- ✅ Optional Tencent Cloud mode (free 8M-char TTS pack) and a Hunyuan-powered chat page

---

## 1. First Use (3 steps)

### 1. Get a MiniMax API Key
Log in to [platform.minimaxi.com](https://platform.minimaxi.com) → Account → API Keys, copy the key.
- New accounts get a **free quota**; top up credits when used up (one bedtime story costs a few cents, ¥10 lasts long).
- If you see `2056 insufficient quota`, it's time to top up.

### 2. Open the app
**Option A (same WiFi, zero cost, recommended for home):**
```bash
cd parents-story-machine
python3 -m http.server 8000
```
Open `http://localhost:8000` in your Mac browser. On your phone (same WiFi) open `http://<Mac-IP>:8000`
(Mac IP: `ifconfig | grep inet`, look for 192.168.x.x). On the phone choose "Add to Home Screen" to make it an app.

**Option B (cloud deploy, use anywhere):** Deploy this folder as a static site via WorkBuddy CloudStudio, get a public link, and open it on your phone from anywhere.

> ⚠️ Don't double-click `index.html` via `file://` — the browser will block reading `stories/meta.json`. Always use the local server or cloud deploy above.

### 3. Enter the Key
After opening, tap ⚙️ top-right, paste the API key, save. Then tap "Read to me / Sing to me" on any story card.

---

## 2. Use Parents' Real Voice (Voice Cloning)

The app ships with system male/female fallback voices — **usable without cloning**. For the real parents' voice:

1. Tap the bottom "🎙️ Voiceprint" tab;
2. Pick "Dad / Mom", give it a name, choose a recording (m4a/mp3/wav, **30s–3min ideal: quiet, steady reading, no background music**);
3. Tap "🧬 Clone Voiceprint" — takes ~1 min, then auto-set as that voice.

After cloning, the sample is stored in the browser's IndexedDB and expires after 7 days; tap "Refresh" in the voiceprint list to revive it.

---

## 2-B. Tencent Cloud Mode (free quota, cheaper)

MiniMax cloning and per-character billing cost money (cloning one voice ≈ ¥10; story reading is billed per character). **Tencent Cloud offers an 8-million-character TTS free pack + voice cloning**, saving a lot or even being free long-term.

⚠️ Important: Tencent Cloud API keys (SecretId / SecretKey) can only be created **by you in the Tencent Cloud console** — it involves real-name verification and account security, so the AI cannot apply on your behalf. Voice cloning also needs a TRTC **SdkAppId** (create an app in the TRTC console).

### Apply for the free API (you do it, ~10 min)
1. Register & real-name-verify a [Tencent Cloud](https://cloud.tencent.com) account;
2. Activate "Speech Synthesis TTS" and "Real-Time Communication TRTC" (search the console, follow prompts);
3. In the TRTC console create an app and note its **SdkAppId**;
4. Go to [Access Management → API Keys](https://console.cloud.tencent.com/cam/capi) and create a SecretId / SecretKey;
5. In the "Speech Synthesis" console **claim the 8-million-character free resource pack** (basic/premium voices, valid 3 months, once per account).

### Run the local signing proxy (required for Tencent Cloud, not for MiniMax)
Tencent Cloud's API requires request signing and cannot be called directly from the browser, so a zero-dependency local proxy `server.py` is included:
```bash
cd parents-story-machine
python3 server.py            # default port 8000
```
Browser open `http://localhost:8000/setup` → fill SecretId / SecretKey / SdkAppId → save.
(Keys are stored only in the local `tcloud_config.json`, already in `.gitignore`, never uploaded.)

Phone on Tencent Cloud mode: phone & Mac on the same WiFi, open `http://<Mac-IP>:8000` (not a cloud link); also visit `/setup` the first time to fill keys.

### Switch to Tencent Cloud mode
In-app tap ⚙️ → "Synthesis mode" select **Tencent Cloud** → fill the backend address (default `http://localhost:8000`).
After that, story reading and voice cloning go through Tencent Cloud.
- Story reading: auto-split synthesis (Tencent Cloud single-call limit ~150 chars), continuous playback;
- Cloning: the frontend converts the recording to 16k wav and uploads it for cloning; it then appears in the "Who reads" dropdown.

> Note: Singing still goes through MiniMax (a cloned voice cannot sing), independent of the synthesis mode, so a MiniMax Key is still required.

---

## 3. Singing Notes (Important)

A MiniMax **cloned voice can only read, not sing**. Singing uses `music-2.6` text-to-song: you provide lyrics + style, and it generates an **original** nursery rhyme in a **similar style** (gentle male/female, folk, slow). **It is not parents' real voice singing**, but it works great for bedtime.

For "parents' real voice singing" you need a local open-source SVS (GPT-SoVITS) — see section 4.

---

## 4. (Advanced) Parents' Real-Voice Singing: Local GPT-SoVITS

Free and open-source; runs on an Apple Silicon Mac (your 8GB RAM is enough for inference, training is a bit slow):

1. Clone the `GPT-SoVITS` repo and set up the environment per its docs (needs conda + PyTorch MPS);
2. Use the recording exported from the "🎙️ Voiceprint" tab as a 1-min a-cappella sample to train a model;
3. Start the local inference service and point this project's "singing" backend to it (this project currently uses MiniMax cloud; for real-voice singing, replace `mmMusic` with a local SVS call).

> This step is technical — do it on demand. Story reading + stylized singing already cover 90% of scenarios.

---

## 5. Chat Page (Hunyuan Brain + Cloned-Voice Mouth)

The "💬 Chat" tab lets your baby talk with the story machine. The brain is **Tencent Hunyuan** (openai-compatible endpoint, ~1M free tokens for new users); the reply is read aloud automatically in the currently selected voice.

- Get a Hunyuan API Key from the [Hunyuan console](https://console.cloud.tencent.com/hunyuan/api-key) (note: this is a separate Bearer token from the TTS SecretId/SecretKey).
- Open `http://localhost:8000/setup` → fill "Hunyuan API Key" → save.
- Switch to the Chat tab and send a message; the reply is narrated in the selected parent voice.
- 🎤 Voice input uses the browser's native speech recognition (works on desktop Chrome; hidden on iOS Safari).

---

## 6. File Structure

```
parents-story-machine/
├── index.html            Main page
├── styles.css            Styles (light warm tones, mobile-friendly)
├── app.js                Core logic (MiniMax direct / Tencent Cloud proxy / voice cloning / IndexedDB / chat)
├── server.py             Tencent Cloud TC3 signing proxy (zero-dep, only needed for Tencent Cloud mode)
├── worker.js             Cloudflare Workers serverless proxy (alternative to server.py)
├── scf_function.py       Tencent SCF serverless proxy (alternative to server.py)
├── tcloud_config.json    Tencent Cloud keys (local, gitignored, NOT in repo)
├── manifest.webmanifest / icon.svg / sw.js   PWA install & offline
├── stories/meta.json     Public-domain fairy tales + nursery rhymes (full text, freely editable)
├── DEPLOY_SERVERLESS.md  How to deploy the serverless proxy (Cloudflare / SCF)
└── README.md / README_EN.md
```

## 7. Cost Summary

| Item | Cost |
|------|------|
| App itself (static site) | 0 |
| Local / same-WiFi run | 0 |
| CloudStudio static hosting | 0 within free quota |
| MiniMax TTS | Free for new accounts; then per-character (story reading on turbo ≈ ¥2 / 10k chars) |
| Tencent Cloud TTS voice cloning | 8M-char free pack (claim once, 3-month valid); cloned voice billed per voice, cheaper than MiniMax |
| Hunyuan chat | ~1M free tokens for new users |
| Parents' real-voice singing (GPT-SoVITS) | 0 (local, uses some electricity) |

> Pitfall: Don't commit your MiniMax / Hunyuan Key to a public repo; don't casually share your cloud-deploy link, or others may use your quota.

## 8. License

This project is shared for personal / family use. Story texts in `stories/` are public-domain. Please comply with the API providers' terms when using their services.
