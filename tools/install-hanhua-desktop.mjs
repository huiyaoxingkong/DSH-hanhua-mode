/**
 * 把「汉化模式」安装到 DSH 桌面版（声明式预设；0.2.0 起生效，已在 0.3.0-rc.1 复验）。
 *
 * 背景：0.2.0 起 `$DSH_HOME/.agent-presets/<id>/` 目录式预设不再被任何代码读取，
 * 预设是 profile 组合里的一个 `@deepseek-ai/dsh-agent-preset` 行。因此本脚本：
 *   1) 把插件整棵树（index.js + engine/{host,client}.js + 自带 node_modules）复制到
 *      <home>/hanhua/plugins/hanhua/；
 *   2) 由随包 standard.patch.yml（内核目录里的真实文件）**结构化派生**声明：
 *        · persona 换汉化文案（兼容 0.2.0 的 suffix+prefix 与 0.2.1+ 的 prefix-only）；
 *        · 所有 `!!js` 表达式在**生成期**求值成静态值（profile 里的声明不能依赖运行时
 *          `baseUrl`——实测 0.2.2 的 `customSkillDirs` 就是这样在 profile 里 MODULE_NOT_FOUND，
 *          一行失败会拖垮整份预设）；
 *        · 解析不到的行自动 `disabled: true` 并报告（**允许失败**：单行问题不再致命）；
 *        · 末尾追加本地引擎行（file:// 引用安装路径）。
 *   3) 把声明**结构化**合并进 <home>/profiles/<profile>/cordis.patch.yml：
 *      只删自己那条 `- insert:`，其它条目（包括应用自己写的设置行）逐字保留；
 *   4) 写出 bundle 清单与安装说明，供官方 plugin_manager install_bundle 使用。
 *
 * 用法：
 *   node tools/install-hanhua-desktop.mjs [--home <DSH_HOME>] [--profile desktop]
 *                                        [--kernel <内核 node_modules>] [--dry]
 * 内核默认自动探测：<app>/resources/app/dsh/node_modules（解包布局）。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadKernelYaml } from './entry-yaml.mjs'

const argv = process.argv.slice(2)
const argOf = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const HOME = resolve(argOf('--home', process.env.DSH_HOME || 'C:/Users/lihao/.dsh'))
const PROFILE = argOf('--profile', process.env.DSH_PROFILE || 'desktop')
const DRY = argv.includes('--dry')
const VERSION = '2.3.0'
const APP_DIR = 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness'

/** 探测内核 node_modules：显式参数 → 解包布局 → 工作区缓存目录。 */
function detectKernel() {
  const explicit = argOf('--kernel', process.env.HANHUA_MODULES || '')
  const candidates = [
    explicit,
    join(APP_DIR, 'resources/app/dsh/node_modules'),
    join(REPO, '..', '.kernel-0.2.2/node_modules'),
  ].filter(Boolean)
  for (const dir of candidates) {
    if (existsSync(join(dir, '@deepseek-ai/dsh-tools/package.json'))) return resolve(dir)
  }
  throw new Error('找不到内核 node_modules：请用 --kernel 指定（例如 <app>\\resources\\app\\dsh\\node_modules）')
}
const KERNEL = detectKernel()
const KERNEL_VERSION = JSON.parse(readFileSync(join(KERNEL, '@deepseek-ai/dsh-tools/package.json'), 'utf8')).version
const requireFromKernel = createRequire(join(KERNEL, 'noop.js'))

const PRESET_ID = 'hanhua'
const INSTALL_DIR = join(HOME, 'hanhua')
const PLUGIN_DIR = join(INSTALL_DIR, 'plugins', 'hanhua')
const PLUGIN_ENTRY = join(PLUGIN_DIR, 'index.js')
const PLUGIN_URL = 'file:///' + PLUGIN_ENTRY.replace(/\\/g, '/')
const PROFILE_PATCH = join(HOME, 'profiles', PROFILE, 'cordis.patch.yml')
const MARK_START = '# >>> hanhua-mode preset (managed by install-hanhua-desktop.mjs)'
const MARK_END = '# <<< hanhua-mode preset'

