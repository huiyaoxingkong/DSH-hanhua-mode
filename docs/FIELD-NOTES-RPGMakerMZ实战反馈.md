# 汉化引擎实战反馈：RPG Maker MZ 项目《Hazumi and the Pregnation v1.11.1》

> 来源：一次完整的商用级 MZ 游戏全量汉化（7836 条文本、36 个 data JSON、434 个脚本块、中文术语统一、三平台实机验证）
> 日期：2026-12-04
> 结论口径：**P0=会导致返工或数据损坏／P1=功能缺失需手写替代／P2=体验与效率**

本文只记录**实际卡住过流程**的问题，每条给出：现象 → 根因 → 当时的绕过方式 → 建议修法。

---

## 0. 一句话总结

`hanhua_scan → parse → glossary → translate → qa → export` 这条主链路在**纯文本载体**（CSV/PO/独立 txt）上可用；
一旦目标是 **RPG Maker MZ 这类「文本散落在 JSON 事件指令 + JS 脚本字面量 + 模板字符串 + 图片」的项目**，
就会在 4 个环节失守：**提取不全、占位符误伤、术语污染、写回用旧数据**。

最终本项目的实际管线退化为：

```
自写 Python（extract）→ DeepSeek 批量翻译 → 自写 Python（write-back）→ 自写 QA
hanhua_* 只用于 scan（摸清载体）和 config（术语表落盘）
```

---

## 1. P0：`hanhua_export` 会写回陈旧译文

**现象**

`hanhua_translate` 中途失败（返回 `"[object Object]" is not valid JSON`）后，
内存中的 translated 集合与磁盘 `data/*.json` 已经不一致。
此时调用 `hanhua_export`，它按**内存里那份旧的** translated 状态写回，
把后续手动修好的文本又覆盖成旧的/空的。

**根因**

export 的数据源是进程内的 translated 缓存，而不是「重新读取解析结果 + 应用已落盘译文」。
翻译失败时缓存只更新了一部分，export 却仍按全量写回。

**当时的绕过**

本项目全程**没有调用过 `hanhua_export`**，改用自写脚本直接改写 `data/*.json`
（保留 `ensure_ascii=False` 与原紧凑格式 `separators=(',', ':')`）。

**建议**

1. export 前强制重新 parse 一次，并与 translated 做 key 对齐，缺失就报错而不是写空串；
2. 提供 `--only-if-translated` 语义：未翻译条目**原样保留**，绝不写空；
3. 写回前打印「将写入 N 条 / 跳过 M 条未翻译」，让调用方看得见。

---

## 2. P0：`hanhua_translate` 在线模式不稳定

**现象**

```
"[object Object]" is not valid JSON
```

随后整批翻译丢失，且**翻译范围控制失效**（本该只处理某批，结果返回了别的批或空）。

**根因（推测）**

- 请求体/响应体在错误路径上被 `JSON.parse` 了非字符串（已是对象或 error 包装）；
- 分批边界用 offset，但失败后 offset 与 pending 队列未回滚，导致错位。

**当时的绕过**

放弃在线翻译，直接调 DeepSeek `chat/completions`，自己控制：
- 每批 40~100 条
- 用 `原文 + 语境标签` 拼接，按原文去重后再展开
- 失败重试 3 次，仍失败则整批跳过并记录，不污染已有译文

**建议**

1. 错误路径上先判 `typeof body === 'string'` 再 parse，并把原始 body 附在错误里；
2. 每批成功后立即**增量落盘**（写 translated.json），失败只回滚当前批；
3. 提供 `dryRun` 返回「本批会发多少 token、多少条」而不实际请求。

---

## 3. P0：占位符正则吞掉后续单词

**现象**

翻译后出现：

```
\nThank you   →   被识别为占位符 \nThank，剩余 you 被单独处理
```

更严重的：

```
No longer available  →  否 longer available
```

**根因**

原正则形如 `\\[A-Za-z]+`，**无长度上限**，会把 `\nThank` 整段当成控制符吞掉；
配合译后回填，导致分隔符丢失、单词被切碎。

**当时的绕过**

收窄为：

