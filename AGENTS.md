# Better Paseo CNB 维护指南

本仓库是运行在 Paseo 客户端和 daemon 上的 CNB 插件，插件 ID 为 `better-paseo-cnb`，显示名为 **Better Paseo CNB**。维护时先明确操作会改变什么对象：浏览待办是查询，创建 worktree 会改变本机 Git 与 Paseo 状态，提交评审和自动回链则会写入 CNB。安装与使用见 [README](README.md)，功能范围、接口分工与阶段验收见[开发方案](docs/development-plan.md)。

## 工作约定

1. **让失败可见。** 在最接近故障的位置保留可用于诊断的错误，在调用入口给出用户可以采取的下一步。仓库无权限、登录失效、分页失败和真正的空结果需要分别处理。跨仓库待办允许其他仓库继续展示，失败项要标出对应的项目或仓库。后续页网络失败保留已加载结果并提示单独重试。拒绝访问、账号或仓库配对变化后不再展示旧内容。
2. **修复根因。** 修改前查清入口、RPC、daemon、上游数据和测试之间的调用路径。先将故障缩小到可复现的条件，再改负责该行为的代码。需要补证据时，说明已观察到的现象、缺少什么信息及下一处可观测点。
3. **保留可观测性。** 让启动、成功、失配、失败及待核对结果能够区分。网络失败应能区分认证、权限、网络、上游契约异常；工作区操作应能区分创建失败、关联变化及 Agent 启动失败。
4. **贯穿关键标识。** 涉及写入或重试时，保留能把前一次操作和这次结果对应起来的标识。优先记录操作 ID、项目或工作区 ID、CNB 资源编号、已规范化路径、HTTP 状态和上游请求标识。排查所需的字段与脱敏要求见下文。
5. **让文档随实现更新。** 改动宿主版本、认证、数据归属、幂等或写入边界时同步更新本文件。用户操作变化更新 README 和插件介绍，技术决策与验收变化更新开发方案。版本和依赖的确切值以插件清单、包清单和锁文件为准。参见 [插件清单](paseo-plugin.json)、[包清单](package.json)、[插件介绍](OVERVIEW.zh-CN.md)。
6. **保护主干。** 大规模重构和实验性修改前先切到独立分支。开始时检查当前分支及工作区已有改动；联调使用明确的测试项目、工作区和远端仓库，避免影响他人的分支和评审。

## 修改从哪里开始

| 想改的行为 | 先检查的代码 | 维护要点 |
| --- | --- | --- |
| Paseo 菜单、面板、引用与轮询 | [客户端入口](index.client.tsx)、[ISSUE 选择器](client/issue-picker.tsx) | 注册设置页、工作区面板、侧栏待办和对话、新建工作区的 ISSUE 选择器。客户端发起轮询，插件卸载时清理定时器。 |
| 页面状态、正文显示、草稿 | [待办](client/pull-inbox.tsx)、[工作区](client/workspace.tsx)、[ISSUE 详情](client/issue-detail.tsx)、[评审](client/pull-review.tsx)、[共享组件](client/pull-ui.tsx)、[列表辅助](client/inbox-helpers.ts)、[待办分页](client/inbox-pagination.ts) | React Native 组件通过 TanStack Query 调用 RPC，样式与控件统一取自共享组件并跟随宿主主题。待办宽屏分栏、窄屏和工作区面板覆盖显示详情；两个 ISSUE 详情入口共用同一组件，PR 正文、ISSUE 讨论及 PR 反馈评论都用 Paseo 的 Markdown 组件；修改正文展示时验证两处 ISSUE 入口及空正文。评审草稿按 PR 保存在调用方，切换条目后仍可恢复。 |
| 从链接打开详情 | [入口注册](client/composer-controls.ts)、[聊天入口](client/chat-links.tsx)、[正文入口](client/cnb-links.tsx)、[独立详情页](client/link-screen.tsx)、[链接契约](shared/links.ts) | 优先使用 `addComposerPillItem` 和 `ComposerPill`，避免侵占其他插件的轮次信息。旧宿主仅支持 `addChatFooterItem` 时使用底部入口。两处不同时注册。保留原消息，禁止以时间线替换器接管整条消息。关闭近期链接识别后停止读取会话。仅把已校验的仓库、类型、编号及可选工作区传给详情页。 |
| 账号、缓存与手动配对 | [设置页](client/settings.tsx)、[账号缓存](client/connection-cache.ts)、[daemon 入口](index.server.ts) | 缓存按 host 隔离。账号变化或连接检查失败时清理该 host 的业务缓存，拒绝访问后隐藏此前查询到的私有内容。 |
| 跨进程输入和输出 | [ISSUE 与活动契约](shared/cnb.ts)、[PR 契约](shared/pulls.ts) | 使用 Zod 描述前后端共同依赖的数据形状。改契约时一起检查 RPC 注册、调用方和模拟响应。ISSUE 编号及上游大整数标识保留原始精度。 |
| CLI、OpenAPI 与 Git | [CLI 鉴权](server/cli-auth.ts)、[CNB 请求](server/cnb.ts)、[Git 和工作区](server/workspaces.ts) | 让 daemon 完成凭据读取、网络和本地 Git 操作。客户端只接收本次操作所需的数据。 |
| PR、CI 和仓库动态 | [PR 操作](server/pulls.ts)、[PR 接口适配](server/pull-api.ts)、[事件解析](server/event-format.ts)、[同步与持久化](server/activity.ts) | 接口适配处理 CNB 的字段与分页，daemon 操作层核对目标、版本和当前状态。失败构建每页 20 条，提交检查状态本身不分页。 |

