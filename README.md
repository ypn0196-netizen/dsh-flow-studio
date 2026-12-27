# DSH Flow Studio

给 DeepSeek Harness 用的开源协作插件。在聊天右侧放好提示词、项目关系、Skill、文档和历史对话，让模型按任务取用。常用的一套资料可以保存成组合，下次开新聊天时直接复用。

[下载 Windows 安装包](https://github.com/ypn0196-netizen/dsh-flow-studio/releases/download/v1.4.1/dsh-flow-studio-1.4.1-Windows.zip) · [查看所有版本](https://github.com/ypn0196-netizen/dsh-flow-studio/releases) · [使用手册](./docs/使用手册.md) · [反馈问题](https://github.com/ypn0196-netizen/dsh-flow-studio/issues)

![在 DSH 右侧配置订单开发约定、支付服务调用链、核验技能和退款文档](https://raw.githubusercontent.com/ypn0196-netizen/dsh-flow-studio/main/assets/session-context.png)

截图来自隔离的 DSH 测试工作区，使用本地测试模型和示例数据。项目由社区独立开发，非 DeepSeek 官方产品。

## 从一次会话开始

打开 DSH 聊天，点输入框下方书本旁的**叠层图标**，或输入 `/flow-context`。在右侧点 ＋，把提示词、关联项目、Skill、文档或旧聊天加入当前会话，然后像平时一样提问。

**试一条跨项目问题**　把商城前端、接口网关和支付服务连成一条依赖链，从支付服务选「订单核验」技能，再加入退款接口说明。给技能填写别名「回调核验」。现在可以直接问「订单取消后没有收到退款，帮我查一下」。模型可按任务选择资料。展开「实际使用记录」能看到插件本轮提供的提示词及被读取的项目、文档或技能。目录查询单独列出。

**提示词发送方式**　添加提示词时默认「只发一次」。想让开发规范在上下文压缩后仍然有效，可选「长期保留」。每次发消息都需要重新强调的要求，可选「每轮都发」。点击已有提示词的名称即可调整，已经发过的单次提示词也能手动「再发一次」。

**按需读取**　其他资料先提供精简目录，模型通过 `flow_context` 查找资料和加载原文。插件不额外调用模型做分类。你也可以点资料名称，再点「在草稿中指定这项资料」明确指向它，确认后自己发送。

**新聊天复用**　点「保存组合」，下次在「常用组合」中核对后加入。支持同一工作区批量勾选 Skill。项目及全局默认收在右上角的会话设置里，默认留空。左侧右键旧聊天可将其加入当前会话，支持选段或截至当前的整段对话。

**从 1.3 升级**　原有的仅保存、单次和持续设置继续按原规则工作。想改用新版时，点旧资料旁的「改为按需」并核对。暂停和移除只影响之后的读取，不会撤回已发给模型的历史内容。

**从左侧聊天看编排**　把鼠标移到已有消息的聊天标题上，点行末的流程图标，或右键选择「关联编排」。点「关联已有编排」或「新建编排」即可建立关联。鼠标移开后，聊天标题右侧会显示已关联的工作流数量。

**从编排找聊天**　打开画布顶栏的「关联会话」，可以按标题搜索、关联或返回聊天。从聊天打开编排并运行，运行记录会保留「回到来源聊天」。一份编排可供多个聊天复用。

**带到新聊天**　在「当前会话」里选择要继承的编排、收藏和上下文。新版非敏感资料可随新会话使用，旧版设置和敏感资料只带入口。

在 DSH 输入框下方点书本图标，搜索你保存过的提示词、Skill、文档和聊天片段。**右键点同一个图标**，直接打开右侧收藏夹。也可以使用弹窗右上角的侧栏按钮或输入 `/flow-favorites`。

## 从一条收藏开始

1. 点击「新增 → 新建提示词」，输入内容，勾选「固定到当前项目」。标题留空时使用正文首行。
2. 点标题将它作为引用放入草稿，点插入按钮可直接修改原文。已经写下的内容会保留，插件不会自动发送。
3. 将项目提示词、Skill、关联项目和文档选段一起勾上，点「保存组合」。打开新会话后，点一次组合就能复用。
4. 需要一直看到收藏时，在右侧收藏夹底部打开选项，勾选「切换聊天时自动打开右侧收藏夹」。

固定只决定哪些条目优先显示。默认不扫描历史聊天，不把收藏自动加入模型上下文。保存的组合保留当时的正文快照。工作流、MCP 和 E2E 仍可从左侧「开发编排」使用。

[打开完整使用手册](./docs/使用手册.md) 了解跨项目变量、提示词评测、MCP 连接、角色矩阵、断点和修复流程。

## 安装

在 [v1.4.1 发布页](https://github.com/ypn0196-netizen/dsh-flow-studio/releases/tag/v1.4.1) 下载 Windows ZIP 并解压。需要手动导入时可直接下载 [插件 tgz](https://github.com/ypn0196-netizen/dsh-flow-studio/releases/download/v1.4.1/dsh-flow-studio-1.4.1.tgz)。发布页也附有 [SHA-256 校验值](https://github.com/ypn0196-netizen/dsh-flow-studio/releases/download/v1.4.1/SHA256SUMS.txt)。

**Windows 桌面版**　完全退出 DSH，包括托盘进程。需要跳过新备份时双击 `install-no-backup.cmd`。默认安装请双击 `install.cmd`。脚本校验压缩包，按选项决定是否备份，把包复制到本机插件归档目录，再调用 DeepSeek Harness 自带的插件管理命令。不会自动关闭程序，也不会读取或复制你的账号凭据。若此前手动停用了同名插件，请在插件页重新启用。

**从界面安装**　在 DSH 的“插件”页面选择添加第三方插件，填写 `dsh-flow-studio-1.4.1.tgz` 的本地绝对路径，安装后选择“立即启用”。若侧栏空间不足，查看“更多”。在会话输入框键入 `/flow-studio` 可打开工作流画布。

**Web 版**　使用 DSH 的插件页，或在已有 CLI 环境执行 `dsh plugin --profile web add "安装包的绝对路径"`。本版优先适配桌面运行时 0.4.0-rc.1，较旧版本可能没有文字选择工具栏。

## 第一次运行工作流

1. 在左侧“开发编排”里打开“优惠券限领联调”。点选画布里的用户端节点，切换“预览”。
2. 把下方 `limit` 改成 3。用户端、管理端和测试用例将使用这个参数。点击“预检”后运行。
3. 前三个节点拼装提示词，最后一个节点启动临时测试站点和无头浏览器，模拟领取、超限、两端核对及清理。演示不依赖密钥，不调用真实模型，也不会编辑你的代码。
4. 到“E2E 场景”选择 `configured`，点“故障演示”。管理端会故意多显示一张券。展开运行记录查看实际值、截图、请求和 Trace，再点“复测失败项”恢复正常流程。
5. 选择“逐步调试”，或在步骤内勾选断点。暂停时可以检查上一步结果、变量值和页面截图，再继续执行。节点超时包含停留时间。

## 用于自己的项目

- **建流程**　顶栏加号提供空白、跨仓开发和测试模板。节点右边的连接点用于建立依赖，在下游的“上游依赖”里取消连线。拖动节点调整位置，空白画布可平移。回到未保存版本前可撤销或重做。
- **关联项目**　在 DSH 先添加工作区，在“项目关联”中分别绑定项目目录和上游。可按已登记的 package.json 依赖和指定 JSON OpenAPI 路径识别候选关系，确认后才写入。只绑定目录不会把全部仓库内容送给模型。
- **写提示词**　用 `{{input.task}}` 引用运行参数，用 `{{project.rule}}` 引用项目约定，用 `{{>goal}}` 引用其他片段。节点输出可用 `{{steps.analyze.text}}`，经过结构校验的 JSON 字段可用 `{{steps.analyze.value.note}}`。高级用法见操作手册。
- **用技能**　在“技能库”导入独立的 SKILL.md，或选中宿主发现的技能。关键词匹配、项目组合、互斥条件和工具依赖可随流程保存。宿主技能受原调用策略限制。仅导入说明文件不会复制其脚本、依赖或附件。
- **管理 MCP**　连接、账号和凭据继续由 DSH 管理。可以看状态、探测、重连、检查工具参数、调试实际调用并保存脱敏样本。回放节点不会调用 MCP，不能作为在线验证依据。
- **调用模型**　把节点执行方式切换为“DSH 智能体”，绑定工作区，选好技能和工具。默认使用宿主模型和只读工具，允许编辑时仍遵循 DSH 的权限与审批。调用模型或工具可能产生费用或副作用。对话需要审批时，用“运行记录 → 打开会话”处理。
- **做测试**　配置测试站点、角色、数据矩阵、步骤和清理。每个角色可单独指定 `baseURL`。按需登记额外站点。录制使用独立浏览器，审阅后再追加步骤。用 DSH 生成测试或分析失败需要已配置的模型。测试动作使用 Playwright 确定性执行。
- **保留经验**　从运行结果提取提示词片段或技能，修改后保存。顶栏更多菜单可以对比与恢复版本、导出模板、管理归档。

## 数据与权限

插件在 DSH 的所有者连接中工作，正式插件不额外监听端口。数据默认在 `DSH_HOME/data/dsh-flow-studio`，未指定 DSH_HOME 时在用户目录下的 `.dsh/data/dsh-flow-studio`。保留当前版与最近 19 个历史版本。运行详情和附件按运行 ID 独立存放。插件不会自动清理旧报告。

项目材料、测试截图、Trace 和原始响应可能包含敏感内容。请使用测试账号与测试数据，避免在模板中保存真实令牌、Cookie 或密码。导出模板会清除工作区路径并尽力遮盖常见凭据，分享前仍需自行审阅。生产环境不会因名称自动具备额外隔离。管理员应在 DSH 和目标服务端配置实际权限。

## 源码与命令行

在源码根目录使用 Node.js 22.16 以上版本和 npm。推荐使用 Node.js 24。浏览器测试需要本机 Chrome、Edge 或 Chromium。未安装浏览器时，在 `npm ci` 后执行 `npx playwright-core install chromium`。

```powershell
git clone https://github.com/ypn0196-netizen/dsh-flow-studio.git
cd dsh-flow-studio
npm ci
npm run build
npm run check
npm test
npm run package
```

构建后的安装文件位于 `release/1.4.1/`。可用 `npm run preview` 查看本地画布，用 Ctrl+C 结束。独立的[优惠券联调示例](./示例/领券工作流/README.md)演示两个角色、API 断言和故障回放。

### 集成测试

下列命令会创建隔离工作区。默认测试运行时为 DSH CLI 0.3.0-rc.1；桌面版 0.4.0-rc.1 可设置 `FLOW_DESKTOP=1` 和 `DSH_DESKTOP_EXE` 指向本机程序。必要时用 `DSH_TEST_NODE` 指定满足宿主要求的 Node。两个历史发布包的升级测试需要本机 `tar`、对应的旧版 tgz 及校验文件。源代码不附带旧包，缺少旧包时仅跳过这些测试。

```powershell
npm run test:ui
npm run test:library
npm run setup:harness
npm run test:integration
npm run test:links
npm run test:context
npm run test:composer
npm run test:prompts
npm run test:package
```

`npm run preview` 只在 127.0.0.1 启动开发预览，使用独立数据，不连接真实模型或宿主工具。浏览器测试默认自动寻找 Chrome、Edge 或 Chromium。需要 Firefox、WebKit 时请先按 Playwright 要求安装对应浏览器。

```powershell
node bin/flow.mjs init sample.json
node bin/flow.mjs check sample.json
node bin/flow.mjs preview sample.json --input limit=3
node bin/flow.mjs run sample.json --case configured --input limit=3
```

命令行适合本地拼装、回放和测试。真实智能体、在线 MCP 和人工确认留在 DSH 中运行。CLI 对额外测试站点要求显式 `--allow-origin`。报告目录含 `run.json`、`report.html`、`junit.xml` 和附件。成功退出码为 0，测试失败为 1，输入或预检错误为 2。

## 卸载

在 DSH 插件页停用或移除“开发编排”，重启后入口消失。不会自动删除工作流或报告。需要迁移时先备份上述数据目录。

## 参与开发

欢迎通过 Issues 或 Pull Requests 报告问题、补充测试或改进插件。请说明 DSH 和操作系统版本、复现步骤、预期与实际结果。提交前请移除凭据、聊天原文、个人路径和真实业务数据。

## 许可

项目原创代码采用 [MIT 许可证](./LICENSE)。随包分发的第三方组件请参见 [NOTICE.md](./NOTICE.md) 和 `dist/ThirdPartyNotices.txt`。
