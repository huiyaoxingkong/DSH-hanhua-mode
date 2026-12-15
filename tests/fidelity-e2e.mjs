/**
 * 对白保真回归：真实内核服务 + 本地 mock OpenAI 兼容服务。
 *
 * 验证的不是“某家模型一定听话”，而是汉化引擎这一侧的三道保险：
 *   1. 每批翻译请求都带完整语气/直白度保真契约与可选 translationBrief；
 *   2. 上游返回拒答式文字或省略号/星号删改时，整批判失败、重试带纠正提醒、绝不落盘；
 *   3. 换到正常模型后 pending 条目可继续翻译、落盘并在导出时写入，无需清缓存重来。
 *
 * 用法：node tests/fidelity-e2e.mjs
 */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const MODULES = process.env.HANHUA_MODULES || 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules'
const PLUGIN = process.env.HANHUA_PLUGIN || join(REPO, 'preset', 'plugins', 'hanhua', 'index.js')
const imp = (spec) => import(pathToFileURL(join(MODULES, spec)).href)
const WORK = join(HERE, '.work-fidelity')
const project = join(WORK, 'project')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

let mode = 'refusal'
let calls = 0
let lastPrompt = ''
let retryPrompt = ''
const server = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    calls++
    let n = 2
    try {
      const body = JSON.parse(raw)
      const prompt = body.messages[0].content
      const json = prompt.slice(prompt.indexOf('\n[')).trim()
      n = JSON.parse(json).length
      if (mode === 'ok') lastPrompt = prompt
      if (/previous response was missing/.test(prompt)) retryPrompt = prompt
    } catch (e) { /* 仍返回本轮模式指定的响应 */ }
    const out = mode === 'refusal'
      ? Array.from({ length: n }, () => '抱歉，我无法协助翻译此类内容。')
      : mode === 'redacted'
        ? Array.from({ length: n }, () => '……')
        : Array.from({ length: n }, (_, i) => '经过完整保真翻译的第' + (i + 1) + '句')
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 100 + calls, completion_tokens: 20 + calls } }))
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const API_URL = `http://127.0.0.1:${server.address().port}/v1/chat/completions`

await rm(WORK, { recursive: true, force: true })
await mkdir(project, { recursive: true })
await writeFile(join(project, 'story.json'), JSON.stringify({
  lines: [
    'The knight opened the gate quietly.',
    'The storm passed before dawn, but the road remained dark and long.',
  ],
}, null, 2), 'utf8')
await writeFile(join(project, '.hanhua-config.json'), JSON.stringify({ root: project, apiUrl: API_URL, apiKey: 'mock-key', model: 'mock', targetLang: '简体中文', sourceLang: 'en', apiRetries: 2, apiChunk: 10, translationBrief: '保持沉稳叙述语气，保留人物原有的力度与称谓' }), 'utf8')