## 身份与状态

- **CLI 账号**属于运行 daemon 的系统用户。插件要求支持按主机取凭据的稳定版 cnb-cli 1.24.14 或更高版本，可通过 daemon 的 `CNB_CLI_PATH` 指定绝对路径。适配器在隔离的临时 Git 环境中请求 `cnb.cool` 的凭据，用于 daemon 的 OpenAPI 调用。真实项目的 fetch 和 push 沿用项目的 Git 认证。排查时分别验证 CLI 账号和 Git 访问。
- **聊天正文单击**由独立的 host 设置 `directChatLinks` 控制，默认关闭。只在 Web 运行时通过[面板内监听](client/web.ts)处理当前会话用户与助手正文中的标准 CNB PR 和 ISSUE 链接。GenUI 卡片须核对时间线行的插件 ID、消息 ID 和链接角色。优先使用实际地址，缺少地址属性时只解析链接自身显示的完整网址。不要在全局注册或依赖最近消息列表。Option/Alt+点击与单击一样打开 CNB 插件详情；Cmd/Ctrl/Shift 修饰键、网页入口和其他链接保留宿主行为。宿主升级时验证宽窄屏、Paseo 原生 Markdown、Better Paseo 以及切换与卸载时的监听清理。无法定位面板和导航失败分别排查客户端日志 `cnb.chat-link.unsupported` 和 `cnb.chat-link.open.failed`。
- **快捷入口**的打开方式和聊天识别开关按 host 保存。原始会话、URL 参数及片段不写入插件缓存或日志。点击后由 `cnb.resolve-link` 按当前账号从已核验仓库定位项目。工作区提示仅用于在同仓库多个工作区中选择，不能跳过仓库身份核验。详情及 PR 后续操作传递账号与仓库 ID，旧客户端缺失字段时保留原有路径校验。账号或仓库变化时隔离缓存及评审草稿。
- **开工默认值**保存在 host 设置的 `startProvider` 与 `startBases`（按 `projectId:repositoryId`）。仅在 Agent 启动成功后记住模型与新建工作区时选定的基准分支；写设置失败只记录 `cnb.issue.start-defaults.failed`，不把启动成功改报失败。
- **仓库身份**由 CNB 仓库 ID 确定。自动发现从项目根目录枚举 Git remote，再让 Git 解析实际 URL，支持 `insteadOf`。候选支持 `https://cnb.cool`、`https://git.cnb.cool` 以及 `cnb.cool` / `git.cnb.cool` 的 SSH remote，多个 remote 指向同一仓库时按 ID 合并；多个不同仓库需选择。手动配对按 `projectId` 保存在 host 设置中，每次使用前核对当前仓库 ID；恢复 Git 识别会移除该项目的手动记录。
- **工作区关联**保存在 Paseo 元数据中。ISSUE 对应 `better-paseo-cnb.issue`，PR 对应 `better-paseo-cnb.pull`，经确认的工作区链接对应 `better-paseo-cnb.share-url`。同一项目可有多个 worktree，读取当前分支及执行分支校验时应使用实际工作区目录。调整元数据结构须覆盖旧记录缺少可选字段的情形。
- **仓库动态**另存于 daemon 用户目录。状态文件按 daemon、项目与仓库 ID 的组合区分，包含 UTC 小时游标、事件去重信息、最近动态、工作区关联和评论状态。写入使用临时文件再替换。遇到损坏文件时保留现场并报告错误，避免从零补拉而重复发布评论。
- **侧栏待办数量**由 [cnb.inbox-count](server/inbox-count.ts) 汇总待办。默认按主机设置 `relevantBadge` 只统计「分配给我的开放 ISSUE + 待我评审的 PR」（`scope=relevant`），关闭设置后统计全部开放 ISSUE 和 PR（`scope=all`）。先核对账号，复用待办仓库发现和 ID 去重。相关统计复用待办分页，按原始页指纹识别重复页（待评审页可能全部被过滤为空但仍需继续翻页）。全量统计校验仓库计数字段，缺字段才逐页读该类型并复核仓库身份。任一类型失败即移除该仓库的小计，保留错误。查询按 host、账号、手动配对和统计范围隔离，归入待办刷新范围，不受列表筛选和分页影响。每 5 分钟刷新。排查时查看 `cnb.inbox.count`、`cnb.inbox.count.failed`、`cnb.inbox.discovery.failed`、`cnb.inbox.count.paginate`、`cnb.inbox.count.page` 和 `cnb.inbox.count.repository.failed`。
- **分页**。待办按仓库独立追加，`cnb.inbox-page` 要核对项目、仓库路径、仓库 ID 和账号。待办搜索、最早更新与评论最多按所选范围跨页计算，混排按类型和编号去重。[客户端](client/use-inbox-pages.ts)只允许同一次列表读取的响应写回原仓库。工作区列表、ISSUE 讨论和构建读取也要核对面板账号，防止切换身份后混用旧页。排查时查看 `cnb.inbox.page`、`cnb.pull.builds.page` 及其 `.failed` 事件和 `cnb.page.account-changed`。
- **对话输入框选择器**在支持 `addComposerPillItem` 和 `ComposerPill` 的宿主上按需注册，保留现有 SDK 和最低版本。只有已手动配对或存在 CNB 远端的项目才显示快捷按钮，无需预先关联 ISSUE。无配对的 Git 项目用 `cnb.has-remote` 在项目根目录执行 `cnbRemotes`，不预取凭据或列表。用入口的工作区和 Agent ID 定位，禁止从最近活动推断。`cnb.attachment-page` 复用工作区仓库解析，翻页和 `cnb.attachment-item` 重新核对仓库 ID、路径和账号。拒绝访问后隐藏旧项。跨仓库搜索使用 `cnb.attachment`，按账号查询并在选中时核对来源。保留 RPC 名称供现有调用方定位。[查询结果](server/attachments.ts)中的正文最多 6,000 个 Unicode 码点。
- **ISSUE 轻量状态**通过 `cnb.issue-update` 执行：认领/取消认领只增删当前账号，关闭/重开设置 `closed|open` 与原因，标签以最多 10 个的完整列表替换。操作前按项目或工作区作用域核对仓库 ID、路径和账号；`cnb.repo-options` 提供仓库标签与成员供选择。写入后重新读取 ISSUE 返回最新处理人，403/权限不足保留原错误。重试安全由上游幂等与写前核对共同保证；不要用本地缓存假设成功。
- **对话引用**仅通过输入框上方的按钮选择，不注册附件源。用 [setPrompt](client/issue-prompt.ts) 追加可编辑的编号、标题、链接和引用正文，不触发发送。按 host、工作区、Agent 隔离临时记录，以仓库 ID 与编号区分同号条目。选择器关闭会卸载查询观察器，写入必须由原会话完成。详情返回后重新核对账号并按原 Agent ID 读取最新草稿。写入前后核对 SDK 快照与当前面板唯一可见的编辑器，无法读取编辑器时仍需核对 SDK 快照。只在选择器仍打开时关闭弹窗并聚焦输入框。再次点击仅撤回唯一且未改动的引用。保留用户的其他文字及附件，禁止用旧草稿覆盖新输入。加载期间仍可关闭选择器或继续输入，引用未完成时按回车或发送会暂停本次发送，引用出现后由用户自行再发。若 Slash Commands 显式参数或整段替换使非空草稿缺少已选 ISSUE 的编号或标准链接，入口标记待确认并在下次发送前打开确认层。用户可重新带入，重新核对仓库并读取，保留现有文字，或取消缺失的选择并保留草稿，两种选择都不自动发送。清空草稿、主动移除或正常发送后不把选择带到下一条草稿。上述发送保护仅用于桌面端和 Web 端识别到的标准输入框；回车接受 `/` 命令或文件补全时不会触发发送保护。

