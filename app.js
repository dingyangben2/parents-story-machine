/* 爸妈故事机 —— 纯静态 PWA，浏览器直连 MiniMax */
(function () {
  "use strict";

  const MM = "https://api.minimaxi.com/v1";

  // 防止对话/朗读被重复触发
  let isChatting = false;
  let isSpeaking = false;

  // ---------- 本地存储 ----------
  const LS = {
    key: "sm_mm_key",
    papa: "sm_papa_voice",
    mama: "sm_mama_voice",
    narrator: "sm_narrator",
    cloned: "sm_cloned_voices",
    mode: "sm_mode",
    backend: "sm_backend",
    tcPapa: "sm_tc_papa_voice",
    tcMama: "sm_tc_mama_voice",
    tcCloned: "sm_tc_cloned_voices",
    emotion: "sm_emotion",
  };
  // 情绪选项：tc=腾讯云系统音色 EmotionCategory；mm=MiniMax emotion 取值
  const EMOTIONS = [
    { key: "whisper", label: "耳语",   tc: "",         mm: "whisper" },
    { key: "normal",  label: "正常",   tc: "",         mm: "neutral" },
    { key: "story",   label: "讲故事", tc: "story",    mm: "happy" },
    { key: "tender",  label: "温柔安抚", tc: "sajiao",  mm: "calm" },
    { key: "happy",   label: "开心",   tc: "happy",    mm: "happy" },
    { key: "calm",    label: "平静",   tc: "peaceful", mm: "calm" },
  ];
  const getEmotion = () => {
    const key = localStorage.getItem(LS.emotion) || "whisper";
    return EMOTIONS.find((e) => e.key === key) || EMOTIONS[0];
  };
  const getKey = () => localStorage.getItem(LS.key) || "";
  const getCloned = () => {
    try { return JSON.parse(localStorage.getItem(LS.cloned) || "[]"); }
    catch (e) { return []; }
  };
  const saveCloned = (arr) => localStorage.setItem(LS.cloned, JSON.stringify(arr));
  const getTcCloned = () => {
    try { return JSON.parse(localStorage.getItem(LS.tcCloned) || "[]"); }
    catch (e) { return []; }
  };
  const saveTcCloned = (arr) => localStorage.setItem(LS.tcCloned, JSON.stringify(arr));
  const getMode = () => localStorage.getItem(LS.mode) || "minimax";
  const getBackend = () => localStorage.getItem(LS.backend) || "http://localhost:8000";

  // MiniMax 内置系统声线（兜底，开箱即用，无 7 天过期）
  const SYSTEM_VOICES = [
    { voice_id: "male-qn-jingying", label: "系统·精英男声", gender: "male" },
    { voice_id: "male-qn-qingnian", label: "系统·青年男声", gender: "male" },
    { voice_id: "female-shaonv", label: "系统·少女女声", gender: "female" },
    { voice_id: "female-tianmei", label: "系统·甜美女声", gender: "female" },
  ];

  // 腾讯云内置音色（VoiceType 为整数；克隆音色为字符串 VoiceId）
  const TENCENT_VOICES = [
    { voice_type: 1002, label: "腾讯云·智侠(成熟男声)" },
    { voice_type: 1003, label: "腾讯云·智瑜(成熟女声)" },
    { voice_type: 1006, label: "腾讯云·智云(播音男声)" },
    { voice_type: 1007, label: "腾讯云·智莉(播音女声)" },
    { voice_type: 1050, label: "腾讯云·微琪(萝莉女声)" },
  ];

  // ---------- 小工具 ----------
  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function hexToBytes(hex) {
    const len = hex.length / 2;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = parseInt(hex.substr(i * 2, 2), 16);
    return arr;
  }
  function firstUrl(str) {
    const m = str.match(/https?:\/\/[^\s"'\\]+/);
    return m ? m[0] : null;
  }
  function friendlyFetchErr(err) {
    const msg = String(err && err.message ? err.message : err);
    if (/Failed to fetch|NetworkError|network|aborted|timeout/i.test(msg)) {
      return "网络连不上 MiniMax（" + msg + "）。常见原因：① 公司 WiFi/防火墙拦截 api.minimaxi.com；② 广告拦截/隐私保护插件；③ 录音文件还在 iCloud 云端未下载到本地。请换网络、关闭拦截，或换 Mac 浏览器重试。";
    }
    return msg;
  }
  async function localBlob(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(new Blob([r.result], { type: file.type || "audio/mpeg" }));
      r.onerror = () => rej(new Error("无法读取该文件，可能还在 iCloud 云端或未下载到本地，请先用系统「文件」App 下载后再选"));
      r.readAsArrayBuffer(file);
    });
  }
  function b64toBlob(b64, type) {
    const bin = atob(b64);
    const len = bin.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: type || "audio/mpeg" });
  }
  function playAndWait(blob) {
    return new Promise((res) => {
      const url = URL.createObjectURL(blob);
      const a = new Audio(url);
      let done = false;
      const finish = () => { if (done) return; done = true; URL.revokeObjectURL(url); res(); };
      a.onended = finish;
      a.onerror = finish;
      a.play().catch(finish);
    });
  }
  function splitText(text, n) {
    const out = [];
    for (let i = 0; i < text.length; i += n) out.push(text.slice(i, i + n));
    return out;
  }
  function genVoiceId(prefix) {
    // 规则：长度[8,256]，首字符英文，末位非 -_
    return prefix + "_" + Math.random().toString(36).slice(2, 11);
  }
  function mmErr(base) {
    const code = base && base.status_code;
    const msg = (base && base.status_msg) || "";
    if (code == 2056 || /用量上限|Token Plan|积分/.test(msg))
      return "MiniMax 额度不足：请到 platform.minimaxi.com 充值积分（¥10 可用很久）。";
    if (code == 401 || /unauthorized|token/i.test(msg))
      return "API Key 无效，请在右上角 ⚙️ 重新设置。";
    return "MiniMax 错误 " + code + "：" + msg;
  }

  // ---------- MiniMax 调用 ----------
  function authHeader() { return { Authorization: "Bearer " + getKey() }; }

  async function mmT2A(text, voiceId, opts) {
    opts = opts || {};
    const speed = opts.speed != null ? opts.speed : 0.85;
    const emotion = opts.emotion || "whisper";
    const pitch = opts.pitch || 0;
    const r = await fetch(MM + "/t2a_v2", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, authHeader()),
      body: JSON.stringify({
        model: "speech-2.6-turbo",
        text: text,
        stream: false,
        language_boost: "zh",
        voice_setting: { voice_id: voiceId, speed: speed, vol: 1.0, pitch: pitch },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
        emotion: emotion,
      }),
    });
    const j = await r.json();
    if (j.base_resp && j.base_resp.status_code) throw new Error(mmErr(j.base_resp));
    const audio = j.data && j.data.audio;
    if (!audio) throw new Error("MiniMax 未返回音频");
    return new Blob([hexToBytes(audio)], { type: "audio/mpeg" });
  }

  async function mmMusic(prompt, lyrics) {
    const r = await fetch(MM + "/music_generation", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, authHeader()),
      body: JSON.stringify({ model: "music-2.6", prompt: prompt, lyrics: lyrics }),
    });
    const j = await r.json();
    if (j.base_resp && j.base_resp.status_code) throw new Error(mmErr(j.base_resp));
    const taskId = (j.data && (j.data.task_id || j.data.id)) || j.task_id;
    if (!taskId) throw new Error("未返回任务 ID：" + JSON.stringify(j).slice(0, 200));
    for (let i = 0; i < 30; i++) {
      await sleep(6000);
      const pr = await fetch(MM + "/music_generation/" + taskId, { headers: authHeader() });
      const pj = await pr.json();
      const d = pj.data || {};
      const st = String(d.status || d.state || "").toUpperCase();
      if (st.includes("SUCCESS") || d.status_code === 0 || st === "2") {
        const url = d.audio_url || d.song_url || d.url || firstUrl(JSON.stringify(d));
        if (url) return url;
      }
      if (st.includes("FAIL") || st === "3") throw new Error("歌曲生成失败，请重试");
    }
    throw new Error("生成超时（约 3 分钟），可稍后在唱歌页重试");
  }

  async function mmClone(file, voiceId) {
    const blob = await localBlob(file); // 先确保文件可读（解决 iCloud 未下载问题）
    const fd = new FormData();
    fd.append("file", blob, file.name || "sample.m4a");
    fd.append("purpose", "voice_clone");
    const ur = await fetch(MM + "/files/upload", {
      method: "POST",
      headers: authHeader(),
      body: fd,
    });
    const uj = await ur.json();
    if (uj.base_resp && uj.base_resp.status_code) throw new Error(mmErr(uj.base_resp));
    const fileId = (uj.file && uj.file.file_id) || uj.file_id || (uj.data && uj.data.file_id);
    if (!fileId) throw new Error("上传未返回 file_id");
    const cr = await fetch(MM + "/voice_clone", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, authHeader()),
      body: JSON.stringify({
        file_id: fileId,
        voice_id: voiceId,
        text: "这是一段测试，听听我克隆的声音像不像自己，宝贝晚安。",
        model: "speech-2.6-turbo",
        language_boost: "zh",
        need_noise_reduction: true,
      }),
    });
    const cj = await cr.json();
    if (cj.base_resp && cj.base_resp.status_code) throw new Error(mmErr(cj.base_resp));
    return voiceId;
  }

  // ---------- 腾讯云调用（经本地签名代理 server.py） ----------
  async function tcTTSone(text, voiceType, speed, emotionTc) {
    const body = { text: text, voice_type: voiceType, speed: speed || 0 };
    if (emotionTc) body.emotion = emotionTc;
    const r = await fetch(getBackend() + "/api/tcloud/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (j.error) throw new Error("腾讯云 TTS：" + j.error);
    if (!j.audio) throw new Error("腾讯云 TTS 未返回音频");
    return b64toBlob(j.audio, "audio/mpeg");
  }
  async function tcNarrate(text, voiceType, statusEl, emoTc) {
    const isClone = isNaN(parseInt(voiceType, 10)); // 克隆音色是字符串 VoiceId，系统音色是 int
    const size = isClone ? 250 : 580; // 克隆上限 255、系统上限 600，留点余量
    const segs = splitText(text, size);
    const blobs = [];
    for (let i = 0; i < segs.length; i++) {
      statusEl.textContent = "合成第 " + (i + 1) + "/" + segs.length + " 段……";
      blobs.push(await tcTTSone(segs[i], voiceType, 0, emoTc));
    }
    statusEl.textContent = "播放中……";
    // 把多段 MP3 拼成一条音频，用页面底部播放器显示并自动播放
    const combined = new Blob(blobs, { type: "audio/mpeg" });
    playBlob(combined, statusEl);
  }
  function arrayBufferToBase64(buf) {
    let bin = "";
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk)
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(bin);
  }
  function encodeWav(buffer) {
    const sr = buffer.sampleRate, len = buffer.length, ch = 1, bps = 2;
    const blockAlign = ch * bps, dataSize = len * blockAlign;
    const ab = new ArrayBuffer(44 + dataSize);
    const view = new DataView(ab);
    let off = 0;
    const ws = (s) => { for (let i = 0; i < s.length; i++) view.setUint8(off++, s.charCodeAt(i)); };
    const wl = (v) => { view.setUint32(off, v, true); off += 4; };
    const ws16 = (v) => { view.setUint16(off, v, true); off += 2; };
    ws("RIFF"); wl(36 + dataSize); ws("WAVE");
    ws("fmt "); wl(16); ws16(1); ws16(ch); wl(sr); wl(sr * blockAlign); ws16(blockAlign); ws16(16);
    ws("data"); wl(dataSize);
    const d = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      let s = Math.max(-1, Math.min(1, d[i]));
      ws16(s < 0 ? s * 0x8000 : s * 0x7fff);
    }
    return ab;
  }
  async function audioToWav16kBase64(file) {
    const arrBuf = await file.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    const decoded = await ac.decodeAudioData(arrBuf);
    const targetRate = 16000;
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * targetRate), targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return arrayBufferToBase64(encodeWav(rendered));
  }
  async function tcClone(file, name, role, statusEl) {
    statusEl.textContent = "正在转换音频为 16k wav……";
    const audioB64 = await audioToWav16kBase64(file);
    statusEl.textContent = "正在克隆（约 1 分钟）……";
    const r = await fetch(getBackend() + "/api/tcloud/clone", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name,
        audio_b64: audioB64,
        text: "这是我的声音复刻测试，宝贝晚安。",
        model: "flow_01_turbo",
      }),
    });
    const j = await r.json();
    if (j.error) throw new Error("腾讯云克隆：" + j.error);
    if (!j.voice_id) throw new Error("腾讯云克隆未返回 VoiceId");
    return j.voice_id;
  }

  async function testMiniMaxConnectivity(stEl) {
    stEl.className = "status"; stEl.textContent = "正在测试连通性……";
    try {
      const r = await fetch(MM + "/files/upload", { method: "OPTIONS" });
      if (r.ok) {
        stEl.className = "status ok"; stEl.textContent = "✅ 能连上 MiniMax，网络和 CORS 正常。如果克隆还失败，请检查录音文件是否已下载到本地（而非仅在 iCloud 云端）。";
      } else {
        stEl.className = "status err"; stEl.textContent = "❌ MiniMax 返回 HTTP " + r.status + "，请检查网络或 API Key。";
      }
    } catch (err) {
      console.error(err);
      stEl.className = "status err"; stEl.textContent = "❌ " + friendlyFetchErr(err);
    }
  }

  // ---------- IndexedDB 存录音样本（用于一键刷新声纹） ----------
  const DB = "storymachine", STORE = "samples";
  function idbOpen() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbPut(k, v) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function idbGet(k) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readonly");
      const rq = tx.objectStore(STORE).get(k);
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbDelete(k) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(k);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }

  // ---------- 播放 ----------
  let player = $("#player");
  function playBlob(blob, statusEl) {
    // 停止旧音频并释放旧 blob URL，避免重复播放/内存堆积
    try { player.pause(); player.currentTime = 0; } catch (e) {}
    if (player.src && player.src.startsWith("blob:")) URL.revokeObjectURL(player.src);
    const url = URL.createObjectURL(blob);
    player.src = url;
    player.style.display = "block";
    player.loop = false;
    player.play().catch(() => {});
    if (statusEl) {
      const a = document.createElement("a");
      a.href = url; a.download = "story.mp3"; a.className = "audio-link";
      a.textContent = "⬇️ 下载音频";
      statusEl.innerHTML = "";
      statusEl.appendChild(a);
    }
  }
  function playUrl(url, audioEl, statusEl) {
    audioEl.src = url;
    audioEl.style.display = "block";
    audioEl.play().catch(() => {});
    if (statusEl) {
      statusEl.innerHTML = '<a class="audio-link" href="' + url + '" target="_blank" rel="noopener">⬇️ 打开/下载歌曲</a>';
    }
  }

  // ---------- 暂停 / 继续（接管全局播放器 + 自定义歌词播放器） ----------
  const ppBtn = $("#playPauseBtn");
  const customPlayer = $("#customPlayer");
  let activePlayer = null;
  function showPause() { if (ppBtn) { ppBtn.style.display = "block"; ppBtn.textContent = "⏸ 暂停"; } }
  function hidePause() { if (ppBtn) { ppBtn.style.display = "none"; } }
  function bindPlayer(p) {
    if (!p) return;
    p.addEventListener("play", () => { activePlayer = p; showPause(); });
    p.addEventListener("pause", () => {
      if (p.ended) { hidePause(); if (activePlayer === p) activePlayer = null; }
      else if (activePlayer === p) { ppBtn.textContent = "▶ 继续"; }
    });
    p.addEventListener("ended", () => { if (activePlayer === p) { hidePause(); activePlayer = null; } });
  }
  bindPlayer(player);
  bindPlayer(customPlayer);
  if (ppBtn) {
    ppBtn.addEventListener("click", () => {
      const p = activePlayer || player;
      if (!p) return;
      if (p.paused) p.play().catch(() => {}); else p.pause();
    });
  }

  // ---------- 声纹下拉 ----------
  function allVoices() { return SYSTEM_VOICES.concat(getCloned()); }
  function fillVoiceSelect(sel, gender) {
    const voices = allVoices().filter((v) => !gender || v.gender === gender);
    sel.innerHTML = voices.map((v) =>
      '<option value="' + v.voice_id + '">' + esc(v.label) + "</option>"
    ).join("");
  }
  function refreshVoiceSelects() {
    fillVoiceSelect($("#papaSelect"), "male");
    fillVoiceSelect($("#mamaSelect"), "female");
    const papa = localStorage.getItem(LS.papa);
    const mama = localStorage.getItem(LS.mama);
    if (papa && $("#papaSelect").querySelector('[value="' + papa + '"]'))
      $("#papaSelect").value = papa;
    if (mama && $("#mamaSelect").querySelector('[value="' + mama + '"]'))
      $("#mamaSelect").value = mama;
    refreshNarratorSelect();
  }
  function getRoleVoice(role) {
    const mode = getMode();
    if (mode === "tcloud") {
      const stored = localStorage.getItem(role === "papa" ? LS.tcPapa : LS.tcMama);
      if (stored) return stored;
      return role === "papa" ? 1002 : 1003; // 腾讯云默认男/女
    }
    const stored = localStorage.getItem(role === "papa" ? LS.papa : LS.mama);
    if (stored) return stored;
    const sys = SYSTEM_VOICES.find((v) => v.gender === (role === "papa" ? "male" : "female"));
    return sys ? sys.voice_id : "female-shaonv";
  }
  function isClonedVoice(voiceId) {
    if (!voiceId) return false;
    const mode = getMode();
    const arr = mode === "tcloud" ? getTcCloned() : getCloned();
    return arr.some((c) => String(c.voice_id) === String(voiceId));
  }
  function deleteClonedVoice(voiceId) {
    const mode = getMode();
    if (mode === "tcloud") {
      saveTcCloned(getTcCloned().filter((c) => String(c.voice_id) !== String(voiceId)));
      [LS.tcPapa, LS.tcMama].forEach((k) => { if (localStorage.getItem(k) === String(voiceId)) localStorage.removeItem(k); });
    } else {
      saveCloned(getCloned().filter((c) => String(c.voice_id) !== String(voiceId)));
      [LS.papa, LS.mama].forEach((k) => { if (localStorage.getItem(k) === String(voiceId)) localStorage.removeItem(k); });
    }
    if (localStorage.getItem(LS.narrator) === String(voiceId)) localStorage.removeItem(LS.narrator);
    idbDelete("sample_" + voiceId).catch(() => {});
  }
  function updateDelNarratorBtn() {
    const btn = $("#delNarratorBtn");
    const sel = $("#narratorSelect");
    if (!btn || !sel) return;
    btn.style.display = isClonedVoice(sel.value) ? "inline-flex" : "none";
  }
  function refreshNarratorSelect() {
    const sel = $("#narratorSelect");
    if (!sel) return;
    const mode = getMode();
    const opts = [
      { v: getRoleVoice("papa"), l: "🧔 爸爸" },
      { v: getRoleVoice("mama"), l: "👩 妈妈" },
    ];
    if (mode === "tcloud") {
      TENCENT_VOICES.forEach((s) => opts.push({ v: s.voice_type, l: "🔊 " + s.label }));
      getTcCloned().forEach((c) => {
        if (!opts.find((o) => String(o.v) === String(c.voice_id)))
          opts.push({ v: c.voice_id, l: "🧬 " + c.label });
      });
    } else {
      SYSTEM_VOICES.forEach((s) => opts.push({ v: s.voice_id, l: "🔊 " + s.label }));
      getCloned().forEach((c) => {
        if (!opts.find((o) => String(o.v) === String(c.voice_id)))
          opts.push({ v: c.voice_id, l: "🧬 " + c.label });
      });
    }
    const prev = localStorage.getItem(LS.narrator);
    sel.innerHTML = opts.map((o) => '<option value="' + o.v + '">' + esc(o.l) + "</option>").join("");
    if (prev && sel.querySelector('[value="' + prev + '"]')) sel.value = prev;
    else sel.value = opts[1].v; // 默认妈妈
    updateDelNarratorBtn();
  }
  function renderClonedList() {
    const mode = getMode();
    const arr = mode === "tcloud" ? getTcCloned() : getCloned();
    const box = $("#clonedList");
    if (!arr.length) { box.innerHTML = '<p class="tip">还没有克隆的声纹。</p>'; return; }
    box.innerHTML = arr.map((v) => {
      const roleLabel = v.role === "papa" ? "爸爸" : v.role === "mama" ? "妈妈" : "自定义";
      const refreshBtn = (mode === "minimax")
        ? '<button class="btn ghost" data-refresh="' + v.voice_id + '" data-role="' + (v.role || "custom") + '">刷新</button>'
        : "";
      return '<div class="voice-row"><span class="lab">' + roleLabel +
        '</span><span style="flex:2">' + esc(v.label) + '</span>' +
        refreshBtn +
        '<button class="btn ghost" data-del="' + v.voice_id + '">删除</button></div>';
    }).join("");
  }

  // ---------- 故事/儿歌卡片渲染 ----------
  let META = { stories: [], songs: [] };
  function loadMeta() {
    return fetch("stories/meta.json").then((r) => r.json()).then((j) => { META = j; });
  }
  function cardHTML(item, isSong) {
    const badge = isSong ? '<span class="badge song">可唱</span>' : "";
    const actions = isSong
      ? '<button class="btn" data-narrate="' + item.id + '">🗣️ 念给我听</button>' +
        '<button class="btn green" data-sing="' + item.id + '">🎵 唱给我听</button>'
      : '<button class="btn" data-narrate="' + item.id + '">🗣️ 念给我听</button>';
    return (
      '<div class="card" data-id="' + item.id + '">' +
      '<h3>' + esc(item.title) + badge + "</h3>" +
      '<div class="meta">分类：' + esc(item.category) + " · 适合：" + esc(item.age) + "</div>" +
      '<div class="text">' + esc(item.text) + "</div>" +
      '<button class="linklike" data-toggle="' + item.id + '">展开/收起全文</button>' +
      '<div class="actions">' + actions + "</div>" +
      '<div class="status" data-status="' + item.id + '"></div>' +
      "</div>"
    );
  }
  function renderLists() {
    $("#storyList").innerHTML = META.stories.map((s) => cardHTML(s, false)).join("");
    $("#songList").innerHTML = META.songs.map((s) => cardHTML(s, true)).join("");
  }

  // ---------- 生成/播放 处理 ----------
  async function narrateByText(text, statusEl, btn, force) {
    // force=true 用于手动点击重听；否则自动朗读时若已在播放则忽略，防止重复
    if (isSpeaking && !force) return;
    isSpeaking = true;
    const sel = $("#narratorSelect");
    const voiceId = (sel && sel.value) || getRoleVoice("mama");
    const who = (sel && sel.selectedIndex >= 0 && sel.options[sel.selectedIndex]) ? sel.options[sel.selectedIndex].text : "TA";
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span>生成中';
    statusEl.className = "status";
    statusEl.textContent = "正在用「" + who + "」的声音念……";
    const emo = getEmotion();
    try {
      if (getMode() === "tcloud") {
        await tcNarrate(text, voiceId, statusEl, emo.tc);
      } else {
        const blob = await mmT2A(text, voiceId, { speed: 0.85, emotion: emo.mm });
        playBlob(blob, statusEl);
      }
      statusEl.className = "status ok";
      statusEl.textContent = "✅ 已生成";
    } catch (e) {
      console.error(e);
      statusEl.className = "status err";
      const msg = String(e && e.message ? e.message : e);
      if (getMode() === "tcloud" && /fetch|network|Failed/i.test(msg)) {
        statusEl.textContent = "❌ 连不上本地代理：" + msg + "。请确认 Mac 上已运行 python3 server.py，且手机与 Mac 同一 WiFi（后端地址填 http://<Mac的IP>:8000）。";
      } else {
        statusEl.textContent = "❌ " + friendlyFetchErr(e);
      }
    } finally {
      btn.disabled = false; btn.innerHTML = old;
      isSpeaking = false;
    }
  }

  async function doNarrate(id, statusEl, btn) {
    const item = META.stories.concat(META.songs).find((x) => x.id === id);
    if (!item) return;
    await narrateByText(item.text, statusEl, btn);
  }

  async function doCustomNarrate(statusEl, btn) {
    const text = $("#customStoryText").value.trim();
    if (!text) {
      statusEl.className = "status err";
      statusEl.textContent = "先输入故事内容";
      return;
    }
    await narrateByText(text, statusEl, btn);
  }

  async function doSing(id, statusEl, btn) {
    const item = META.songs.find((x) => x.id === id);
    if (!item) return;
    const role = item.defaultRole;
    const gender = role === "papa" ? "男声" : "女声";
    btn.disabled = true; const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span>作曲中(约1-2分钟)';
    statusEl.className = "status";
    statusEl.textContent = "正在生成歌曲（首次约 1–2 分钟，请耐心等待）……";
    try {
      const url = await mmMusic(
        gender + ",温柔,民谣,吉他或钢琴伴奏,慢节奏,适合0-3岁睡前",
        item.text
      );
      // 用页面底部播放器播放歌曲
      playUrl(url, player, statusEl);
      statusEl.className = "status ok";
      statusEl.textContent = "✅ 歌曲已生成";
    } catch (e) {
      console.error(e);
      statusEl.className = "status err";
      statusEl.textContent = "❌ " + friendlyFetchErr(e);
    } finally {
      btn.disabled = false; btn.innerHTML = old;
    }
  }

  // ---------- 事件绑定 ----------
  function bindEvents() {
    // tab 切换
    document.querySelectorAll("nav.tabs button").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("nav.tabs button").forEach((x) => x.classList.remove("active"));
        document.querySelectorAll(".view").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        $("#view-" + b.dataset.tab).classList.add("active");
      });
    });

    // 列表内的按钮（事件委托）
    document.body.addEventListener("click", async (e) => {
      const t = e.target;
      if (t.dataset.toggle) {
        const card = t.closest(".card");
        card.querySelector(".text").classList.toggle("expanded");
        return;
      }
      if (t.dataset.narrate) {
        await doNarrate(t.dataset.narrate, document.querySelector('[data-status="' + t.dataset.narrate + '"]'), t);
        return;
      }
      if (t.dataset.sing) {
        await doSing(t.dataset.sing, document.querySelector('[data-status="' + t.dataset.sing + '"]'), t);
        return;
      }
      if (t.dataset.refresh) {
        await refreshCloned(t.dataset.refresh, t.dataset.role, t);
        return;
      }
      if (t.dataset.del) {
        if (getMode() === "tcloud") {
          const arr = getTcCloned().filter((v) => v.voice_id !== t.dataset.del);
          saveTcCloned(arr);
          refreshNarratorSelect();
        } else {
          const arr = getCloned().filter((v) => v.voice_id !== t.dataset.del);
          saveCloned(arr);
          refreshVoiceSelects();
        }
        renderClonedList();
        return;
      }
    });

    // 自定义歌词唱歌
    $("#customSingBtn").addEventListener("click", async () => {
      const lyrics = $("#customLyrics").value.trim();
      if (!lyrics) { $("#customStatus").className = "status err"; $("#customStatus").textContent = "先填歌词"; return; }
      const gender = $("#customGender").value;
      const style = $("#customStyle").value.trim();
      const btn = $("#customSingBtn");
      btn.disabled = true; const old = btn.innerHTML;
      btn.innerHTML = '<span class="spinner"></span>作曲中';
      $("#customStatus").className = "status"; $("#customStatus").textContent = "生成中（约 1–2 分钟）……";
      try {
        const url = await mmMusic(gender + "," + style, lyrics);
        playUrl(url, $("#customPlayer"), $("#customStatus"));
        $("#customStatus").className = "status ok"; $("#customStatus").textContent = "✅ 完成";
      } catch (err) {
        console.error(err);
        $("#customStatus").className = "status err"; $("#customStatus").textContent = "❌ " + friendlyFetchErr(err);
      } finally { btn.disabled = false; btn.innerHTML = old; }
    });

    // 自定义故事朗读
    $("#customStoryBtn").addEventListener("click", () => doCustomNarrate($("#customStoryStatus"), $("#customStoryBtn")));

    // 声纹克隆（爸爸 / 妈妈 / 自定义任意人声）
    $("#cloneBtn").addEventListener("click", async () => {
      const file = $("#cloneFile").files[0];
      const role = $("#cloneRole").value;
      const gender = $("#cloneGender").value;
      const defaultLabel = role === "papa" ? "爸爸声纹" : role === "mama" ? "妈妈声纹" : "自定义声纹";
      const label = $("#cloneLabel").value.trim() || defaultLabel;
      const st = $("#cloneStatus");
      if (!file) { st.className = "status err"; st.textContent = "请先选择录音文件"; return; }
      if (file.size > 20 * 1024 * 1024) { st.className = "status err"; st.textContent = "文件超过 20MB"; return; }
      const btn = $("#cloneBtn");
      btn.disabled = true; const old = btn.innerHTML;
      btn.innerHTML = '<span class="spinner"></span>克隆中';
      st.className = "status"; st.textContent = "上传并克隆声纹（约 1 分钟）……";
      const voiceId = genVoiceId(role);
      try {
        if (getMode() === "tcloud") {
          const vid = await tcClone(file, role + "_" + Date.now().toString(36), role, st);
          const arr = getTcCloned();
          arr.push({ voice_id: vid, label: label, gender: gender, role: role });
          saveTcCloned(arr);
          if (role === "papa") localStorage.setItem(LS.tcPapa, vid);
          else if (role === "mama") localStorage.setItem(LS.tcMama, vid);
          refreshNarratorSelect();
          st.className = "status ok";
          st.textContent = "✅ 声纹「" + label + "」克隆成功！可在「故事」页「谁来讲」里选用。";
        } else {
          await mmClone(file, voiceId);
          await idbPut("sample_" + voiceId, file); // 存样本，便于一键刷新（新逻辑优先按 voiceId 查）
          if (role === "papa" || role === "mama") await idbPut("sample_" + role, file); // 兼容旧刷新按钮
          const arr = getCloned();
          arr.push({ voice_id: voiceId, label: label, gender: gender, role: role });
          saveCloned(arr);
          if (role === "papa") localStorage.setItem(LS.papa, voiceId);
          else if (role === "mama") localStorage.setItem(LS.mama, voiceId);
          refreshVoiceSelects(); renderClonedList();
          st.className = "status ok";
          st.textContent = "✅ 声纹「" + label + "」克隆成功！可在「故事」页「谁来讲」里选用。";
        }
      } catch (err) {
        console.error(err);
        st.className = "status err"; st.textContent = "❌ " + friendlyFetchErr(err);
      } finally { btn.disabled = false; btn.innerHTML = old; }
    });
    // 选择「爸爸/妈妈」时自动同步性别下拉，避免用户忘记改性别导致声纹没进对应下拉
    $("#cloneRole").addEventListener("change", (e) => {
      if (e.target.value === "papa") $("#cloneGender").value = "male";
      else if (e.target.value === "mama") $("#cloneGender").value = "female";
    });

    // 刷新已克隆声纹（MiniMax 7 天不用会过期）
    async function refreshCloned(voiceId, role, btn) {
      const file = (await idbGet("sample_" + voiceId)) ||
        (role && role !== "custom" ? await idbGet("sample_" + role) : null);
      const st = $("#cloneStatus");
      if (!file) { st.className = "status err"; st.textContent = "找不到样本，请重新上传克隆"; return; }
      btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '<span class="spinner"></span>';
      st.className = "status"; st.textContent = "刷新声纹中……";
      try {
        await mmClone(file, voiceId);
        st.className = "status ok"; st.textContent = "✅ 声纹已刷新（续命 7 天）";
      } catch (err) {
        console.error(err);
        st.className = "status err"; st.textContent = "❌ " + friendlyFetchErr(err);
      } finally { btn.disabled = false; btn.innerHTML = old; }
    }
    window.__refreshCloned = refreshCloned;

    // ---------- 对话（混元大模型 + 爸妈声线） ----------
    const chatHistory = []; // 发给混元的多轮上下文 [{role, content}]
    const chatLog = $("#chatLog");
    const chatInput = $("#chatInput");
    const chatStatus = $("#chatStatus");
    const chatAutoSpeak = $("#chatAutoSpeak");

    function chatAppend(role, text) {
      const el = document.createElement("div");
      el.className = "bubble " + (role === "user" ? "me" : "bot");
      el.textContent = text;
      chatLog.appendChild(el);
      chatLog.scrollTop = chatLog.scrollHeight;
      return el;
    }

    async function chatSend(text) {
      text = (text || "").trim();
      if (!text || isChatting) return;
      isChatting = true;
      chatAppend("user", text);
      chatHistory.push({ role: "user", content: text });
      const btn = $("#chatSend");
      btn.disabled = true;
      chatStatus.className = "status";
      chatStatus.textContent = "🤔 宝宝在想……";
      try {
        const r = await fetch(getBackend() + "/api/hunyuan/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: chatHistory.slice(-20) }),
        });
        const j = await r.json();
        if (j.error) {
          chatStatus.className = "status err";
          chatStatus.textContent = "❌ " + j.error;
          chatHistory.pop();
          return;
        }
        const reply = j.reply || "";
        const bubble = chatAppend("bot", reply);
        chatHistory.push({ role: "assistant", content: reply });
        chatStatus.className = "status ok";
        chatStatus.textContent = "✅ 想好了";
        if (chatAutoSpeak && chatAutoSpeak.checked) {
          // 气泡点击=手动重听（force），自动朗读=不强制（避免重复）
          bubble.addEventListener("click", () => narrateByText(reply, chatStatus, btn, true));
          await narrateByText(reply, chatStatus, btn);
        }
      } catch (e) {
        console.error(e);
        chatStatus.className = "status err";
        chatStatus.textContent = "❌ 连不上本地代理：" + (e.message || e) + "。请确认 Mac 上已运行 python3 server.py，且 /setup 已填混元 API Key。";
        chatHistory.pop();
      } finally {
        btn.disabled = false;
        isChatting = false;
      }
    }

    function initChatMic() {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      const micBtn = $("#chatMic");
      if (!SR) { micBtn.style.display = "none"; return; } // iOS Safari 不支持，隐藏麦克风
      const rec = new SR();
      rec.lang = "zh-CN";
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const txt = ev.results[0][0].transcript;
        chatInput.value = txt;
        chatSend(txt);
      };
      rec.onerror = () => {
        chatStatus.className = "status err";
        chatStatus.textContent = "🎤 语音识别失败（需 https 或 localhost 下用 Chrome）。可改用打字。";
      };
      micBtn.addEventListener("click", () => {
        try { rec.start(); chatStatus.className = "status"; chatStatus.textContent = "🎤 请说话……"; }
        catch (e) { /* 已在识别中 */ }
      });
    }

    // 声纹下拉变更记忆
    $("#papaSelect").addEventListener("change", (e) => localStorage.setItem(LS.papa, e.target.value));
    $("#mamaSelect").addEventListener("change", (e) => localStorage.setItem(LS.mama, e.target.value));
    // 讲述人选择记忆 + 删除按钮显隐
    $("#narratorSelect").addEventListener("change", (e) => {
      localStorage.setItem(LS.narrator, e.target.value);
      updateDelNarratorBtn();
    });
    $("#delNarratorBtn").addEventListener("click", () => {
      const sel = $("#narratorSelect");
      const voiceId = sel && sel.value;
      const label = sel && sel.options[sel.selectedIndex] && sel.options[sel.selectedIndex].text;
      if (!isClonedVoice(voiceId)) return;
      if (!confirm("确定要删除「" + label + "」这个克隆声线吗？删除后不可恢复，需要重新上传录音克隆。")) return;
      deleteClonedVoice(voiceId);
      refreshNarratorSelect();
      refreshVoiceSelects();
      renderClonedList();
    });
    // 情绪选择记忆 + 初始化下拉
    const emoSel = $("#emotionSelect");
    emoSel.innerHTML = EMOTIONS.map((e) => '<option value="' + e.key + '">' + e.label + "</option>").join("");
    emoSel.value = (localStorage.getItem(LS.emotion) || "whisper");
    emoSel.addEventListener("change", (e) => localStorage.setItem(LS.emotion, e.target.value));

    // 连通性测试
    $("#testMmBtn").addEventListener("click", () => testMiniMaxConnectivity($("#cloneStatus")));

    // 已克隆声纹列表：删除 / 刷新（事件委托）
    $("#clonedList").addEventListener("click", (e) => {
      const t = e.target;
      if (t && t.dataset && t.dataset.del) {
        const voiceId = t.dataset.del;
        const item = (getMode() === "tcloud" ? getTcCloned() : getCloned()).find((c) => String(c.voice_id) === String(voiceId));
        const label = item ? item.label : "该声线";
        if (!confirm("确定要删除「" + esc(label) + "」吗？删除后不可恢复。")) return;
        deleteClonedVoice(voiceId);
        refreshNarratorSelect();
        refreshVoiceSelects();
        renderClonedList();
        return;
      }
      if (t && t.dataset && t.dataset.refresh) {
        refreshCloned(t.dataset.refresh, t.dataset.role, t);
      }
    });

    // 设置密钥 + 模式
    $("#gearBtn").addEventListener("click", () => {
      $("#keyInput").value = getKey();
      $("#modeSelect").value = getMode();
      $("#backendInput").value = getBackend();
      $("#keyModal").classList.add("show");
    });
    $("#modeSelect").addEventListener("change", (e) => {
      localStorage.setItem(LS.mode, e.target.value);
      refreshNarratorSelect(); // 切换发音人选项
      renderClonedList();      // 切换已克隆声纹列表
    });
    $("#backendInput").addEventListener("change", (e) =>
      localStorage.setItem(LS.backend, e.target.value.trim() || "http://localhost:8000"));
    $("#saveKeyBtn").addEventListener("click", () => {
      const k = $("#keyInput").value.trim();
      if (!k) { $("#keyStatus").className = "status err"; $("#keyStatus").textContent = "Key 不能为空"; return; }
      localStorage.setItem(LS.key, k);
      localStorage.setItem(LS.mode, $("#modeSelect").value);
      localStorage.setItem(LS.backend, $("#backendInput").value.trim() || "http://localhost:8000");
      $("#keyModal").classList.remove("show");
      $("#keyStatus").textContent = "";
      refreshNarratorSelect();
    });

    // 对话页
    $("#chatSend").addEventListener("click", () => { const t = chatInput.value; chatInput.value = ""; chatSend(t); });
    chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { const t = chatInput.value; chatInput.value = ""; chatSend(t); }
    });
    document.querySelectorAll("#view-chat .chip").forEach((c) =>
      c.addEventListener("click", () => chatSend(c.dataset.q)));
    initChatMic();
  }

  // ---------- 初始化 ----------
  async function init() {
    bindEvents();
    try { await loadMeta(); renderLists(); }
    catch (e) { document.querySelector("main").innerHTML = '<p class="tip">加载故事失败，请用本地服务器打开（见 README），不要直接双击 html 文件。</p>'; }
    refreshVoiceSelects();
    renderClonedList();
    if (chatLog && chatLog.children.length === 0)
      chatAppend("bot", "嗨，我是你的故事小伙伴～想听故事、问问题，还是玩猜谜语？");
    if (!getKey()) $("#keyModal").classList.add("show");

    // 注册 Service Worker（PWA 可安装/离线）
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
