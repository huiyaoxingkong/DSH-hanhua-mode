/**
 * 「汉化模式」全量自检：一条命令跑完所有测试并给出汇总。
 *
 *   node tests/run-all.mjs [--quick]     # --quick 跳过最慢的 v2 端到端
 *
 * 覆盖：
 *   1. mount-check         预设组合「挂载级」检查（0.1.x 包装版时代；桌面版改用 validate-declaration）
 *   2. preset-health       真实 discovery 健康检查（同上）
 *   3. build-composition   组合文件是否等于「新版标准 + 汉化行」的派生结果（同上）
 *   4. sync-template       仓库 standard 模板是否与**当前桌面版**随包标准一致（升级漂移探测）
 *   5. validate-declaration 已安装 profile 里的 preset-hanhua 声明逐行可解析 + Config 合法
 *   6. build-check         生成物与 engine/src/ 一致 + 动态包信封契约
 *   7. subtitle / ebook / group / scan  纯函数库单测
 *   8. mediakit / winocr   子进程脚本自测（ZIP/HTTP、Windows OCR）
 *   9. imglib              Python 图像/PDF 工具自测
 *  10. harness             真实内核服务下的 scan→parse→translate→qa→export
 *  10b. mz-e2e              RPG Maker MZ 实战反馈修复项端到端（脚本字面量/插件参数/字体/覆盖率）
 *  11. v2-e2e              字幕/电子书/漫画/艺术字 OCR/账本 端到端（本地 mock API，不花 token）
 *
 * 环境变量：
 *   HANHUA_MODULES  内核 node_modules 路径（默认 <app>/resources/app/dsh/node_modules，即桌面版解包布局）
 *   HANHUA_PROFILE_PATCH  已安装的 profile 组合文件（默认 $DSH_HOME/profiles/$DSH_PROFILE/cordis.patch.yml）
 *   HANHUA_PYTHON   带 Pillow 的 python.exe（默认 DSH 运行时里的那个）
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve as pathResolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = pathResolve(HERE, '..')
const QUICK = process.argv.includes('--quick')
const NODE = process.execPath
const HOME = process.env.DSH_HOME || 'C:/Users/lihao/.dsh'
const PY = process.env.HANHUA_PYTHON || join(HOME, 'dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe')

const env = Object.assign({}, process.env)
if (!env.HANHUA_MODULES) env.HANHUA_MODULES = 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules'
const PROFILE_PATCH = env.HANHUA_PROFILE_PATCH || join(HOME, 'profiles', env.DSH_PROFILE || 'desktop', 'cordis.patch.yml')
const LEGACY_WRAPPER = 'D:/Agent-windows/DeepSeekHarness/data/.dsh/profiles/node_modules'

const CASES = [
  { name: 'mount-check（预设挂载级·0.1.x 包装版）', cmd: NODE, args: [join(HERE, 'mount-check.mjs')], skipIf: () => !existsSync(LEGACY_WRAPPER) },
  { name: 'preset-health（discovery·0.1.x 包装版）', cmd: NODE, args: [join(HERE, 'preset-health.mjs')], skipIf: () => !existsSync(LEGACY_WRAPPER) },
  { name: 'build-composition（组合派生一致性·0.1.x）', cmd: NODE, args: [join(HERE, 'build-composition.mjs'), '--check'], skipIf: () => !existsSync('D:/Agent-windows/DeepSeekHarness/core/packages/preset/agent-presets/presets/standard/agent.cordis.yml') },
  { name: 'sync-template（随包 standard 模板漂移）', cmd: NODE, args: [join(REPO, 'tools', 'sync-standard-template.mjs'), '--check'] },
  {
    // 这一关直接吃带 !!js 的原始模板；0.3.0 移除 entryListSchema 后，旧校验器会在这里失败。
    name: 'validate-template（原始 !!js 模板解析与求值）',
    cmd: NODE,
    args: [join(REPO, 'tools', 'validate-declaration.mjs'), join(REPO, 'tools', 'standard.patch.yml'), '--kernel', env.HANHUA_MODULES],
    skipIf: () => !existsSync(env.HANHUA_MODULES),
  },
  {
    name: 'validate-declaration（已安装预设声明）',
    cmd: NODE,
    args: [join(REPO, 'tools', 'validate-declaration.mjs'), PROFILE_PATCH, '--kernel', env.HANHUA_MODULES],
    skipIf: () => !existsSync(PROFILE_PATCH) || !existsSync(env.HANHUA_MODULES),
  },
  {
    name: 'prompt-vars（提示变量严格插值 / persona 渲染）',
    cmd: NODE,
    args: [join(REPO, 'tools', 'probe-prompt-vars.mjs'), '--kernel', env.HANHUA_MODULES, '--patch', PROFILE_PATCH],
    skipIf: () => !existsSync(PROFILE_PATCH) || !existsSync(env.HANHUA_MODULES),
  },
  { name: 'build-check（生成物一致 + 动态包信封）', cmd: NODE, args: [join(HERE, 'build-check.mjs')] },
  { name: 'subtitle（字幕库单测）', cmd: NODE, args: [join(HERE, 'subtitle.test.mjs')] },
  { name: 'ebook（电子书文本层单测）', cmd: NODE, args: [join(HERE, 'ebook.test.mjs')] },
  { name: 'group（图片字体关联分组单测）', cmd: NODE, args: [join(HERE, 'group.test.mjs')] },
  { name: 'scan（载体扫描辅助单测：占位符白名单/脚本字面量/字体 cmap）', cmd: NODE, args: [join(HERE, 'scan.test.mjs')] },
  { name: 'mediakit（ZIP/HTTP 工具）', cmd: NODE, args: [join(HERE, 'mediakit.test.mjs')] },
  { name: 'winocr（Windows OCR 桥）', cmd: NODE, args: [join(HERE, 'winocr.test.mjs')] },
  { name: 'imglib（图像/PDF 工具）', cmd: PY, args: [join(HERE, 'imglib.test.py')], skipIf: () => !existsSync(PY) },
  { name: 'harness（真实内核服务全流程）', cmd: NODE, args: [join(HERE, 'harness.mjs')], skipIf: () => !existsSync(env.HANHUA_MODULES) },
  { name: 'purge-compat（Purge 标记继承与托管块共存）', cmd: NODE, args: [join(HERE, 'purge-compat.mjs')], skipIf: () => !existsSync(env.HANHUA_MODULES) },
  { name: 'mz-e2e（MZ 实战反馈端到端：脚本/模板/插件参数/字体/覆盖率）', cmd: NODE, args: [join(HERE, 'mz-e2e.mjs')], skipIf: () => !existsSync(env.HANHUA_MODULES) },
  { name: 'fidelity-e2e（对白保真提示、拒译/删改闸门与恢复）', cmd: NODE, args: [join(HERE, 'fidelity-e2e.mjs')], skipIf: () => !existsSync(env.HANHUA_MODULES) },
  { name: 'v2-e2e（字幕/EPUB/漫画/OCR 端到端）', cmd: NODE, args: [join(HERE, 'v2-e2e.mjs')], skipIf: (c) => QUICK || !existsSync(env.HANHUA_MODULES) },
]

const results = []
for (const c of CASES) {
  if (c.skipIf && c.skipIf(c)) { results.push({ name: c.name, status: 'SKIP' }); console.log(`SKIP  ${c.name}（环境缺失）`); continue }
  const t0 = Date.now()
  const r = spawnSync(c.cmd, c.args, { cwd: REPO, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const ms = Date.now() - t0
  const ok = r.status === 0
  results.push({ name: c.name, status: ok ? 'PASS' : 'FAIL', ms })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}  (${ms} ms)`)
  if (!ok) {
    const tail = String((r.stdout || '') + (r.stderr || '')).split('\n').filter((l) => /FAIL|✖|Error|error|assert/i.test(l)).slice(0, 6)
    for (const l of tail) console.log('        ' + l.trim())
  }
}

const passed = results.filter((r) => r.status === 'PASS').length
const failed = results.filter((r) => r.status === 'FAIL').length
const skipped = results.filter((r) => r.status === 'SKIP').length
console.log(`\n===== 全量自检：${passed} 通过 / ${failed} 失败 / ${skipped} 跳过 =====`)
process.exit(failed === 0 ? 0 : 1)
