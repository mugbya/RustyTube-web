# RustyTube 下载页

RustyTube 的纯静态下载页。没有构建步骤，把目录原样上传到腾讯云 COS 即可使用。

- `index.html`：页面结构
- `assets/config.js`：下载源、版本号、更新日志等配置
- `assets/app.js`：从 COS 拉取安装包、分组、推荐与渲染
- `assets/styles.css`：样式
- `assets/icon.png`：应用图标 / favicon
- `releases.json`：可选的同源回退清单（CORS 未配置时使用）

取数方式与 `rtp-stream-analyzer` 的下载页一致：向 COS 桶发匿名列举请求
`GET /?max-keys=1000`，解析 XML 后自动得到安装包清单。区别是这里由浏览器直接请求，
所以需要给桶配置 CORS。

## 本地预览

```bash
cd RustyTube-web
python3 -m http.server 8080
# 打开 http://127.0.0.1:8080
```

未配置下载源时，页面会显示「尚未配置下载源」的开发提示，这是正常的。
配置之后重新刷新即可看到安装包列表。

## 配置

编辑 `assets/config.js`：

```js
window.RUSTYTUBE_CONFIG = {
  cosBase: "https://rustytube-1250000000.cos.ap-guangzhou.myqcloud.com",
  cosPrefix: "",          // 只列出某个目录时填 "releases/"
  manifestUrl: "",        // 可选，见下面「方式 B」
  githubRepo: "mugbya/RustyTube", // 可选，显示 GitHub Releases 备用入口
  version: "1.0.0",       // 无法从文件名解析版本号时的兜底
  releaseDate: "2026-12-11",
  fallbackFiles: [ /* file:// 预览或离线时的内置兜底清单 */ ],
  changelog: [ /* ... */ ]
};
```

页面会优先尝试 COS 实时列举；如果 CORS 未配置或列举失败，再回退到 `manifestUrl`。
只想使用清单模式时，把 `cosBase` 留空即可。

`fallbackFiles` 是最后一道兜底：直接用 `file://` 打开 `index.html` 预览时，浏览器无法
`fetch` 本地 JSON 或跨域 COS，页面会直接使用这份内置清单。正常 HTTP 部署不需要依赖它。

> `index.html` 里的 CSS / JS 带了 `?v=...` 版本号。修改 `config.js`、`app.js` 或
> `styles.css` 后，把这个版本号改一下，避免浏览器继续使用旧缓存。生产环境也可以直接给
> `config.js` 设置 `Cache-Control: no-cache`。

### 和 rtp-stream-analyzer 的区别

参考项目的下载页由 Python 服务端请求 COS，再把结果渲染成 HTML。服务端请求不受浏览器
同源策略限制，所以只需要桶允许匿名列举（`GetBucket`）。

本页是纯静态页面，`fetch` 由浏览器直接发往 COS，因此有两个独立条件：

1. 桶允许匿名列举 `GetBucket`（或者改用 `releases.json` 清单）；
2. 桶的 CORS 规则允许当前页面的 `Origin`（协议 + 域名 + 端口必须完全匹配）。

**终端 `curl` 能拿到 200，不代表浏览器能用**：那只能证明第 1 条通过，CORS 仍然可能拦截。
反过来，CORS 配好了但 `GetBucket` 是 403，页面也拿不到列表。

### 方式 A：COS 匿名列举（与参考项目相同）

1. `cosBase` 填桶的 **COS 源站域名**，不要带末尾斜杠：
   `https://<bucket-appid>.cos.<region>.myqcloud.com`
2. 桶需要允许匿名列举（公有读，或至少允许匿名 `GetBucket` / `ListBucket`）。
3. 如果页面和桶不同源，需要给桶配置 CORS（见下文）。
4. 把安装包放在桶根目录，或放在 `releases/` 并把 `cosPrefix` 设为 `releases/`。

页面请求形如：

```text
https://<bucket>.cos.<region>.myqcloud.com/?max-keys=1000
```

如果页面本身就部署在这个桶、并且用源站域名访问，`cosBase` 可以留空，脚本会自动使用当前源站。
注意：**`cos-website` 静态网站域名不参与自动识别**，用静态网站域名访问页面时请显式填写 `cosBase`。

### 方式 B：`releases.json` 清单（推荐）

如果不想开放桶的匿名列举，可以上传一个 JSON 清单，让页面只读这一个对象。
桶只需要允许匿名读取 `releases.json` 和安装包本身。

`releases.json` 示例：

```json
{
  "version": "1.1.0",
  "releaseDate": "2026-12-20",
  "files": [
    {
      "name": "rustytube_1.1.0_aarch64.dmg",
      "url": "releases/rustytube_1.1.0_aarch64.dmg",
      "size": 50331648,
      "date": "2026-12-20"
    },
    {
      "name": "rustytube_1.1.0_x64-setup.exe",
      "url": "https://rustytube-1250000000.cos.ap-guangzhou.myqcloud.com/releases/rustytube_1.1.0_x64-setup.exe",
      "size": 60817408
    }
  ]
}
```

- `url` 可以是绝对地址，也可以是相对清单地址的路径。
- `size` 单位为字节，可以省略。
- 顶层 `version` 会在文件名没有版本号时作为兜底。
- 清单也可以直接写成数组（`[ {...}, {...} ]`）。

清单模式不依赖 `GET Bucket` 权限，更适合公开下载页；安装包 URL 也可以直接指向 CDN。

## 部署到腾讯云 COS

