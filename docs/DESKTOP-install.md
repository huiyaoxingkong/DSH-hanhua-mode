# 安装到 DSH 桌面版（0.3.0-rc.1 / 0.2.x）：装法、再适配记录与回滚

> 适用：官方 **DeepSeek Harness 桌面版**。**最新一轮复验**：桌面版与随包内核包均为 `0.3.0-rc.1`，解包布局
> `<app>\resources\app\dsh\node_modules`，Node `24.22.3`（内置运行时）；
> `DSH_HOME=C:\Users\lihao\.dsh`（junction → `D:\DeepSeekHarnessData\dsh-home`），`DSH_PROFILE=desktop`。
> 0.3.0 变更与验证证据见 [UPGRADE-0.3.0-rc.1.md](UPGRADE-0.3.0-rc.1.md)；本文第 3 节起是 0.2.x 的适配历史。
> 脚本：[`tools/install-hanhua-desktop.mjs`](../tools/install-hanhua-desktop.mjs) ·
> [`tools/entry-yaml.mjs`](../tools/entry-yaml.mjs) ·
> [`tools/sync-standard-template.mjs`](../tools/sync-standard-template.mjs) ·
> [`tools/validate-declaration.mjs`](../tools/validate-declaration.mjs) ·
> [`tests/final-check.ps1`](../tests/final-check.ps1)

## 1. 装法（三条命令）

```powershell
cd D:\Games\汉化模式\DSH-hanhua-mode
$node = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
& $node tools\sync-standard-template.mjs        # 1) 从当前安装取随包 standard（支持解包布局；升级 DSH/Purge 后先跑）
& $node tools\install-hanhua-desktop.mjs        # 2) 装插件 + 从实际模板派生声明 + 仅替换自己的托管块（幂等）
& $node tools\validate-declaration.mjs "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" `
    --kernel "D:\Users\lihao\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\node_modules"  # 3) 对真内核校验声明
