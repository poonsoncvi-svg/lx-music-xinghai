# 洛雪星海 Web

面向 iPhone Safari 的洛雪风格 Web 音乐播放器，目标部署到 Cloudflare Pages。

## 当前原则

- 星海是唯一播放解析源，不设置网易云、QQ 等备用播放源。
- 星海插件是洛雪运行时插件，不是独立搜索 API；不能把原始插件脚本直接当作普通浏览器模块运行。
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

这是项目初始骨架：已建立移动端深色播放器界面和基础交互状态。星海搜索、播放 URL、歌词和封面适配尚未接通，不能将当前版本视为可播放成品。下一步需要在合法授权范围内适配星海插件协议，并逐项验证。

## 部署

可在 Cloudflare Pages 中连接本仓库，构建命令使用 `npm run build`，输出目录为 `dist`。