## 写入、重试与草稿

### 从 ISSUE 创建工作区和 Agent

待办和工作区面板共用「新建工作区」与「从 ISSUE 开工」。前者创建或打开工作区，后者还会按所选模型启动 Agent。两条路径都要核对实际仓库、所选本地分支和当前关联。同项目同一 ISSUE 出现重复工作区关联时应显示冲突。在已关联工作区启动前检查关联仍指向目标工作区，且工作区保留插件创建的分支记录。开工弹窗读取 daemon 模型列表时必须兼容插件上下文的 compact wire snapshot（`entries` 为空时分走 `compactSnapshot.entries`，思考等级在展开快照是模型 `thinkingOptions`，在 compact 快照是 `thinkingSet` 指向顶层 `thinkingSets`），并在条目为空或处于 `loading` 时触发 `providers.refresh()` 后重读；只读 `entries` 会把有可用模型的 daemon 误报为「没有可用的 Agent 模型」。启动 Agent 时把用户选择或模型默认的 `thinkingOptionId` 传进 `config`；模型未声明思考等级时不传。权限取 provider 快照中模型的 `modes`/`defaultModeId` 作为 `modeId`；provider 控件通过 `paseo.providers.listControls`（需要项目根目录 `cwd` 和当前 `modeId`）读取，`fast_mode` 等 toggle/select 的值放入 `config.options`，未返回控件时不传。启动成功设置 Agent 状态后，若 host 提供 `navigation.openAgent` 则直接调用跳转；没有 `agentId` 的仅建工作区或手动关联操作仍按原按钮/打开工作区处理。

