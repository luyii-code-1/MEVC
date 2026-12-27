# MEVC (Multi-Email Verification Code)

跨平台邮箱验证码聚合浏览器插件（Chrome / Edge Manifest V3），采用 **Ant Design 5 极客蓝（Geek Blue）** 设计规范，支持 **跟随系统 / 浅色 / 深色** 主题切换、网页智能定向单邮箱检测、三层自动缓存与一键复制。

后端共享同一套纯跨运行时核心（`backends/core/`），原生支持三种部署方式：

- **腾讯云云函数（SCF）**：Web 函数 & 事件函数（推荐国内用户，海外地域可直连 Gmail）
- **Cloudflare Workers**：基于 `cloudflare:sockets` + `ImapFlow v2.15+` 直连 IMAP，全球边缘免服务器
- **通用 Node.js / Docker**：一行 `npm start` 或 `docker compose up -d` 部署到任意 VPS / NAS / 本机

---

## 核心特性

- **多平台邮箱聚合**：内置 **Gmail、QQ 邮箱、网易 163 / 126 / yeah.net、网易灵犀 / 企业邮箱、Outlook / Hotmail、iCloud、阿里邮箱及自定义 IMAP** 预设；网易系自动发送 RFC 2971 `IMAP ID`，避免 `Unsafe Login`。
- **Ant Design 5 视觉规范**：基于 Geek Blue (`#2F54EB`) 与 Deep Slate 中性色构建完整 Design Token，零构建步骤，弹出即开。
- **网页智能定向检测（极省额度）**：
  - 仅在网页出现验证码输入框、聚焦输入框或点击「发送验证码」时触发按需轮询。
  - 自动识别页面输入的邮箱、多步登录记住的邮箱以及**打码邮箱**（如 `abc***@gmail.com`、`123****89@qq.com`），只查询匹配的单个邮箱。
  - 收到新验证码立即停止轮询，并在当前页面右下角弹出 **Shadow DOM 隔离浮窗**，点击直接复制。
- **三层自动缓存 + 增量拉取**：
  1. 插件本地缓存（`chrome.storage.local`，打开弹窗 12 秒内复用）
  2. 后端实例短期热缓存（默认 `HOT_CACHE_TTL_MS=8000`）
  3. IMAP `lastUid` 增量拉取（无新邮件时 0 封下载、0 封 MIME 解析）
- **高精度中英文提取**：支持纯数字、连字符分隔（`719-304`）、字母数字混合码及有效期自动识别，内置订单号/热线/日期等干扰过滤。
- **安全设计**：邮箱授权码仅保存在浏览器本地 `chrome.storage.local`（或由你主动配置在服务端环境变量 `MAIL_ACCOUNTS_JSON`），所有受保护接口通过 `API_SECRET`（`X-API-Token` / Bearer）鉴权。

---

## 目录结构

```text
MEVC/
├── LICENSE                         # MITNC-1.0 (MIT + NO CLAUDE)
├── README.md
├── extension/                      # Chrome / Edge MV3 浏览器插件（直接加载此目录）
│   ├── manifest.json
│   ├── background.js               # 智能等码调度、定向匹配、UID 增量缓存、角标管理
│   ├── content.js                  # 页面验证码/邮箱检测 + AntD 风格 Shadow DOM 浮窗
│   ├── popup.html / css / js       # 弹窗：验证码卡片列表、筛选、搜索、主题切换、一键复制
│   ├── options.html / css / js     # 设置页：后端切换、邮箱管理、智能检测与缓存偏好
│   ├── shared/
│   │   ├── antd-tokens.css         # Ant Design 5 Geek Blue 亮/暗 Design Token
│   │   ├── theme-boot.js           # 首帧同步主题脚本
│   │   └── providers.js            # 邮箱与后端预设
│   └── icons/                      # 插件图标 (16 / 48 / 128)
└── backends/                       # 跨运行时统一后端
    ├── package.json
    ├── core/                       # 纯 ESM 共享核心（零 Node 专有内置依赖）
    │   ├── providers.js            # IMAP 预设与域名推断
    │   ├── otpExtractor.js         # 中英文 OTP 提取与有效期解析
    │   ├── mimeParser.js           # 基于 postal-mime 的跨运行时 MIME 解析
    │   ├── imapService.js          # 并发拉取、lastUid 增量、短期热缓存与错误诊断
    │   └── router.js               # 统一 HTTP 路由、CORS 与 API_SECRET 鉴权
    ├── tencent-scf/                # 腾讯云 SCF 适配器（Web 函数 + 事件函数 + 打包脚本）
    ├── cloudflare-worker/          # Cloudflare Workers 适配器（cloudflare:sockets）
    ├── node/                       # 通用 Node.js 服务 + Dockerfile + docker-compose.yml
    └── test/
        └── core.test.js            # 共享核心单元测试
```