const PERSONA_PREFIX = '你是「汉化模式」多媒体本地化专家 Agent，由 {{model}} 驱动。核心流程：hanhua_scan 扫描项目 → hanhua_parse 提取文本（游戏文本/视频字幕/电子书）→ hanhua_ocr 处理图片艺术字与漫画页（本地 Windows OCR 优先，识别不了才用视觉模型兜底）→ hanhua_glossary 维护术语词典 → hanhua_translate 翻译（词典优先，可选在线 API 兜底）→ hanhua_qa 质检 → hanhua_export 写回（自动 .bak 备份；漫画/艺术字会擦除原文并排版译文）。铁律：绝不破坏占位符（%s、{0}、\\N[1]、\\V[5]、<color>、ASS 的 {\\an8} 等）、时间轴、换行与 JSON/Marshal/EPUB 结构；术语全文统一；导出前确认备份已生成。省 token：能本地 OCR 就不要调视觉模型，能查词典/缓存就不要调 API，用 hanhua_usage 复核。导出后在隔离测试副本上验收：若会话提供 cua_run_code，用电脑操作启动并检查真实界面（中文、缺字、截断、交互），截图留证；没有该工具时按 docs/CUA汉化测试方案.md 降级执行静态与人工检查。'
// persona 文案刻意**不依赖任何提示变量**：插值是严格模式，而注册的变量随内核变化
// （0.2.2 只剩 provider/model，`cwd` 已被移除；旧内核上写 {{cwd}} 才会渲染成路径）。
const PERSONA_SUFFIX = '当前工作目录就是汉化项目根目录。先用 hanhua_scan/hanhua_parse 摸清文本、hanhua_ocr 摸清图片，再动 hanhua_export 写回。'
const DESCRIPTION = '多媒体汉化专家模式：游戏文本（JSON/Marshal/krkr/RenPy）、视频字幕（SRT/VTT/ASS/SSA/LRC）、电子书（EPUB/HTML/PDF）与漫画图片艺术字 OCR，一体化扫描解析、词典优先翻译、QA 质检与安全回写（省 token）。'

const log = (...a) => console.log(...a)
const warnings = []
let inheritedPurgeTags = 0

// ── 内核工具：YAML（含 !!js）解析 + 求值 + 行名解析 ──────────────────────────
// 0.3.0 起 cordis-plugin-include 改用 parseEntryYaml/stringifyEntryYaml；helper 兼容两代 API。
const yaml = await loadKernelYaml(KERNEL)
const EVAL_BASE = 'file:///' + join(KERNEL, '@deepseek-ai/dsh-web-app/presets').replace(/\\/g, '/') + '/'
const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }')
const evalScope = { baseUrl: EVAL_BASE, ctx: { get: () => undefined, has: () => false } }

const isJsExpr = (v) => v instanceof Object && '__jsExpr' in v

