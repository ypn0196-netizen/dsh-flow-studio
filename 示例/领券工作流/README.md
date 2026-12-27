# 跨项目联调示例 · 优惠券限领

这份样例让你先体验一件事。只改变一个业务参数，各项目收到的提示词、测试操作次数和预期值会一起改变。

- **可实际运行的部分**　从本地 JSON 清单找出受影响项目，排序流程节点，拼装提示词，检查 Skill 和工具依赖，用 Playwright 打开两个本地页面并核对 API。
- **用示例数据表示的部分**　项目关系、技能来源和 MCP 可用性来自 `resources.json`。没有连接 DeepSeek Harness、调用模型、加载真实 Skill、探测 MCP 服务器或修改其他仓库。两个页面和接口由一个临时测试服务提供，使用不同的浏览器上下文和模拟角色，不含真实登录系统。

## 快速体验

在当前目录运行。使用 Node.js 20 或更新版本。示例默认使用本机 Chrome。

```powershell
npm ci
npm run preview
npm run check
npm test
```

- `npm run preview` 不需要浏览器或安装额外依赖。查看项目顺序、各节点选中的 Skill、允许的 MCP 工具、展开后的提示词与测试步骤。
- `npm run check` 检查依赖图、变量绑定、工具限制和测试规则。
- `npm test` 真实执行限领一张、两张两组用例。每条用例启动一个仅监听本机的临时服务，结束后关闭。
- `npm run report` 在本机打开正常测试报告。故障演示报告用 `npm run report:fault`。看完可用 Ctrl+C 关闭报告服务。

若使用 Edge，先在当前 PowerShell 执行 `$env:DEMO_BROWSER = 'msedge'`。使用 Playwright 自带 Chromium 时，先运行 `npx playwright install chromium`，再设 `$env:DEMO_BROWSER = 'chromium'`。

## 从哪儿改编排

| 文件 | 可以做的实验 |
| --- | --- |
| [workflow.json](./workflow.json) | 修改 `cases` 的 `limit`，增删提示词片段，调整 `needs`、Skill、工具列表和 E2E 步骤 |
| [resources.json](./resources.json) | 查看项目消费关系和可用工具。把 `cases.read.available` 改为 `false`，预检会指出 `regression` 缺失对应工具 |
| [preview.cjs](./preview.cjs) | 查看变量展开、项目影响分析、节点排序和预检逻辑 |
| [coupon.spec.cjs](./coupon.spec.cjs) | 查看 Playwright 如何运行每个动作，收集证据并清理测试数据 |
| [fixture.cjs](./fixture.cjs) | 查看临时接口服务、活动数据以及故障注入方式 |

例如在 `cases` 数组中追加 `{ "id": "three", "limit": 3 }`，运行 `npm run preview` 和 `npm test -- --grep three`。提示词会指出第 4 次领取应被拒绝，测试会依次期待 201、201、201、409，再核对两端计数均为 3。示例允许的上限参数为 1 至 20。

## 测试怎样编排

1. `createCampaign` 创建一条隔离活动。返回的 ID 传入用户页面、管理页面和查询接口。
2. `openShop` 检查初始数量。买家身份与管理员身份使用两个独立浏览器上下文。
3. `claim` 使用 `repeat` 绑定限领数。每次点击同时核对响应码、接口计数、页面消息和页面计数。
4. 再执行一次 `claim`，预期超限返回 409，计数保持不变。
5. 相邻且 `parallelGroup` 相同的 `checkAdmin` 和 `checkApi` 并行运行。一个失败时仍等待另一个结果，方便定位两端差异。示例禁止并行领取。
6. `deleteCampaign` 放在清理路径。成功、断言失败时都会尝试删除，并用查询返回 404 确认数据已清理。临时服务随后关闭。

此处的节点、动作名和 JSON 格式仅属于这个示例。新增浏览器动作时需要同时补充动作实现和预检规则。示例不执行任意配置脚本。

## 复现一次可定位的故障

下面的命令仅让测试管理端的计数多一张，用户端和独立 API 保持正常。**该次测试预期失败**，用来确认错误不会被漏掉。

```powershell
$env:DEMO_FAULT = 'admin'
try {
    npm test -- --grep two
} finally {
    Remove-Item -LiteralPath Env:\DEMO_FAULT -ErrorAction SilentlyContinue
}
```

- 正常运行后执行 `npm run report`，应看到两组用例均通过。
- 演示故障后执行 `npm run report:fault`，应看到管理端预期 2、实际 3，独立 API 返回 2。可结合请求记录区分是页面渲染还是服务响应导致。
- 逐步数据在 `results/fault/` 对应用例的 `steps.json`，同目录有失败截图和 `trace.zip`。使用 `npm run report:fault` 查看完整附件和 Trace。两类运行分别写入 normal 和 fault，同类重跑会刷新自己的报告。

正常开发中，建议 DSH 根据失败步骤和证据提出补丁，再由相同的用例做回归验证。故障注入仅用于本样例。
