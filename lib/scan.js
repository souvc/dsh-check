/**
 * @description: 扫描引擎：归一化后跑 Aho-Corasick（词）+ 正则（规则），
 *   命中回指原文偏移，按严重度算分给结论。纯函数，不碰网络与磁盘。
 */
import { normalize, sentenceAt } from './normalize.js'

/** 严重度排序：越小越严重 */
const RANK = { block: 0, warn: 1, info: 2 }

/** 一次最多回多少条命中，避免几万字把面板撑爆 */
const MAX_HITS = 600

/** 计分权重：确认违规的词压分最狠，纯排版提示几乎不影响 */
const WEIGHT = { block: 18, warn: 5, info: 1 }

/**
 * 构建 AC 自动机（只建一次，随词库装配结果复用）
 * @param {Array<{word: string}>} entries 词条（已含 norm）
 * @returns {{ next: Map<string, number>[], fail: number[], out: number[][] }} 自动机
 */
function buildAutomaton(entries) {
  const next = [new Map()]
  const fail = [0]
  const out = [[]]

  entries.forEach((entry, index) => {
    let state = 0

    for (const char of entry.norm) {
      let child = next[state].get(char)

      if (child === undefined) {
        child = next.length
        next.push(new Map())
        fail.push(0)
        out.push([])
        next[state].set(char, child)
      }

      state = child
    }

    out[state].push(index)
  })

  // BFS 建失败指针：子节点的失败链 = 父节点失败链上第一个有这个字的节点
  const queue = [...next[0].values()]

  for (let head = 0; head < queue.length; head += 1) {
    const state = queue[head]

    for (const [char, child] of next[state]) {
      let candidate = fail[state]

      while (candidate && !next[candidate].has(char)) candidate = fail[candidate]

      const target = next[candidate].get(char)

      fail[child] = target !== undefined && target !== child ? target : 0
      out[child].push(...out[fail[child]])
      queue.push(child)
    }
  }

  return { next, fail, out }
}

/**
 * 编译规则里的正则：JSON 里的 (?i) 内联标记 JS 不认，统一提成 flag
 * @param {object} rule 规则
 * @returns {RegExp|null} 正则；写坏了返回 null
 */
function compileRule(rule) {
  const source = String(rule.pattern ?? '')
    .replace(/^\(\?i\)/, '')
    .replace(/\(\?i\)/g, '')

  if (!source) return null

  try {
    return new RegExp(source, 'gi')
  } catch {
    return null
  }
}

/**
 * 把词条编译成带归一化写法的条目
 * @param {Array<object>} entries 原始词条
 * @returns {Array<object>} 编译后条目
 */
export function compileEntries(entries) {
  const seen = new Set()
  const compiled = []

  for (const entry of entries) {
    const norm = normalize(entry.word).text

    if (!norm) continue

    const key = `${entry.category}:${norm}`

    if (seen.has(key)) continue

    seen.add(key)
    compiled.push({ ...entry, norm })
  }

  return compiled
}

/** 编译结果缓存：同一份词库（对象身份相同）只建一次自动机 */
const PREPARED = new WeakMap()

/**
 * 编译并缓存自动机 / 正则
 * @param {{entries: Array<object>, rules: Array<object>}} lexicon 词库
 * @returns {{entries: Array<object>, rules: Array<object>, automaton: object}} 编译结果
 */
export function prepare(lexicon) {
  const cached = PREPARED.get(lexicon)

  if (cached) return cached

  const entries = compileEntries(lexicon.entries ?? [])
  const rules = (lexicon.rules ?? [])
    .map((rule) => ({ ...rule, regex: compileRule(rule) }))
    .filter((rule) => rule.regex)
  const prepared = { entries, rules, automaton: buildAutomaton(entries) }

  PREPARED.set(lexicon, prepared)

  return prepared
}

/**
 * 扫描文本
 * @param {string} text 原文
 * @param {{entries: Array<object>, rules: Array<object>, categories?: Array<object>}} lexicon 词库（未编译也行，内部缓存）
 * @param {{categories?: string[], minSeverity?: string}} [options] 选项
 * @returns {object} 检测结果
 */
