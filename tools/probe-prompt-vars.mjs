/**
 * 针对性验证「提示变量」这条链路：
 *   1. 负对照：注册旧 suffix（含 {{cwd}}）→ assemble/renderPrompt 必须抛
 *      `unknown prompt variable "{{cwd}}"`（复现用户看到的报错）；
 *   2. 正对照：用安装后的真实声明里的 persona prefix/suffix + 插件指南片段 →
 *      渲染成功、文案出现在提示词里、指南原文不被当模板。
 *
 * 用法：node tools/probe-prompt-vars.mjs [--kernel <node_modules>] [--patch <cordis.patch.yml>]
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadKernelYaml } from './entry-yaml.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const argOf = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const KERNEL = resolve(argOf('--kernel', 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules'))
const PATCH = resolve(argOf('--patch', 'C:/Users/lihao/.dsh/profiles/desktop/cordis.patch.yml'))
const imp = (s) => import(pathToFileURL(join(KERNEL, s)).href)

const { Context } = await imp('@deepseek-ai/cordis/lib/index.js')
const { SystemPrompt, renderPrompt } = await imp('@deepseek-ai/dsh-system-prompt/lib/index.js')
const { ToolRuntime } = await imp('@deepseek-ai/dsh-tools/lib/index.js')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

/** 组装一个能渲染的最小运行时：systemPrompt + tools（0.3.0 需要原生根注册表）。 */
async function makeContext() {
  const ctx = new Context()
  // 0.3.0 的 SystemPrompt 注入 sessionProjections；本探针只需要提示层，给个最小桩。
  await ctx.plugin({ name: 'probe-session-projections', apply(c) { c.provide('sessionProjections', { register: () => () => {}, stateOf: () => null }) } })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  const nativeRootEntry = join(KERNEL, '@deepseek-ai/dsh-tool-registry-native/lib/index.js')
  const executorEntry = join(KERNEL, '@deepseek-ai/dsh-tool-executor-native/lib/index.js')
  if (existsSync(nativeRootEntry)) await ctx.plugin(await import(pathToFileURL(nativeRootEntry).href))
  else if (existsSync(executorEntry)) await ctx.plugin(await import(pathToFileURL(executorEntry).href))
  // 0.2.2 由 dsh-agent-loop 注册 provider/model；这里用同样的名字注册桩
  ctx.effect(() => ctx.systemPrompt.variable('provider', () => 'deepseek-account'))
  ctx.effect(() => ctx.systemPrompt.variable('model', () => 'deepseek-flash'))
  return ctx
}

// ── 1) 负对照：旧文案里的 {{cwd}} 必须复现报错 ───────────────────────────────
{
  const ctx = await makeContext()
  ctx.effect(() => ctx.systemPrompt.section({ name: 'probe:negative-suffix', order: 10200, text: '工作目录 {{cwd}} 是汉化项目根目录。' }))
  let err = null
  try { renderPrompt(await ctx.systemPrompt.assemble({})) } catch (e) { err = e }
  check('负对照：{{cwd}} 触发 unknown prompt variable（复现用户报错）',
    err !== null && /unknown prompt variable/.test(String(err.message)) && /\{\{cwd\}\}/.test(String(err.message)),
    err ? String(err.message).slice(0, 120) : '竟然没有报错')
}

// ── 2) 正对照：安装后的真实声明 → persona 文案 + 插件指南都能渲染 ─────────────
{
  // 声明里的 persona（prefix/suffix）与插件指南片段（来自构建产物）
  const yaml = await loadKernelYaml(KERNEL)
  const doc = yaml.parse(readFileSync(PATCH, 'utf8'))
  const preset = doc.flatMap((e) => (Array.isArray(e.insert) ? e.insert : [])).find((r) => r.name === '@deepseek-ai/dsh-agent-preset')
  const persona = preset?.config?.plugins?.find((r) => r.id === 'persona')
  check('声明里取到 persona 配置', !!persona?.config, JSON.stringify(persona?.config ?? null).slice(0, 80))

  const pluginText = readFileSync(join(HERE, '..', 'preset', 'plugins', 'hanhua', 'index.js'), 'utf8')
  const guideMatch = pluginText.match(/const GUIDE_LINES = \[([\s\S]*?)\n  \]/)
  const guide = guideMatch ? new Function('return [' + guideMatch[1] + ']')().join('\n') : ''
  check('构建产物里取到指南片段', guide.length > 100, `${guide.length} 字符`)

  const ctx = await makeContext()
  ctx.effect(() => ctx.systemPrompt.section({ name: 'probe:persona-prefix', order: 0, text: persona.config.prefix }))
  ctx.effect(() => ctx.systemPrompt.section({ name: 'probe:negative-suffix', order: 10200, text: persona.config.suffix }))
  ctx.effect(() => ctx.systemPrompt.section({ name: 'probe:tool-hanhua', order: 3200, interpolate: false, text: guide }))

  let rendered = null
  let err = null
  try { rendered = renderPrompt(await ctx.systemPrompt.assemble({})) } catch (e) { err = e }
  check('正对照：assemble + renderPrompt 不抛错', err === null, err ? String(err.message).slice(0, 140) : '')
  check('persona prefix 渲染出 {{model}}（已注册变量）', !!rendered && rendered.includes('deepseek-flash') && !rendered.includes('{{model}}'))
  check('persona suffix 已无未注册变量', !!rendered && rendered.includes('当前工作目录就是汉化项目根目录'))
  check('指南原文按字面渲染（interpolate:false）', !!rendered && rendered.includes('hanhua_scan'))
  check('指南包含可选的 Computer Use 验收路径', !!rendered && rendered.includes('cua_run_code') && rendered.includes('测试副本'))
}

const failed = results.filter((r) => !r.ok)
console.log(`\n===== 提示变量探针：${results.length - failed.length}/${results.length} 通过 =====`)
process.exit(failed.length ? 1 : 0)
