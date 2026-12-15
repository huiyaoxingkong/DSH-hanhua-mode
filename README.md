# DSH-hanhua-mode · 汉化模式

面向 DSH（DeepSeek Harness）的**多媒体汉化专家模式**：游戏文本、视频字幕、电子书、漫画与图片艺术字，
一条龙完成扫描 → 解析 → OCR（图片）→ 术语词典翻译 → 在线 API 兜底 → QA 质检 → 按原格式/原编码二进制回写。

**v2.3.0 适配 DSH `0.3.0-rc.1`**：

- 随包 standard 模板同步（`tool-cordis`、`tool-document`，移除已下线的 `tool-office`），修复旧声明在 0.3.0 上整份预设挂载失败。
- 安装器/校验器兼容 `cordis-plugin-include` 新 API `parseEntryYaml`/`stringifyEntryYaml`，仍保留旧内核回退；真实内核回归支架改挂原生根注册表。
- **Purge 共存**：从当前实际安装的随包模板派生，继承 Purge 的提示层修补标记；安装器只替换自己的托管块，profile 中 Purge 的权限/提示覆盖配置逐字保留。
- **对白保真**：默认翻译契约要求完整保留原作语气、强度与人物口吻，不擅自删改或弱化；`translationBrief` 可写作品风格与固定称谓；上游若返回拒答式文字或省略号/星号删改，整批拦截、不落盘、纠正后重试，换正常模型后可从 pending 续翻。
- **可选电脑操作验收**：会话提供 `cua_run_code` 时，可在隔离测试副本上启动真实游戏，按 [CUA 汉化测试方案](docs/CUA汉化测试方案.md) 检查中文显示、字体、截断与交互并留截图。CUA 由 DSH 的 `@deepseek-ai/dsh-cua-bundle` 提供，不属于 `hanhua_*` 工具，也不放进插件的 `inject`。

**v2.0.0 新增**：视频字幕、电子书（EPUB/HTML/PDF）、漫画（CBZ/ZIP/图片）三类载体，
以及一个**省 token 的 OCR 组件**——本地 Windows OCR 优先，只有本机搞不定的（中文描边艺术字、
日文假名）才升级到多模态模型，并按图像哈希缓存。

**v2.2.0 新增（RPG Maker MZ 实战反馈修复）**：直接来自一次完整商用级 MZ 汉化
（7836 条文本 / 36 个 data JSON / 434 个脚本块 / 三平台实机验证）暴露的 13 项不足，逐条修根因：

- **提取建模补齐**：401/405 对话框正文、355/655 脚本块的字符串字面量与**模板字符串字面片段**
  （带偏移、可原位回写，`${}` 表达式不参与翻译）、`js/plugins.js` 的插件参数、`js/plugins/*.js` 的显示文本、`*.md` 文档；
  每条带 `escapeLayer`（text / script）与 `confidence`。
- **不再写坏数据**：导出以盘上的译文为基准重新对齐，只写「译文非空且确实翻译过」的条目，原文被手工改过则标 `stale` 跳过
  （旧版会用进程内旧缓存覆盖手工修复）；翻译失败批**不落盘**、每批成功即增量落盘、`dryRun` 只估算 token。
- **占位符改白名单**：`\nThank you` 不会再被 `\\[A-Za-z]+` 吞成占位符；术语表单单词条目只做完全匹配
  （`No longer available` 不会再变成 `否 longer available`）。
- **scan 体检**：插件对 `fs`/`path.parse`/`readdirSync` 的依赖表 + mod 加载器可移植性（附 manifest 加载器模板）、
  字体 cmap 的 CJK 覆盖检查（汉化后「全是方块」的根因）、`img/system` 图片文字提示。
- **QA 覆盖提取完整性**：`hanhua_qa` 的 `coverage` 重扫文件，列出「文件里还有英文却没进条目」的串。

详见 [实战反馈与修复记录](docs/FIELD-NOTES-RPGMakerMZ实战反馈.md)。