```python
PLACEHOLDER_RE = re.compile(r'\\[A-Za-z](?:\[\d+\])?')
# 只匹配 \n \v \c \f \i \p \x1bC[2] 这类，字母后必须紧跟 [数字] 或结束
```

**建议**

维护白名单而不是模式匹配：

```
\n  \v[n]  \c[n]  \f  \i  \p  \x1bc[n]  \N[n]  \V[n]  \ms[n]  \FS[n]  \{
```

白名单内原样保留，白名单外一律视为普通文本。

---

## 4. P0：MZ 的转义层级有两套，统一处理必然出错

**现象**

同一段文本，在一处是单反斜杠，在另一处是双反斜杠：

| 载体 | 指令码 | 实际字符串 |
|---|---|---|
| 对话框正文 | 401 | `\n<\v[104]>Yahoo！`（单反斜杠） |
| 脚本内字符串 | 355/655 | `v[102] += '\n\u3000\u3000\\c[31]Pregnant ...'`（双反斜杠） |

按脚本口径写的替换规则，对 401 正文**一条都匹配不上**（Map007 的 9 处、Map018 的 1 处因此漏翻一整轮）。

**根因**

401 的 `parameters[0]` 是**已解析的字符串**；
355/655 的 `parameters[0]` 是**JS 源码**，字符串字面量里的反斜杠在 JSON 中又转义一层。

**建议**

parse 阶段就给每条文本打上 `escapeLayer: 'text' | 'script'`，
export / 替换工具按层分别处理，调用方不必自己数反斜杠数量。

---

## 5. P1：单单词被当成标识符跳过

**现象**

状态界面「阶段」始终显示英文：

```
Luteal / Menstruating / Follicular / Ovulating / Postpartum
```

**根因**

提取器的过滤规则是「纯 ASCII 字母 → 判定为变量名/资源名 → 跳过」。
但 `Luteal` 这类**单个英文单词本身就是玩家可见文本**。

同类漏网还有：`Return`、`Cancel`、`Allow`、`Skip`、`Show`、`None`、
`Green/Red/White/Black`、`Surprised/Perplexed/Asleep/Troubled/Shocked/Amazed/Blushing`、`Breastfeeding...`、`Hue`。

**当时做法**

放宽口径重扫（去掉「纯字母即跳过」），人工判定 69 条，最终补翻约 30 条。

**建议**

过滤不能只看字符组成，要看**出现位置**：

- 出现在 `102`（Show Choices）数组 → 一定是显示文本
- 出现在 `401/405` → 一定是显示文本
- 出现在 `355/655` 的字符串字面量里 → 大概率显示文本
- 出现在对象属性名/函数参数位 → 才是标识符

建议 parse 输出里带 `confidence: 0..1`，低置信的**不跳过、只标记**，让调用方决定。

---

## 6. P1：模板字符串完全未覆盖

**现象**

状态面板大量英文：

```
${preg} weeks pregnant
${v[310]} mL of semen
```

**根因**

提取只扫 `'...'` 和 `"..."`，**不扫反引号**。
而 MZ 插件和事件脚本里拼接文本大量使用模板字符串。

**当时的绕过**

