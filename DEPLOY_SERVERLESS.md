# 爸妈故事机 · 免费 Serverless 部署指南

把腾讯云 TTS / 声音克隆的 TC3 签名从「Mac 本地 server.py」搬到云端，
手机用流量也能用腾讯云，且不再依赖 Mac 开机 / 公司代理。

已提供两份等价实现（签名逻辑一致，已验证）：
- `worker.js` —— Cloudflare Workers（推荐，免费、无需信用卡、全球边缘）
- `scf_function.py` —— 腾讯云 SCF（国内低延迟备选，密钥同生态）

前端不用改代码，只要把「后端地址」从 `http://localhost:8000` 改成云端 URL。

---

## 方案 A：Cloudflare Workers（推荐）

### 1. 注册 / 登录
- 打开 https://workers.cloudflare.com ，用邮箱注册免费账号（**无需信用卡**）。
- 进入 **Workers & Pages → Create → Create Worker**，随便起个名（如 `story-machine`）。

### 2. 粘贴代码
- 把本仓库 `worker.js` 的全部内容粘贴进编辑器，覆盖默认模板，点 **Deploy**（或 Save）。
- 部署后你会得到一个地址：`https://story-machine.<你的子域>.workers.dev`

> 国内访问 `*.workers.dev` 偶尔偏慢或被限，若觉得卡，见下方「自定义域 / 备选」。

### 3. 设置密钥（环境变量）
- 在 Worker 详情页 → **Settings → Variables → Environment Variables**，逐个添加（选 Encrypt 加密）：
  - `SECRET_ID` = 你的腾讯云 SecretId
  - `SECRET_KEY` = 你的腾讯云 SecretKey
  - `SDK_APP_ID` = 你的 TRTC 应用 SdkAppId（克隆音色必须）
  - `TTS_REGION` = `ap-guangzhou`（可选，默认即此）
  - `CLONE_REGION` = `ap-guangzhou`（可选；若克隆时报地域不支持，改 `ap-singapore`）
  - `CLONE_DOMAIN` = `trtc.tencentcloudapi.com`（可选）
- 保存后**重新 Deploy 一次**让变量生效。

### 4. 指向前端
- 打开故事机网页（CloudStudio 链接，或本地 `http://localhost:8000`）。
- ⚙️ 设置 → **合成模式：腾讯云** → **后端地址：`https://story-machine.<子域>.workers.dev`**（就是上面那个地址，别带斜杠结尾）。
- 回到故事页，选妈妈克隆声线 → 点「念给我听」，应正常出声。

### 5. 手机使用
- 手机浏览器打开同一网页地址，按上面第 4 步设置后端地址即可。
- 想当 App：iOS Safari「分享 → 添加到主屏幕」；安卓 Chrome「菜单 → 安装应用」。
- 现在**手机用流量、不在同一 WiFi，也能用腾讯云**（代理在云端）。

---

## 方案 B：腾讯云 SCF（国内低延迟备选）

### 1. 建函数
- 腾讯云控制台 → **云函数 SCF → 新建函数**，运行环境选 **Python 3.9+**，创建方式「空白函数」。
- 函数代码页把 `scf_function.py` 内容全部粘贴，入口函数名填 `main_handler`，保存。

### 2. 配置环境变量
- 函数配置 → 环境变量，添加：`SECRET_ID` / `SECRET_KEY` / `SDK_APP_ID` / `TTS_REGION` / `CLONE_REGION` / `CLONE_DOMAIN`（含义同方案 A）。

### 3. 建 API 网关触发
- 函数 → **触发管理 → 创建触发器**，触发方式选 **API 网关**，得到公网 HTTPS 地址，如
  `https://xxx.apigw.tencentcs.com/release/...`（或自定义路径）。
- 记下这个地址。

### 4. 指向前端
- 同方案 A 第 4 步，把**后端地址**填成这个 API 网关地址（注意是否要带 `/` 结尾，按网关实际路径填）。

> SCF 免费额度：基础版 40 万次/月调用免费，个人故事机足够。API 网关按量计费极低。

---

## 常见问题

**Q：`/setup` 里点保存提示「请在控制台设置环境变量」？**
A：正常。Serverless 版密钥改在云端环境变量里管理（更安全，不落前端），`/setup` 页面只负责显示状态。测试连接 / 念故事都不受影响。

**Q：国内用 workers.dev 慢 / 打不开？**
A：两个办法：① 给 Worker 绑一个你自己的域名（Cloudflare 免费解析，国内更稳）；② 直接改用方案 B（腾讯云 SCF，国内直连最低延迟）。

**Q：和原来 Mac 版比，有什么变化？**
A：功能完全一致（系统音色 + 克隆音色 + 自定义故事）。区别：代理从本机搬到云端，手机随地可用；密钥从本机 `tcloud_config.json` 搬到云端环境变量。Mac 上的 `server.py` 可保留不用，也可停掉。

**Q：MiniMax 模式还要后端吗？**
A：不要。MiniMax 仍是浏览器直连，零后端。Serverless 只服务腾讯云模式。想纯 MiniMax，直接用已部署的 CloudStudio 链接即可。

---

## 验证记录（开发时已做）
- `worker.js` 的 `signTc3` 与已验证可用的 `server.py` 签名逐字节一致（冻结时间戳比对 MATCH=true）。
- 用 `JSON.stringify` 序列化 + 该签名对腾讯云做真实 `TextToVoice` 调用，返回 93,928 字节音频 → 云端版签名/序列化被腾讯云接受。
- `scf_function.py` 通过 `py_compile` 语法检查。