**v2.1.0 新增**：**图片字体**（游戏把字做成图片、一个词由多张小图拼成）的 OCR **关联**——
先按「文件名序号序列 / 同图同行碎片」把碎片分组、拼接成一条再整体识别，得到语义完整的词组
（而不是 `New`/`Ga`/`me` 碎片），译文才通顺；导出时整句画在锚点碎片、其余碎片擦空。
详见 [v2 多媒体与 OCR](docs/V2-多媒体与OCR.md#23-图片字体先关联再识别v21)。

## 支持的载体与格式

| 载体 | 文件格式 | 说明 |
| --- | --- | --- |
| 游戏·通用文本 | JSON / CSV / TSV / PO / INI / TXT / YAML / RenPy | 通用结构解析，按路径/行列/行回写 |
| 游戏·RPG Maker MV / MZ | `data/*.json`、`Map*.json`、`System.json`、`CommonEvents.json` | 地图事件对话(101/401)、选项(102/402)、注释(408)、数据库条目、System 术语 |
| 游戏·RPG Maker XP / VX / VX Ace / mkxp-z | `.rxdata` / `.rvdata` / `.rvdata2`（Ruby Marshal 4.8） | 纯 JS Marshal 读取/写回（保留符号/对象/链接结构）；`Scripts.*` 自动跳过 |
| 游戏·krkr / KAG | `.ks` / `.tjs` / `.scn` / `.csv` / `.txt` | 自动识别 UTF-16LE(BOM)/UTF-16BE/UTF-8/Shift-JIS/GBK；按原编码回写 |
| **视频字幕** | `.srt` `.vtt` `.ass` `.ssa` `.lrc` `.sub` `.smi` | 只换正文，**时间轴/样式/Comment/顺序原样保留**；ASS 覆写标签用 `⟦n⟧` 占位符保护 |
| **视频内嵌字幕轨** | `.mkv` `.mp4` … | `hanhua_media action=subs-extract` 抽取 → 翻译 → `subs-mux` 回封（需本机 ffmpeg） |
| **电子书** | `.epub` | 按 opf spine 顺序遍历 XHTML，整包重打包（`mimetype` 仍第一个且 store） |
| **电子书** | `.html` `.xhtml` | 文本节点抽取/回写（跳过 script/style），HTML 转义安全 |
| **电子书** | `.pdf` | 文本层（FlateDecode + Tj/TJ + ToUnicode）→ 译文对照输出；扫描件走 OCR |
| **漫画 / 图片艺术字** | `.cbz` `.zip` 图包、图片目录、`.png` `.jpg` `.webp` `.bmp` `.gif` `.tga` `.dds` | 区域检测 → OCR → 翻译 → **擦除原文并按框自动排版译文**回写图片/漫画包 |
| **图片字体**（用图片代替字体） | 同目录的编号小图（`btn_newgame_0.png`…）、同一张图里被间隙分开的碎片 | **先关联再识别**：按文件名序号序列 / 同图同行碎片分组 → 拼接成一条 → 整体 OCR 成**一个语义单元** → 整句翻译 → 译文画在锚点碎片、其余碎片擦空 |

## 安装

### A. 桌面版（0.3.0-rc.1，兼容 0.2.x 的声明式安装器）

`$DSH_HOME/.agent-presets/` 目录式预设已被内核废弃，预设现在是 profile 组合里的一行声明：

```powershell
node tools\sync-standard-template.mjs            # 从当前 app.asar 刷新派生模板（升级内核后先跑）
node tools\install-hanhua-desktop.mjs            # 复制插件 + 写声明 + 结构化合并 profile patch（幂等）
node tools\validate-declaration.mjs "$env:USERPROFILE\.dsh\profiles\desktop\cordis.patch.yml" `
  --kernel "D:\Games\汉化模式\.kernel-0.2.1\node_modules"    # 校验声明可挂载
```

脚本会把 `preset/plugins/hanhua/` 整棵树（含自带的 `node_modules/iconv-lite`）装到
`<DSH_HOME>/hanhua/`，并由**当前安装的随包 standard**（若已被 Purge 修补则一并继承）派生「汉化模式」声明。
**重启 DSH 后**新建会话即可选到「汉化模式」（11 个 `hanhua_*` 工具；若 profile 启用了 Computer Use，还会自动获得 `cua_run_code`）。
合并只改自己的托管块，**应用与 Purge 写入的其它设置行逐字保留**。
完整说明与升级步骤见 [桌面版安装说明](docs/DESKTOP-install.md)。

### B. 旧内核（0.1.6-alpha.2）目录式预设

1. 打开 `${DSH_HOME:-~/.dsh}/.agent-presets/`
2. 把仓库的 `preset/` 目录复制为 `<预设根>/hanhua/`（`agent.cordis.yml` 与 `preset.yml` 在该目录下）
3. 新建会话选择「**汉化模式**」

> `preset/agent.cordis.yml` 里挂载了本地插件：`name: ./plugins/hanhua/index.js`（相对预设目录解析）。
> 插件消费 host 的 `tools/systemPrompt/fs/web/sandboxPolicy/subprocess` 服务，不提供任何服务，无需 isolate realm。

## 工作流

```
游戏文本：hanhua_scan → hanhua_parse → hanhua_glossary → hanhua_translate → hanhua_qa → hanhua_export
图文载体：hanhua_scan → hanhua_ocr   → hanhua_translate → hanhua_qa → hanhua_export（擦字 + 排版回写）
视频字幕：hanhua_media subs-extract → hanhua_scan/parse → hanhua_translate → hanhua_export → subs-mux
图片字体：hanhua_scan（看 imageFont 提示）→ hanhua_ocr（碎片自动关联+整体识别）→ hanhua_translate → hanhua_export（锚点碎片画整句、其余擦空）
```

浏览器面板（**设置 →「汉化工作台」**）是同一套引擎的第二入口：先在会话里执行
`hanhua_workbench action=install` 装载动态包，再到 Cordis 面板点「仅允许此版本」；
步骤、生命周期与排错见 [装载与使用说明](docs/WORKBENCH-0.1.6.md)。

## 工具（11 个）

| 工具 | 说明 |
| --- | --- |
| `hanhua_scan` | 扫描并按 `game/subtitle/ebook/image/comic/video/doc` 分类（返回 `kinds`）；发现「一串编号小图」提示 `imageFont`；另给 `compat`（插件 Node API 依赖 / mod 加载器）、`fonts`（CJK 字形覆盖）、`systemImages` 与 `hints` 体检结论 |
| `hanhua_parse` | 提取游戏文本 / 字幕 / 电子书 / 文档条目：含 401/405 正文、355/655 脚本字面量与模板片段（`escapeLayer`）、`js/plugins.js` 参数、文档 `*.md`；失败文件列在 `errors`，低置信脚本字面量计在 `lowConfidence` |
| `hanhua_ocr` | **OCR 组件**：图片、漫画页、图片艺术字、**图片字体**（碎片先关联再识别）→ 带坐标的文本条目；本地引擎优先、视觉兜底、页面/词组两级哈希缓存、预算限量 |
| `hanhua_translate` | 词典/缓存优先，未覆盖的批量走在线 API；智能跳过 + 语境去重 + 分批；失败批重试后**不落盘**（保持 pending），每批成功即增量保存；`dryRun` 只估算 token |
| `hanhua_qa` | 占位符白名单（含 `⟦n⟧`）、换行、首尾空格、长度比例、漏译；`coverage` 给出**提取覆盖率**（文件里还有英文却没进条目） |
| `hanhua_glossary` | 词典/术语表（完全匹配 > 多词条目词边界子串 > 正则）；单词条目只做完全匹配，`list` 回显 `kind`/`matchMode` |
| `hanhua_export` | 回写：文本/字幕/EPUB/图片/脚本/插件参数；`inplace`（自动 `.bak`）或 `out`；只写已翻译条目（`onlyIfTranslated`，默认 true），返回 `entries{willWrite,skippedUntranslated,skippedMissing,stale}` |
| `hanhua_media` | 字幕轨抽取/回封、EPUB 解包/打包、`probe` 报告本机能力 |
| `hanhua_usage` | token 账本：API/视觉调用与 token 用量、缓存命中、去重、跳过（可 reset） |
| `hanhua_config` | 读取/修改全部配置（get 会遮蔽 apiKey） |
| `hanhua_workbench` | 装载/查看/停止浏览器工作台面板 |

## 配置（hanhua_config）

| 字段 | 说明 |
| --- | --- |
| `root` | 项目根目录 |
| `apiUrl` / `apiKey` / `model` | OpenAI 兼容 chat/completions 接口（翻译） |
| `visionModel` | 多模态模型（图片艺术字/日文 OCR 兜底），默认 `glm-4v-flash` |
| `targetLang` / `sourceLang` | 目标/源语言 |
| `rgssEncoding` / `krkrEncoding` / `subtitleEncoding` | RGSS / krkr / 字幕文本编码，默认 `auto` |
| `iconvPath` | iconv-lite 绝对路径（桌面安装已自带，通常无需配置） |
| `apiChunk` | 在线 API 每批条数（默认 40，1–100）；越大越省提示词开销 |
| `translationBrief` | 可选的作品风格、人物口吻、关系与固定称谓（最长 2000 字）；与默认可选保真契约一起进入翻译提示。对白保真默认开启，上游空译文、明显拒答或纯省略号/星号删改会被拦下并保持 pending |
| `ocrEngine` / `ocrLang` / `ocrBudget` / `ocrMaxImages` / `ocrLayout` | OCR 引擎链、语言、每次视觉预算（默认 8，0=只用本地）、单次处理页数、布局模式 |
| `typesetFont` | 漫画/艺术字排版字体；留空自动挑可用中文字体 |
| `imageFontGrouping` / `imageFontMinParts` / `imageFontPhraseGap` / `imageFontGap` / `imageFontMaxParts` | 图片字体关联：模式（auto/filename/none）、最少碎片数（2）、同行词组切分阈值（2.5×行高）、拼接间距（2px）、单组成员上限（8） |
| `scriptMinConfidence` / `apiRetries` | 脚本字面量送翻译的置信度下限（0.2）、单批翻译失败重试次数（2） |
| `compatScan` / `fontCheck` | scan 时检查插件 Node API 依赖与 mod 加载器、检查字体 CJK 字形（默认都开） |
| `pythonPath` / `powershellPath` / `ffmpegPath` / `ffprobePath` | 外部工具路径（缺省自动探测） |

## Token 优化

在保证译文质量的前提下尽量少消耗 token（在线 API token + 对话上下文 token）：

| 机制 | 说明 |
| --- | --- |
| 智能过滤 | 无字母（纯数字/符号）或中日韩占比 ≥ 50% 的条目直接跳过（`method=skip`），不产生 API 调用 |
| 语境去重 | 相同原文 + 相同语境只翻译一次，其余复用首条译文 |
| 语境标签压缩 | API 请求按紧凑的 `[语境, 原文]` 对发送（名称/选项/地图对话/字幕/气泡/艺术字…） |
| 分批 | 按 `apiChunk` 分批，单次提示词开销可控 |
| **本地 OCR 优先** | 中文/英文常规字用 Windows 内置 OCR，**零 token**；只对「本地识别不可信」的区域调视觉模型 |
| **OCR 哈希缓存** | 页面内容 sha256 为键，重复运行 0 调用；部分完成的页面只补没做完的区域 |
| **裁剪去重** | 同图同框只识别一次 |
| **图片字体先关联** | 把碎片拼成一条后**一次** OCR 出一个词组，而不是 N 个碎片各识别一次（还会各自触发视觉兜底） |
| **脚本降噪** | 355/655 字面量按置信度过滤（`scriptMinConfidence`），代码符号不送翻译但会计数 |
| **视觉批量 + 预算** | 一次请求 ≤4 张裁剪图摊薄提示词；`ocrBudget` 限制每次最多看几张，超出的留到下次 |
| 紧凑预览 | 所有工具只返回 ≤20 条预览 + perFile 统计，翻译预览仅含实际变更条目 |
| 账本 | `hanhua_usage` 给出 API/视觉 token 用量与各项节省计数，可复核「省 token」是否真的生效 |

v2 端到端测试（50 项断言）实测：20 个条目中 4 个走本地 OCR、3 个智能跳过、3 个语境去重，
只有真正需要模型的才花 token；整轮 API+视觉合计 1144 token。

## 内核版本兼容

| 内核 | 状态 | 说明 |
| --- | --- | --- |
| `dsh 0.3.0-rc.1`（桌面版 0.3.0-rc.1，解包布局） | ✅ 已适配并验证 | standard 换 `tool-cordis`/`tool-document`、移除 `tool-office`；YAML `!!js` 改走新解析 API；真实内核测试改挂 `dsh-tool-registry-native` 并用 `getAll()+projectToolSchema()`；继承 Purge 标记并跑 `purge-compat`、`fidelity-e2e` |
| `dsh 0.2.2-rc.5`（桌面版 0.2.2-rc.5，可解包布局） | ✅ 已适配并验证 | 声明改为**生成期静态化** `!!js`：0.2.2 的 `skill-filesystem.customSkillDirs` 用 Loader 的 `baseUrl` 解析内核包，随包预设能解析、写在 profile 里的声明必然 `MODULE_NOT_FOUND`（这就是「汉化模式 运行失败」的根因）；另移除已删除的 `tool-subagent-list-agents` 行、随新版键（`tool-office`/`applyPatch`/`tool-subagent` 新键）；插件逐工具容错；`run-all` 全绿（`harness` 20/20、`v2-e2e` 50/50、`mz-e2e` 32/32） |
| `dsh 0.2.1-rc.3`（桌面版 0.2.1-rc.2 随包） | ✅ 已适配并验证 | 组合新增 `time-context`/`tool-schedule`/`tool-plugin-market`，移除 `ralph`/`codex`/`claude-code` 行 |
| `dsh 0.2.0-rc.2`（桌面封装） | ✅ 已适配并验证 | 声明式预设 + 插件自带 iconv-lite |
| `dsh 0.1.6-alpha.2` | ✅ 已适配并验证 | 目录式预设 + `dynamicCordisRunner` 自装工作台 |
| `dsh 0.1.1-rc.2` 及更早 | ⚠️ 未回归验证 | 组合文件已随新版 standard 对齐，旧内核上未再实测 |

审计与验证材料：

- [v2 多媒体与 OCR（功能与限制）](docs/V2-多媒体与OCR.md)
- [DSH 0.3.0-rc.1 适配与验证记录](docs/UPGRADE-0.3.0-rc.1.md)
- [电脑操作驱动的汉化测试方案](docs/CUA汉化测试方案.md)
- [桌面版安装 / 升级 / 回滚](docs/DESKTOP-install.md)
- [主机 API 兼容性审计（0.1.1-rc.2 → 0.1.6-alpha.2）](docs/COMPAT-0.1.6-alpha.2.md)
- [客户端半/动态插件审计](docs/CLIENT-COMPAT-0.1.6-alpha.2.md)
- [独立验证报告](docs/VERIFY-0.1.6-alpha.2.md)
- [汉化工作台装载与使用](docs/WORKBENCH-0.1.6.md)
- [实战反馈：RPG Maker MZ 项目暴露的 13 项不足](docs/FIELD-NOTES-RPGMakerMZ实战反馈.md)
  —— 一次完整商用级 MZ 汉化（7836 条文本 / 36 个 data JSON / 434 个脚本块 / 三平台实机验证）
  中实际卡住流程的问题清单，每条含现象、根因、绕过方式与建议修法

## 自检与回归测试

用 DSH 运行时自带 Node（`<DSH_HOME>\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`）：

```powershell
node tests\run-all.mjs                 # 全量自检（含模板漂移与已安装声明校验关卡）
powershell -File tests\final-check.ps1 # 交付前终检（模板/生成物/声明/全量/安装一致性）
```

单跑：

```powershell
node tools\sync-standard-template.mjs --check   # 仓库派生模板是否等于当前桌面版随包 standard
node tools\validate-declaration.mjs <profile 的 cordis.patch.yml> --kernel <解出的内核 node_modules>
node tests\harness.mjs                          # 真实内核服务下跑通 scan→parse→translate→qa→export
node tests\v2-e2e.mjs                           # 字幕/EPUB/漫画/艺术字/图片字体 OCR/账本 端到端（本地 mock API）
node tests\mz-e2e.mjs                           # MZ 实战反馈修复项端到端（脚本字面量/模板/插件参数/字体/覆盖率/stale）
node tests\fidelity-e2e.mjs                     # 对白保真契约、拒答/删改拦截、重试与续翻（本地 mock API）
node tests\purge-compat.mjs                     # Purge 注入标记继承、profile 共存、新版工具行
node tests\scan.test.mjs                        # 占位符白名单 / 脚本字面量 / 插件参数偏移 / 字体 cmap 单测
node tests\group.test.mjs                       # 图片字体关联分组（序号序列 / 同行碎片 / 词组切分）
node tests\build-check.mjs                      # 两个信封产物是否仍等于 engine/src/ 的派生结果
& "<python-with-Pillow>" tests\imglib.test.py
```


## 目录结构

```
DSH-hanhua-mode/
├── engine/                 # 动态插件（工作台）产物 + 规范源码
│   ├── src/                # ★ 唯一真源：core/tools/rpc/media/ocr/subtitle/ebook/group + scripts/
│   ├── host.js             # 生成物：动态包 host 半
│   └── client.js           # 手写：浏览器「汉化工作台」面板
├── preset/                 # 持久化预设成品
│   ├── agent.cordis.yml    # 旧内核（0.1.6）目录式预设组合
│   ├── preset.yml
│   └── plugins/hanhua/     # index.js（生成物）+ engine/{host,client}.js + node_modules/iconv-lite
├── tools/                  # build-engine.mjs（生成器）/ 桌面版安装与校验 / 随包 standard 模板
├── tests/                  # 自检与回归（19 套，含端到端、对白保真、Purge 兼容与子进程脚本自测）
├── fixtures/               # 测试夹具生成器与调试脚本
├── docs/                   # 使用手册、v2 功能文档、兼容性审计与验证报告
└── release/                # 成品压缩包
```

## 已知限制

- **PDF 不回写**（只输出译文对照）；PDF 解析为启发式实现，复杂字体/压缩流会跳过并如实报告。
- **视频内嵌字幕轨需要 ffmpeg/ffprobe**：未安装时 `hanhua_media probe` 会明确告知，外挂字幕不受影响。
- `.cbr`/`.rar` 漫画包、`.mobi`/`.azw3` 电子书不支持（建议先用外部工具转换）。
- 本地 Windows OCR 依赖系统语言包（本机有中/英，无日文）——日文内容由视觉模型兜底。
- 区域检测是启发式的，密集网点/气泡可能合并或漏检；可用 `layout`/`ocrMinArea` 调参后重跑。
- **图片字体的关联是启发式的**：`icon_1`/`icon_2` 这种「其实是独立图标」的命名会被误判成一个词组（与「一个词被切开」外部同形）；用 `imageFontGrouping`/`imageFontMaxParts` 收窄或关闭，`hanhua_scan` 的 `imageFont.sample` 会列出被判为一组的文件名样例，QA 也会对可疑分组告警。
- **图片字体的译文只能整句画在锚点碎片上**，其余碎片被擦空；若每个字都是独立控件单独定位，建议 `hanhua_export typeset=false` 只导出译文清单自行排版。
- 排版不复刻原字体与字形（艺术字只做擦除 + 重绘）。
- RGSS `Scripts.rxdata` 脚本代码不处理（仅跳过）；加密/改造过的 Marshal 数据可能无法解析（`errors` 会报告）。
- `.xp3` 打包的 krkr 资源需先用外部工具解包。
- GBK/Shift-JIS 写回依赖 iconv-lite；插件已自带（`preset/plugins/hanhua/node_modules/`），
  候选顺序为「显式配置 → 插件自带 → profile node_modules → 全局」。
- **目标编码容纳不了中文时会被替换成 `?`**：这类游戏请把 `rgssEncoding`/`krkrEncoding` 设为 `utf-8`。
- 导出时会留下 `.hanhua-tmp/`（子进程脚本与裁剪图）与 `.hanhua-*.json`（状态文件），都可安全删除。
- `.bak` 是**写一次即固定**的「汉化前原文」回滚点：重复导出不会刷新它。

## License

MIT
