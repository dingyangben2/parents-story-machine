# -*- coding: utf-8 -*-
"""
爸妈故事机 —— 腾讯云 TC3 签名代理（腾讯云 SCF 版，国内低延迟备选）

与 worker.js 是同一套签名逻辑，只是运行在腾讯云函数 SCF + API 网关，
所有请求都在腾讯云内网完成，国内手机访问延迟最低、且天然不会被墙。

部署：
  1. 腾讯云控制台 → 云函数 SCF → 新建函数（Python 3.9+，空白模板）
  2. 把本文件内容粘贴为函数代码，入口函数名填 main_handler
  3. 函数配置 → 环境变量 设置：
       SECRET_ID / SECRET_KEY / SDK_APP_ID / TTS_REGION / CLONE_REGION / CLONE_DOMAIN
  4. 创建「API 网关触发」→ 得到公网 HTTPS 地址（如 https://xxx.apigw.tencentcs.com）
  5. 前端「后端地址」填这个地址即可
免费额度：SCF 基础版 40 万次/月免费，个人故事机绰绰有余。
"""

import json
import time
import hashlib
import hmac as hmac_lib
import os


def sign_tc3(secret_id, secret_key, service, host, action, version, region, payload_bytes):
    algorithm = "TC3-HMAC-SHA256"
    timestamp = int(time.time())
    date = time.strftime("%Y-%m-%d", time.gmtime(timestamp))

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
        return hmac_lib.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

    secret_date = hmac_sha256(("TC3" + secret_key).encode("utf-8"), date)
    secret_service = hmac_sha256(secret_date, service)
    secret_signing = hmac_sha256(secret_service, "tc3_request")
    signature = hmac_lib.new(secret_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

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


def _cfg(key, default=""):
    return os.environ.get(key, default)


def call_tencent(service, host, action, version, region, params):
    import urllib.request
    payload = json.dumps(params, separators=(",", ":")).encode("utf-8")
    sid, skey = _cfg("SECRET_ID"), _cfg("SECRET_KEY")
    if not sid or not skey:
        return {"Response": {"Error": {"Code": "MissingKey", "Message": "未配置 SECRET_ID/SECRET_KEY"}}}
    headers = sign_tc3(sid, skey, service, host, action, version, region, payload)
    req = urllib.request.Request("https://%s/" % host, data=payload, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "ignore"))
        except Exception:
            return {"Response": {"Error": {"Code": "HTTP%d" % e.code, "Message": e.read().decode("utf-8", "ignore")[:300]}}}
    except Exception as e:
        return {"Response": {"Error": {"Code": "NetworkError", "Message": str(e)[:300]}}}


def do_tts(body):
    text = (body.get("text") or "").strip()
    if not text:
        return {"error": "text 为空"}
    if len(text) > 150:
        return {"error": "单段文本超过 150 字，请分段调用"}
    voice_type = body.get("voice_type", 1002)
    try:
        voice_type_int = int(voice_type)
        is_clone = False
    except Exception:
        is_clone = True

    if is_clone:
        sdk = _cfg("SDK_APP_ID")
        if not sdk:
            return {"error": "未配置 SDK_APP_ID（SCF 环境变量）"}
        params = {
            "Text": text,
            "Voice": {"VoiceId": str(voice_type)},
            "SdkAppId": int(sdk),
            "Model": "flow_01_turbo",
            "Language": "zh",
            "AudioFormat": {"Format": "mp3", "SampleRate": 24000, "Bitrate": 128},
        }
        r = call_tencent("trtc", _cfg("CLONE_DOMAIN", "trtc.tencentcloudapi.com"),
                         "TextToSpeech", "2019-07-22", _cfg("CLONE_REGION", "ap-guangzhou"), params).get("Response", {})
        if r.get("Error"):
            return {"error": r["Error"]["Code"] + ": " + r["Error"]["Message"]}
        if not r.get("Audio"):
            return {"error": "腾讯云 TTS 未返回音频（克隆音色）"}
        return {"audio": r["Audio"], "voice_id": str(voice_type), "request_id": r.get("RequestId")}

    speed = float(body.get("speed", 0) or 0)
    params = {
        "Text": text,
        "SessionId": __import__("uuid").uuid4().hex,
        "Speed": speed, "Volume": 0, "ModelType": 1,
        "PrimaryLanguage": 1, "SampleRate": 16000, "Codec": "mp3",
        "VoiceType": voice_type_int,
    }
    r = call_tencent("tts", "tts.tencentcloudapi.com", "TextToVoice",
                     "2019-08-23", _cfg("TTS_REGION", "ap-guangzhou"), params).get("Response", {})
    if r.get("Error"):
        return {"error": r["Error"]["Code"] + ": " + r["Error"]["Message"]}
    return {"audio": r.get("Audio"), "session_id": r.get("SessionId"), "request_id": r.get("RequestId")}


