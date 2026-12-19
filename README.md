# dsbot-status-bar · 骨架
目标 DS Bot 0.4.13 / DSH 0.3.0-rc.3。仅使用宿主 Web 加载器、React 和公开插槽/投影，无安装依赖。开发源目录不是安装包。

- 项目根目录用 Node 运行 `node build.mjs`，输出 dist/dsbot-status-bar/（清单、lib/index.js 空宿主、lib/client.js 含样式）。本阶段不安装。
- `node tests/check.mjs` 只验构建与模拟接口。Chrome 本地打开 dist/preview.html，切明暗；748/540/400/320px 依次检查全量、缩写、收均速、再收命中。全量读屏名称不随宽度缩减。
- tests/preview.html 仅复刻输入区局部结构与令牌：本机 ds-bot/client.js SHA256 C3ED98677A05FE8B25E58FC6EEE4814E49AB743DF071CBEC822FE9DC8E71E82D，行 43382、43386、45233、49640；DSH ConversationContent.tsx:189–201。使用同一渲染函数和固定数值，不加载真实宿主，不证明实机可见性。
- src/client.js 按两个生效条目控制上方插槽，按会话键重建；src/metrics.js 定义五项口径，当前仅轮步直读，其余为 —。无会话隐藏。业务计算、兼容性、性能和安装回滚待后续验收。