/** 把 !!js 求成静态值；disabled 位置求值失败按 true（保守禁用），config 位置失败则丢字段并告警。 */
function statify(node, where, kind = 'config') {
  if (isJsExpr(node)) {
    try { return evaluate(evalScope, node.__jsExpr) } catch (e) {
      if (kind === 'disabled') {
        warnings.push(`${where}: !!js 求值失败（按禁用处理）— ${e.message}`)
        return true
      }
      warnings.push(`${where}: !!js 求值失败（已丢弃该字段）— ${e.message}`)
      return undefined
    }
  }
  if (!node || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map((v, i) => statify(v, `${where}[${i}]`, kind))
  const out = {}
  for (const [k, v] of Object.entries(node)) {
    const value = statify(v, `${where}.${k}`, k === 'disabled' ? 'disabled' : 'config')
    if (value !== undefined) out[k] = value
  }
  return out
}

const resolves = (name) => {
  if (name.startsWith('cordis:') || name.startsWith('file:')) return true
  try { requireFromKernel.resolve(name); return true } catch { return false }
}

/**
 * 从内核里扫描**实际注册**的提示变量名（`ctx.systemPrompt.variable("<name>", …)`）。
 * 提示词插值是严格模式：出现未注册的 `{{name}}` 会直接抛错、整份预设渲染失败。
 * 0.2.2 起 `cwd` 被移除，只剩 provider/model —— 所以这里不能写死白名单。
 */
function registeredPromptVariables(kernelDir) {
  const names = new Set(['provider', 'model'])   // 兜底：agent-loop 的两个基础变量
  const scan = (dir) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== 'node_modules' || dir === kernelDir) scan(p); continue }
      if (!e.name.endsWith('.js')) continue
      let text
      try { text = readFileSync(p, 'utf8') } catch { continue }
      for (const m of text.matchAll(/systemPrompt\.variable\(\s*["']([a-z][a-z0-9_]*)["']/g)) names.add(m[1])
    }
  }
  // 只扫一级包目录，避免全量遍历（内核 node_modules 有 2 万个文件）
  for (const e of readdirSync(kernelDir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('@')) {
      for (const sub of readdirSync(join(kernelDir, e.name), { withFileTypes: true })) {
        if (sub.isDirectory()) scan(join(kernelDir, e.name, sub.name, 'lib'))
      }
    } else scan(join(kernelDir, e.name, 'lib'))
  }
  return names
}
const PROMPT_VARS = registeredPromptVariables(KERNEL)

/** 把未注册的 {{var}} 换成字面文字（宁可语义略软，也不能让整份预设渲染失败）。 */
function sanitizePromptVars(text, label) {
  return String(text).replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (whole, name) => {
    if (PROMPT_VARS.has(name)) return whole
    warnings.push(`${label}: 提示变量 {{${name}}} 在本内核未注册（已注册：${[...PROMPT_VARS].join(', ')}）→ 已替换为文字`)
    if (name === 'cwd' || name === 'dir' || name === 'workdir') return '当前工作目录'
    return ''
  })
}

/** 逐行体检：解析不到的行 → disabled，保证单行问题不拖垮整份预设。 */
function allowFailure(rows, prefix) {
  for (const row of rows) {
    const label = `${prefix}/${row.id ?? row.name}`
    row.disabled = statify(row.disabled, `${label}.disabled`, 'disabled')
    if (Array.isArray(row.config)) { allowFailure(row.config, label); continue }
    if (row.config !== undefined) row.config = statify(row.config, `${label}.config`)
    if (row.disabled) continue
    if (!resolves(String(row.name ?? ''))) {
      row.disabled = true
      warnings.push(`${label}: 行名在本内核不可解析（${row.name}）→ 已禁用，其余行照常工作`)
    }
  }
  return rows
}