```

然后**重启桌面版** → 新建会话 → 预设选「汉化模式」→ 应有 11 个工具
（`hanhua_scan/parse/translate/qa/glossary/export/config/ocr/media/usage/workbench`）。
若 profile 启用了 `@deepseek-ai/dsh-cua-bundle`（Computer Use），该预设还会自动得到 `cua_run_code`；它不在上面的声明模板里逐行写，验收方法见 [CUA汉化测试方案](CUA汉化测试方案.md)。

**Purge 共存注意**：dsh-purge 会就地修补随包 standard；安装器读取实时模板并把这些标记静态化继承，`profile` 中 Purge 的权限/提示覆盖行逐字保留。更新 DSH 或 Purge 后，重跑 `sync` → `install`（或直接 `install`，它总是读实时模板）→ `node tests\purge-compat.mjs`。完整自检用 `node tests\run-all.mjs`，交付前终检用 `powershell -File tests\final-check.ps1`。

## 2. 装了什么

| 路径 | 作用 |
| --- | --- |
| `<DSH_HOME>/hanhua/plugins/hanhua/index.js` | 汉化引擎插件（11 个工具） |
| `<DSH_HOME>/hanhua/plugins/hanhua/engine/{host,client}.js` | 「汉化工作台」动态包两半（`hanhua_workbench` 用） |
| `<DSH_HOME>/hanhua/plugins/hanhua/node_modules/{iconv-lite,safer-buffer}` | 自带编码依赖：桌面内核封在 `app.asar` 内，子进程 `require` 不到 |
| `<DSH_HOME>/hanhua/cordis.patch.yml` | 预设声明 `preset-hanhua`（随包 standard 派生 + 汉化 persona + 本地引擎行） |
| `<DSH_HOME>/hanhua/package.json` | bundle 清单，可用官方 `plugin_manager install_bundle` 安装 |
| `<DSH_HOME>/profiles/desktop/cordis.patch.yml` | **实际生效处**：带标记的声明块（其它行原样保留） |

## 3. 本轮（「汉化模式 运行失败」）根因与修复

### A. 根因一：声明里的 `!!js` 依赖 Loader 的 `baseUrl`，在 profile 里必然失败

0.2.2 的随包 standard 把 `skill-filesystem` 的自定义 skills 目录写成表达式：

```yaml
- id: skill-filesystem
  name: '@deepseek-ai/dsh-skill-filesystem'
  config:
    customSkillDirs:
      - !!js process.getBuiltinModule('node:path').join(
          ... createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json') ..., 'skills')
```

`baseUrl` 由 Loader 的 Include 插件设为**该行所在组合文件的目录**。随包预设的 baseUrl 在 app 内，
能解析到内核包；而「汉化模式」的声明在我们写进 **profile 的 `cordis.patch.yml`**，baseUrl 是
`file:///C:/Users/lihao/.dsh/profiles/desktop/` —— 实测：

```
createRequire('file:///C:/Users/lihao/.dsh/profiles/desktop/').resolve('@deepseek-ai/dsh-agent-preset/package.json')
  → MODULE_NOT_FOUND
createRequire('file:///<app>/resources/app/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/').resolve(...) → OK
```

表达式求值抛错 → 该行不激活 → 激活审计判定整份预设失败 = 用户看到的**运行失败**（0.2.0/0.2.1 没有这个
表达式，所以是 0.2.2 才出现）。

### B. 修复：安装器在**生成期**把 `!!js` 静态化

`tools/install-hanhua-desktop.mjs` 不再对模板做文本替换，而是：解析随包模板（对象树）→ 用**内核目录**
作为 `baseUrl` 求值每个 `!!js` → 写成静态字面量 → `yaml.dump` 出声明。效果：

- `customSkillDirs` 变成 app 内的**绝对路径**（`…\resources\app\dsh\node_modules\@deepseek-ai\dsh-agent-preset\skills`）；
- `tool-office` 等行的 `disabled` 变成字面量 `true`/`false`（`ctx.get('profileContext')` 在生成期为未知 → 保守禁用）；
- 声明里不再有任何 `!!js`，**不依赖运行时 baseUrl/ctx**，profile 里也不会再求值失败。

### C. 附带加固：单行/单工具失败不再致命

- 安装器：行名在当前内核解析不到 → 自动 `disabled: true` 并在安装输出里报告，其余行照常激活；
- 插件（`engine/src/static-tail.js`）：每个工具与提示片段**各自** `try/catch` 注册，单个失败只写
  `[hanhua] … 注册失败（其余工具照常可用）` 日志，不再中断 `apply`（此前一个工具 schema 不被接受就会
  让整行插件失败）。

### D. 工具随新布局更新

- 内核现在是**真实目录**：`sync-standard-template.mjs` 优先读 `<app>/resources/app/dsh/node_modules/…`，
  没有才回退 asar；`install-hanhua-desktop.mjs` 自动探测该目录（`--kernel` / `HANHUA_MODULES` 可覆盖）；
- 测试默认内核路径同步指向该目录，**不再需要 434 MB 的 `.kernel-*` 解包缓存**。

### E. 根因二：`{{cwd}}` 在 0.2.2 已不是提示变量（严格插值直接抛错）

用户重启后再次运行失败，报：

```
unknown prompt variable "{{cwd}}" in section "deployment:persona-suffix"; registered variables: provider, model
```

- 0.2.2 只由 `dsh-agent-loop` 注册了 `provider`、`model` 两个提示变量，**`cwd` 已移除**；
  而 `systemPrompt` 的插值是**严格模式**：未注册的 `{{name}}` 直接抛错 → persona suffix 渲染失败 → 本轮失败。
- 修复：
  1. persona 文案**不再依赖任何提示变量**（suffix 改为「当前工作目录就是汉化项目根目录…」，prefix 只保留
     已注册的 `{{model}}`）；
  2. 安装器新增 `registeredPromptVariables()`：扫描内核里 `ctx.systemPrompt.variable("…")` 的**实际注册表**，
     对声明里任何未注册的 `{{var}}` 自动替换成文字并报告（不再写死白名单）；
  3. 插件提示片段（`tool:hanhua`）改为 `interpolate: false` —— 纯静态指南不该被当模板；
  4. `validate-declaration.mjs` 增加**严格插值检查**：声明里出现未注册变量直接判失败，防止再犯。

## 4. 历史：上轮（0.2.1 → 0.2.2）修复回顾

### A. 声明里有一行在新内核**无法解析** → 整份预设挂载失败（致命）

`@deepseek-ai/dsh-tool-subagent-control` 在 0.2.2 **删掉了 `./list-agents` 子路径导出**（随包
standard 也同步删除了 `tool-subagent-list-agents` 行），而 0.2.1 模板派生的「汉化模式」声明里仍有：

```yaml
- id: tool-subagent-list-agents
  name: '@deepseek-ai/dsh-tool-subagent-control/list-agents'
```

校验器实测：`Package subpath './list-agents' is not defined by "exports"` → 该行 `never started`
→ 整份预设回退。修复：刷新模板后重新派生声明，该行消失（顶层行 23 → 24：去 1 行、加 `tool-office`）。

### B. 随包 standard 组合再次变化（功能对齐）

0.2.2 的 standard 新增/变更：

- 新行 `tool-office`（`@deepseek-ai/dsh-tool-office`，`disabled: !!js "!ctx.get('profileContext')"`）；
- `tool-fs` 新增 `applyPatch: false`；
- `skill-filesystem` 新增 `customSkillDirs: [...]`（含 `!!js` 表达式，用 `baseUrl` 解析包内 skills 目录）；
- `tool-subagent` 的配置键改为 `interrupt/modelSelection/modelDiscovery`（旧 `modelSelectionSettings` 退役）；
- 删除 `tool-subagent-list-agents` 行。

修复：`tools/sync-standard-template.mjs` 从当前 `app.asar` 刷新模板（带行级差异 + `--check` 门禁），
声明重新派生，上述键/行自动跟随。

### C. 测试脚手架：0.2.2 起 `ToolRuntime` 不再自带执行器

0.2.2 把 `dsh-tools` 的 `mode` 配置改为 `z.never()`（「Removed. Mount a native or PTC tool executor instead.」），
提示词组装与派发都要求组合里挂执行器（真实部署由 `dsh-base` 挂 `@deepseek-ai/dsh-tool-executor-native`）。
否则 `systemPrompt.assemble()` 抛 `The selected tool executor is unavailable`。

修复：`tests/harness.mjs`、`tests/v2-e2e.mjs` 在挂 `ToolRuntime` 后按**存在性**挂载
`@deepseek-ai/dsh-tool-executor-native`（旧内核没有该包，自动跳过，保持向后兼容）。

### D. 校验器：按 Loader 规则求值 `!!js`

0.2.2 模板把 `customSkillDirs`、`tool-office.disabled` 写成 `!!js` 表达式。`validate-declaration.mjs`
现在复刻内核 `cordis-plugin-loader` 的求值方式（`new Function('ctx','expr','with(ctx){return eval(expr)}')`，
提供 `baseUrl` 与最小 `ctx` 桩），先求值再做 Config 校验；求值失败会以告警列出而不是误报挂载成功。

### E. 容器类环境差异

`cordis` 4.0.5 → 4.1.0、`schemastery` 3.18.5 → 3.19.0 属次版本跳变，但插件只用到
`ctx.tools.register` / `systemPrompt.section` / `fs` / `subprocess` / `sandboxPolicy` 这些稳定面，
实测无回归（见 §5）。

## 5. 实测结果（真内核 0.2.2-rc.5，解包布局）

| 检查 | 结果 |
| --- | --- |
| 模板漂移（`sync-standard-template --check`） | PASS（模板 == 随包 standard） |
| 已安装声明逐行校验（24 顶层行 / 33 行含组内；全部 `!!js` 已求值） | **0 失败**，可挂载 |
| 插件真机集成 `harness`（真实 fs/sandboxPolicy/subprocess/systemPrompt/tools/**executor**/web） | **20/20 通过**（含 Shift-JIS、UTF-16LE、Marshal 回写与 `.bak` 逐字节） |
| v2 端到端 `v2-e2e`（字幕/EPUB/漫画/艺术字/图片字体 OCR/账本，本地 mock API） | **50/50 通过** |
| MZ 实战反馈 `mz-e2e`（脚本字面量/模板/插件参数/字体 cmap/覆盖率/stale 导出/失败批不落盘） | **32/32 通过** |
| 载体扫描辅助 `scan.test`（占位符白名单/字面量偏移/插件参数回写/cmap） | **9/9 通过** |
| 全量自检 `run-all` | **11 通过 / 0 失败 / 3 跳过**（跳过项为 0.1.x 包装版专属用例） |
| `final-check.ps1` 终检（模板/生成物/声明/全量/安装一致性） | **全部阶段通过 ✅** |
| 安装前后「块外行」比对 | 完全一致；应用写入的设置行（`ui-settings-general` / `ui-theme` / `plugin-market` 等）全部保留；重复安装幂等 |
| 声明内 `!!js` 残留 | **0 处**（`customSkillDirs` 已是 app 内绝对路径；`disabled` 已是字面量） |
| 插件逐工具容错 | 任一工具/片段注册失败只写日志，其余工具照常（`engine/src/static-tail.js`） |
| 仓库 ↔ 已安装 | `index.js` / `engine/host.js` / `engine/client.js` / iconv 依赖 **全部 SAME** |

### 历史：上轮（0.2.0 → 0.2.1）修复回顾

- 派生模板漂移（+`time-context`/`tool-schedule`/`tool-plugin-market`，−`ralph`/`codex`/`claude-code`，persona 去 `suffix`）；
- 安装器改为**结构化合并**：应用会把设置行插进标记区间，旧的「整段替换」会误删（实测删过 `ui-settings-general`）。

## 6. 内核再升级时的固定流程

```powershell
# 1) 解出内核（校验与本地集成测试要用）
& $node tools\asar-read.mjs extract "D:\Users\lihao\AppData\Local\Programs\DeepSeek Harness\resources\app.asar" `
    dsh/node_modules "D:\Games\汉化模式\.kernel-<version>\node_modules"
# 2) 刷新模板（会打印行级差异）
& $node tools\sync-standard-template.mjs
# 3) 重装 + 校验
& $node tools\install-hanhua-desktop.mjs
& $node tools\validate-declaration.mjs "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" --kernel "D:\Games\汉化模式\.kernel-<version>\node_modules"
# 4) 全量自检
$env:HANHUA_MODULES = "D:\Games\汉化模式\.kernel-<version>\node_modules"
& $node tests\run-all.mjs
```

> 判定标准：第 3 步必须 0 失败；第 4 步必须 0 失败。**声明与内核强绑定**，换内核必须重跑 1–3。

## 7. 回滚 / 卸载

```powershell
# 恢复安装前的 profile 组合（安装器保证该备份不含汉化块）
Copy-Item "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml.hanhua-backup" `
          "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" -Force
Remove-Item "$env:USERPROFILE\.dsh\hanhua" -Recurse -Force
```

## 8. 仍未解决 / 只能由用户确认

- **在线翻译 API 兜底**：内核 `ctx.web.fetch` 只接受 `url`、provider 硬编码 GET，插件发出的 POST 主体不会被发送（词典/缓存路径不受影响）。
- **工作台面板**：host 侧链路（`dynamicCordisRunner.define/run` + `workbench.*` RPC）可用；「点批准 → 设置页出现面板」需在应用里确认。
- **预设是否出现在选择器里**只能由重启后的真实会话确认（`validate-declaration` 保证声明与每行 Config 合法，不等于 GUI 已渲染）。
