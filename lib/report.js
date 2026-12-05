/**
 * @description: 结果转报告：面板「复制报告」和 agent 工具共用一份文案，
 *   书面上能直接贴进审稿单。
 */

/** 每个分组最多列多少条，剩下的收成一行 */
const GROUP_LIMIT = 40

/** 分组标题与说明 */
const GROUPS = [
  ['block', '高危：建议改完再发', '平台规则或法规明确指向的表述'],
  ['warn', '建议修改', '不一定违规，但容易被限流、被投诉'],
  ['info', '用词提示', '错别字、标点、热词堆砌这类专业度问题'],
]

/** 严重度中文名 */
const LEVEL_TEXT = { 高: '高风险', 中: '中风险', 低: '低风险', 无: '未见风险' }

/**
 * 命中项的来源标签
 * @param {object} hit 命中
 * @param {Array<object>} categories 类别
 * @returns {string} 例如「广告极限词」
 */
function categoryLabel(hit, categories) {
  const found = (categories ?? []).find((item) => item.key === hit.category)

  return found?.label ?? hit.category
}

/**
 * 生成 Markdown 报告
 * @param {{stats: object, hits: Array<object>, categories: Array<object>}} result 检测结果
 * @param {{title?: string, source?: string}} [meta] 报告抬头
 * @returns {string} Markdown
 */
export function toMarkdown(result, meta = {}) {
  const { stats } = result
  const lines = []

  lines.push(`# ${meta.title ?? '内容合规检测报告'}`)
  lines.push('')
  lines.push(`**结论：${LEVEL_TEXT[stats.level] ?? stats.level}**　合规分 ${stats.score}/100`)
  lines.push('')
  lines.push(
    `全文 ${stats.chars} 字 · 命中 ${stats.hits} 处（高危 ${stats.block} / 建议 ${stats.warn} / 提示 ${stats.info}）· 涉及 ${stats.words} 个词`,
  )

  if (meta.source) {
    lines.push('')
    lines.push(`检测对象：${meta.source}`)
  }

  if (!stats.hits) {
    lines.push('')
    lines.push('没有命中任何词条。可以放心发，平台规则变动时记得回来复检。')
    return `${lines.join('\n')}\n`
  }

  for (const [severity, title, hint] of GROUPS) {
    const group = result.hits.filter((hit) => hit.severity === severity)

    if (!group.length) continue

    lines.push('')
    lines.push(`## ${title}（${group.length}）`)
    lines.push('')
    lines.push(`> ${hint}`)

    group.slice(0, GROUP_LIMIT).forEach((hit, index) => {
      lines.push('')
      lines.push(`${index + 1}. **${hit.word}**　${categoryLabel(hit, result.categories)}${hit.label ? `　·　${hit.label}` : ''}`)

      const context = hit.sentence

      if (context) lines.push(`   > ${context.replace(/\n/g, ' ').slice(0, 120)}`)
      if (hit.suggestion) lines.push(`   建议：${hit.suggestion}`)
      if (hit.note) lines.push(`   依据：${hit.note}`)
    })

    if (group.length > GROUP_LIMIT) {
      lines.push('')
      lines.push(`……另有 ${group.length - GROUP_LIMIT} 处同类问题，回到面板逐条看。`)
    }
  }

  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push('检测词库为本地内置核心词表 + 自定义词库，不联网。平台规则随时变化，结论仅供参考。')

  return `${lines.join('\n')}\n`
}

/**
 * 给模型看的一行摘要
 * @param {object} result 检测结果
 * @returns {string} 摘要
 */
export function toSummary(result) {
  const { stats, hits } = result
  const top = []

  for (const hit of hits) {
    if (!top.includes(hit.word)) top.push(hit.word)
    if (top.length >= 6) break
  }

  return [
    `${LEVEL_TEXT[stats.level] ?? stats.level}（合规分 ${stats.score}/100）`,
    `命中 ${stats.hits} 处：高危 ${stats.block}、建议 ${stats.warn}、提示 ${stats.info}`,
    top.length ? `问题词：${top.join('、')}` : '没有命中词条',
  ].join('；')
}
