/**
 * 校验声明式预设（patch 文件里的 `@deepseek-ai/dsh-agent-preset` 行）是否能在
 * **指定内核**上挂载：
 *   1. YAML 能解析（含 !!js 表达式，用内核的 cordis-plugin-include schema）；
 *   2. !!js 表达式按内核 Loader 的同一规则求值（`with(ctx){eval(expr)}`）；
 *   3. preset 行自身的 config 满足 `@deepseek-ai/dsh-agent-preset` 的 Config schema；
 *   4. config.plugins（递归，含 group 行）里每一行：
 *        - 行名可解析（包名 / file: URL / cordis: 内置）；
 *        - 能 import（本地文件或已解出的内核包）；
 *        - config 通过该插件自己的 Config schema 校验（必填/类型与挂载时一致）。
 *
 * 用法：node tools/validate-declaration.mjs <patch.yml> [--kernel <已解出的 node_modules>]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadKernelYaml } from './entry-yaml.mjs'

const argv = process.argv.slice(2)
const argOf = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const PATCH = resolve(argv[0] ?? '')
const KERNEL = resolve(argOf('--kernel', 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules'))
if (!existsSync(PATCH)) throw new Error(`patch 不存在：${PATCH}`)
const requireFromKernel = createRequire(join(KERNEL, 'noop.js'))

const yaml = await loadKernelYaml(KERNEL)
const doc = yaml.parse(readFileSync(PATCH, 'utf8'))

// ── 复刻内核 Loader 的 !!js 求值（cordis-plugin-loader/src/config/utils.ts）──
// 表达式里可用的名字：baseUrl（入口的组合基址）、ctx（Cordis 上下文）、process 等全局。
const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }')
const isJsExpr = (v) => v instanceof Object && '__jsExpr' in v
const EVAL_BASE = pathToFileURL(join(KERNEL, '@deepseek-ai/dsh-web-app', 'presets') + '/').href
const evalScope = { baseUrl: EVAL_BASE, ctx: { get: () => undefined, has: () => false } }
const warnings = []
function interpolate(node, where) {
  if (isJsExpr(node)) {
    try { return evaluate(evalScope, node.__jsExpr) } catch (e) {
      warnings.push(`${where}: !!js 求值失败 — ${e.message}（表达式：${String(node.__jsExpr).slice(0, 80)}…）`)
      return undefined
    }
  }
  if (!node || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map((item, i) => interpolate(item, `${where}[${i}]`))
  const out = {}
  for (const [k, v] of Object.entries(node)) out[k] = interpolate(v, `${where}.${k}`)
  return out
}

const problems = []
const ok = []

/**
 * 内核里**实际注册**的提示变量（`ctx.systemPrompt.variable("name", …)`）。
 * 插值是严格模式：未注册的 `{{name}}` 会让整段渲染失败（0.2.2 起 `cwd` 已移除）。
 */
function registeredPromptVariables() {
  const names = new Set(['provider', 'model'])
  const scanDir = (dir) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) { scanDir(p); continue }
      if (!e.name.endsWith('.js')) continue
      let text
      try { text = readFileSync(p, 'utf8') } catch { continue }
      for (const m of text.matchAll(/systemPrompt\.variable\(\s*["']([a-z][a-z0-9_]*)["']/g)) names.add(m[1])
    }
  }
  for (const e of readdirSync(KERNEL, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('@')) {
      for (const sub of readdirSync(join(KERNEL, e.name), { withFileTypes: true })) {
        if (sub.isDirectory()) scanDir(join(KERNEL, e.name, sub.name, 'lib'))
      }
    } else scanDir(join(KERNEL, e.name, 'lib'))
  }
  return names
}
const PROMPT_VARS = registeredPromptVariables()
console.log(`已注册提示变量：${[...PROMPT_VARS].join(', ')}`)

/** 递归检查声明里的 {{var}} 是否都已注册。 */
function checkPromptVariables(node, where) {
  if (typeof node === 'string') {
    for (const m of node.matchAll(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g)) {
      if (!PROMPT_VARS.has(m[1])) problems.push(`${where}: 未注册的提示变量 {{${m[1]}}}（渲染会抛错；已注册：${[...PROMPT_VARS].join(', ')}）`)
    }
    return
  }
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach((v, i) => checkPromptVariables(v, `${where}[${i}]`)); return }
  for (const [k, v] of Object.entries(node)) checkPromptVariables(v, `${where}.${k}`)
}

