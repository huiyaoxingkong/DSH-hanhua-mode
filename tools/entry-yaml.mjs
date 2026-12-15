/**
 * 内核组合 YAML 的兼容入口。
 *
 * 0.1.x–0.2.x：`cordis-plugin-include` 导出 `entryListSchema`，调用方自己交给 js-yaml。
 * 0.3.0-rc.1：改为 `parseEntryYaml` / `stringifyEntryYaml`（内部用 js-yaml 的 customTags
 * 处理 `!!js`；旧的 `entryListSchema` 导出已不存在）。这里按“能力探测”选择实现，
 * 让校验器和安装器不再把内核升级误报成脚本语法错误。
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function loadKernelYaml(kernel) {
  const include = await import(pathToFileURL(join(kernel, '@deepseek-ai/cordis-plugin-include/lib/index.js')).href)
  if (typeof include.parseEntryYaml === 'function') {
    return {
      api: 'parseEntryYaml/stringifyEntryYaml',
      parse: (text) => include.parseEntryYaml(text) ?? [],
      stringify: (value, opts = {}) => include.stringifyEntryYaml(value, { lineWidth: opts.lineWidth ?? 200 }),
    }
  }
  if (include.entryListSchema === undefined) throw new Error('内核的 cordis-plugin-include 既无 parseEntryYaml，也无 entryListSchema')
  const yaml = await import(pathToFileURL(join(kernel, 'js-yaml/index.js')).href)
  return {
    api: 'entryListSchema + js-yaml',
    parse: (text) => yaml.load(text, { schema: include.entryListSchema }),
    stringify: (value, opts = {}) => yaml.dump(value, { lineWidth: 200, noRefs: true, quotingType: "'", forceQuotes: false, ...opts }),
  }
}