1. 创建存储桶，权限选择「公有读私有写」（安装包需要被匿名下载）。
2. 开启「静态网站」，默认首页填 `index.html`。
3. 上传本目录内容：
   - `index.html`
   - `assets/` 整个目录
   - `releases.json`（如果使用清单/回退模式）
4. 上传安装包到桶根目录或 `releases/` 目录。
5. 配置缓存头（对象 → 自定义 Header）：

   | 对象 | 建议 Cache-Control |
   | --- | --- |
   | `index.html`、`config.js` | `no-cache` |
   | `releases.json` | `no-cache` |
   | `styles.css`、`app.js`、图标 | `public, max-age=3600`（更新后刷新 CDN 或改名） |
   | 安装包 | `public, max-age=31536000` |

   如果修改了 `config.js` 却看到旧配置，先确认它没有被浏览器或 CDN 缓存。

6. 安装包建议设置：

   ```text
   Content-Disposition: attachment
   Content-Type: application/octet-stream
   ```

   这样点击链接会直接下载，而不是在浏览器里打开。

### CORS

页面通过浏览器 `fetch` 读取 COS 列表 / 清单，跨域时桶必须允许页面域名访问。
在 COS 控制台「安全管理 → 跨域访问 CORS 设置」添加规则：

```xml
<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>https://your-domain.com</AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>Content-Length</ExposeHeader>
    <ExposeHeader>Content-Disposition</ExposeHeader>
    <MaxAgeSeconds>600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>
```

- 本地调试时，需要把 `http://127.0.0.1:8080` 也加到 `AllowedOrigin`。
- 如果页面和桶同源（都用同一个 `cos.<region>.myqcloud.com` 源站域名），可以不配 CORS。
- 用 `cos-website` 静态网站域名访问页面时，和源站域名仍然跨域，需要配置。

### 403 / CORS 排查

- **列举桶返回 `403 AccessDenied`**：桶没有开放匿名列举。COS 控制台 → 存储桶 →
  权限管理 → 存储桶访问权限，改为「公有读私有写」；或者在桶策略里允许匿名
  `cos:GetBucket`。访客要能直接下载安装包，还需要允许匿名 `cos:GetObject`。
- **浏览器控制台报 CORS 错误**：检查 CORS 规则里的 `AllowedOrigin` 是否包含当前页面域名；
  本地调试还要包含 `http://127.0.0.1:8080`。修改后重新加载页面。
- **单个安装包 403**：对象本身不是公有读，检查对象权限或桶策略。
- 本地预览时，页面会直接显示上述排查提示；线上页面只显示「暂时无法获取安装包列表」。

## 安装包命名

页面根据文件名自动识别平台、架构和版本：

```text
rustytube_1.0.0_aarch64.dmg        → macOS / Apple Silicon
rustytube_1.0.0_x64.dmg            → macOS / Intel
rustytube_1.0.0_x64-setup.exe      → Windows / 64 位
rustytube_1.0.0_x64_en-US.msi      → Windows / 64 位
rustytube_1.0.0_amd64.AppImage     → Linux / x86_64
rustytube_1.0.0_amd64.deb          → Linux / x86_64
rustytube-1.0.0-1.x86_64.rpm       → Linux / x86_64
```

- 支持的格式：`dmg`、`pkg`、`exe`、`msi`、`AppImage`、`deb`、`rpm`、`zip`、`tar.gz`、`tar.xz`、`7z`。
- 同一个「平台 + 架构 + 格式」只展示版本号最高的一个文件，旧版本可以继续留在桶里。
- `zip` / `tar.gz` 等通用压缩包，文件名里最好带 `windows`、`macos` / `darwin`、`linux` 之一，否则无法归组。
- 版本号也可以在目录名里：`1.0.0/rustytube_aarch64.dmg` 会识别为 `1.0.0`。

## 更新安装包

方式 A：直接上传新版本文件，文件名带更高的 `x.y.z`，页面最多 60 秒后自动显示新版本。

方式 B：上传新文件并更新 `releases.json`。

如果 `cosBase` 和 `manifestUrl` 同时配置，页面会优先实时列举 COS；只有列举失败（例如 CORS
未配置）时才使用 `releases.json`。所以 CORS 配好后不需要改代码，页面会自动切回实时列举。
需要立即刷新时，在页面地址后加 `?refresh=1` 可跳过 60 秒的会话缓存。

## 页面行为说明

- 自动识别当前系统；支持 `navigator.userAgentData` 的浏览器还会识别 ARM / x64，并标记「推荐」。
- 无法判断架构、且同一平台有多个互不兼容的架构时，不自动推荐，避免下错包。
- COS 临时不可用时会回退到本次会话上一次成功获取的清单，标记为「缓存」。
- 未配置 `githubRepo` 时不显示 GitHub 入口；`changelog` 为空数组时不显示更新日志区块。

## 上线检查

```bash
# 1. 匿名列举是否可用（方式 A）
curl -s "https://<bucket>.cos.<region>.myqcloud.com/?max-keys=1000" | head

# 2. 清单是否可读（方式 B）
curl -sI "https://<bucket>.cos.<region>.myqcloud.com/releases.json"

# 3. 页面和图标
curl -sI "https://your-domain.com/"
```

然后在浏览器里打开页面，确认：

- 下载列表能出现，且没有 CORS 报错；
- 点击安装包能直接下载；
- 切换 Windows / macOS / Linux 标签页，列表和推荐标记正常。