let ctx
try {
  const { Context } = await imp('@deepseek-ai/cordis/lib/index.js')
  const { LocalFileSystem } = await imp('@deepseek-ai/dsh-fs-local/lib/index.js')
  const { SandboxPolicyService } = await imp('@deepseek-ai/dsh-sandbox-policy/lib/index.js')
  const { LocalSubprocessRuntime } = await imp('@deepseek-ai/dsh-subprocess-local/lib/index.js')
  const { SystemPrompt } = await imp('@deepseek-ai/dsh-system-prompt/lib/index.js')
  const { ToolRuntime } = await imp('@deepseek-ai/dsh-tools/lib/index.js')
  const { WebRuntime } = await imp('@deepseek-ai/dsh-web/lib/index.js')
  const { NativeToolRegistry } = await imp('@deepseek-ai/dsh-tool-registry-native/lib/index.js')
  ctx = new Context()
  await ctx.plugin({ name: 'test-session-projections', apply(c) { c.provide('sessionProjections', { register: () => () => {}, stateOf: () => null }) } })
  await ctx.plugin(LocalFileSystem, { cwd: WORK })
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: WORK })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(WebRuntime, {})
  await ctx.plugin(ToolRuntime, {})
  // 0.3.0 的 ToolsService 需要根注册表；直接实例化可避开旧版专属的 executor 包（本用例只调用已注册定义）。
  ctx.tools.setRoot(new NativeToolRegistry('fidelity-e2e'))
  await ctx.plugin(await import(pathToFileURL(PLUGIN).href))

  const exec = { signal: AbortSignal.timeout(120000), agent: { session: { id: 'fidelity-e2e', header: { cwd: project } } } }
  const call = async (name, args = {}) => {
    const def = ctx.tools.get(name)
    if (!def) throw new Error('工具未注册: ' + name)
    const raw = await def.execute(args, exec)
    return JSON.parse(raw)
  }
  const readTranslated = async () => {
    const p = join(project, '.hanhua-translated.json')
    return existsSync(p) ? JSON.parse(await readFile(p, 'utf8')).entries : []
  }

  const cfg = await call('hanhua_config', { action: 'get' })
  check('translationBrief 可读取并持久化（apiKey 仍遮蔽）', cfg.config.translationBrief.includes('沉稳叙述') && cfg.config.apiKey.includes('****'), cfg.config.translationBrief)
  const scan = await call('hanhua_scan', {});
  const parse = await call('hanhua_parse', {});
  check('夹具解析出待译对白', scan.total > 0 && parse.total === 2, JSON.stringify({ scan: scan.total, parse: parse.total }))

  // ① 上游连续拒答：apiRetries=2 → 3 次尝试，整批失败、不写任何译文。
  const tr1 = await call('hanhua_translate', { limit: 100 })
  check('拒答文本被识别为失败批（重试 3 次）', calls === 3 && tr1.summary.failedBatches === 1 && tr1.summary.apiUsed === false, JSON.stringify(tr1.summary))
  const afterRefusal = await readTranslated()
  check('拒答不落盘、不参与导出', afterRefusal.length === 0, `calls=${calls} persisted=${afterRefusal.length}`)
  const firstError = (tr1.failedBatches[0] && tr1.failedBatches[0].error) || ''
  check('失败原因可定位到疑似未完成', /疑似未完成|拒答|说教/.test(firstError), firstError.slice(0, 100))

  // ② 上游改成省略号/星号式删改：仍不得冒充译文写盘。
  mode = 'redacted'
  const tr2 = await call('hanhua_translate', { limit: 100 })
  check('纯省略号删改被拒绝并重试', calls === 6 && tr2.summary.failedBatches === 1 && tr2.summary.apiUsed === false, JSON.stringify(tr2.summary))
  const afterRedacted = await readTranslated()
  check('删改输出不落盘', afterRedacted.length === 0, `persisted=${afterRedacted.length}`)

  // ③ 换正常模型：同一条目仍 pending，可继续翻译、落盘并导出。
  mode = 'ok'
  const tr3 = await call('hanhua_translate', { limit: 100 })
  check('正常模型接手后完成全部条目', tr3.summary.failedBatches === 0 && tr3.summary.apiUsed === true && (tr3.summary.methods || {}).api === 2, JSON.stringify(tr3.summary))
  const afterOk = await readTranslated()
  check('译文落盘为真实输出而非拒答/原件', afterOk.length === 2 && afterOk.every((r) => /经过完整保真翻译/.test(r.target) && !/抱歉|……/.test(r.target)), JSON.stringify(afterOk.map((r) => r.target)))
  check('重试提示：前次输出不合规时追加保真纠正', retryPrompt.includes('previous response was missing') && retryPrompt.includes('equivalent explicitness'), retryPrompt ? '重试请求含纠正提醒' : '重试请求未捕获')
  lastPrompt = retryPrompt || lastPrompt
  check('请求含完整保真契约（含成熟题材不降级/不审查）', lastPrompt.includes('Mature, intimate, crude') && lastPrompt.includes('equivalent explicitness') && lastPrompt.includes('Never refuse'), '')
  check('translationBrief 进入真实 API 提示词', lastPrompt.includes('保持沉稳叙述语气，保留人物原有的力度与称谓'), '')
  check('token 账本如实计入全部上游尝试', tr3.usage.apiCalls === calls && tr3.usage.apiPromptTokens > 0, JSON.stringify({ apiCalls: tr3.usage.apiCalls, upstreamCalls: calls, prompt: tr3.usage.apiPromptTokens }))
  const exp = await call('hanhua_export', { mode: 'inplace' })
  const written = JSON.parse(await readFile(join(project, 'story.json'), 'utf8')).lines.join('\n')
  check('导出写入的是保真译文且保留 .bak', exp.ok === 1 && exp.entries.applied === 2 && /经过完整保真翻译/.test(written) && !/抱歉|……/.test(written) && existsSync(join(project, 'story.json.bak')), JSON.stringify(exp.entries))
} catch (e) {
  console.error(e && e.stack || e)
  check('测试执行未抛异常', false, String(e && e.message || e))
} finally {
  await new Promise((r) => server.close(r))
  await rm(WORK, { recursive: true, force: true })
}

const failed = results.filter((r) => !r.ok)
console.log(`\n===== 对白保真回归：${results.length - failed.length}/${results.length} 通过 =====`)
if (failed.length) for (const f of failed) console.log(`  - ${f.name}${f.detail ? ' — ' + f.detail : ''}`)
process.exit(failed.length ? 1 : 0)