首次创建意图与该次操作的网络重试共用请求标识。解绑后主动重新创建属于新意图。宿主返回工作区后再次读取元数据；往其中启动 Agent 或重发首条提示前，核对实际检出分支。工作区创建和 Agent 启动使用各自的幂等键。Agent 启动失败时保留已创建的工作区，并核对现有 Agent 的标签、身份和首条消息状态。ISSUE 正文在提示中作为有长度上限的外部资料传入。

### 新建工作区选择 ISSUE

[原生选择器](client/new-workspace.tsx) 仅在有 CNB 远端或已配对的项目显示。选择后用临时元数据 `better-paseo-cnb.issue-selection` 记录项目、仓库、账号和编号。先写入 `loading: true` 再查询详情，草稿确认编号与规范链接后才移除该标记。带此标记的创建请求即使没有 Agent 也要拒绝并记录 `cnb.new-workspace.loading`。加载失败可清除重选，排查 `cnb.new-workspace.snapshot.failed`。[创建钩子](server/new-workspace.ts) 仅处理带此选择的请求，复核项目、仓库 ID 和路径、账号、开放状态及已有工作区关联，成功后将临时记录替换为 `better-paseo-cnb.issue`。

Paseo 0.22.3 用提交时原始的 `agent.initialPrompt` 启动 Agent。[草稿同步逻辑](client/new-workspace-draft.ts) 在提交前写入同一 host 唯一可编辑的新建工作区草稿。带 Agent 创建时，钩子需校验首条消息中的[标题行与规范链接](shared/issue-prompt.ts)，缺失时以 `cnb.new-workspace.prompt-missing` 明确阻止创建。仅创建工作区时可只保存关联。

