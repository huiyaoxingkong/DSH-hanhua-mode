// ═══════════════════════════════════════════════════════════════════════════
// 汉化引擎 · 载体扫描辅助（canonical scan）—— 纯函数，可独立单测
//
// 这一层专门处理「实战反馈」里暴露的 RPG Maker MZ 载体形态：
//   · 占位符白名单（不再用 `\\[A-Za-z]+` 这种无长度上限的模式吞掉后续单词）
//   · 355/655 脚本块里的字符串字面量 + 模板字符串字面片段（含偏移，可原位回写）
//   · 脚本文本的两套转义层（401 正文已是解析后的文本 / 355 仍是 JS 源码）
//   · js/plugins.js 的 $plugins[].parameters（带 JSON 字符串偏移，可原位回写）
//   · 插件对 Node API 的依赖（fs / path.parse / readdirSync …）——移动端运行时会缺
//   · 字体 cmap 的 CJK 覆盖（把字做成图片字体之外，最常见的「汉化后全是方块」）
//
// 约定：不访问 ctx 服务、不读写文件；需要文件内容由 core.js 读好后传进来。
// ═══════════════════════════════════════════════════════════════════════════

// ── 1) 占位符白名单 ─────────────────────────────────────────────────────────
// 白名单内原样保留，白名单外一律当普通文本：
//   \n \v[n] \c[n] \f \i \p \x1b[c[n]] \N[n] \V[n] \P[n] \G \ms[n] \FS[n] \{ \}
//   %s %1$d {0} ${expr} $1 <tag> ⟦0⟧ \\ \. \! \| \> \< \$ \\
// 关键点：每个分支都有**明确边界**，`\nThank` 只会命中 `\n`，不会吞掉 Thank。
export const PLACEHOLDER_PATTERNS = [
  '%[-+0-9.#]*[A-Za-z%]',      // printf：%s %d %1$s %%
  '\\{\\d+\\}',                 // {0} {1}
  '\\$\\{[^{}]*\\}',            // ${v[310]} —— 模板字符串表达式（只保护，不翻译）
  '\\$\\d+',                    // $1 正则反向引用
  '\\\\[nfip|!.<>{}$\\\\]',     // \n \f \i \p \| \! \. \< \> \{ \} \$ \\
  '\\\\[vcNVG]\\[\\d+\\]',      // \v[1] \c[2] \N[1] \V[1] \G
  '\\\\P\\[\\d+\\]',
  '\\\\G',
  '\\\\ms\\[\\d+\\]',
  '\\\\FS\\[\\d+\\]',
  '\\\\x1b(?:[cC]\\[\\d+\\])?', // krkr 的 ESC 序列
  '<[A-Za-z/!][^<>]{0,119}>',   // <b> <color=#fff> <br>（<\v[104]> 这类文本里的尖括号不算标签）
  '\\u27e6\\d+\\u27e7',         // ASS 覆写标签占位符 ⟦0⟧
]
export const PLACEHOLDER_RE = new RegExp('(?:' + PLACEHOLDER_PATTERNS.join('|') + ')', 'g')

export function placeholdersOf(text) {
  const m = String(text == null ? '' : text).match(PLACEHOLDER_RE)
  return (m || []).slice().sort()
}

// ── 2) 脚本文本评分（置信度） ───────────────────────────────────────────────
// 「纯 ASCII 字母 → 一定是变量名」这条老规则把 Luteal / Return / None 这类
// **本身就是玩家可见文本**的单词全跳过了。这里改成打分：低分不丢弃，只标记，
// 由调用方（配置 scriptMinConfidence）决定要不要翻译。
const CODE_WORDS = new Set(['true', 'false', 'null', 'undefined', 'function', 'return', 'var', 'let', 'const',
  'this', 'new', 'typeof', 'instanceof', 'in', 'of', 'if', 'else', 'for', 'while', 'break', 'continue',
  'switch', 'case', 'default', 'try', 'catch', 'finally', 'throw', 'class', 'extends', 'super', 'delete',
  'void', 'yield', 'async', 'await', 'import', 'export', 'from', 'as', 'static', 'get', 'set'])

