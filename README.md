# 洛雪潘公子 Web

面向 iPhone Safari 的洛雪风格 Web 音乐播放器，目标部署到 Cloudflare Pages。

## 当前原则

- 潘公子是唯一播放解析源，不设置网易云、QQ 等备用播放源。
- 潘公子插件是洛雪运行时插件，不是独立搜索 API；不能把原始插件脚本直接当作普通浏览器模块运行。
- 不伪造 Token、不绕过服务端授权或版权限制。
- 搜索元数据与播放解析分离；只有确认可用且符合服务条款的搜索接口后才接入。

## 技术栈

- Vue 3 + TypeScript + Vite
- Cloudflare Pages（静态前端）
- 后续按需增加 Cloudflare Worker 代理层

## 本地开发

```bash
npm install
npm run dev
```

## 检查与构建

```bash
npm run typecheck
npm run build
```

## 当前进度

这是项目初始骨架：已建立移动端深色播放器界面和基础交互状态。潘公子搜索、播放 URL、歌词和封面适配尚未接通，不能将当前版本视为可播放成品。下一步需要在合法授权范围内适配潘公子插件协议，并逐项验证。

## 部署

可在 Cloudflare Pages 中连接本仓库，构建命令使用 `npm run build`，输出目录为 `dist`。仓库的 `wrangler.toml` 已设置 Pages 输出目录、兼容日期和 `allow_custom_ports`，用于访问原潘公子脚本地址的自定义 HTTPS 端口。Cloudflare 对自定义端口的支持受目标主机是否使用 Cloudflare 代理等条件影响，仍需部署后实测。

## 潘公子插件桥接（开发中）

- `src/services/xinghaiBridge.ts`：在仅允许脚本执行的隔离 iframe 中提供最小 `globalThis.lx` 事件接口。
- `functions/api/xinghai-script.ts`：从项目配置的潘公子脚本地址读取插件代码。
- `functions/api/xinghai-proxy.ts`：只允许访问 `https://yy.kxwa.top/lx/api/` 的受限 API 转发，不提供任意 URL 代理。
- 页面中的“连接潘公子音源”会加载脚本并等待插件注册事件。

### 当前限制

潘公子 v3.2.23 插件目前已知提供 `musicUrl`、`lyric`、`pic` 请求处理，不包含歌曲搜索。平台 key（如 wy、tx、kg、kw、mg、qs）是解析请求携带的歌曲来源标识，不代表本项目会接入多个播放源。只有潘公子解析器负责返回播放地址。

桥接层目前是适配开发版，尚未完成端到端验证，也尚未将解析结果接入 HTMLAudioElement。GitHub Actions 已加入类型检查和生产构建流程；当前尚未取得成功的构建运行结果。若脚本托管站点或 Cloudflare 出站网络无法访问配置的脚本地址，连接会明确报错，不会静默切换到其他音源。
