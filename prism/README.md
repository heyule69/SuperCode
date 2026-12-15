# SuperCode 外观组件移植说明

2026-12-14 从 [XiGuaOhh/codex-prism 0.2.2](https://github.com/XiGuaOhh/codex-prism/tree/e17880a14b2133b6e896d39cd8cd40563b9ee114) 移植。原作为 [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)（© 2026 RMvdesi）。本适配独立于上游项目及 OpenAI，未获其官方背书。

## 变更

- 2026-12-15，SuperCode 修复发送消息后平滑光标的位置同步，默认开启打字粒子，并移除 AI 回复光标及其设置。
- 保留光学渲染、玻璃、像素伙伴、队伍互动、季节装饰、收藏、帧率调度、动画、场景、任务反馈、1080p 视频与预览图。原始视频文件和海报位于 `spectrum/`。
- `../build/prismRuntime.ts` 在构建时将渲染模块组装成 ES 模块，`index.js` 负责窗口生命周期、宿主设置和媒体同步。通过 React 组件连接设置页和可选的快捷抽屉。修改过的上游文件标明了适配日期。
- `media.js` 将缩略图、图片与不超过 50 MiB 的视频保存在本机 IndexedDB，更大的 MP4 和 WebM 通过流写入应用私有文件系统（OPFS），上限 512 MiB。内置视频直接从应用资源读取。`runtime/smooth-caret.js` 按原生 textarea 测量，选区和中文输入法组词由系统光标处理。`runtime/task-signals.js` 读取 SuperCode 的会话和轮次状态。与原软件专用的启动器、调试注入、守护进程、自更新和赞助界面无关。
- 参考 [Woodfish Theme](https://github.com/woodfishhhh/Woodfish-Theme) 的交互设计，用 SuperCode 已有的语法高亮和会话状态实现渐变、微光、会话边框和输入动效。新增配色经过重新调色。`profiles.mjs` 负责外观方案，导出时只保留外观字段和本机图库引用。
- 配置恢复、图片与视频、动效和伙伴交互的浏览器验证脚本为 `../scripts/test-prism.mjs`。可通过 `SUPERCODE_TEST_URL` 指向本地构建预览，通过 `PLAYWRIGHT_MODULE` 指定 Playwright 模块。

## 许可及发布

本目录采用 GPL-3.0-only。保留 [LICENSE](LICENSE)、[NOTICE](NOTICE) 及 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，文件编码统一为无 BOM 的 UTF-8。应用的「关于」页列出来源与完整许可。

SuperCode 0.2.39 整合版采用 [GPL-3.0-only](../LICENSE)。本版[对应源码](https://github.com/heyule69/SuperCode/tree/v0.2.39)包含应用、安装器、构建脚本和外观资源。第三方版权及署名予以保留。