/** 由随包 standard 派生 preset-hanhua 声明（对象 → YAML）。 */
function buildDeclaration() {
  const templatePath = join(KERNEL, '@deepseek-ai/dsh-web-app/presets/standard.patch.yml')
  if (!existsSync(templatePath)) throw new Error(`找不到随包 standard 模板：${templatePath}`)
  const rawTemplate = readFileSync(templatePath, 'utf8')
  // dsh-purge 会就地修补随包 standard（例如移除计划模式的软阻断段）。安装器读取的是
  // **运行中安装的实际模板**，静态化时把这些修补一并继承，而不是拿上游原始模板覆盖它们。
  inheritedPurgeTags = (rawTemplate.match(/\[dsh-purge\]/g) || []).length
  const doc = yaml.parse(rawTemplate)
  const insert = doc.find((e) => Array.isArray(e.insert))?.insert
  const preset = insert?.find((r) => r.name === '@deepseek-ai/dsh-agent-preset')
  if (!preset) throw new Error('模板里没找到 @deepseek-ai/dsh-agent-preset 行')

  const config = structuredClone(preset.config)
  config.id = PRESET_ID
  config.name = '汉化模式'
  config.description = DESCRIPTION
  config.order = 10

  // persona：换成汉化文案（保留模板里可能存在的 suffix 位置）
  const persona = config.plugins.find((r) => r.id === 'persona')
  if (!persona) throw new Error('模板里没有 persona 行')
  persona.config = Object.assign({}, persona.config, {
    suffix: sanitizePromptVars(PERSONA_SUFFIX, 'persona.suffix'),
    prefix: sanitizePromptVars(PERSONA_PREFIX, 'persona.prefix'),
  })

  // 本地引擎行（失败也不会影响其它行：插件自身 apply 已改成逐工具容错）
  config.plugins.push({ id: 'hanhua-engine', name: PLUGIN_URL })

  allowFailure(config.plugins, PRESET_ID)

  const header = [
    '# 「汉化模式」预设声明（由随包 standard 派生，已把 !!js 求值成静态值）。',
    `# 内核：${KERNEL}`,
    `# 上游模板中的 Purge 注入标记：${inheritedPurgeTags} 处（随实际安装模板继承）`,
    `# 生成：node tools/install-hanhua-desktop.mjs（内核升级后重跑）`,
    '',
  ].join('\n')
  return header + yaml.stringify([{ insert: [{ id: `preset-${PRESET_ID}`, name: '@deepseek-ai/dsh-agent-preset', config }] }], { lineWidth: 200 })
}

// ── 0) 前置检查 ─────────────────────────────────────────────────────────────
if (!existsSync(join(REPO, 'preset', 'plugins', 'hanhua', 'index.js'))) throw new Error('仓库插件不存在')
const declaration = buildDeclaration()

if (DRY) {
  log(`[dry] 内核 ${KERNEL}（${KERNEL_VERSION}）`)
  log(`  Purge 兼容：${inheritedPurgeTags > 0 ? `继承上游模板中的 ${inheritedPurgeTags} 处注入标记` : '上游模板未检测到 Purge 标记（按原版模板派生）'}`)
  log('  ' + PLUGIN_ENTRY + '（+ engine/ + node_modules/）')
  log('  ' + join(INSTALL_DIR, 'cordis.patch.yml'))
  log('  ' + PROFILE_PATCH + ' （结构化合并）')
  if (warnings.length) { log('\n[warn]'); warnings.forEach((w) => log('  - ' + w)) }
  process.exit(0)
}

// ── 1) 复制整棵插件树（index.js + engine/ + 自带 node_modules/iconv-lite）──
let copied = 0
const copyTree = (src, dst) => {
  mkdirSync(dst, { recursive: true })
  for (const e of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, e.name)
    const d = join(dst, e.name)
    if (e.isDirectory()) copyTree(s, d)
    else if (e.isFile()) { copyFileSync(s, d); copied++ }
  }
}
mkdirSync(PLUGIN_DIR, { recursive: true })
copyTree(join(REPO, 'preset', 'plugins', 'hanhua'), PLUGIN_DIR)
log(`插件已安装：${PLUGIN_ENTRY}（${copied} 个文件）`)
if (!existsSync(join(PLUGIN_DIR, 'node_modules', 'iconv-lite'))) {
  log('警告：插件里没有自带 iconv-lite —— GBK/Shift-JIS 回写将依赖 hanhua_config 的 iconvPath')
}

// ── 2) 预设声明 + bundle 清单 + 安装说明 ────────────────────────────────────
mkdirSync(INSTALL_DIR, { recursive: true })
writeFileSync(join(INSTALL_DIR, 'cordis.patch.yml'), declaration, 'utf8')
writeFileSync(join(INSTALL_DIR, 'package.json'), JSON.stringify({
  name: '@local/dsh-hanhua-preset',
  version: VERSION,
  private: true,
  type: 'module',
  dsh: { bundle: { patch: './cordis.patch.yml' } },
}, null, 2) + '\n', 'utf8')
log(`预设声明：${join(INSTALL_DIR, 'cordis.patch.yml')}`)
log(`bundle 清单：${join(INSTALL_DIR, 'package.json')}`)
if (inheritedPurgeTags > 0) log(`Purge 兼容：已继承随包模板中的 ${inheritedPurgeTags} 处修补标记（后续更新 Purge 后重跑本安装器刷新快照）`)

