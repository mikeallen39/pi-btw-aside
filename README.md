# Pi BTW Aside

[![Cross-platform tests](https://github.com/mikeallen39/pi-btw-aside/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mikeallen39/pi-btw-aside/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/pi-btw-aside)](https://www.npmjs.com/package/pi-btw-aside)
[![Monthly npm downloads](https://img.shields.io/npm/dm/pi-btw-aside)](https://www.npmjs.com/package/pi-btw-aside)
[![MIT license](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[Automated tests passed](https://github.com/mikeallen39/pi-btw-aside/actions/runs/50738793726) on **Windows, macOS, and Linux** with Node.js 24 and Pi SDK 1.10.0.

Ask a side question while Pi keeps working. Open a right-hand overlay with `/btw`, explore code with read-only tools, and send a discussion back to the main agent only after preview and confirmation.

![Pi runs five retry tests while BTW explains the backoff delays](assets/parallel.gif)

*Accelerated terminal replay from Pi 1.10.0. The main agent runs a demo integration test tool while BTW reads the retry code and explains the delays. Captions added and inactive rows cropped.*

## Quick start

```sh
pi install npm:pi-btw-aside
```

Alternatively, install from GitHub with `pi install git:github.com/mikeallen39/pi-btw-aside`. Choose one installation source.

Restart Pi or run `/reload` in an existing session. Try this in the main editor:

```text
/btw How does this project handle retries? Point me to the relevant files.
```

Use **Alt+O** to switch focus, **Alt+B** to hide or restore, and **Esc** to cancel a side request. Scroll up to pause auto-follow and press **End** to resume. Alt+B can conflict with Pi's word-left shortcut. Edit [config.ts](config.ts) to remap it.

The overlay covers the right 40% of the terminal by default. Each side conversation starts with a snapshot of the main context. Messages and retrieved files go to the selected Pi provider. Side history stays in memory until reset, reload or shutdown. Review [security boundaries](SECURITY.md) before use.

The [automated tests](TESTS.md) cover type checking, session isolation, scrolling, and file access controls. We also tested the published extension with a live model on Windows x64. Interactive terminal behavior on macOS and Linux still needs verification.

## 中文使用指南

**Windows、macOS 和 Linux 均已通过[自动化测试](https://github.com/mikeallen39/pi-btw-aside/actions/runs/50738793726)。** 测试环境为 Node.js 24 和 Pi SDK 1.10.0。Windows x64 已完成真实模型对话演示，macOS 和 Linux 的终端交互与快捷键仍待实测。

用上方命令安装，重启 Pi 或运行 `/reload`。需要临时试用或卸载时可分别执行以下命令。

```sh
pi -e git:github.com/mikeallen39/pi-btw-aside
pi remove npm:pi-btw-aside
```

## 使用

在主输入框键入 `/btw 解释当前算法的边界条件`。右侧输入框用 Enter 发送纯文本。命令都在主输入框执行，先按 Alt+O 切回。生成时可以编辑下一问，完成后再按 Enter。Esc 取消当前旁路请求，空闲时隐藏。失败或取消的轮次不提交到历史。

| 主输入框命令 | 行为 |
|---|---|
| /btw [问题] | 新建或恢复，可立即提问 |
| /btw:new | 放弃原旁路并按当前主会话重新建档 |
| /btw:clear | 清除问答、摘要及草稿，保留原快照、模型与推理设置 |
| /btw:close | 隐藏，后台继续生成 |
| /btw:refresh | 替换主快照，重新继承模型与推理等级，保留旁路历史 |
| /btw:model [provider/id] | 查看并选择已配置模型，也可传完整标识 |
| /btw:thinking [等级] | 查看或选择当前模型支持的等级 |
| /btw:compact | 用旁路模型压缩独立问答，保留原始可滚动记录和主快照 |
| /btw:copy | 调 Pi 剪贴板复制最近完整回答 |
| /btw:inject | 预览全部已完成的问答，可编辑，确认后发送 |
| /btw:summarize | 用旁路模型总结可见问答，预览编辑并确认后发送 |

发送操作自动隐藏窗口。预览中 Esc 放弃，提交编辑结果后另有确认框。空闲时触发主回复，忙时 followUp 排队。摘要与压缩会消耗模型额度，未自动压缩。主快照本身超过模型窗口时需缩小主上下文后刷新。刷新可能重复包含此前主动注入的讨论。

## 键盘和窗口

编辑 [config.ts](config.ts) 中的 keys、navigation 和 initialWidth 后重启或 /reload。Alt+O 切换焦点，Alt+B 隐藏或恢复，Alt+- 和 Alt+= 每次调整 5 个百分点，范围 20%–90%。默认右侧 40% 覆盖主视图，左侧可见约 60%，主行不重排。上下键逐行，PageUp/PageDown 翻页，Home/End 到首尾。往上滚暂停跟随，回到底部恢复。全屏模式支持 Pi 投递的滚轮事件，普通模式由终端管理。极窄时请扩宽窗口。

Pi 默认 Alt+B 向左移词，扩展快捷键可能覆盖它或被其他绑定截获，可换为 alt+shift+b。主编辑器与旁路分别处理快捷键，没有全局输入钩子。macOS Terminal 的 Option 需作为 Meta，iTerm2 可选 Esc+，Ghostty 检查 macos-option-as-alt 及窗口缩放绑定。tmux 检查 M-b 等绑定及 escape-time。上述终端均未实机验证。

## 设计与接口核对

基于 Pi 1.10.0，参考官方 docs 下 extensions、tui、sdk、session-format、models、keybindings、packages 和 examples/extensions 下 qna.ts、overlay-qa-tests.ts，以及同版本 npm 官方发行源码中的 agent-session、session-manager、model-registry、tools/read、models、tui、input 和 markdown。

- SDK 的 createAgentSession 和 SessionManager.inMemory 可建立独立会话。本扩展用独立 Context 与显式工具循环，避免自动加载项目扩展和其他工具。
- index.ts 使用 registerCommand、registerShortcut、session_shutdown、ui.custom、OverlayHandle、ui.select/notify。未发现公开的主视图分栏布局接口。Overlay 是官方标注实验性的公开 API，升级前重验。没有导入内部模块、修改原型或改动 Pi。
- session.ts 使用 getSystemPrompt、getBranch、buildSessionContext、convertToLlm、getThinkingLevel、modelRegistry.streamSimple、getAvailable 和 getSupportedThinkingLevels。系统提示内已有的 AGENTS.md 随提示继承。消息深拷贝，未完成工具交换略过。不能还原临时 context 钩子、请求级改写、未提交的流式片段。保持稳定提示前缀与工具顺序，缓存命中取决于 Provider。
- tools.ts 通过 createReadTool 的自定义 operations 读取文本。其余搜索使用 Node fs/promises 和 path，避免外部程序和未受检查的递归。
- ui 使用 Pi Input、Markdown、getMarkdownTheme、matchesKey、truncateToWidth、handleMouse、requestRender。commands.ts 使用 copyToClipboard、ui.editor、ui.confirm、sendMessage。
- 后续优先验证跨终端焦点和鼠标，改进超长记录的增量排版、上下文预算及摘要分块。当前完整历史留在内存，大段流式 Markdown 可能增加绘制开销。

## License

[MIT](LICENSE) © 2026 mikeallen39