自写扫描器，逐个字符走，遇 `` ` `` 开始收集，遇 `${` 跳到配对 `}` 后再继续。
（`${}` 内是表达式，不翻译；只有字面部分参与翻译。）

**建议**

把模板字符串的**字面片段**纳入 parse 输出，并保留片段在原文中的偏移，
这样 export 时能把译文按片段回填，不至于破坏 `${}` 表达式。

---

## 7. P1：术语表会污染普通句子

**现象**

```
No longer        →  否 longer
No longer available  →  否 longer available
```

**根因**

术语表里存在「通用 RPG 词条」（如 `No` → `否`），
而匹配策略是**子串最长优先**，于是 `No longer` 里的 `No` 被替换。

**当时的绕过**

把术语表清空到只剩 4 个人名（Hazumi / Tomo / Hirata / Yanashi），
其余全部交给模型上下文翻译。

**建议**

1. 术语表条目**最少 2 个词**才允许子串匹配（单词条目只允许完全匹配）；
2. 提供 `wordBoundary: true` 选项（`\b` 包裹）；
3. `hanhua_glossary list` 里标注每条是「专名」还是「通用词」，通用词默认不参与替换。

---

## 8. P1：Node API 依赖没有静态检测

**现象**

游戏在 HarmonyOS「旧柚」模拟器上启动即报：

```
Uncaught TypeError: path.parse is not a function
```

**根因**

`Mihil_DatabaseOverwriter.js` / `Mihil_DatabaseDecomposer.js` 用了 `fs` + `path.parse`。
JoiPlay / 旧柚这类 WebView 运行时的 `path` 是残缺版，`fs` 直接不存在。

**建议**

scan 阶段增加一项**运行时兼容性检查**，扫描 `js/plugins/*.js` 里的：

```
require('fs') / require('path') / path.parse / path.dirname / process.mainModule / readdirSync / readFileSync
```

输出一张「插件 × API 依赖」表，并提示：

- 这些插件在桌面版可用，在移动端运行时需条件加载或移除
- 给出一键生成「移动端兼容版 index.html」的能力（把相关 `<script>` 改为能力检测后动态加载）

本项目最终手写了这段条件加载逻辑（检测 `fs.readdirSync` 与 `path.parse` 是否都是函数）。

---

## 9. P1：mod 加载机制不可移植

**现象**

原版 `MOD_reader.js` 用 `fs.readdirSync` 递归扫描 `mods/`，
在没有 `fs` 的环境里整条 mod 链路失效，且**静默失败**（无报错、无日志）。

**当时的绕过**

新写 `ModLoader.js`：

```
XHR 读 mods/manifest.json  →  按清单顺序动态插入 <script>（async=false）
```

实测在旧柚上加载 5→6 个 mod 成功。

**建议**

引擎侧直接提供双模式：

- `mode: 'scan'`（Node 环境，自动发现）
- `mode: 'manifest'`（XHR，清单驱动）

并保证两种模式的**执行顺序语义一致**，且都有可见的加载日志。

顺带一提：`<script async=false>` 动态插入在部分 WebView 上不保证顺序，
显式串行（onload 回调链）更稳。

---

## 10. P1：插件参数（plugins.js）不在扫描范围

**现象**

菜单图标名、设置项标签仍是英文：

```
Item / Accessory / Status / Layout / Settings / BGM Play / Save / Load / Quit
```

**根因**

这些文本在 `js/plugins.js` 的 `parameters` 里（`@note`/`@param` 定制的插件配置），
不在 `data/*.json`，也不是事件指令。

**建议**

parse 增加载体：`js/plugins.js` 的 `$plugins[].parameters`，
按插件的 `@param` 声明判断哪些参数是「显示文本」（通常 `@type string` 且出现在 UI 里）。

至少应输出「插件参数总览」，让调用方一眼看到有哪些可疑英文。

---

## 11. P2：图片文字与字体未纳入流程

**现象**

- `img/system/GameOver.png`、`Loading.png` 是**画在图片里的文字**
- `fonts/gamefont.css` 指向的 `azuki.ttf` **不含中文字形**，汉化后全是方块

**当时做法**

- 两张 PNG 用 hanhua_ocr 识别后重绘
- 字体 CSS 换成本地 `HarmonyOS_Sans_SC_Regular.ttf`，原字体保留为 fallback

**建议**

scan 阶段把「字体文件 + .css 字体声明」列为独立检查项：

```
fonts/*.ttf|otf  →  是否包含 CJK 字形（可用 fonttools 检查 cmap）
css 里 font-family →  目标语言缺字时给出替换建议
```

对图片文字，OCR 已有能力，但**需要在 scan 结果里显式提示**「这张图里有文字，建议 OCR」，
否则很容易整张漏掉。

---

## 12. P2：QA 覆盖面偏窄

**现象**

`hanhua_qa` 能查占位符、时间轴、长度比等，但**查不出**：

- 「单单词被跳过导致的漏翻」（第 5 条）
- 「模板字符串没进流程」（第 6 条）
- 「脚本字面量里的英文」（第 7 条）

也就是说 QA 只校验**已提取文本**的质量，不校验**提取完整性**。

**建议**

增加「覆盖率」类检查：

```
每个载体里含 [A-Za-z]{2,} 且不含 CJK 的字符串数量 → 应为 0（白名单除外）
输出剩余英文清单，按载体分组
```

本项目最后就是靠自写的 `audit_dialogue.py` 做这件事，宽口径扫出 69 条、最终收敛到 5 条代码名。

---

## 13. P2：非游戏文本的文档未纳入

**现象**

`Change_Log.txt`、`Contact.txt`、`Controls.txt`、`Thanks.txt`、
`Official_Mods/*/readme.txt`、`mods_How_to.txt` 全部是英文。

**建议**

scan 的 `kinds` 增加 `doc`，覆盖 `*.txt` / `*.md`（排除 `credits.html` 这类第三方许可文本）。

---

## 14. 值得肯定的部分

不全是问题，这几点在实战里很省事：

- `hanhua_scan` 能一次看清载体分布（游戏/字幕/电子书/图片 + imageFont 提示），省去手工摸底
- 术语表的「完全匹配 > 子串最长 > 正则」优先级设计正确，问题只出在词条内容本身
- OCR 的「本地优先 + 图像哈希缓存」在批量图片上确实省钱
- `hanhua_usage` 的账本能看出缓存命中与跳过情况

---

## 15. 优先级建议汇总

| 优先级 | 条目 | 一句话 |
|---|---|---|
| P0 | 1 | export 必须重新对齐，禁止写空 |
| P0 | 2 | translate 失败要能增量落盘、批级回滚 |
| P0 | 3 | 占位符改用白名单 |
| P0 | 4 | 区分单/双反斜杠两种转义层 |
| P1 | 5 | 单单词不跳过，改打置信度标记 |
| P1 | 6 | 模板字符串字面片段纳入提取 |
| P1 | 7 | 术语表单词条目禁止子串匹配 |
| P1 | 8 | 扫描 Node API 依赖并给兼容提示 |
| P1 | 9 | mod 加载提供 scan / manifest 双模式 |
| P1 | 10 | plugins.js 参数纳入扫描 |
| P2 | 11 | 字体 CJK 字形检查 + 图片文字提示 |
| P2 | 12 | QA 增加「提取覆盖率」而非只查质量 |
| P2 | 13 | 文档类载体（txt/md） |

---

## 附：本项目最终使用的自建脚本清单

放在 `D:\Games\Hazumi_and_Pregnation_ver._1.11.1\Hazumi and the Pregnation-翻译中\tools\`：

| 脚本 | 作用 |
|---|---|
| `extract_scripts_json.py` | 抽出全部 355/655 脚本块，供 node --check 批量语法校验 |
| `verify_js.js` | 434 个脚本块的语法检查（抓到原版遗留的 `randArr` 重复声明） |
| `audit_dialogue.py` | 宽口径对话审计（401/405/102/402/408/355/655 + 模板字符串） |
| `scan_words.py` | 单单词可疑项扫描 |
| `fix_templates.py` / `fix_menu_words.py` / `fix_dialogue_left.py` / `fix_dialogue_left2.py` | 分轮次的定点替换 |
| `audit_namen_data.py` | 事件脚本里 `namen('xxx')` 与 enchant 数组对齐检查 |
| `parse_hm_layout.py` | 鸿蒙 uitest dumpLayout 解析（提取控件坐标） |
| `send_localsend.py` / `probe_localsend.py` | LocalSend 协议客户端（hdc 无法写用户目录时的传输通道） |

这些脚本的共性：**都建立在「自写提取 + 定点替换 + 宽口径复查」之上**，
说明引擎缺的不是「翻译能力」，而是**对 MZ 载体形态的完整建模**。

---

## 修复记录（v2.2.0，2026-12-04）

> 本节是上文的闭环：每条都指出**根因确认结果**、改在哪个文件、现在的行为，以及用哪条回归测试兜住。
> 代码以 `engine/src/` 为唯一真源；`engine/host.js` 与 `preset/plugins/hanhua/index.js` 由
> `node tools/build-engine.mjs` 生成。回归命令：`node tests/run-all.mjs`。

| # | 反馈 | 根因（确认） | 修复 | 回归测试 |
| --- | --- | --- | --- | --- |
| 1 | export 写回陈旧译文 | export 用进程内 `state.translated`；翻译中途失败后缓存与磁盘不一致；未校验 ref 是否仍匹配；空 target 会照样写入 | `exportEntries` 先读盘上的 `.hanhua-translated.json` 做「磁盘优先 + 内存补充」，逐条校验 ref 与当前文件内容；`isTranslatedRow` 把 passthrough/skip（原文即译文）与空译文过滤掉；原文被手工改过的标 `stale` 跳过；返回 `entries{willWrite,skippedUntranslated,skippedMissing,stale}` 并打印 | `mz-e2e`「手工修过的 401 原文没有被旧译文覆盖（stale 跳过）」；`harness`「export 报告只写已翻译条目」 |
| 2 | translate 在线模式不稳定（`"[object Object]" is not valid JSON`） | `String(res.contentText \|\| res.text \|\| '')` 对非字符串（对象/网关包装）得到 `"[object Object]"`；批次失败后整批以 source 当译文落盘；失败批与 pending 队列错位 | 新增 `extractContentText`（先判类型，再拆 `choices[].message.content` 的数组/对象包装）与 `parseTranslationArray`（去代码围栏、括号切片、字符串兜底）；单批重试 `apiRetries`（默认 2）后放弃该批且**不落盘**（保持 pending 可重跑）；每批成功立即增量写盘；`dryRun` 只估算 token | `mz-e2e`「翻译走在线通道」「dryRun 只估算、不调用 API」 |
| 3 | 占位符正则吞掉后续单词 | 旧模式 `\\[A-Za-z]+` 无长度上限，`\nThank` 整段被当控制符 | 改为**白名单**（`engine/src/scan.js`：`\n \v[n] \c[n] \f \i \p \N[n] \V[n] \ms[n] \FS[n] \x1b \{ %s {0} <tag> ⟦n⟧`），每个分支都有明确边界 | `scan.test.mjs`「\\nThank you 只命中 \\n」 |
| 4 | 两套转义层（401 正文 vs 355 脚本） | 更根本：**401/405 正文与 355/655 脚本此前根本没被解析**（`parseCommandList` 只认 101/102/402/408），所以脚本口径的替换规则对正文一条都匹配不上 | 补 401/405；355/655 抽字符串字面量与模板片段并带偏移；每条标 `escapeLayer: 'text' \| 'script'`；回写按层分别转义（text → JSON，script → 只补引号/换行，不再二次转义 `\c[31]`） | `mz-e2e`「401 正文按 text 层提取」「355 脚本按 script 层提取」「355 脚本按源码转义回写」 |
| 5 | 单单词被当成标识符跳过 | 确认不是「字符组成过滤」的字面问题：`Luteal`/`Return` 这类词根本不在旧解析覆盖的载体里（在 355/655、plugins.js、js/plugins）。且旧翻译过滤只跳过 <2 字母 | 上述载体全部纳入提取；字面量打 `confidence`（`Luteal` 0.35 / `frame` 0.12）；低于 `scriptMinConfidence`（默认 0.2）的不送翻译但计入 `parse.lowConfidence`，`includeLowConfidence=true` 可强开 | `scan.test.mjs`「置信度：单单词 UI 标签不被打成标识符」；`mz-e2e`「parse 上报低置信脚本字面量」 |
| 6 | 模板字符串完全未覆盖 | 提取只扫单/双引号 | `scriptLiterals` 逐字符扫描：模板字面片段单独成条目并保留偏移，`${...}` 内（含嵌套字符串/模板）整体跳过；回写只替换字面片段 | `scan.test.mjs`「单/双引号 + 模板片段，注释与正则不误判」；`mz-e2e`「模板字符串回写后 ${} 表达式完好」 |
| 7 | 术语表污染普通句子 | 单单词条目也用词边界正则做子串替换（`No` 命中 `No longer`） | 单词条目只允许**完全匹配**（大小写敏感→忽略大小写）；只有两个词以上的条目才做词边界子串替换；`hanhua_glossary list` 回显 `kind`/`matchMode` | `mz-e2e`「术语表单单词条目标为 exact-only」「No longer available 未被替换成 否 longer available」 |
| 8 | Node API 依赖没有静态检测 | scan 只统计文件，不读 js 内容 | `scan.compat`：逐插件给出 `apis`（`require('fs')`/`path.parse`/`readdirSync`/`process.mainModule`/`__dirname`…）并在 `hints` 里说明桌面可用、移动端 WebView 会启动即报错 | `mz-e2e`「scan 检出插件对 Node API 的依赖」 |
| 9 | mod 加载机制不可移植 | 扫描式 `fs.readdirSync` 在无 `fs` 环境静默失效 | `scan.compat.modLoader` 指出哪些文件是扫描式加载器，并给出 `compat.modLoaderTemplate`（`mods/manifest.json` + XHR **串行** onload 链，不依赖 `async=false`） | `mz-e2e`「scan 检出 mod 加载器并给出 manifest 模板」 |
| 10 | plugins.js 参数不在扫描范围 | 载体只认 `data/*.json` 与事件指令 | `js/plugins.js` → `format=plugin-param`（带 JSON 字符串偏移，原位替换不重排文件）；`parse.pluginParams` 给出「插件 × 参数条数」总览 | `scan.test.mjs`「\$plugins[].parameters 带可回写的 JSON 偏移」；`mz-e2e`「plugins.js 参数已回写且结构合法」 |
| 11 | 图片文字与字体未纳入流程 | scan 不读字体与 css，也不提示 img/system | `scan.fonts`：解析 ttf/otf/ttc 的 cmap（format 4/12）判断 CJK 覆盖，缺字形列进 `missingCjk`；同时列出 css 的 `font-family` 声明；`img/system` 的图片进 `systemImages` 并在 `hints` 提示 OCR | `scan.test.mjs`「arial 无 CJK / msyh 有 CJK」；`mz-e2e`「scan 检出字体不含 CJK 字形」 |
| 12 | QA 覆盖面偏窄 | 只校验已提取文本，不校验提取完整性 | `hanhua_qa.coverage`：按**同一套解析口径**重扫文件，列出「文件里还有英文、却没进条目」的串（按载体分组、带样本） | `mz-e2e`「QA 覆盖率检查能发现提取缺口」 |
| 13 | 非游戏文本的文档未纳入 | `.md` 不在扫描/解析里（`.txt` 本来已支持） | 新增 `kind=doc`（`*.md/.markdown`）：跳过代码块与链接定义，去标题/列表/引用前缀后按行提取与回写 | `mz-e2e`「文档 *.md 被提取（代码块不译）」「文档 *.md 已回写」 |

### 本轮顺带修掉的两个问题

- **401/405 完全没解析**：比反馈里描述得更严重 —— 旧 `parseCommandList` 没有 401 分支，MZ 的对话框正文一条都进不了条目。
- **导出会把「未翻译」当变更写**：旧 `rebuildText` 对 passthrough 行也执行替换（写入 source），文件虽无实质变化但每轮都重写并刷新 `.bak` 时机；现在只写真正翻译过的条目，未翻译文件整份跳过并如实报告。

### 回归结果（v2.2.0）

| 套件 | 结果 |
| --- | --- |
| `tests/scan.test.mjs`（新增，纯函数） | 9/9 |
| `tests/harness.mjs`（真实内核服务全流程） | 20/20 |
| `tests/v2-e2e.mjs`（字幕/EPUB/漫画/OCR） | 50/50 |
| `tests/mz-e2e.mjs`（新增，MZ 实战反馈端到端） | 32/32 |
| `tests/run-all.mjs`（全量） | 全绿 |

### 仍然不建议依赖引擎的部分

- `js/plugins/*.js` 只回写**字符串字面量**，不改代码逻辑；插件里用变量拼出来的文本、`String.fromCharCode` 之类仍需要人工处理。
- 字体检查只判断「cmap 是否覆盖 U+4E2D/U+4F60」这类抽样码位；字体子集化后仍可能缺个别字，最终以实机显示为准。
- 脚本置信度是启发式：`scriptMinConfidence` 调低会多翻（也更费 token），调高会漏掉少量 UI 词；`hanhua_qa.coverage` 是用来发现这类漏网的工具。