窄屏关闭模型菜单时，宿主可能没有挂载 `useComposer()`。仅在没有 SDK 草稿的 Web 运行时，[输入框适配器](client/workspace-editor.ts) 从当前选择器所在行向上定位同一创建表单的唯一可编辑输入框，通过标准输入事件同步。不能搜索整个页面或读写其他对话。宿主升级后检查表单、输入框和提交按钮的定位标识。无法安全定位时保留创建拦截，检查 `cnb.new-workspace.draft-unavailable`。

清除选择或切换项目后，若仍有自动写入的引用，用同一临时键保存清除状态、编号和链接。旧引用仍在时，钩子以 `cnb.new-workspace.removal-pending` 阻止发送。正文改动或引用重复时保留草稿，等用户手动移除或明确保留。窄屏还需验证模型菜单未打开、打开后关闭与再次打开的行为。日志和工作区元数据都不得保存草稿正文。

已有会话的 `cnb.attachment.snapshot` 只表示详情读取成功。用 `cnb.issue.draft` 的请求 ID 关联写入确认（`confirmed`）、未确认（`unconfirmed`）、操作失败（`failed`）、手动撤回（`removed`）、引用标识消失（`changed`）、草稿清空（`cleared`）、加载中拦截发送（`blocked-loading`）、引用缺失拦截发送（`blocked-missing`）和取消缺失的选择（`dismissed`）。清空不代表 Agent 已收到消息。诊断 RPC 只接受标识和预定义状态，严禁上传正文、链接或错误原文。

### ISSUE 讨论与状态

ISSUE 评论按仓库 ID 和 ISSUE 编号串行处理。客户端保存当前面板、host 和账号下的未发评论与请求标识，切换条目仍保留。用户确认发布后，daemon 核对项目或工作区配对、仓库路径与 ID、发布账号、ISSUE 编号和正文长度（去除首尾空白后 1–20,000 字符）。按当前作者与末尾隐藏标记 `<!-- better-paseo-cnb:comment:<requestId> -->` 查已有评论，仅当正文一致时复用。查不到时在写入前再次核对仓库身份。分页超过核对范围或返回的作者与标记异常时提示核对，禁止自动重发。界面剥离标记，日志不记录正文。

### PR 和评审

- PR 的详情、差异、检查、反馈和评审使用项目 + 仓库 ID 身份，不要求存在 Paseo 工作区；`workspaceId` 仅在需要工作区上下文（创建评审工作区、关联 Agent 草稿）时传入。`cnb.pull-worktree` 无工作区时必须明确拒绝，不能退化为远程创建。
- PR 评论与 ISSUE 评论同样按请求标识、作者和末尾增量 `<!-- better-paseo-cnb:pull-comment:<requestId> -->` 去重；正文不一致时提示核对，不自动重发。反馈页按页加载更多，后续页网络失败保留已加载内容并单独重试。
- 创建 PR 以实际 worktree 的当前分支为源。优先查找同仓库、同源分支和同目标分支的开放 PR；准备新建时核对本地与远端源分支的提交，由用户先完成推送。草稿以标题前缀 `[WIP]` 表示（CNB 创建接口没有 WIP 字段），评审人和标签通过独立添加接口写入，重复创建只补缺失项；任一附加写入失败要报出已创建/已存在的 PR 编号与原错误。提交摘要只来自本地 `base..branch` 的提交标题，预填不阻止用户编辑。
- 评审提交属于一次具体的用户操作。响应丢失后的重试携带原请求 ID，daemon 通过 CNB 已有记录中的操作标记核对结果。用户先批准、再请求修改、最后再次批准，是三次独立操作。
- 版本发生变化时保留未提交的评审文字，并要求复核旧版本的行内位置。评审 worktree 固定源、目标提交。Paseo 的工作区基点只接受 `refs/heads`、`refs/remotes`、标签或提交 SHA，拒绝 `refs/paseo-cnb/*` 等自定义 refs；创建时传已核验的源提交 SHA，并把固定比较基准放在 `refs/remotes/better-paseo-cnb/<operation>/base` 后通过 `setBaseBranch` 设置。创建幂等键带 v2 前缀，避免复用旧版本失败的创建记录。SDK 可能返回已创建的工作区，设置比较基准前应核对实际 PR 关联、分支和检出提交。如有偏差，保留用户现场并报错。同仓库 PR 由 SDK 创建，Fork PR 在面板评审。最终合并由用户打开 CNB 原页完成。
- 检查前后核对 PR 源、目标 SHA。PR 状态接口可能返回合并提交，不能用检查 SHA 代替 PR 版本判断。仅在提交 SHA 和父提交核对通过后展示合并结果。检查草稿须重新核对所属提交、名称和失败状态，排除历史合并。失败构建通过 `cnb.pull-builds` 追加。读取阶段和准备修复草稿时按构建编号独立查询，核对仓库、提交、构建及阶段的失败状态。各项读取错误单独展示，保留其他可读取结果。
- 失败检查、构建阶段日志及评审反馈可以生成草稿。用户预览、选定 Agent 后追加到其输入框；保留这一步，让用户决定实际发送的内容。