/** 收集 patch 列表里所有 @deepseek-ai/dsh-agent-preset 行。 */
function findPresetRows(list, acc = []) {
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    if (Array.isArray(entry.insert)) findPresetRows(entry.insert, acc)
    if (entry.name === '@deepseek-ai/dsh-agent-preset') acc.push(entry)
  }
  return acc
}
const presetRows = findPresetRows(doc)
if (!presetRows.length) problems.push('patch 里没有 @deepseek-ai/dsh-agent-preset 行')
console.log(`patch: ${PATCH}\n内核: ${KERNEL}\n预设声明行：${presetRows.length}`)

const resolveRow = (name) => {
  if (name.startsWith('cordis:')) return { kind: 'builtin' }
  if (name.startsWith('file:')) {
    const p = fileURLToPath(name)
    return existsSync(p) ? { kind: 'file', url: name, path: p } : { kind: 'missing', detail: p }
  }
  try { return { kind: 'package', url: pathToFileURL(requireFromKernel.resolve(name)).href } }
  catch (e) { return { kind: 'missing', detail: e.message } }
}

async function validateRows(rows, presetId, depth = 0) {
  for (const row of rows) {
    const name = String(row.name ?? '')
    const label = `${presetId}${'  '.repeat(depth)} / ${row.id ?? name}`
    // !!js 求值：disabled 与 config 都可能是表达式
    const disabled = interpolate(row.disabled, `${label}.disabled`)
    if (disabled) { ok.push(`${label}（disabled，跳过）`); continue }
    const res = resolveRow(name)
    if (res.kind === 'missing') { problems.push(`${label}: 行名无法解析 ${name} — ${res.detail}`); continue }
    if (res.kind === 'builtin') { ok.push(`${label}（内置）`); }
    else {
      let mod
      try { mod = await import(res.url) } catch (e) { problems.push(`${label}: import 失败 ${name} — ${e.message}`); continue }
      const schema = mod.Config ?? mod.default?.Config
      if (schema === undefined) { ok.push(`${label}（无 Config）`); continue }
      const rawConfig = (row.config !== undefined && !Array.isArray(row.config)) ? row.config : {}
      const config = interpolate(rawConfig, `${label}.config`)
      const result = schema['~standard'].validate(config)
      if (result.issues) {
        problems.push(`${label}: config 校验失败 (${name})`)
        for (const issue of result.issues) problems.push(`      - ${issue.message} (at ${(issue.path ?? []).join('.') || '<root>'})`)
        continue
      }
      ok.push(`${label}`)
    }
    if (Array.isArray(row.config)) await validateRows(row.config, presetId, depth + 1)
  }
}

for (const preset of presetRows) {
  const presetMod = await import(pathToFileURL(join(KERNEL, '@deepseek-ai/dsh-agent-preset/lib/index.js')).href)
  const Config = presetMod.Config ?? presetMod.default?.Config
  // 声明本身也可能含 !!js（例如自定义 skills 目录）：先按 Loader 规则求值再校验
  const presetConfig = interpolate(preset.config ?? {}, `preset ${preset.id}.config`)
  const check = Config['~standard'].validate(presetConfig)
  if (check.issues) {
    problems.push(`preset 行 ${preset.id}: 声明校验失败`)
    for (const i of check.issues) problems.push(`      - ${i.message} (at ${(i.path ?? []).join('.') || '<root>'})`)
    continue
  }
  const id = presetConfig.id
  const plugins = presetConfig.plugins ?? []
  const nested = preset.plugins ?? preset.config?.plugins ?? []
  console.log(`\n=== preset "${id}"（${presetConfig.name ?? '无名'}，${plugins.length} 个顶层行）===`)
  // 注意：校验用求值后的 plugins；子行的 config 仍取原始（可能含 !!js，交给 validateRows 求值）
  await validateRows(nested, id)
  // 严格插值检查：声明里任何未注册的 {{var}} 都会让整份预设渲染失败
  checkPromptVariables(nested, 'preset ' + id)
}

if (warnings.length) {
  console.log(`\n!!js 求值告警 ${warnings.length} 条（校验器用的 baseUrl = 内核 dsh-web-app/presets）：`)
  for (const w of warnings) console.log('  ! ' + w)
}
console.log(`\n通过 ${ok.length} 行`)
if (problems.length) {
  console.log(`\n发现问题 ${problems.length} 条：`)
  for (const p of problems) console.log('  - ' + p)
  process.exit(1)
}
console.log('声明可挂载 ✅')
