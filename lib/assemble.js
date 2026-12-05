/**
 * @description: 词库装配（纯函数）：内置词表 + 自定义词 → 扫描引擎能吃的条目。
 *   Host 侧从磁盘读 JSON 后调它，浏览器侧直接把 JSON 内联进来调它，两边结果必须一致。
 */

/** 内置类别顺序 = 面板上的 chip 顺序 */
export const CATEGORY_KEYS = ['common', 'sensitive', 'xhs', 'ad', 'medical', 'bili']

/** 合法严重度 */
export const SEVERITIES = ['block', 'warn', 'info']

/** 自定义类别元信息 */
export const CUSTOM_META = {
  key: 'custom',
  label: '自定义词库',
  short: '自定义',
  severity: 'warn',
  desc: '公司禁用词、竞品名、老板不让说的词，存本机',
}

/**
 * 装配词库
 * @param {Array<object>} dicts 内置类别（含 key/label/words/rules）
 * @param {Array<{word: string, severity?: string, suggestion?: string, note?: string}>} customWords 自定义词
 * @param {string[]=} keys 选中的类别，缺省全部
 * @returns {{entries: object[], rules: object[], categories: object[]}} 装配结果
 */
export function assembleLexicon(dicts, customWords = [], keys) {
  const selected = new Set(keys?.length ? keys : [...CATEGORY_KEYS, 'custom'])
  const entries = []
  const rules = []
  const categories = []

  for (const category of dicts) {
    const words = (category.words ?? []).map(([word, severity, suggestion, note]) => ({
      word,
      category: category.key,
      severity: severity ?? category.severity,
      suggestion: suggestion ?? '',
      note: note ?? '',
    }))

    categories.push({
      key: category.key,
      label: category.label,
      short: category.short,
      desc: category.desc,
      severity: category.severity,
      words: words.length,
      rules: (category.rules ?? []).length,
    })

    if (!selected.has(category.key)) continue

    entries.push(...words)

    for (const rule of category.rules ?? []) rules.push({ ...rule, category: category.key })
  }

  const custom = (customWords ?? [])
    .filter((item) => item && typeof item.word === 'string' && item.word.trim())
    .map((item) => ({
      word: item.word.trim(),
      category: 'custom',
      severity: SEVERITIES.includes(item.severity) ? item.severity : 'warn',
      suggestion: item.suggestion ?? '',
      note: item.note ?? '',
    }))

  categories.push({ ...CUSTOM_META, words: custom.length, rules: 0 })

  if (selected.has('custom')) entries.push(...custom)

  return { entries, rules, categories }
}
