#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
爸妈故事机 - 腾讯云签名代理（零依赖，仅用 Python 标准库）

为什么需要它：
  MiniMax 模式前端可直接 fetch（已验证 CORS 开放），无需本服务。
  腾讯云 API 必须 TC3 签名，且浏览器不能直连（CORS 不开放），
  所以在「腾讯云模式」下，需要一个本地签名代理来转发请求。

它做三件事：
  1) 静态文件服务（直接 serve 故事机前端）
  2) /setup 引导页：首次填写腾讯云密钥，存到 tcloud_config.json（不进代码仓库）
  3) /api/tcloud/* 代理：自动完成 TC3 签名后转发腾讯云
       GET  /api/tcloud/status  配置就绪状态
       POST /api/tcloud/tts     基础语音合成 TextToVoice
       POST /api/tcloud/clone   声音复刻 VoiceClone（TRTC 产品）

运行：
  python3 server.py                 # 默认 8000 端口
  PORT=9000 python3 server.py
首次使用：浏览器打开 http://localhost:8000/setup 填写 SecretId / SecretKey / SdkAppId
"""

import os
import sys
import json
import time
import uuid
import base64
import hashlib
import hmac
import datetime
import urllib.request
import urllib.error
from http.server import HTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(ROOT, "tcloud_config.json")

# 自动检测并使用系统代理（macOS/Windows/Linux），避免公司网络必须经代理才能访问外网时，
# Python 默认直连导致请求超时。launchd/双击启动时通常没有 HTTP_PROXY 等环境变量，
# 这里显式读取系统配置（macOS scutil / Windows 注册表 / Linux _proxy 变量）。
_PROXY_HANDLER = urllib.request.ProxyHandler(urllib.request.getproxies())
_TENCENT_OPENER = urllib.request.build_opener(_PROXY_HANDLER)

SETUP_HTML = """<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>腾讯云密钥配置</title>
<style>
body{font-family:-apple-system,system-ui,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#333}
h2{margin-bottom:4px}.tip{color:#888;font-size:13px;line-height:1.6;margin-bottom:20px}
label{display:block;margin:14px 0 4px;font-weight:600}
input{width:100%;padding:10px;box-sizing:border-box;border:1px solid #ccc;border-radius:8px;font-size:14px}
button{margin-top:14px;width:100%;padding:12px;background:#ff8a3d;color:#fff;border:0;border-radius:8px;font-size:15px;cursor:pointer}
button.secondary{background:#fff;color:#333;border:1px solid #ccc}
.msg{margin-top:16px;font-size:14px;white-space:pre-wrap;line-height:1.5}
.ok{color:green}.err{color:red}
.warn{color:#c85a00}
</style></head><body>
<div class="msg" id="svc">🔍 正在检测本机代理服务状态……</div>
<h2>腾讯云密钥配置</h2>
<div class="tip">密钥仅保存在本机 <code>tcloud_config.json</code>，不会上传任何地方。<br>
这些凭证只能你本人在 <a href="https://console.cloud.tencent.com/cam/capi" target="_blank">腾讯云控制台</a> 创建。</div>
<label>SecretId</label><input id="sid" placeholder="AKID...">
<label>SecretKey</label><input id="skey" placeholder="...">
<label>TRTC SdkAppId（声音复刻需要）</label><input id="appid" placeholder="1400xxxxxx">
<label>TTS 地域（默认 ap-guangzhou）</label><input id="tr" placeholder="ap-guangzhou">
<label>克隆地域（默认 ap-guangzhou；若报地域错误改 ap-singapore）</label><input id="cr" placeholder="ap-guangzhou">
<label>克隆域名（默认 trtc.tencentcloudapi.com）</label><input id="cd" placeholder="trtc.tencentcloudapi.com">
<label>混元大模型 API Key（「对话」功能需要，可选）</label><input id="hy" placeholder="TokenHub / 混元大模型控制台 → API密钥">
<div class="tip">「对话」页用混元大模型当大脑。支持 TokenHub key（推荐）和老混元 key；默认走 TokenHub 国内端点、模型 hy3。密钥同样只存本机。</div>
<button id="test" type="button">🧪 先测试连接（推荐）</button>
<button id="save" class="secondary" type="button">保存</button>
<a href="/" style="display:block;text-align:center;margin-top:14px;padding:12px;background:#fff;color:#333;border:1px solid #ccc;border-radius:8px;font-size:15px;text-decoration:none;">← 返回故事机</a>
<div class="msg" id="msg"></div>
<script>
const $=s=>document.getElementById(s);
const q=s=>$(s).value.trim();
const getBody=()=>JSON.stringify({secret_id:q('sid'),secret_key:q('skey'),sdk_app_id:q('appid'),
  tts_region:q('tr')||'ap-guangzhou',clone_region:q('cr')||'ap-guangzhou',clone_domain:q('cd')||'trtc.tencentcloudapi.com',
  hunyuan_key:q('hy')});
const set=(c,t)=>{const m=$('msg');m.className='msg '+c;m.textContent=t;};
const go=async(btn,url,onOk)=>{
  try{
    btn.disabled=true;btn.dataset.old=btn.textContent;btn.textContent='⏳ 请稍候';
    set('warn','正在请求 localhost:8000，请确保本机代理已启动……');
    const ctrl=new AbortController();const tid=setTimeout(()=>ctrl.abort(),45000);
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:getBody(),signal:ctrl.signal});
    clearTimeout(tid);
    if(!r.ok){set('err','❌ 服务器返回 '+r.status+' '+r.statusText);return;}
    const j=await r.json();
    if(j.ok){set('ok',onOk);}
    else{set('err','❌ '+j.error+'\\n\\n排查：1) SecretId 是否以 AKID 开头；2) SecretKey 是否复制完整；3) 密钥是否已被删除/禁用；4) 账号是否已完成实名认证。');}
  }catch(e){
    const msg=e.name==='AbortError'?'请求超时（45秒）。若本机代理已运行，则是 Mac 到腾讯云的网络/代理受阻，可尝试换手机热点。':'请求失败：'+e.message;
    set('err','❌ '+msg+'\\n请确认：1) 已双击「启动腾讯云代理.command」；2) 浏览器地址是 http://localhost:8000/setup；3) 没有广告/隐私插件拦截 localhost。');
    console.error(e);
  }finally{btn.disabled=false;if(btn.dataset.old)btn.textContent=btn.dataset.old;}
};
$('test').onclick=()=>go($('test'),'/api/tcloud/test','✅ 密钥有效，可以保存并使用。');
$('save').onclick=()=>go($('save'),'/api/saveconfig','✅ 已保存。回到故事机网页 http://localhost:8000，切换到「腾讯云模式」即可使用。');
// 页面加载时自动检测本机代理服务是否在线
(async()=>{
  const svc=$('svc');
  try{
    const ctrl=new AbortController();const tid=setTimeout(()=>ctrl.abort(),5000);
    const r=await fetch('/api/tcloud/status',{signal:ctrl.signal});
    clearTimeout(tid);
    const j=await r.json();
    svc.className='msg ok';
    svc.textContent='✅ 本机代理服务在线'+(j.has_key?'，已配置腾讯云密钥':'，尚未配置密钥（请填写下方并测试）');
  }catch(e){
    svc.className='msg err';
    svc.textContent='❌ 连不上本机代理服务（localhost:8000）！请双击「启动腾讯云代理.command」，等待窗口显示"运行中"后再刷新本页。';
  }
})();
console.log('setup page loaded, buttons bound');
</script></body></html>"""


# ---------------- 配置加载 ----------------
def load_config():
    cfg = {
        "secret_id": os.environ.get("TENCENT_SECRET_ID", ""),
        "secret_key": os.environ.get("TENCENT_SECRET_KEY", ""),
        "sdk_app_id": os.environ.get("TRTC_SDK_APP_ID", ""),
        "tts_region": os.environ.get("TENCENT_TTS_REGION", "ap-guangzhou"),
        "clone_region": os.environ.get("TENCENT_CLONE_REGION", "ap-guangzhou"),
        "clone_domain": os.environ.get("TENCENT_CLONE_DOMAIN", "trtc.tencentcloudapi.com"),
        "hunyuan_key": os.environ.get("HUNYUAN_API_KEY", ""),
    }
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                j = json.load(f)
            for k in ("secret_id", "secret_key", "sdk_app_id", "tts_region",
                      "clone_region", "clone_domain", "hunyuan_key"):
                if j.get(k):
                    cfg[k] = j[k]
        except Exception:
            pass
    return cfg


CONFIG = load_config()


# ---------------- TC3-HMAC-SHA256 签名 ----------------
def sign_tc3(secret_id, secret_key, service, host, action, version, region, payload_bytes):
    algorithm = "TC3-HMAC-SHA256"
    timestamp = int(time.time())
    date = datetime.datetime.fromtimestamp(timestamp, datetime.timezone.utc).strftime("%Y-%m-%d")

    content_type = "application/json; charset=utf-8"
    canonical_headers = (
        "content-type:%s\nhost:%s\nx-tc-action:%s\nx-tc-timestamp:%s\n"
        % (content_type, host, action.lower(), timestamp)
    )
    signed_headers = "content-type;host;x-tc-action;x-tc-timestamp"
    hashed_payload = hashlib.sha256(payload_bytes).hexdigest()
    canonical_request = "\n".join(
        ["POST", "/", "", canonical_headers, signed_headers, hashed_payload]
    )

    credential_scope = "%s/%s/tc3_request" % (date, service)
    hashed_cr = hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
    string_to_sign = "\n".join([algorithm, str(timestamp), credential_scope, hashed_cr])

    def hmac_sha256(key, msg):
        return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

    secret_date = hmac_sha256(("TC3" + secret_key).encode("utf-8"), date)
    secret_service = hmac_sha256(secret_date, service)
    secret_signing = hmac_sha256(secret_service, "tc3_request")
    signature = hmac.new(secret_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    authorization = (
        "%s Credential=%s/%s, SignedHeaders=%s, Signature=%s"
        % (algorithm, secret_id, credential_scope, signed_headers, signature)
    )

    return {
        "Authorization": authorization,
        "Content-Type": content_type,
        "Host": host,
        "X-TC-Action": action,
        "X-TC-Timestamp": str(timestamp),
        "X-TC-Version": version,
        "X-TC-Region": region,
    }


def call_tencent(service, host, action, version, region, params, secret_id=None, secret_key=None, timeout=60):
    payload = json.dumps(params).encode("utf-8")
    sid = (secret_id or CONFIG.get("secret_id", "")).strip()
    skey = (secret_key or CONFIG.get("secret_key", "")).strip()
    if not sid or not skey:
        return {"Response": {"Error": {"Code": "MissingKey", "Message": "未配置 SecretId/SecretKey"}}}
    headers = sign_tc3(sid, skey, service, host, action, version, region, payload)
    req = urllib.request.Request(
        "https://%s/" % host, data=payload, headers=headers, method="POST"
    )
    try:
        with _TENCENT_OPENER.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", "ignore")
        try:
            return json.loads(err_body)
        except Exception:
            return {"Response": {"Error": {"Code": "HTTP%d" % e.code, "Message": err_body[:500]}}}
    except Exception as e:
        return {"Response": {"Error": {"Code": "NetworkError", "Message": str(e)[:300]}}}


# ---------------- 混元大模型（对话大脑） ----------------
# 宝宝向系统提示：温柔、简单、像爸妈一样的语气
BABY_SYSTEM_PROMPT = (
    "你是「爸妈故事机」里陪伴 2-4 岁宝宝的智能伙伴，用温柔、耐心、像爸爸妈妈一样的语气交流。\n"
    "规则：\n"
    "1) 用非常简单、具体、生动的中文，句子要短。\n"
    "2) 多用拟声词、比喻和儿歌式的节奏，让宝宝觉得好玩。\n"
    "3) 回答「为什么」类问题时，用宝宝能懂的方式解释，不堆术语。\n"
    "4) 可以即兴编短故事、念童谣、猜谜语、玩简单的想象游戏。\n"
    "5) 每次回答控制在 3-5 句，避免太长，保持宝宝的注意力。\n"
    "6) 语气温暖、鼓励、充满爱；适当用「宝贝」「小乖」等昵称。\n"
    "7) 如果用户提到宝宝的名字，自然地用名字称呼。\n"
    "8) 直接给口语化的回复，不要输出任何 Markdown、列表符号或格式化标记。"
)


def call_hunyuan(messages, model=None):
    """调用混元大模型（OpenAI 兼容接口），返回 {"reply": ...} 或 {"error": ...}。
    默认使用 TokenHub 国内端点 + hy3 模型；可通过配置文件覆盖 base_url / model。"""
    key = (CONFIG.get("hunyuan_key") or "").strip()
    if not key:
        return {"error": "未配置混元 API Key（请在 /setup 填写，或设置环境变量 HUNYUAN_API_KEY）"}
    # TokenHub 已逐步承接腾讯混元大模型服务；legacy api.hunyuan.cloud.tencent.com 不再识别 TokenHub key
    url = (CONFIG.get("hunyuan_base_url") or "").strip() or "https://tokenhub.tencentmaas.com/v1/chat/completions"
    if not model:
        model = (CONFIG.get("hunyuan_model") or "").strip() or "hy3"
    payload = json.dumps({
        "model": model,
        "messages": messages,
    }).encode("utf-8")
    headers = {
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
    }
    req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    try:
        with _TENCENT_OPENER.open(req, timeout=60) as resp:
            j = json.loads(resp.read().decode("utf-8"))
        content = j.get("choices", [{}])[0].get("message", {}).get("content", "")
        if not content:
            err = j.get("error") or j
            return {"error": "混元未返回内容：" + str(err)[:300]}
        return {"reply": content}
    except urllib.error.HTTPError as e:
        return {"error": "混元 HTTP %d: %s" % (e.code, e.read().decode("utf-8", "ignore")[:300])}
    except Exception as e:
        return {"error": str(e)[:300]}


# ---------------- 业务接口 ----------------
def tts(req):
    text = (req.get("text") or "").strip()
    if not text:
        return {"error": "text 为空"}
    # 情感参数（仅系统音色 TextToVoice 支持；克隆音色 TRTC TextToSpeech 暂不支持）
    emotion = (req.get("emotion") or "").strip()
    emotion_intensity = req.get("emotion_intensity") or 100
    try:
        emotion_intensity = int(emotion_intensity)
    except Exception:
        emotion_intensity = 100
    if emotion_intensity < 50 or emotion_intensity > 200:
        emotion_intensity = 100
    voice_type = req.get("voice_type", 1002)
    # 系统音色是 int（如 1002）；克隆音色是 TRTC VoiceClone 返回的字符串 VoiceId
    is_clone = False
    try:
        voice_type_int = int(voice_type)
    except Exception:
        voice_type_int = None
        is_clone = True

    if is_clone:
        # —— 克隆音色：必须走 TRTC TextToSpeech（与 VoiceClone 同一产品族）——
        # 不能走 tts.tencentcloudapi.com 的 TextToVoice+FastVoiceType，
        # 因为 FastVoiceType 只认「一句话版声音复刻」格式（WCHN-xxx），
        # 而 VoiceClone 返回的 VoiceId 是 TRTC 全局音色，只能用 TRTC TextToSpeech 合成。
        # 注意：TRTC TextToSpeech 不支持 SessionId 与 EmotionCategory 参数，
        # 传入会报 UnknownParameter。故克隆音色统一不带这两个字段（情感由前端对系统音色生效）。
        if len(text) > 255:
            return {"error": "克隆音色单段文本超过 255 字符，请分段调用"}
        sdk_app_id = CONFIG.get("sdk_app_id")
        if not sdk_app_id:
            return {"error": "未配置 TRTC SdkAppId（请到 /setup 填写），克隆音色无法合成"}
        try:
            sdk_app_id = int(sdk_app_id)
        except Exception:
            return {"error": "SdkAppId 格式不正确（应为整数）"}
        params = {
            "Text": text,
            "Voice": {"VoiceId": str(voice_type)},
            "SdkAppId": sdk_app_id,
            "Model": "flow_01_turbo",
            "Language": "zh",
            # TRTC TextToSpeech 默认返回 PCM 裸音频，浏览器无法直接播放；
            # 必须显式指定输出 MP3，前端 <audio> 才能正常解码播放。
            "AudioFormat": {"Format": "mp3", "SampleRate": 24000, "Bitrate": 128},
        }
        resp = call_tencent("trtc", CONFIG["clone_domain"], "TextToSpeech", "2019-07-22",
                            CONFIG["clone_region"], params)
        r = resp.get("Response", {})
        if r.get("Error"):
            err_code = r["Error"].get("Code", "")
            err_msg = r["Error"].get("Message", "")
            hint = ""
            if "region" in (err_code + err_msg).lower():
                hint = "（提示：若报地域不支持，请到 /setup 把「克隆地域」改为 ap-singapore，重新克隆后再试）"
            return {"error": "%s: %s%s" % (err_code, err_msg, hint)}
        audio = r.get("Audio")
        if not audio:
            return {"error": "腾讯云 TTS 未返回音频（克隆音色）"}
        return {"audio": audio, "voice_id": str(voice_type), "request_id": r.get("RequestId")}

    # —— 系统音色：走 tts.tencentcloudapi.com 的 TextToVoice ——
    if len(text) > 600:
        return {"error": "系统音色单段文本超过 600 字，请分段调用"}
    try:
        speed = float(req.get("speed", 0) or 0)
    except Exception:
        speed = 0
    params = {
        "Text": text,
        "SessionId": uuid.uuid4().hex,
        "Speed": speed,
        "Volume": 0,
        "ModelType": 1,
        "PrimaryLanguage": 1,
        "SampleRate": 16000,
        "Codec": "mp3",
        "VoiceType": voice_type_int,
    }
    # 系统音色 TextToVoice 支持情感（仅对多情感音色生效）；克隆音色 TRTC 不支持，故仅此处加
    if emotion:
        params["EmotionCategory"] = emotion
        params["EmotionIntensity"] = emotion_intensity
    resp = call_tencent("tts", "tts.tencentcloudapi.com", "TextToVoice", "2019-08-23",
                        CONFIG["tts_region"], params)
    r = resp.get("Response", {})
    if r.get("Error"):
        return {"error": "%s: %s" % (r["Error"].get("Code"), r["Error"].get("Message"))}
    return {"audio": r.get("Audio"), "session_id": r.get("SessionId"), "request_id": r.get("RequestId")}


def clone(req):
    name = "".join(c for c in (req.get("name") or "voice") if c.isalnum() or c == "_")[:36]
    audio_b64 = req.get("audio_b64") or ""
    text = req.get("text") or "这是我的声音复刻测试，宝贝晚安。"
    if not audio_b64:
        return {"error": "audio_b64 为空"}
    sdk_app_id = CONFIG.get("sdk_app_id")
    if not sdk_app_id:
        return {"error": "未配置 TRTC SdkAppId（请在 /setup 填写）"}
    try:
        sdk_app_id = int(sdk_app_id)
    except Exception:
        pass
    params = {
        "SdkAppId": sdk_app_id,
        "VoiceName": name or "voice",
        "PromptAudio": audio_b64,
        "PromptText": text,
        "Model": req.get("model", "flow_01_turbo"),
    }
    # 克隆上传的音频 base64 可能几 MB，公司代理网络较慢，给 180 秒超时
    resp = call_tencent("trtc", CONFIG["clone_domain"], "VoiceClone", "2019-07-22",
                        CONFIG["clone_region"], params, timeout=180)
    r = resp.get("Response", {})
    if r.get("Error"):
        return {"error": "%s: %s" % (r["Error"].get("Code"), r["Error"].get("Message"))}
    return {"voice_id": r.get("VoiceId"), "request_id": r.get("RequestId")}


# ---------------- HTTP 处理 ----------------
class Handler(SimpleHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def _json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/setup":
            html = SETUP_HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
            self.end_headers()
            self.wfile.write(html)
            return
        if p == "/api/tcloud/status":
            self._json({
                "has_key": bool(CONFIG.get("secret_id") and CONFIG.get("secret_key")),
                "has_sdk_app_id": bool(CONFIG.get("sdk_app_id")),
                "has_hunyuan": bool(CONFIG.get("hunyuan_key")),
                "tts_region": CONFIG.get("tts_region"),
                "clone_region": CONFIG.get("clone_region"),
            })
            return
        super().do_GET()

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            body = {}

        p = self.path.split("?")[0]
        if p == "/api/saveconfig":
            try:
                sid = body.get("secret_id", "").strip()
                skey = body.get("secret_key", "").strip()
                region = body.get("tts_region", "ap-guangzhou").strip() or "ap-guangzhou"
                if not sid or not skey:
                    self._json({"ok": False, "error": "SecretId 和 SecretKey 不能为空"}, 400)
                    return
                # 保存前先用真实密钥调一次 TTS，验证有效性
                test_params = {
                    "Text": "测试成功。",
                    "SessionId": uuid.uuid4().hex,
                    "VoiceType": 1002,
                    "Speed": 0,
                    "Volume": 5,
                    "ModelType": 1,
                }
                test_resp = call_tencent("tts", "tts.tencentcloudapi.com", "TextToVoice", "2019-08-23",
                                         region, test_params, sid, skey)
                tr = test_resp.get("Response", {})
                if tr.get("Error"):
                    code = tr["Error"].get("Code", "Unknown")
                    msg = tr["Error"].get("Message", "")
                    self._json({"ok": False, "error": "密钥验证失败：%s: %s\n请检查 SecretId/SecretKey 是否复制正确，或到腾讯云控制台重新生成。" % (code, msg)}, 400)
                    return
                with open(CONFIG_PATH, "w", encoding="utf-8") as f:
                    json.dump({
                        "secret_id": sid,
                        "secret_key": skey,
                        "sdk_app_id": body.get("sdk_app_id", ""),
                        "tts_region": region,
                        "clone_region": body.get("clone_region", "ap-guangzhou").strip() or "ap-guangzhou",
                        "clone_domain": body.get("clone_domain", "trtc.tencentcloudapi.com").strip() or "trtc.tencentcloudapi.com",
                        "hunyuan_key": body.get("hunyuan_key", "").strip(),
                    }, f, ensure_ascii=False, indent=2)
                # 重新加载到内存
                CONFIG.update(load_config())
                self._json({"ok": True})
            except Exception as e:
                self._json({"ok": False, "error": str(e)}, 500)
            return

        if p == "/api/tcloud/status":
            self._json({
                "has_key": bool(CONFIG.get("secret_id") and CONFIG.get("secret_key")),
                "has_sdk_app_id": bool(CONFIG.get("sdk_app_id")),
                "has_hunyuan": bool(CONFIG.get("hunyuan_key")),
                "tts_region": CONFIG.get("tts_region"),
                "clone_region": CONFIG.get("clone_region"),
            })
            return

        if p == "/api/tcloud/test":
            # 用用户提交的临时配置测试一次 TTS，不保存
            try:
                sid = body.get("secret_id", "").strip()
                skey = body.get("secret_key", "").strip()
                region = body.get("tts_region", "ap-guangzhou").strip() or "ap-guangzhou"
                if not sid or not skey:
                    self._json({"ok": False, "error": "SecretId 和 SecretKey 不能为空"}, 400)
                    return
                params = {
                    "Text": "测试成功，密钥可以正常使用。",
                    "SessionId": uuid.uuid4().hex,
                    "VoiceType": 1002,
                    "Speed": 0,
                    "Volume": 5,
                    "ModelType": 1,
                }
                resp = call_tencent("tts", "tts.tencentcloudapi.com", "TextToVoice", "2019-08-23",
                                    region, params, sid, skey)
                if "Audio" in resp.get("Response", {}):
                    self._json({"ok": True})
                else:
                    err = resp.get("Response", {}).get("Error", {})
                    self._json({"ok": False, "error": err.get("Code", "Unknown") + ": " + err.get("Message", "腾讯云未返回音频")})
            except Exception as e:
                self._json({"ok": False, "error": str(e)}, 500)
            return

        if p == "/api/tcloud/tts":
            self._json(tts(body))
            return

        if p == "/api/tcloud/clone":
            self._json(clone(body))
            return

        if p == "/api/hunyuan/chat":
            messages = body.get("messages") or []
            if not messages:
                self._json({"error": "messages 为空"}, 400)
                return
            # 注入宝宝向系统提示（除非客户端自带 system）
            has_sys = any(m.get("role") == "system" for m in messages)
            if not has_sys:
                messages = [{"role": "system", "content": BABY_SYSTEM_PROMPT}] + messages
            model = body.get("model") or (CONFIG.get("hunyuan_model") or "").strip() or "hy3"
            self._json(call_hunyuan(messages, model))
            return

        self._json({"error": "unknown endpoint"}, 404)


def main():
    port = int(os.environ.get("PORT", "8000"))
    os.chdir(ROOT)
    httpd = HTTPServer(("0.0.0.0", port), Handler)
    print("爸妈故事机代理已启动： http://localhost:%d" % port)
    print("首次配置密钥：            http://localhost:%d/setup" % port)
    if not (CONFIG.get("secret_id") and CONFIG.get("secret_key")):
        print("⚠️  尚未配置腾讯云密钥，腾讯云模式暂不可用。请先访问 /setup。")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
