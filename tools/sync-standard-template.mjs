/**
 * 从当前安装的 DSH 桌面版 app.asar 里取出**随包 standard 预设组合**，刷新仓库模板
 * `tools/standard.patch.yml`（「汉化模式」预设声明就是由它派生的）。
 *
 * 为什么需要它：桌面版升级会改 standard 组合（0.2.0→0.2.1 就新增了 time-context /
 * tool-schedule / tool-plugin-market，并删掉了一些行）。模板过期会导致派生出的
 * 「汉化模式」缺少新版工具、或带着已被移除的行。
 *
 * 用法：
 *   node tools/sync-standard-template.mjs            # 刷新模板
 *   node tools/sync-standard-template.mjs --check    # 只比对，退出码 1 表示模板过期
 *   node tools/sync-standard-template.mjs --asar <path>   # 指定 app.asar
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const argv = process.argv.slice(2)
const argOf = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const CHECK = argv.includes('--check')

const DEFAULT_APP = 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness'
const APP = resolve(argOf('--app', DEFAULT_APP))
// 两种安装布局都支持：
//   · 解包布局（0.2.2 起出现过）：<app>/resources/app/dsh/node_modules/...
//   · asar 布局：<app>/resources/app.asar → 用 asar-read 抽出
const UNPACKED = join(APP, 'resources/app/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml')
const ASAR = join(APP, 'resources/app.asar')
const ASAR_READ = join(HERE, 'asar-read.mjs')
const TEMPLATE = join(HERE, 'standard.patch.yml')
const INSIDE = 'dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'

let extracted
if (existsSync(UNPACKED)) {
  extracted = readFileSync(UNPACKED, 'utf8').replace(/\r\n/g, '\n')
  console.log(`模板来源：解包布局 ${UNPACKED}`)
} else if (existsSync(ASAR) && existsSync(ASAR_READ)) {
  const tmp = mkdtempSync(join(tmpdir(), 'hanhua-std-'))
  const out = join(tmp, 'standard.patch.yml')
  const r = spawnSync(process.execPath, [ASAR_READ, 'cat', ASAR, INSIDE, out], { encoding: 'utf8' })
  if (r.status !== 0 || !existsSync(out)) throw new Error('从 app.asar 取 standard 模板失败：' + (r.stderr || r.stdout))
  extracted = readFileSync(out, 'utf8').replace(/\r\n/g, '\n')
  rmSync(tmp, { recursive: true, force: true })
  console.log(`模板来源：asar ${ASAR}`)
} else {
  throw new Error(`找不到随包 standard 模板（既无 ${UNPACKED}，也无 ${ASAR}）；用 --app 指定安装目录`)
}

const current = existsSync(TEMPLATE) ? readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n') : ''

// 只比较「行」层面的差异，便于人读
const rows = (text) => text.split('\n').map((l) => l.trimEnd()).filter((l) => l !== '')
const diff = (a, b) => {
  const A = rows(a)
  const B = rows(b)
  const setA = new Set(A)
  const setB = new Set(B)
  return { added: B.filter((l) => !setA.has(l)), removed: A.filter((l) => !setB.has(l)) }
}

if (current === extracted) {
  console.log('OK  tools/standard.patch.yml 与当前桌面版随包模板一致')
  process.exit(0)
}
const d = diff(current, extracted)
console.log(`模板与当前桌面版随包版本不一致（当前 ${current.split('\n').length} 行 → 新版 ${extracted.split('\n').length} 行）`)
if (d.added.length) { console.log(`  新版新增/变化 ${d.added.length} 行：`); d.added.forEach((l) => console.log('    + ' + l)) }
if (d.removed.length) { console.log(`  旧模板多余 ${d.removed.length} 行：`); d.removed.forEach((l) => console.log('    - ' + l)) }

if (CHECK) {
  console.log('\n--check：模板已过期（运行 node tools/sync-standard-template.mjs 刷新）')
  process.exit(1)
}
if (current !== '') copyFileSync(TEMPLATE, TEMPLATE + '.bak')
writeFileSync(TEMPLATE, extracted, 'utf8')
console.log(`\n已刷新 ${TEMPLATE}${current !== '' ? `（旧版备份：${TEMPLATE}.bak）` : ''}`)