export function scriptTextConfidence(raw) {
  const t = String(raw == null ? '' : raw).trim()
  if (!t) return 0
  if (CODE_WORDS.has(t.toLowerCase())) return 0
  if (!/[A-Za-z]{2,}/.test(t)) return 0
  if (t.length > 400) return 0.02
  // 单个词（无空格）：可能是 UI 标签（Luteal / Return），也可能是标识符（frame）
  if (!/\s/.test(t)) {
    if (/^[A-Za-z_$][\w$]*$/.test(t)) {
      if (/^[A-Z]/.test(t) && t.length > 2) return 0.35   // 首字母大写的单词：多半是显示文本
      return 0.12
    }
    if (/^[\w$.]+$/.test(t)) return 0.05                  // a.b / a_b：路径/属性
    if (/^[A-Za-z][A-Za-z0-9 _'\-]*$/.test(t)) return 0.25
    return 0.1
  }
  let s = 0.2
  if (/\s/.test(t)) s += 0.25
  if (/[.!?\u2026:]["')\]]?$/.test(t)) s += 0.15
  if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(t)) s += 0.05
  if (/^[A-Z]/.test(t)) s += 0.05
  if (/[(){};=<>]|=>|\+\+|--|\|\||&&/.test(t)) s -= 0.35   // 代码语法
  if (/\b[A-Za-z_$][\w$]*\s*\(/.test(t)) s -= 0.2          // 调用
  if (/\b(document|window|Math|JSON|Object|Array|console|parseInt|require)\b\s*[.(]/.test(t)) s -= 0.3
  if (/^[\s\W\d]+$/.test(t.replace(/\\[A-Za-z]+(?:\[\d+\])?/g, ''))) s -= 0.1
  return Math.max(0, Math.min(1, Number(s.toFixed(2))))
}

// ── 3) 脚本字符串扫描（单/双引号 + 模板字符串字面片段） ─────────────────────
// 返回 [{ text, start, end, quote, kind, confidence }]，start/end 是**内容**在源码中的
// 区间（不含引号），可直接用于原位回写；`${}` 里的表达式不参与翻译，只保留偏移。
function skipQuotedAt(src, i) {
  const q = src[i]
  let j = i + 1
  while (j < src.length) {
    const c = src[j]
    if (c === '\\') { j += 2; continue }
    if (c === q) return j + 1
    if (c === '\n') return j
    j++
  }
  return j
}

function skipTemplateAt(src, i) {
  let j = i + 1
  while (j < src.length) {
    const c = src[j]
    if (c === '\\') { j += 2; continue }
    if (c === '`') return j + 1
    if (c === '$' && src[j + 1] === '{') { j = skipTemplateExpr(src, j + 2); continue }
    j++
  }
  return j
}

function skipTemplateExpr(src, i) {
  let depth = 1
  let j = i
  while (j < src.length) {
    const c = src[j]
    if (c === "'" || c === '"') { j = skipQuotedAt(src, j); continue }
    if (c === '`') { j = skipTemplateAt(src, j); continue }
    if (c === '/' && src[j + 1] === '/') { const k = src.indexOf('\n', j); j = k < 0 ? src.length : k + 1; continue }
    if (c === '/' && src[j + 1] === '*') { const k = src.indexOf('*/', j + 2); j = k < 0 ? src.length : k + 2; continue }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return j + 1 }
    j++
  }
  return j
}

export function scriptLiterals(src) {
  const text = String(src == null ? '' : src)
  const n = text.length
  const out = []
  let i = 0
  const prevSignificant = (idx) => {
    for (let k = idx - 1; k >= 0; k--) { const c = text[k]; if (!/\s/.test(c)) return c }
    return ''
  }
  const regexAllowed = (idx) => {
    const p = prevSignificant(idx)
    return p === '' || '(,=:[!&|?{};+-*%~^<>'.includes(p)
  }
  const frag = (start, end, kind, quote) => {
    if (end <= start) return
    const raw = text.slice(start, end)
    if (!raw.trim()) return
    out.push({ text: raw, start, end, quote, kind, confidence: scriptTextConfidence(raw) })
  }
  while (i < n) {
    const c = text[i]
    if (c === '/' && text[i + 1] === '/') { const k = text.indexOf('\n', i); i = k < 0 ? n : k + 1; continue }
    if (c === '/' && text[i + 1] === '*') { const k = text.indexOf('*/', i + 2); i = k < 0 ? n : k + 2; continue }
    if (c === "'" || c === '"') {
      let j = i + 1
      let closed = false
      while (j < n) {
        const ch = text[j]
        if (ch === '\\') { j += 2; continue }
        if (ch === c) { closed = true; break }
        if (ch === '\n') break
        j++
      }
      if (closed) { frag(i + 1, j, 'string', c); i = j + 1 } else i++
      continue
    }
    if (c === '`') {
      let j = i + 1
      let fragStart = j
      let closed = false
      while (j < n) {
        const ch = text[j]
        if (ch === '\\') { j += 2; continue }
        if (ch === '`') { frag(fragStart, j, 'template', '`'); closed = true; break }
        if (ch === '$' && text[j + 1] === '{') {
          frag(fragStart, j, 'template', '`')
          j = skipTemplateExpr(text, j + 2)
          fragStart = j
          continue
        }
        j++
      }
      i = closed ? j + 1 : n
      continue
    }
    if (c === '/' && regexAllowed(i)) {
      let j = i + 1
      let inClass = false
      while (j < n) {
        const ch = text[j]
        if (ch === '\\') { j += 2; continue }
        if (ch === '[') inClass = true
        else if (ch === ']') inClass = false
        else if (ch === '/' && !inClass) break
        else if (ch === '\n') break
        j++
      }
      i = j + 1
      while (i < n && /[a-z]/i.test(text[i])) i++
      continue
    }
    i++
  }
  return out
}

// 脚本文本回写：target 已经是「源码形态」（模型原样带回 \n \c[31] 这类），
// 所以只补引号与本行换行的转义，不再二次转义反斜杠（否则 \c[31] 会变成 \\c[31]）。
export function escapeScriptString(text, quote) {
  const q = quote || "'"
  let out = String(text == null ? '' : text).replace(/\r\n?/g, '\n')
  out = out.replace(/\n/g, '\\n').replace(/\t/g, '\\t')
  if (q === '`') {
    out = out.replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
  } else if (q === "'" || q === '"') {
    out = out.split('\\' + q).join(q)          // 先归一再转义，避免把既有 \' 变成 \\'
    out = out.split(q).join('\\' + q)
  }
  return out
}

// ── 4) 带偏移的 JSON 解析（js/plugins.js 的 $plugins 数组） ─────────────────
// 只为实现「原位替换某个参数字符串」：每个字符串节点都带 [start,end)，
// 回写时按偏移替换就行，不会重排整个 plugins.js（注释/缩进都保住）。
export function jparse(text, start) {
  const src = String(text == null ? '' : text)
  const n = src.length
  let i = Math.max(0, Number(start) || 0)
  const ws = () => { while (i < n && /\s/.test(src[i])) i++ }
  const fail = (m) => { throw new Error('JSON@' + i + ': ' + m) }
  const str = () => {
    const s = i
    i++
    while (i < n) {
      const c = src[i]
      if (c === '\\') { i += 2; continue }
      if (c === '"') { i++; return { type: 'string', start: s, end: i, value: JSON.parse(src.slice(s, i)) } }
      if (c === '\n') fail('字符串未闭合')
      i++
    }
    fail('字符串未闭合')
  }
  const value = () => {
    ws()
    const c = src[i]
    if (c === '"') return str()
    if (c === '{') {
      const s = i
      i++
      const entries = []
      ws()
      if (src[i] === '}') { i++; return { type: 'object', start: s, end: i, entries } }
      for (;;) {
        ws()
        if (src[i] !== '"') fail('期望键名')
        const key = str()
        ws()
        if (src[i] !== ':') fail('期望冒号')
        i++
        const v = value()
        entries.push({ key: key.value, keyStart: key.start, keyEnd: key.end, value: v })
        ws()
        if (src[i] === ',') { i++; continue }
        if (src[i] === '}') { i++; break }
        fail('对象未闭合')
      }
      return { type: 'object', start: s, end: i, entries }
    }
    if (c === '[') {
      const s = i
      i++
      const items = []
      ws()
      if (src[i] === ']') { i++; return { type: 'array', start: s, end: i, items } }
      for (;;) {
        items.push(value())
        ws()
        if (src[i] === ',') { i++; continue }
        if (src[i] === ']') { i++; break }
        fail('数组未闭合')
      }
      return { type: 'array', start: s, end: i, items }
    }
    const s = i
    while (i < n && !/[,\]}\s]/.test(src[i])) i++
    const raw = src.slice(s, i)
    let v = raw
    if (raw === 'true') v = true
    else if (raw === 'false') v = false
    else if (raw === 'null') v = null
    else if (raw !== '' && Number.isFinite(Number(raw))) v = Number(raw)
    return { type: 'literal', start: s, end: i, value: v, raw }
  }
  return value()
}

// js/plugins.js：定位 $plugins = [...] 并抽出每个插件的 parameters 字符串节点
export function readPluginsJs(text) {
  const src = String(text == null ? '' : text)
  const m = /\$plugins\s*=\s*/.exec(src)
  if (!m) return null
  let i = m.index + m[0].length
  while (i < src.length && /\s/.test(src[i])) i++
  if (src[i] !== '[') return null
  let node
  try { node = jparse(src, i) } catch (e) { return null }
  if (!node || node.type !== 'array') return null
  const plugins = []
  node.items.forEach((item, index) => {
    if (!item || item.type !== 'object') return
    const get = (k) => { const e = item.entries.find((x) => x.key === k); return e ? e.value : null }
    const nameNode = get('name')
    const paramsNode = get('parameters')
    const params = []
    if (paramsNode && paramsNode.type === 'object') {
      for (const e of paramsNode.entries) {
        if (e.value && e.value.type === 'string') {
          params.push({ key: e.key, start: e.value.start, end: e.value.end, value: e.value.value })
        }
      }
    }
    plugins.push({ index, name: nameNode && nameNode.type === 'string' ? String(nameNode.value) : '', params, start: item.start, end: item.end })
  })
  return { plugins, start: node.start, end: node.end }
}

// ── 5) 插件对 Node API 的依赖（JoiPlay / 旧柚 这类 WebView 运行时缺这些） ────
const NODE_API_PATTERNS = [
  [/require\s*\(\s*['"]fs['"]\s*\)/, "require('fs')"],
  [/require\s*\(\s*['"]path['"]\s*\)/, "require('path')"],
  [/require\s*\(\s*['"](?:child_process|os|worker_threads)['"]\s*\)/, 'require(系统模块)'],
  [/\bpath\s*\.\s*parse\b/, 'path.parse'],
  [/\bpath\s*\.\s*(?:dirname|basename|join|resolve|extname)\b/, 'path.*'],
  [/\bprocess\s*\.\s*mainModule\b/, 'process.mainModule'],
  [/\bprocess\s*\.\s*(?:cwd|argv|env|platform)\b/, 'process.*'],
  [/\breaddirSync\b/, 'readdirSync'],
  [/\breadFileSync\b/, 'readFileSync'],
  [/\bwriteFileSync\b/, 'writeFileSync'],
  [/\bfs\s*\.\s*\w+/, 'fs.*'],
  [/\b__dirname\b/, '__dirname'],
  [/\brequire\s*\(/, 'require()'],
  [/\bnw\s*\.\s*(?:App|Window|require)\b/, 'nw.js'],
]
export function pluginApiDeps(text) {
  const src = String(text == null ? '' : text)
  const hits = []
  for (const pair of NODE_API_PATTERNS) {
    if (pair[0].test(src) && hits.indexOf(pair[1]) < 0) hits.push(pair[1])
  }
  return hits
}

// mod 加载器：用 fs.readdirSync 递归扫 mods/ 的实现，在没有 fs 的环境里整条链路静默失效。
export function looksLikeModLoader(text) {
  const src = String(text == null ? '' : text)
  return /readdirSync/.test(src) && /mods/i.test(src)
}

export const MOD_LOADER_TEMPLATE = `// 清单驱动的 mod 加载器（XHR 版；Node 环境缺少 fs 时用它替代 readdirSync 扫描）
// 语义：按 mods/manifest.json 的顺序串行插入 <script>，onload 后再插下一个（不依赖 async=false）。
(function () {
  var list = []
  try { var xhr = new XMLHttpRequest(); xhr.open('GET', 'mods/manifest.json', false); xhr.send(null); list = JSON.parse(xhr.responseText || '[]') } catch (e) { list = [] }
  if (!list.length) return
  var i = 0
  function next() {
    if (i >= list.length) return
    var s = document.createElement('script')
    s.src = 'mods/' + list[i++]
    s.onload = next
    s.onerror = function () { console.warn('[ModLoader] 加载失败: ' + s.src); next() }
    document.body.appendChild(s)
  }
  next()
})()
`

// ── 6) 字体 cmap：是否覆盖 CJK ─────────────────────────────────────────────
// 汉化后「全是方块」的根因就是字体没有中文字形（azuki.ttf 这类日文字体/像素字体会这样）。
const u16be = (b, o) => ((b[o] << 8) | b[o + 1]) >>> 0
const u32be = (b, o) => (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0)

function cmapFmt4Has(b, off, cp) {
  const segCountX2 = u16be(b, off + 6)
  const seg = segCountX2 >> 1
  const endBase = off + 14
  const startBase = endBase + seg * 2 + 2
  for (let k = 0; k < seg; k++) {
    const end = u16be(b, endBase + k * 2)
    if (cp > end) continue
    const start = u16be(b, startBase + k * 2)
    return cp >= start && cp <= end
  }
  return false
}

function cmapFmt12Has(b, off, cp) {
  const nGroups = u32be(b, off + 12)
  const base = off + 16
  let lo = 0, hi = nGroups - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const p = base + mid * 12
    const start = u32be(b, p)
    const end = u32be(b, p + 4)
    if (cp < start) hi = mid - 1
    else if (cp > end) lo = mid + 1
    else return true
  }
  return false
}

// 返回 { sfnt, tables, cmap: bool, hasCjk, subtables:[{platform,encoding,format,cjk}] }
export function fontInfo(bytes) {
  const b = bytes
  if (!b || b.length < 12) return null
  let base = 0
  const tag0 = String.fromCharCode(b[0], b[1], b[2], b[3])
  if (tag0 === 'ttcf') {
    if (b.length < 16) return null
    base = u32be(b, 12)
    if (base + 12 > b.length) return null
  }
  const tag = String.fromCharCode(b[base], b[base + 1], b[base + 2], b[base + 3])
  const sfntOk = tag === 'OTTO' || tag === 'true' || tag === 'typ1' || (b[base] === 0 && b[base + 1] === 1 && b[base + 2] === 0 && b[base + 3] === 0)
  if (!sfntOk) return null
  const numTables = u16be(b, base + 4)
  let cmapOff = -1
  for (let t = 0; t < numTables; t++) {
    const rec = base + 12 + t * 16
    if (rec + 16 > b.length) break
    const tg = String.fromCharCode(b[rec], b[rec + 1], b[rec + 2], b[rec + 3])
    if (tg === 'cmap') { cmapOff = u32be(b, rec + 8); break }
  }
  if (cmapOff < 0 || cmapOff + 4 > b.length) return { sfnt: tag || 'sfnt', cjk: false, hasCmap: false, subtables: [] }
  const nSub = u16be(b, cmapOff + 2)
  const subtables = []
  let hasCjk = false
  for (let k = 0; k < nSub; k++) {
    const rec = cmapOff + 4 + k * 8
    if (rec + 8 > b.length) break
    const platform = u16be(b, rec)
    const encoding = u16be(b, rec + 2)
    const sub = cmapOff + u32be(b, rec + 4)
    if (sub + 2 > b.length) continue
    const format = u16be(b, sub)
    let cjk = null
    try {
      // 取「中」「你」「好」三个码位做抽样：字体若声称覆盖 CJK，通常至少覆盖基本区区段
      if (format === 4) cjk = cmapFmt4Has(b, sub, 0x4e2d) && cmapFmt4Has(b, sub, 0x4f60)
      else if (format === 12) cjk = cmapFmt12Has(b, sub, 0x4e2d) && cmapFmt12Has(b, sub, 0x4f60)
    } catch (e) { cjk = null }
    subtables.push({ platform, encoding, format, cjk })
    if (cjk) hasCjk = true
  }
  return { sfnt: tag || 'sfnt', cjk: hasCjk, hasCmap: true, subtables }
}

// ── 7) 覆盖率辅助：判断「这段文本还像没翻译的英文」 ─────────────────────────
export function looksUntranslatedEnglish(s, cjkRatioFn) {
  const t = String(s == null ? '' : s).trim()
  if (t.length < 2) return false
  if (!/[A-Za-z]{2,}/.test(t)) return false
  const cjk = typeof cjkRatioFn === 'function' ? cjkRatioFn(t) : 0
  if (cjk >= 0.2) return false
  if (!/[A-Za-z]{2,}[^A-Za-z]*$/.test(t)) return false
  return scriptTextConfidence(t) >= 0.2
}