---

## 第一步：选择并部署任意一种后端

三端后端暴露完全一致的 HTTP 接口：

- `GET /health`：健康检查与鉴权状态验证
- `GET /api/providers`：内置邮箱预设列表
- `POST /api/test`：测试单个邮箱 IMAP 登录（需 `X-API-Token`）
- `POST /api/fetch-codes`：并发 / 增量拉取验证码（需 `X-API-Token`）

### 方案 A：腾讯云云函数 (SCF)

1. 生成上传包（纯 JS，无需原生编译）：
   ```bash
   cd backends
   npm install
   npm run package:scf
   # 生成 backends/tencent-scf/dist/mevc-tencent-scf.zip
   ```
2. 登录腾讯云 SCF 控制台：
   - 如需收取 **Gmail**，请将地域切换为 **中国香港 / 新加坡 / 东京** 等海外地域（同一海外函数可同时直连 Gmail、QQ 与网易系邮箱）。
   - 新建 **Web 函数**，运行环境选择 **`Nodejs 20.19` 或以上**，本地上传 `mevc-tencent-scf.zip`。
   - 启动命令选择自定义模板：`bash /var/user/scf_bootstrap`，监听端口 `9000`。
   - 内存建议 `256 MB`，执行超时时间建议 `30 秒`。
   - 添加环境变量：`API_SECRET=<你的强随机令牌>`。
   - 开启 **函数 URL 公网访问**（授权类型选「开放」，鉴权由代码校验 `API_SECRET`）。
   - （也支持部署为事件函数，入口方法为 `index.main_handler`。）

### 方案 B：Cloudflare Workers

> 使用 `ImapFlow v2.15+` 的 `createSocketsTransport(connect)` 通过 `cloudflare:sockets` 原生直连 IMAP，无需中转服务器。部分国内邮箱对 Cloudflare 出口 IP 可能触发风控，建议实测确认。

```bash
cd backends/cloudflare-worker
npm install
npx wrangler login
npx wrangler secret put API_SECRET
# 可选：若想在云端托管邮箱账号
# npx wrangler secret put MAIL_ACCOUNTS_JSON
npx wrangler deploy
```

部署完成后复制生成的 `https://mevc-backend.<subdomain>.workers.dev`。

### 方案 C：通用 Node.js / Docker

**直接运行（Node.js 20+）：**

```bash
cd backends
npm install --omit=dev
API_SECRET=replace-with-strong-secret PORT=9000 npm start
```

**Docker Compose：**

```bash
cd backends/node
cp .env.example .env
# 编辑 .env，填入强随机 API_SECRET
docker compose up -d
```

---

## 第二步：加载浏览器插件

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
2. 开启 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择仓库内的 `extension/` 目录。
4. 将 **MEVC** 固定到浏览器工具栏。

---

## 第三步：配置连接与邮箱授权码

点击插件右上角齿轮图标进入 **MEVC 设置**：

1. 选择对应的后端类型标签（腾讯云 SCF / Cloudflare Worker / 通用 Node.js），填入后端 URL 和 `API_SECRET`，点击 **测试连接** 确认鉴权通过后保存。
2. 点击快速添加按钮录入你的邮箱账号并点击 **测试 IMAP 登录**：

| 邮箱平台 | IMAP 服务器 | 端口 / SSL | 密码填写说明 |
| :--- | :--- | :--- | :--- |
| **Gmail** | `imap.gmail.com` | 993 / SSL | 开启两步验证后生成的 16 位「应用专用密码」 |
| **QQ 邮箱** | `imap.qq.com` | 993 / SSL | 设置 → 账号与安全 → 开启 IMAP 获取 16 位授权码 |
| **网易 163** | `imap.163.com` | 993 / SSL | 设置 → POP3/SMTP/IMAP → 生成客户端授权密码 |
| **网易 126** | `imap.126.com` | 993 / SSL | 设置 → POP3/SMTP/IMAP → 生成客户端授权密码 |
| **网易灵犀 / 企业邮** | `imaphz.qiye.163.com` | 993 / SSL | 设置 → 客户端设置 → 生成专属客户端授权密码 |
| **Outlook / Hotmail** | `outlook.office365.com` | 993 / SSL | 使用应用密码或支持 IMAP 的账号凭证 |
| **iCloud** | `imap.mail.me.com` | 993 / SSL | 在 `appleid.apple.com` 生成 App 专用密码 |

---

## 本地测试

```bash
cd backends
npm test
```

---

## License

本项目采用 **MITNC-1.0（MIT + NO CLAUDE License）**，完整协议见 [LICENSE](./LICENSE)。
> Note: MITNC-1.0 is a source-available license that permits broad use, modification, and commercial distribution while excluding Anthropic, PBC and Claude systems.
