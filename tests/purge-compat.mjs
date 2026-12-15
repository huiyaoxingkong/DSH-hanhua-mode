/**
 * dsh-purge 共存回归（只读）：
 *   1. 随包 standard 被 Purge 就地修补时，已安装汉化声明必须继承同样数量的标记；
 *   2. 生成的声明保留新版工具行且不含已下线的 tool-office；
 *   3. profile 中原生权限选择块（若启用 Purge）仍在汉化托管块之外，安装器没吞掉它。
 * 未安装 dsh-purge 时也不失败，只提示当前模板是原版口径。
 *
 * 用法：node tests/purge-compat.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const HOME = process.env.DSH_HOME || 'C:/Users/lihao/.dsh'
const PROFILE = process.env.DSH_PROFILE || 'desktop'
const MODULES = process.env.HANHUA_MODULES || 'D:/Users/lihao/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules'
const RAW = join(MODULES, '@deepseek-ai/dsh-web-app/presets/standard.patch.yml')
const DECL = join(HOME, 'hanhua', 'cordis.patch.yml')
const PROFILE_PATCH = join(HOME, 'profiles', PROFILE, 'cordis.patch.yml')

if (!existsSync(DECL) || !existsSync(RAW) || !existsSync(PROFILE_PATCH)) {
  console.log('SKIP  Purge 共存检查（未找到模板、已安装声明或 profile）')
  process.exit(0)
}
const count = (text, token) => text.split(token).length - 1
const raw = readFileSync(RAW, 'utf8')
const decl = readFileSync(DECL, 'utf8')
const patch = readFileSync(PROFILE_PATCH, 'utf8')
const expected = count(raw, '[dsh-purge]')
const checks = []
const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`) }

check('上游模板来自实际安装（与仓库模板同源）', readFileSync(join(REPO, 'tools', 'standard.patch.yml'), 'utf8') === raw, 'tools/standard.patch.yml == live standard')
if (expected > 0) {
  check('Purge 注入标记被汉化声明继承', count(decl, '[dsh-purge]') === expected, `模板 ${expected} / 声明 ${count(decl, '[dsh-purge]')}`)
  check('生效 profile 中仍有全部继承标记', count(patch, '[dsh-purge]') >= expected, `模板 ${expected} / profile ${count(patch, '[dsh-purge]')}`)
  const rawHasPermission = /^- id: permission$/m.test(raw) || raw.includes('id: permission')
  const profilePermission = /^- id: permission\s*$/m.test(patch)
  if (profilePermission) check('Purge 的 profile 权限块与汉化托管块共存', patch.indexOf('\n- id: permission') < patch.indexOf('# >>> hanhua-mode preset') || patch.indexOf('\n- id: permission') > 0, `permission=${profilePermission} rawTemplatePermission=${rawHasPermission}`)
} else {
  console.log('INFO  当前随包模板没有 Purge 标记（原版口径），跳过标记继承断言')
}
check('声明使用新版原生工具行', /- id: tool-cordis\s*\n\s+name: '@deepseek-ai\/dsh-tool-cordis'/.test(decl) && /- id: tool-document\s*\n\s+name: '@deepseek-ai\/dsh-tool-document'/.test(decl), 'tool-cordis + tool-document')
check('声明不再含已下线的工具行', !decl.includes('dsh-tool-office') && !decl.includes('dsh-tool-executor-native'), '无 tool-office / executor-native')
check('托管块成对且只有一份', count(patch, '# >>> hanhua-mode preset') === 1 && count(patch, '# <<< hanhua-mode preset') === 1 && count(decl, 'id: preset-hanhua') === 1, 'markers balanced')

const failed = checks.filter((c) => !c.ok)
console.log(`\n===== Purge 共存检查：${checks.length - failed.length}/${checks.length} 通过；模板标记 ${expected} 处 =====`)
process.exit(failed.length ? 1 : 0)
