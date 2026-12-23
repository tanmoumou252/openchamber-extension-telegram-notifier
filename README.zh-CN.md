<p align="center">
  <img src="telegram-banner.svg" alt="Telegram Notifier banner" width="600">
</p>

# Telegram Notifier

<p align="center">
  <img src="preview.png" alt="Telegram Notifier preview" width="800">
</p>

OpenChamber 扩展，将会话事件转发至 Telegram。支持四类事件：回合完成、回合失败、请求授权、等待回答。默认通知包含仓库名、worktree 目录、分支名和会话标题。可通过自定义消息模板追加失败原因、授权详情或 agent 回复内容。子代理会话的回合完成/失败不推送（其结果并入主会话自己的回合），但子代理的授权与提问请求仍会通知——主回合在等你回复。

[English](README.md)

## 安装

OpenChamber 读取 `package.json` 中的 `openchamber` 配置块。安装方法：进入**设置 → 扩展 → 添加**，选择本文件夹或其 zip 压缩包。编译产物 `service/main.js` 和 `panel/main.js` 已提交至仓库，目标机器无需构建，无需 `node_modules`。

注意：zip 安装包包含一层多余的根目录，OpenChamber 会自动剥离。文件夹安装不会剥离，需选择包含 `package.json` 的目录，而非外层 `…-main` 目录。

## 环境要求

- OpenChamber 2.7.0 及以上。`contributes.sessionEvents` 功能自该版本起提供，版本要求已声明于 `engines.openchamber`，低版本宿主将拒绝安装。
- 实时切换语言需 OpenChamber 2.10.2 及以上。低版本中语言设置在服务启动时读取，修改后需重启服务方可生效。
- 需从 @BotFather 获取 bot token，以及一个 chat id。bot 无法主动发起会话，需先向其发送一条消息。

## 配置

配置面板包含以下项：Bot Token、Chat ID、可选代理，以及两个独立语言选项（界面语言、消息语言）。语言选项默认跟随 OpenChamber 界面。内置 16 种语言，缺失翻译的条目回退至英文。

token 以明文形式存储于 `~/.config/openchamber/guest-data/telegram-notifier/config.json`。以当前用户身份运行的进程可读取该文件，同机其他账户不可读取。面板仅显示掩码版本，卸载时自动删除该文件。guest 扩展无法访问宿主加密存储，因此 token 只能明文存储。若 token 泄露，应在 @BotFather 中使用 `/revoke` 命令撤销。泄露的 token 仅影响该 bot，不影响用户账号。

## 消息模板

四类事件各有一个独立的模板输入框。切换至自定义模式时，各输入框按内置格式预填；留空的输入框对该事件回退至内置格式。

模板支持以下语法：

- `<placeholder:ev*>` 事件标签段：发送时替换为目标语言的事件名称。段内文字仅作提示，实际发送内容由「消息语言」设置决定。
- 花括号变量：`{repo}`、`{worktree}`、`{branch}`、`{location}`、`{title}`，以及按事件区分的 `{reply}`（完成）、`{reason}`（失败）、`{action}` / `{resources}`（授权）、`{ask}` / `{reply}`（提问）。面板提供完整变量列表。
- 其余内容原样发送。换行直接输入，内容为纯文本，无需转义。

未知变量或不完整标签将在保存时被拒绝，并提示该事件允许的变量列表。模型名称和 agent 人格不可作为变量使用，会话事件数据中不包含这两项。

## 消息分类

启用「消息分类」开关后，每个完成事件在发送前经过分类器处理。分类器读取回复末尾 2000 字符及会话标题，输出三类结果之一：`relay`（agent 已将任务委派给子 agent，等待后续，发送中性状态通知）、`complete`（任务完成，发送正常完成通知）、`question`（agent 提出问题，使用提问模板）。仅完成事件参与分类，其余三类事件不受影响。

分类器优先复用客户端自有配置。若 `classification.json` 中设置 `source: "off"`，则跳过分类。面板字段在客户端分类器配置可用时会以其预填；面板配置完整时（格式、地址、Key、模型）优先于客户端配置，不完整时回退客户端配置。分类失败时（超时、HTTP 错误、响应无效、未知类别）回退至正常完成通知，消息不会丢失。分类与发送共享 10 秒时间预算。回复正文默认不发送，仅在模板中显式包含 `{reply}` 时发送。

## 注意事项

- 通知独立于 OpenChamber 自身的通知开关。即使关闭全部开关，Telegram 仍会收到所有通知。此为本扩展的核心功能。
- 授权弹窗包含 `service` 权限及「读取后台中 agent 所说的内容」（`transcript`）权限。会话标题和失败原因来源于此权限。回复正文默认不转发，该行为由 `npm run smoke` 断言验证。
- 服务自行建立 HTTP CONNECT 隧道，不使用系统代理设置。仅支持 http/https 代理，socks5 代理将报错。代理凭据仅在 `https://` 或回环 `http://` 代理上发送；带凭据的明文远程代理将被拒绝。
- Judge API Key 以明文存于扩展配置（与 Bot Token 同）；存在客户端分类器配置时，其 URL、模型与 Key 从明文 `~/.config/openchamber/classifier-endpoint.json` 读取。面板字段原样显示客户端 URL 与模型，仅 Key 以掩码回显。Judge API Key 仅在 `https://` 或回环 `http://` 端点上发送。
- 消息投递为至多一次、按序、不重发。停机期间的事件将丢失，单次发送失败将导致 OpenChamber 在约 30 秒内丢弃后续事件。
- 服务空闲 10 分钟后停止，下次事件到达时重新启动。长时间空闲后的首条通知可能延迟 1-2 秒。

## 自检

开发验证流程：执行 `npm install` 后，依次运行 build、test、typecheck、check、verify、smoke。设置 `TG_SMOKE_PROXY` 可验证代理隧道功能。smoke 测试使用的 token 为故意无效值，Telegram 返回 `Unauthorized` 即视为通过。`scripts/guest-check.mjs` 将提交的清单与宿主实际解析结果进行比对，因为宿主解析器会接受未知字段、丢弃它们并返回成功状态。

## 许可

MIT