def do_clone(body):
    audio_b64 = body.get("audio_b64") or ""
    if not audio_b64:
        return {"error": "audio_b64 为空"}
    sdk = _cfg("SDK_APP_ID")
    if not sdk:
        return {"error": "未配置 SDK_APP_ID（SCF 环境变量）"}
    name = "".join(c for c in (body.get("name") or "voice") if c.isalnum() or c == "_")[:36] or "voice"
    params = {
        "SdkAppId": int(sdk),
        "VoiceName": name,
        "PromptAudio": audio_b64,
        "PromptText": body.get("text") or "这是我的声音复刻测试，宝贝晚安。",
    }
    r = call_tencent("trtc", _cfg("CLONE_DOMAIN", "trtc.tencentcloudapi.com"),
                     "VoiceClone", "2019-07-22", _cfg("CLONE_REGION", "ap-guangzhou"), params).get("Response", {})
    if r.get("Error"):
        return {"error": r["Error"]["Code"] + ": " + r["Error"]["Message"]}
    vid = (r.get("VoiceId") or (r.get("Data") or {}).get("VoiceId") or "").__str__()
    if not vid:
        return {"error": "克隆成功但未返回 VoiceId"}
    return {"voice_id": vid, "request_id": r.get("RequestId")}


CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
}


def main_handler(event, context):
    method = (event.get("httpMethod") or event.get("requestContext", {}).get("httpMethod") or "GET").upper()
    path = event.get("path", "")
    if method == "OPTIONS":
        return {"statusCode": 204, "headers": CORS, "body": ""}

    if path.endswith("/api/tcloud/status"):
        return _resp(200, {
            "has_key": bool(_cfg("SECRET_ID") and _cfg("SECRET_KEY")),
            "has_sdk_app_id": bool(_cfg("SDK_APP_ID")),
            "tts_region": _cfg("TTS_REGION", "ap-guangzhou"),
            "clone_region": _cfg("CLONE_REGION", "ap-guangzhou"),
        })
    if path.endswith("/api/tcloud/test"):
        params = {"Text": "测试成功，密钥可以正常使用。", "SessionId": __import__("uuid").uuid4().hex,
                  "VoiceType": 1002, "Speed": 0, "Volume": 5, "ModelType": 1}
        r = call_tencent("tts", "tts.tencentcloudapi.com", "TextToVoice",
                         "2019-08-23", _cfg("TTS_REGION", "ap-guangzhou"), params).get("Response", {})
        if r.get("Audio"):
            return _resp(200, {"ok": True})
        err = r.get("Error", {})
        return _resp(500, {"ok": False, "error": (err.get("Code", "Unknown") + ": " + err.get("Message", "未返回音频"))})

    try:
        body = json.loads(event.get("body") or "{}")
    except Exception:
        body = {}

    if path.endswith("/api/tcloud/tts"):
        return _resp(200, do_tts(body))
    if path.endswith("/api/tcloud/clone"):
        return _resp(200, do_clone(body))
    if path.endswith("/api/tcloud/saveconfig"):
        return _resp(400, {"ok": False, "error": "SCF 版密钥请在函数环境变量中设置 SECRET_ID/SECRET_KEY/SDK_APP_ID。"})

    return _resp(404, {"error": "not found: " + path})


def _resp(status, data):
    return {"statusCode": status, "headers": {**CORS, "Content-Type": "application/json; charset=utf-8"},
            "body": json.dumps(data, ensure_ascii=False)}