let desktopVersion = '(未探测到)'
try {
  const runtimeJson = join(HOME, 'dsh-runtimes', 'dsh-primary-runtime', 'runtime.json')
  if (existsSync(runtimeJson)) desktopVersion = JSON.parse(readFileSync(runtimeJson, 'utf8')).desktopVersion ?? desktopVersion
} catch {}

writeFileSync(join(INSTALL_DIR, 'README.md'), `# 「汉化模式」已安装到本机 DSH 桌面版（${desktopVersion} / 内核 ${KERNEL_VERSION}）

由 \`tools/install-hanhua-desktop.mjs\` 生成，可重复运行（幂等，不碰应用写入的其它设置行）。

## 装了什么

| 路径 | 作用 |
| --- | --- |
| \`<DSH_HOME>/hanhua/plugins/hanhua/index.js\` | 汉化引擎插件（逐工具容错：单个工具注册失败不影响其它工具） |
| \`<DSH_HOME>/hanhua/plugins/hanhua/engine/{host,client}.js\` | 「汉化工作台」动态包两半 |
| \`<DSH_HOME>/hanhua/plugins/hanhua/node_modules/{iconv-lite,safer-buffer}\` | 自带编码依赖 |
| \`<DSH_HOME>/hanhua/cordis.patch.yml\` | 预设声明（\`!!js\` 已求值为静态值；不可解析的行自动 disabled） |
| \`<DSH_HOME>/hanhua/package.json\` | bundle 清单（可 \`plugin_manager install_bundle\`） |
| \`<DSH_HOME>/profiles/${PROFILE}/cordis.patch.yml\` | 实际生效处（带标记的声明块，其它行原样保留） |

## 使用

1. **重启 DeepSeek Harness**。
2. 新建会话 → 预设选「**汉化模式**」→ 11 个工具：\`hanhua_scan/parse/translate/qa/glossary/export/config/ocr/media/usage/workbench\`。
3. 工作台（可选）：\`hanhua_workbench action=install\` → Cordis 面板点「仅允许此版本」。

## 与 dsh-purge 共存

- 从**当前安装的**随包 standard 派生，Purge 对模板的提示层修补（本次 ${inheritedPurgeTags} 处标记）随声明一起继承；
- 安装器只管理 \`# >>> hanhua-mode preset\` 到 \`# <<< hanhua-mode preset\` 自己的块，profile 中 Purge 的权限/提示覆盖配置原样保留；
- 更新 DSH 或 Purge 后重跑安装器刷新快照，再运行 \`node tests\\purge-compat.mjs\` 核对注入标记未丢失。

## 允许失败（本版设计）

- 声明生成期已把 \`!!js\`（含 \`customSkillDirs\` 的 \`baseUrl\` 依赖）算成静态值，避免 profile 里求值失败；
- 行名在本内核解析不到时自动 \`disabled: true\` 并在此报告，**其余行照常激活**；
- 插件内部逐个工具/逐个提示片段注册，单个失败只记录、不中断。

## 升级内核后

\`\`\`powershell
node tools\\sync-standard-template.mjs      # 可选（安装器现在直接从内核目录读模板）
node tools\\install-hanhua-desktop.mjs       # 重装（自动探测新内核）
node tests\\run-all.mjs                      # 全量自检
\`\`\`

## 回滚

\`\`\`powershell
Copy-Item "${join(HOME, 'profiles', PROFILE, 'cordis.patch.yml')}.hanhua-backup" "${join(HOME, 'profiles', PROFILE, 'cordis.patch.yml')}" -Force
Remove-Item "${INSTALL_DIR}" -Recurse -Force
\`\`\`
`, 'utf8')
log(`安装说明：${join(INSTALL_DIR, 'README.md')}（桌面版 ${desktopVersion} / 内核 ${KERNEL_VERSION}）`)