### 自动回链

连接中的客户端每分钟触发同步，daemon 对重复触发节流。按仓库开启同步与评论授权，在工作区保存经团队确认可访问的 HTTPS 链接。发送前重新核对目标仓库、授权账号、工作区与 ISSUE 的关联及链接。关联仓库解析失败时保留游标，使恢复后的事件仍有机会建立关联。

发布状态有 `pending`、`uncertain` 和 `sent`。结果不明时按评论作者及操作标记查 CNB，查到已有评论即可确认。只有原发布授权仍有效且距上次发送尝试至少一分钟，才允许手动重发。重新开启回链后，旧授权下的待确认记录仍按原作者和标记查证。维护队列时，分别模拟某个目标始终查不到评论和持续返回 403。两种情况下，同仓库其他待确认回链都应有机会核对。排查失败项时，按日志中的仓库和发布标识定位。

## 日志与排查

在运行目标插件的 daemon 上执行 `paseo plugin logs better-paseo-cnb`。从一次用户操作的时间开始，结合以下事件查看失败发生在哪一步。

| 现象 | 日志或现场 | 下一步 |
| --- | --- | --- |
| 终端可登录，面板连接失败 | `cnb.cli.failed`、`cnb.request.failed` | 检查 daemon 系统用户、可执行文件路径、CLI 版本、HTTP 状态及请求标识。 |
| 仓库发现失败或路径被复用 | `cnb.workspace.discovery.failed`、`cnb.repository.identity-changed`、`cnb.repository.alias-mismatch` | 比较 Git 展开后的主机和仓库路径、保存的仓库 ID 与 CNB 返回的 ID。 |
| 工作区已建，Agent 未启动 | `cnb.issue.workspace-ready`、`cnb.issue.workspace-mismatch`、`cnb.issue.branch-changed`、`cnb.issue.start.failed` | 结合操作 ID 检查 workspace 元数据、当前分支和已关联 Agent，再决定重试动作。 |
| 评审版本过期、检查归属变化或动态未推进 | `cnb.pull.revision.changed`、`cnb.pull.checks.revision`、`cnb.activity.sync.failed`、`cnb.activity.state.invalid` | 比较源与目标提交、检查所属提交、名称与失败状态，或按小时分片、事件 ID、上次游标和发布状态定位失败。 |
| ISSUE 认领/关单/标签失败、PR 评审人/标签或评论失败、提交摘要读取失败 | `cnb.issue.update`、`cnb.pull.created-or-reused`、`cnb.pull.comment`、`cnb.repo-options.summary.failed` | 检查面板显示的 CNB HTTP 403/404 与请求标识；部分成功的 PR 操作会明确报出 PR 编号；摘要失败不影响创建 PR。 |

日志使用明确选择的字段。不要输出凭据、Authorization 请求头、原始 Git remote、预签名下载地址、CLI 原始输出、ISSUE 正文、逐行评审或完整阶段日志。排查下载重定向时检查目标主机和 HTTP 状态；CNB 的 bearer 凭据仅随原 API 请求发送。复现资料用合成数据替代团队私有内容。

## 开发与交付验证

本地开发使用 Node.js 22.18 或更高版本；包清单固定 Paseo 插件 SDK 为 0.17.4。首次检出，或锁文件发生变化时，先从仓库根目录安装依赖，再运行项目脚本。

```sh
npm ci
npm run typecheck
npm test
```

测试采用 Node 的测试运行器。需要单独重现时，可执行 `node --test tests/cnb.test.ts`，其余文件按同样方式运行。

