/**
 * 爸妈故事机 —— 腾讯云 TC3 签名代理（Cloudflare Workers 版）
 *
 * 用途：替代本地 server.py，把腾讯云 TTS / 声音克隆的 TC3 签名放在云端完成，
 *       前端（网页 / 小程序）只需把「后端地址」指向本 Worker 的 URL 即可。
 *       这样手机用流量也能用腾讯云（不再依赖 Mac 局域网 / 公司代理）。
 *
 * 部署：Cloudflare 控制台 → Workers → 新建 Worker → 粘贴本文件 → 保存 → 得到 *.workers.dev
 * 环境变量（Settings → Variables，务必设，不要在前端暴露密钥）：
 *   SECRET_ID      腾讯云 SecretId
 *   SECRET_KEY     腾讯云 SecretKey
 *   SDK_APP_ID     TRTC 应用 SdkAppId（克隆音色需要）
 *   TTS_REGION     可选，默认 ap-guangzhou
 *   CLONE_REGION   可选，默认 ap-guangzhou
 *   CLONE_DOMAIN   可选，默认 trtc.tencentcloudapi.com
 *
 * 免费额度：Workers Free 100k 请求/天，个人故事机完全够用。
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// ---------------- TC3-HMAC-SHA256 签名（Web Crypto） ----------------
async function hmac(keyBytes, msgBytes) {
  const key = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, msgBytes);
  return new Uint8Array(sig);
}
function hex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(msgBytes) {
  const h = await crypto.subtle.digest("SHA-256", msgBytes);
  return hex(new Uint8Array(h));
}

async function signTc3(secretId, secretKey, service, host, action, version, region, payloadBytes) {
  const algorithm = "TC3-HMAC-SHA256";
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10); // UTC
  const contentType = "application/json; charset=utf-8";

  const canonicalHeaders =
    "content-type:" + contentType + "\n" +
    "host:" + host + "\n" +
    "x-tc-action:" + action.toLowerCase() + "\n" +
    "x-tc-timestamp:" + timestamp + "\n";
  const signedHeaders = "content-type;host;x-tc-action;x-tc-timestamp";
  const hashedPayload = await sha256Hex(payloadBytes);

  const canonicalRequest = [
    "POST", "/", "", canonicalHeaders, signedHeaders, hashedPayload,
  ].join("\n");

  const credentialScope = date + "/" + service + "/tc3_request";
  const hashedCr = await sha256Hex(new TextEncoder().encode(canonicalRequest));
  const stringToSign = [algorithm, String(timestamp), credentialScope, hashedCr].join("\n");

  const enc = (s) => new TextEncoder().encode(s);
  const kDate = await hmac(enc("TC3" + secretKey), enc(date));
  const kService = await hmac(kDate, enc(service));
  const kSigning = await hmac(kService, enc("tc3_request"));
  const signature = hex(await hmac(kSigning, enc(stringToSign)));

  const authorization =
    algorithm + " Credential=" + secretId + "/" + credentialScope +
    ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;

  return {
    "Authorization": authorization,
    "Content-Type": contentType,
    "Host": host,
    "X-TC-Action": action,
    "X-TC-Timestamp": String(timestamp),
    "X-TC-Version": version,
    "X-TC-Region": region,
  };
}

async function callTencent(service, host, action, version, region, params, env) {
  const payload = new TextEncoder().encode(JSON.stringify(params));
  const headers = await signTc3(
    env.SECRET_ID, env.SECRET_KEY, service, host, action, version, region, payload
  );
  try {
    const resp = await fetch("https://" + host + "/", {
      method: "POST",
      headers,
      body: payload,
    });
    return await resp.json();
  } catch (e) {
    return { Response: { Error: { Code: "NetworkError", Message: String(e).slice(0, 300) } } };
  }
}

// ---------------- 业务：TTS ----------------
async function doTts(body, env) {
  const text = (body.text || "").toString().trim();
  if (!text) return json({ error: "text 为空" }, 400);
  if (text.length > 150) return json({ error: "单段文本超过 150 字，请分段调用" }, 400);

  const voiceType = body.voice_type ?? 1002;
  // 系统音色是 int；克隆音色是 TRTC VoiceClone 返回的字符串 VoiceId
  const isClone = typeof voiceType === "string" || isNaN(Number(voiceType));

  if (isClone) {
    const sdkAppId = env.SDK_APP_ID;
    if (!sdkAppId) return json({ error: "未配置 SDK_APP_ID（Worker 环境变量）" }, 400);
    const params = {
      Text: text,
      Voice: { VoiceId: String(voiceType) },
      SdkAppId: Number(sdkAppId),
      Model: "flow_01_turbo",
      Language: "zh",
      // TRTC TextToSpeech 默认返回 PCM 裸音频，浏览器无法播放；必须显式要 MP3。
      // 注意：该接口不支持 SessionId 参数，传入会报 UnknownParameter。
      AudioFormat: { Format: "mp3", SampleRate: 24000, Bitrate: 128 },
    };
    const resp = await callTencent(
      "trtc", env.CLONE_DOMAIN || "trtc.tencentcloudapi.com", "TextToSpeech",
      "2019-07-22", env.CLONE_REGION || "ap-guangzhou", params, env
    );
    const r = resp.Response || {};
    if (r.Error) {
      let hint = "";
      if (/region/i.test(r.Error.Code + r.Error.Message)) {
        hint = "（若报地域不支持，请把 CLONE_REGION 改成 ap-singapore 后重新克隆）";
      }
      return json({ error: r.Error.Code + ": " + r.Error.Message + hint }, 500);
    }
    if (!r.Audio) return json({ error: "腾讯云 TTS 未返回音频（克隆音色）" }, 500);
    return json({ audio: r.Audio, voice_id: String(voiceType), request_id: r.RequestId });
  }

  // 系统音色
  const speed = parseFloat(body.speed || 0) || 0;
  const params = {
    Text: text,
    SessionId: crypto.randomUUID().replace(/-/g, ""),
    Speed: speed,
    Volume: 0,
    ModelType: 1,
    PrimaryLanguage: 1,
    SampleRate: 16000,
    Codec: "mp3",
    VoiceType: Number(voiceType),
  };
  const resp = await callTencent(
    "tts", "tts.tencentcloudapi.com", "TextToVoice",
    "2019-08-23", env.TTS_REGION || "ap-guangzhou", params, env
  );
  const r = resp.Response || {};
  if (r.Error) return json({ error: r.Error.Code + ": " + r.Error.Message }, 500);
  return json({ audio: r.Audio, session_id: r.SessionId, request_id: r.RequestId });
}

// ---------------- 业务：声音克隆 ----------------
async function doClone(body, env) {
  const audioB64 = body.audio_b64 || "";
  if (!audioB64) return json({ error: "audio_b64 为空" }, 400);
  const sdkAppId = env.SDK_APP_ID;
  if (!sdkAppId) return json({ error: "未配置 SDK_APP_ID（Worker 环境变量）" }, 400);
  const name = (body.name || "voice").toString().replace(/[^A-Za-z0-9_]/g, "").slice(0, 36) || "voice";
  const params = {
    SdkAppId: Number(sdkAppId),
    VoiceName: name,
    PromptAudio: audioB64,
    PromptText: body.text || "这是我的声音复刻测试，宝贝晚安。",
  };
  const resp = await callTencent(
    "trtc", env.CLONE_DOMAIN || "trtc.tencentcloudapi.com", "VoiceClone",
    "2019-07-22", env.CLONE_REGION || "ap-guangzhou", params, env
  );
  const r = resp.Response || {};
  if (r.Error) return json({ error: r.Error.Code + ": " + r.Error.Message }, 500);
  const voiceId = (r.VoiceId || (r.Data && r.Data.VoiceId) || "").toString();
  if (!voiceId) return json({ error: "克隆成功但未返回 VoiceId" }, 500);
  return json({ voice_id: voiceId, request_id: r.RequestId });
}

// ---------------- 路由 ----------------
export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === "/api/tcloud/status") {
      return json({
        has_key: Boolean(env.SECRET_ID && env.SECRET_KEY),
        has_sdk_app_id: Boolean(env.SDK_APP_ID),
        tts_region: env.TTS_REGION || "ap-guangzhou",
        clone_region: env.CLONE_REGION || "ap-guangzhou",
      });
    }

    if (p === "/api/tcloud/test") {
      // 用 Worker 环境变量里的密钥做一次真实 TTS，验证可用
      const params = {
        Text: "测试成功，密钥可以正常使用。",
        SessionId: crypto.randomUUID().replace(/-/g, ""),
        VoiceType: 1002,
        Speed: 0, Volume: 5, ModelType: 1,
      };
      const resp = await callTencent(
        "tts", "tts.tencentcloudapi.com", "TextToVoice",
        "2019-08-23", env.TTS_REGION || "ap-guangzhou", params, env
      );
      const r = resp.Response || {};
      if (r.Audio) return json({ ok: true });
      const err = r.Error || {};
      return json({ ok: false, error: (err.Code || "Unknown") + ": " + (err.Message || "腾讯云未返回音频") }, 500);
    }

    if (p === "/api/tcloud/tts") {
      const body = await request.json().catch(() => ({}));
      return await doTts(body, env);
    }

    if (p === "/api/tcloud/clone") {
      const body = await request.json().catch(() => ({}));
      return await doClone(body, env);
    }

    if (p === "/api/tcloud/saveconfig") {
      // 密钥已改为 Worker 环境变量管理，不再接收前端上传
      return json({
        ok: false,
        error: "本后端为 Cloudflare Workers 版，密钥请在 Workers 控制台 Settings → Variables 中设置 SECRET_ID / SECRET_KEY / SDK_APP_ID，无需在此保存。",
      }, 400);
    }

    return json({ error: "not found: " + p }, 404);
  },
};

// 供本地签名校验脚本复用（不影响 Worker 运行）
export { signTc3 };