// ── 3) 结构化合并进 profile patch ────────────────────────────────────────────
if (!existsSync(PROFILE_PATCH)) throw new Error(`profile patch 不存在：${PROFILE_PATCH}（桌面版请先启动一次，或用 --profile 指定）`)
const original = readFileSync(PROFILE_PATCH, 'utf8').replace(/\r\n/g, '\n')
const MARK_START_RE = /^#\s*>>>\s*hanhua-mode preset/
const MARK_END_RE = /^#\s*<<<\s*hanhua-mode preset/
const LEGACY_HEADER_RES = [
  /^#\s*「汉化模式」预设声明/,
  /^#\s*安装：本文件的 insert 项/,
  /^#\s*或作为 bundle（package\.json/,
  /^# 内核：/, /^# 生成：node tools\/install-hanhua-desktop/,
]
const isTopLevelEntry = (line) => /^- /.test(line)

function stripManaged(text) {
  const lines = text.split('\n')
  const drop = new Set()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (MARK_START_RE.test(line) || MARK_END_RE.test(line)) { drop.add(i); continue }
    if (LEGACY_HEADER_RES.some((re) => re.test(line))) drop.add(i)
  }
  for (let i = 0; i < lines.length; i++) {
    if (!isTopLevelEntry(lines[i]) || drop.has(i)) continue
    let j = i + 1
    while (j < lines.length && !isTopLevelEntry(lines[j])) j++
    const body = lines.slice(i, j).join('\n')
    if (body.includes(`id: preset-${PRESET_ID}`)) for (let k = i; k < j; k++) drop.add(k)
    i = j - 1
  }
  return lines.filter((_, i) => !drop.has(i)).join('\n').replace(/\s*$/, '\n')
}

const declarationBody = declaration.replace(/^(#[^\n]*\n)+/, '').trimEnd()
const marked = `${MARK_START}\n${declarationBody}\n${MARK_END}\n`
const hadManaged = MARK_START_RE.test(original) || MARK_END_RE.test(original) || original.includes(`id: preset-${PRESET_ID}`)
const clean = stripManaged(original)
const next = clean.replace(/\s*$/, '\n') + '\n' + marked

const BACKUP = PROFILE_PATCH + '.hanhua-backup'
let backupText = hadManaged ? clean : original
const existingBackup = existsSync(BACKUP) ? readFileSync(BACKUP, 'utf8') : null
if (existingBackup !== null && !MARK_START_RE.test(existingBackup) && !existingBackup.includes(`id: preset-${PRESET_ID}`)) {
  backupText = existingBackup
}
writeFileSync(BACKUP, backupText, 'utf8')
writeFileSync(PROFILE_PATCH, next, 'utf8')

const foreignBefore = new Set(clean.split('\n'))
const foreignAfter = next.split('\n').filter((l) => !l.startsWith('# >>> ') && !l.startsWith('# <<< '))
const lost = [...foreignBefore].filter((l) => l.trim() !== '' && !foreignAfter.includes(l))
log(`profile patch 已更新（干净回滚点：${BACKUP}${MARK_START_RE.test(backupText) ? ' ⚠ 仍含汉化块' : ' ✅ 不含汉化块'}）`)
if (lost.length) {
  log(`⚠ 自检：以下 ${lost.length} 行在合并后消失了：`)
  lost.slice(0, 10).forEach((l) => log('    - ' + l))
} else {
  log('自检：汉化块之外的行全部保留 ✅')
}
if (warnings.length) {
  log(`\n允许失败：${warnings.length} 项已降级处理（其余照常）：`)
  warnings.forEach((w) => log('  - ' + w))
}
log(`\n完成（内核 ${KERNEL_VERSION}）。重启 DeepSeek Harness 后，新建会话选「汉化模式」。`)