| 测试文件 | 适合验证的行为 |
| --- | --- |
| [cli-auth.test.ts](tests/cli-auth.test.ts) | 合成 CLI、主机隔离、并发取凭据与旧版本拒绝。 |
| [cnb.test.ts](tests/cnb.test.ts) | 仓库路径与 ID、API 分页、临时 Git 仓库、工作区创建与 Agent 重试。 |
| [pulls.test.ts](tests/pulls.test.ts) | 临时 Git 传输、PR 创建与复用、失败检查和反馈草稿、行内评审、重复请求和待办归并。 |
| [pull-checks.test.ts](tests/pull-checks.test.ts) | 源提交与合并检查分离、局部读取错误、过期草稿与 PR 版本变化。 |
| [issue-comments.test.ts](tests/issue-comments.test.ts) | 详情元信息、评论标记、账号和仓库变化、响应丢失后的跨页核对。 |
| [new-workspace.test.ts](tests/new-workspace.test.ts) | 项目范围、搜索、创建前复核、关联写入和首条消息校验。还覆盖先选择再输入、重复引用、跨仓库同号引用、切换项目、加载中提交拦截和延迟移除。 |
| [issue-draft.test.ts](tests/issue-draft.test.ts) | 关闭选择器后完成写入、请求去重与切换账号、草稿写入确认、编辑器不同步、诊断字段限制、窄屏输入事件和表单隔离。 |
| [chat-links.test.ts](tests/chat-links.test.ts) | 聊天正文和 GenUI 卡片直开、点击范围、面板隔离、修饰键、原生端与监听清理。 |
| [links.test.ts](tests/links.test.ts) | 输入框与聊天底部入口互斥、链接解析、可见消息提取、跨页工作区选择、伪造地址与偏好默认值。 |
| [attachments.test.ts](tests/attachments.test.ts) | ISSUE 与 PR 混排、跨仓库同号、标题与编号搜索、完整链接、权限错误、空搜索单仓库且无发现错误、分页与仓库 ID/路径/账号核对、本地 CNB 远端判定和正文限长。 |
| [activity.test.ts](tests/activity.test.ts) | 合成事件、下载重定向、整数精度、游标重放、跨仓库关联、回链发布和部分失败。 |
| [client-cache.test.ts](tests/client-cache.test.ts) | 同一 host 切换或退出账号后的缓存清理，以及用户请求 ID 的契约。 |
| [pagination.test.ts](tests/pagination.test.ts) | 跨页搜索与排序、权限与异常恢复。 |
| [inbox-count.test.ts](tests/inbox-count.test.ts) | 侧栏总数、聚合字段、仓库去重、缺字段跨页核对、失败隔离与刷新范围；与我相关范围统计分配 ISSUE、待评审 PR 与空过滤页翻页。 |
| [inbox-helpers.test.ts](tests/inbox-helpers.test.ts) | 颜色透明混色、中文相对时间、路径拆分及待办前端多字段筛选逻辑。 |

首次从当前检出安装，执行 `paseo plugin install "$PWD"`。修改已安装的本地插件后按以下顺序核对实际装载状态。

```sh
paseo plugin reload better-paseo-cnb
paseo plugin ls better-paseo-cnb
paseo plugin logs better-paseo-cnb
```

先核对状态为 `running`，安装来源指向当前检出。再走与本次改动相关的正常入口和一种错误路径。例如，修改 ISSUE 创建时，从待办进入详情并创建，随后切换测试 worktree 的分支，验证 Agent 启动会给出明确的分支提示。修改缓存时，在模拟环境验证成功、换账号和拒绝访问三个结果。远端评审、自动评论和团队回链可达性使用获得授权的测试仓库单独验证。

交付记录应说明使用的宿主版本、执行的命令、实际重载结果、验证过的入口及待验证项目。区分合成 CLI/HTTP 测试、隔离 daemon 的 SDK 测试和真实 CNB 写入。Robin 的 Better Paseo Antigravity 将运行时要求、诊断方式和验证记录分别写明，这种组织方式也适用于这里。参见 [Robin 项目的 README](https://github.com/robbin/paseo-antigravity/blob/510340d304e4f5894fd793fbe79504944487b544/README.md) 与[验证记录](https://github.com/robbin/paseo-antigravity/blob/510340d304e4f5894fd793fbe79504944487b544/VALIDATION.md)。
