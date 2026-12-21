# Pi BTW Aside

[![Cross-platform tests](https://github.com/mikeallen39/pi-btw-aside/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mikeallen39/pi-btw-aside/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/pi-btw-aside)](https://www.npmjs.com/package/pi-btw-aside)
[![Monthly npm downloads](https://img.shields.io/npm/dm/pi-btw-aside)](https://www.npmjs.com/package/pi-btw-aside)
[![MIT license](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[Automated tests passed](https://github.com/mikeallen39/pi-btw-aside/actions/runs/50738793726) on **Windows, macOS, and Linux** with Node.js 24 and Pi SDK 1.10.0.

Ask a side question while Pi keeps working. Open `/btw` to explore code, resume past discussions, or review a proposed file change without interrupting the main agent.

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

| Action | Keyboard or mouse |
| --- | --- |
| Switch focus | **Tab** or Alt+O. In fullscreen, click the main editor, its Main bar, or the BTW pane. |
| Write several lines | Shift+Enter or Ctrl+J for a newline, Enter to send. Long lines wrap automatically. |
| Hide and restore | Click **[×]** to hide without canceling. Use /btw to restore. Alt+B toggles visibility. |
| Cancel | Esc in BTW cancels a running request or hides an idle pane. |
| Read earlier output | PageUp/PageDown or the wheel. Return to the bottom to follow the stream. |

**macOS** — Start Pi with `pi --tui-mode fullscreen` and use Tab and Ctrl+J without remapping Option. Mouse input requires a terminal that forwards mouse events. Regular mode remains keyboard-only. A visible main autocomplete menu keeps Tab. Hide BTW to use normal Tab completion, or disable `tabSwitch` in [config.ts](config.ts).

The overlay covers the right 40% of the terminal by default. Messages and retrieved files go to the selected Pi provider.

## Review file changes

Starting with 0.3.0, BTW can propose `edit` and `write` changes inside the project by default. **Every file change needs your approval.** Scroll through the diff in the side pane. At the bottom, press **Ctrl+Y**, then **Enter** to apply just that change, or **Esc** to reject it. Hiding the pane keeps the request pending. If the original file changes during review, BTW refuses the stale proposal.

Only UTF-8 text in existing directories is supported. There is no shell, delete tool, or blanket approval. Review code before accepting it, especially files used by build scripts or file watchers.

## Resume a discussion

Run `/btw:new` to start another discussion without replacing the first. Use `/btw:history` to switch, or `/btw:delete` to select and confirm removal. Both commands accept a unique ID prefix from the pane header. After restarting Pi, use `/resume` to select the original main session, then `/btw` to reopen its last discussion. Finish or cancel a running answer before switching.

**Local storage change in 0.3.0** — Completed questions, visible answers, and compaction summaries are saved as plain text under the Pi agent directory by default. Drafts, raw tool calls, provider credentials, and main snapshots are excluded. Answers can still contain sensitive text. Use `pi --no-session` or set `PI_BTW_HISTORY=off` before starting Pi for memory-only use. Review [storage and privacy](SECURITY.md).

The [automated tests](TESTS.md) cover type checking, session isolation, scrolling, and file access controls. We also tested the published extension with a live model on Windows x64. Interactive terminal behavior on macOS and Linux still needs verification.

## 中文使用指南

**Windows、macOS 和 Linux 均已通过[自动化测试](https://github.com/mikeallen39/pi-btw-aside/actions/runs/50738793726)。** 测试环境为 Node.js 24 和 Pi SDK 1.10.0。Windows x64 已完成真实模型对话演示，macOS 和 Linux 的终端交互与快捷键仍待实测。

用上方命令安装，重启 Pi 或运行 `/reload`。需要临时试用或卸载时可分别执行以下命令。

```sh
pi -e git:github.com/mikeallen39/pi-btw-aside
pi remove npm:pi-btw-aside
```

## 使用

在主输入框键入 `/btw 解释当前算法的边界条件`。右侧输入框用 Enter 发送纯文本。命令都在主输入框执行，先按 Tab 或 Alt+O 切回。Shift+Enter 或 Ctrl+J 换行，输入框自动换行、增高并滚动。You 和 BTW 的标签及分隔线区分提问与回答。生成时可以编辑下一问，完成后再按 Enter。Esc 取消当前旁路请求，空闲时隐藏。失败或取消的轮次不提交到历史。

| 主输入框命令 | 行为 |
|---|---|
| /btw [问题] | 新建或恢复，可立即提问 |
| /btw:new | 保留原讨论，以当前主会话快照开启独立讨论 |
| /btw:history [编号] | 查看当前主会话的讨论列表，选择或输入唯一编号前缀切换 |
| /btw:delete [编号] | 选择讨论并确认删除，删除当前讨论后切到另一条可用讨论 |
| /btw:clear | 确认后清空当前讨论，保留编号，其他讨论不受影响 |
| /btw:close | 隐藏，后台继续生成 |
| /btw:refresh | 替换主快照，重新继承模型与推理等级，保留旁路历史 |
| /btw:model [provider/id] | 查看并选择已配置模型，也可传完整标识 |
| /btw:thinking [等级] | 查看或选择当前模型支持的等级 |
| /btw:compact | 用旁路模型压缩独立问答，保留原始可滚动记录和主快照 |
| /btw:copy | 调 Pi 剪贴板复制最近完整回答 |
| /btw:inject | 预览全部已完成的问答，可编辑，确认后发送 |
| /btw:summarize | 用旁路模型总结可见问答，预览编辑并确认后发送 |

发送操作自动隐藏窗口。预览中 Esc 放弃，提交编辑结果后另有确认框。空闲时触发主回复，忙时 followUp 排队。摘要与压缩会消耗模型额度，未自动压缩。主快照本身超过模型窗口时需缩小主上下文后刷新。刷新可能重复包含此前主动注入的讨论。

## 文件变更确认

默认提供 `edit`（替换唯一匹配的文本）和 `write`（新建或整体替换），每次只处理项目内一个文件。右侧显示路径、字节数、末尾换行及差异。滚到末尾后按 **Ctrl+Y**，看到确认提示后再按 **Enter** 写入；按 **Esc** 拒绝。隐藏只会暂停等待，重新打开 `/btw` 即可继续审查。每次变更都需独立确认，已执行的写入不会因取消对话或删除历史而回滚。

## 恢复历史

使用 `/resume` 回到原来的 Pi 主会话，再输入 `/btw`，即可继续上次选中的讨论。标题里的编号可用于 `/btw:history 12ab34cd` 或 `/btw:delete 12ab34cd`。切换前请等待生成结束或按 Esc 取消。列表按更新时间排序，● 标识当前讨论。每个主会话独立管理，分叉不会复制讨论。

同一次运行中切换讨论时保留各自的草稿和模型设置。重启或重载后，第一次打开对应讨论时根据当前主会话重新建立上下文快照，继承当前模型与推理等级，并恢复旁路文字问答和压缩摘要。不会自动发送消息。Pi 需要先有已保存的主会话才能通过 `/resume` 找回它。仅在空白会话使用 BTW 时，Pi 可能尚未创建主会话文件。

**从 0.3.0 起默认本地明文保存**。不需要保存时，在启动 Pi 前设置环境变量 `PI_BTW_HISTORY=off`（PowerShell 用 `$env:PI_BTW_HISTORY="off"`，macOS/Linux 用 `PI_BTW_HISTORY=off pi`），或使用 `pi --no-session`。禁用不会删除已有文件。详见 [安全说明](SECURITY.md)。

## 键盘和窗口

编辑 [config.ts](config.ts) 中的 keys、navigation 和 initialWidth 后重启或 /reload。Alt+O 切换焦点，Alt+B 隐藏或恢复，Alt+- 和 Alt+= 每次调整 5 个百分点，范围 20%–90%。默认右侧 40% 覆盖主视图，左侧可见约 60%，主行不重排。草稿为空时上下键逐行，Home/End 到首尾。编辑草稿时这些键操作光标，PageUp/PageDown 仍可翻页。往上滚暂停跟随，回到底部恢复。全屏模式支持 Pi 投递的滚轮事件，普通模式由终端管理。极窄时请扩宽窗口。

Pi 默认 Alt+B 向左移词，扩展快捷键可能覆盖它或被其他绑定截获，可换为 alt+shift+b。浮层可见时通过 onTerminalInput 识别主编辑器的 Tab，自动补全菜单打开时让给 Pi，隐藏后移除监听。设置 tabSwitch 为 false 可禁用 Tab 切换。全屏鼠标模式下，点击左侧 Main 栏或主输入区、右侧浮层可切换焦点，高亮边框表示当前输入区。点击右上角 [×] 仅隐藏，不中止生成。在 macOS 上 Tab 和 Ctrl+J 无需配置 Option。如需 Alt 快捷键，Terminal 的 Option 需作为 Meta，iTerm2 可选 Esc+，Ghostty 检查 macos-option-as-alt 及窗口缩放绑定。tmux 检查 M-b 等绑定及 escape-time。上述终端均未实机验证。

## 设计与接口核对

基于 Pi 1.10.0，参考官方 docs 下 extensions、tui、sdk、session-format、models、keybindings、packages 和 examples/extensions 下 qna.ts、overlay-qa-tests.ts，以及同版本 npm 官方发行源码中的 agent-session、session-manager、model-registry、tools/read、models、tui、input 和 markdown。

- SDK 的 createAgentSession 和 SessionManager.inMemory 可建立独立会话。本扩展用独立 Context 与显式工具循环，避免自动加载项目扩展和其他工具。
- index.ts 使用 registerCommand、registerShortcut、session_shutdown、ui.custom、OverlayHandle、ui.setWidget、ui.onTerminalInput、ui.select/notify。未发现公开的主视图分栏布局接口。Overlay 是官方标注实验性的公开 API，升级前重验。通过 Pi 具体 TUI 的 getFocusedComponent 判断主编辑器身份，缺少该方法时可用 Alt+O 或 /btw 返回旁路。没有导入内部模块、修改原型或改动 Pi。
- session.ts 使用 getSystemPrompt、getBranch、buildSessionContext、convertToLlm、getThinkingLevel、modelRegistry.streamSimple、getAvailable 和 getSupportedThinkingLevels。系统提示内已有的 AGENTS.md 随提示继承。消息深拷贝，未完成工具交换略过。不能还原临时 context 钩子、请求级改写、未提交的流式片段。保持稳定提示前缀与工具顺序，缓存命中取决于 Provider。
- tools.ts 通过 createReadTool 的自定义 operations 读取文本。其余搜索使用 Node fs/promises 和 path，避免外部程序和未受检查的递归。
- ui 使用 Pi Editor、Markdown、getMarkdownTheme、matchesKey、truncateToWidth、handleMouse、requestRender。commands.ts 使用 copyToClipboard、ui.editor、ui.confirm、sendMessage。
- 后续优先验证跨终端焦点和鼠标，改进超长记录的增量排版、上下文预算及摘要分块。当前完整历史留在内存，大段流式 Markdown 可能增加绘制开销。

## License

[MIT](LICENSE) © 2026 mikeallen39