export function scan(text, lexicon, options = {}) {
  const startedAt = Date.now()
  const source = String(text ?? '')
  const norm = normalize(source)
  // 传了类别数组就按它过滤（空数组 = 什么都不查）；不传才是全查
  const allowed = Array.isArray(options.categories) ? new Set(options.categories) : null
  const floor = RANK[options.minSeverity] ?? RANK.info
  const prepared = prepare(lexicon)
  const hits = []
  const seen = new Map()

  const accept = (category, severity) => {
    if (allowed && !allowed.has(category)) return false

    return (RANK[severity] ?? 2) <= floor
  }

  /**
   * 收一条命中：定位原文、截上下文、同位置去重（保留更严重的那个）
   * @param {number} from 归一化起点
   * @param {number} to 归一化终点（含）
   * @param {object} meta 词条/规则信息
   */
  const push = (from, to, meta) => {
    const start = norm.starts[from]
    const end = norm.ends[to]

    if (start === undefined || end === undefined || end <= start) return

    const key = `${start}:${end}`
    const existing = seen.get(key)

    // 同一段文字被词表和规则同时命中时只留一条：高危优先，其次留带建议的
    if (existing) {
      const worse = (RANK[meta.severity] ?? 2) < (RANK[existing.severity] ?? 2)

      if (!worse) return

      hits.splice(hits.indexOf(existing), 1)
    }

    const sentence = sentenceAt(source, start, end)

    const hit = {
      id: `${start}-${end}-${hits.length}`,
      word: source.slice(start, end),
      category: meta.category,
      label: meta.label ?? '',
      severity: meta.severity,
      suggestion: meta.suggestion ?? '',
      note: meta.note ?? '',
      start,
      end,
      sentence: sentence.text,
      before: sentence.before,
      after: sentence.after,
    }

    hits.push(hit)
    seen.set(key, hit)
  }

  // 1) 词表：AC 一次扫完，长词优先（同一起点只留最长的那个）
  let state = 0

  for (let index = 0; index < norm.chars.length; index += 1) {
    const char = norm.chars[index]

    while (state && !prepared.automaton.next[state].has(char)) state = prepared.automaton.fail[state]
    state = prepared.automaton.next[state].get(char) ?? 0

    for (const entryIndex of prepared.automaton.out[state]) {
      const entry = prepared.entries[entryIndex]
      const from = index - entry.norm.length + 1

      if (from < 0) continue
      if (!accept(entry.category, entry.severity)) continue

      push(from, index, {
        category: entry.category,
        severity: entry.severity,
        suggestion: entry.suggestion,
        note: entry.note,
      })
    }
  }

  // 2) 规则：正则吃归一化串，索引折回到字符位置（emoji 是两字节，必须映射）
  const unitToChar = []
  for (let i = 0; i < norm.chars.length; i += 1) {
    for (let unit = 0; unit < norm.chars[i].length; unit += 1) unitToChar.push(i)
  }

  for (const rule of prepared.rules) {
    if (!accept(rule.category, rule.severity)) continue

    const regex = rule.regex

    if (!regex) continue

    regex.lastIndex = 0

    let match

    while ((match = regex.exec(norm.text)) !== null) {
      if (!match[0]) {
        regex.lastIndex += 1
        continue
      }

      const from = unitToChar[match.index]
      const to = unitToChar[match.index + match[0].length - 1]

      if (from === undefined || to === undefined) continue

      push(from, to, {
        category: rule.category,
        severity: rule.severity,
        suggestion: rule.suggestion,
        note: rule.note,
        label: rule.label,
      })
    }
  }

  // 3) 同一位置被长词与短词同时命中时只留长的；再按出现顺序排
  hits.sort((left, right) => (left.start - right.start) || ((right.end - right.start) - (left.end - left.start)))

  const kept = []

  for (const hit of hits) {
    // 命中按起点排序、同起点长词在前，所以「与前一条重叠」就是要丢的那条：
    // 同一段文字没必要既报「加微信」又报「微信 xxx」，高亮也不会互相盖住
    const covered = kept.some((other) => other.start <= hit.start && other.end > hit.start)

    if (!covered) kept.push(hit)
  }

  kept.sort((left, right) => left.start - right.start)

  const trimmed = kept.length > MAX_HITS ? kept.slice(0, MAX_HITS) : kept
  const block = trimmed.filter((hit) => hit.severity === 'block').length
  const warn = trimmed.filter((hit) => hit.severity === 'warn').length
  const info = trimmed.filter((hit) => hit.severity === 'info').length
  // 指数衰减：问题越多分越低，但不会一路压到 0（0 分看着像算错了）
  const penalty = block * WEIGHT.block + warn * WEIGHT.warn + info * WEIGHT.info
  const score = Math.max(1, Math.round(100 * Math.exp(-penalty / 60)))
  const level = block > 0 ? '高' : warn >= 3 || score < 80 ? '中' : warn > 0 || info >= 3 ? '低' : '无'
  const words = new Set(trimmed.map((hit) => `${hit.category}:${hit.word}`)).size

  return {
    stats: {
      chars: Array.from(source).filter((char) => !/\s/.test(char)).length,
      lines: source ? source.split('\n').length : 0,
      hits: trimmed.length,
      block,
      warn,
      info,
      words,
      score,
      level,
      truncated: kept.length > MAX_HITS,
      elapsed: Date.now() - startedAt,
    },
    hits: trimmed,
    categories: summarize(trimmed, lexicon.categories),
  }
}

/**
 * 每个类别命中多少条（面板左侧 chip 上显示）
 * @param {Array<object>} hits 命中
 * @param {Array<object>} categories 类别元信息
 * @returns {Array<object>} 带命中数的类别
 */
function summarize(hits, categories) {
  const counter = new Map()

  for (const hit of hits) counter.set(hit.category, (counter.get(hit.category) ?? 0) + 1)

  return (categories ?? []).map((category) => ({ ...category, hits: counter.get(category.key) ?? 0 }))
}
