/**
 * 可交付报告模板引擎：把 scan 的 result 渲染成能直接给客户的 HTML / Word / Markdown。
 * 纯函数，Host 与浏览器共用；不碰 Buffer / fs，Word 用 Uint8Array 打包，内联进 client.js 也能跑。
 */

/** 内置 HTML 主题（面板模板选择器据此渲染） */
export const RPT_THEMES = [
  { key: 'business', label: '商务蓝', desc: '藏青封面 · 克制专业，适合交付客户', swatch: '#2c5282' },
  { key: 'dark', label: '科技深色', desc: '深底霓虹 · 适合技术团队内部同步', swatch: '#0f172a' },
  { key: 'warm', label: '暖橙活力', desc: '橙红渐变 · 适合自媒体与营销复盘', swatch: '#dd6b20' },
  { key: 'minimal', label: '极简留白', desc: '黑白细线 · 适合打印与归档', swatch: '#2d3748' },
  { key: 'audit', label: '审计留痕', desc: '表格密集 · 适合逐条审稿留档', swatch: '#2c3e50' },
]

/** 内置 Markdown 模板 */
export const RPT_MD_TEMPLATES = [
  { key: 'standard', label: '标准版', desc: '结论 + 分组命中 + 依据，适合贴审稿单' },
  { key: 'brief', label: '精简版', desc: '只保留结论与高危项，适合群里快速同步' },
]

/** 模板里可用的变量 */
export const RPT_TEMPLATE_VARIABLES = [
  ['title', '报告标题'], ['subject', '检测对象'], ['author', '检测方'],
  ['date', '检测时间'], ['score', '合规分'], ['level', '风险等级'],
  ['levelText', '等级文字'], ['summary', '一句话结论'], ['counts', '风险分布'],
  ['stats', '字数与耗时'], ['content', '报告正文'], ['footer', '免责声明'],
  ['brand', '品牌名'], ['accent', '主题强调色'],
]

/** 主题样式：每个主题提供一组 CSS 变量与少量覆盖 */
const RPT_THEME_STYLE = {
  business: {
    accent: '#2b6cb0',
    vars: '--cover-a:#1e3a5f;--cover-b:#2c5282;--cover-ink:#ffffff;--ring-track:rgba(255,255,255,.22);--page:#ffffff;--bg:#f4f7fb;--ink:#1a202c;--muted:#64748b;--line:#e2e8f0;--chip:#edf2f9;--radius:14px;--shadow:0 6px 22px rgba(30,58,95,.10);',
    extra: '',
  },
  dark: {
    accent: '#38bdf8',
    vars: '--cover-a:#0b1220;--cover-b:#1e293b;--cover-ink:#f8fafc;--ring-track:rgba(255,255,255,.18);--page:#162032;--bg:#0b1220;--ink:#e2e8f0;--muted:#94a3b8;--line:#263449;--chip:#1c2b42;--radius:14px;--shadow:0 8px 26px rgba(0,0,0,.35);',
    extra: '.rpt-finding{background:var(--chip)}.rpt-badge.hi{color:#fca5a5}',
  },
  warm: {
    accent: '#dd6b20',
    vars: '--cover-a:#dd6b20;--cover-b:#c53030;--cover-ink:#ffffff;--ring-track:rgba(255,255,255,.32);--page:#fffaf6;--bg:#fdf3ec;--ink:#2d3748;--muted:#8a6b58;--line:#f0ded0;--chip:#fff1e6;--radius:16px;--shadow:0 8px 26px rgba(221,107,32,.12);',
    extra: '.rpt-cover{background:linear-gradient(135deg,var(--cover-a),var(--cover-b))}',
  },
  minimal: {
    accent: '#2d3748',
    vars: '--cover-a:#ffffff;--cover-b:#ffffff;--cover-ink:#1a202c;--ring-track:#e2e8f0;--page:#ffffff;--bg:#ffffff;--ink:#1a202c;--muted:#718096;--line:#d9dde3;--chip:#f7f8fa;--radius:0px;--shadow:none;',
    extra: 'body{font-family:Georgia,"Songti SC","SimSun",serif}.rpt-cover{border-bottom:2px solid #1a202c}.rpt-cover h1{letter-spacing:2px}.rpt-finding,.rpt-stat,.rpt-card{border-radius:0;box-shadow:none}',
  },
  audit: {
    accent: '#2471a3',
    vars: '--cover-a:#2c3e50;--cover-b:#34495e;--cover-ink:#ffffff;--ring-track:rgba(255,255,255,.22);--page:#ffffff;--bg:#eef2f6;--ink:#1f2d3d;--muted:#5d6d7e;--line:#cfd8e3;--chip:#eef3f8;--radius:6px;--shadow:0 3px 12px rgba(31,45,61,.10);',
    extra: '.rpt-finding{border-radius:6px}.rpt-cover h1{font-size:30px}',
  },
}

/** 严重度文案与配色 */
const RPT_SEV = {
  block: { label: '高危', cls: 'hi' },
  warn: { label: '建议', cls: 'mid' },
  info: { label: '提示', cls: 'low' },
}

/** 分组顺序与说明 */
const RPT_GROUPS = [
  ['block', '高危：建议改完再发', '平台规则或法规明确指向的表述'],
  ['warn', '建议修改', '不一定违规，但容易被限流或被投诉'],
  ['info', '用词提示', '错别字、标点、热词堆砌这类专业度问题'],
]

/** 等级文字 */
const RPT_LEVEL_TEXT = { 高: '高风险', 中: '中风险', 低: '低风险', 无: '未见风险' }

/** 等级强调色 */
const RPT_GRADE_COLOR = { 高: '#c53030', 中: '#b7791f', 低: '#2f855a', 无: '#2f855a' }

/**
 * HTML 转义
 * @param {unknown} value 值
 * @returns {string} 转义后的文本
 */
function rptEscapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 类别 key → 中文名
 * @param {Array<object>} categories 类别
 * @param {string} key 类别 key
 * @returns {string} 名称
 */
function rptCategoryLabel(categories, key) {
  return (categories ?? []).find((item) => item.key === key)?.label ?? key
}

/**
 * {{变量}} 替换
 * @param {string} template 模板
 * @param {Record<string, unknown>} vars 变量
 * @returns {string} 结果
 */
export function renderRptTemplate(template, vars) {
  return String(template ?? '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => String(vars[key] ?? ''))
}

/**
 * 组装报告元信息
 * @param {object} result 检测结果
 * @param {object=} opts 选项
 * @returns {object} 元信息
 */
function rptMeta(result, opts = {}) {
  const stats = result?.stats ?? {}
  const level = stats.level ?? '无'
  const score = stats.score ?? 100
  const date = opts.date || new Date().toLocaleString('zh-CN', { hour12: false })
  const counts = `高危 ${stats.block ?? 0} · 建议 ${stats.warn ?? 0} · 提示 ${stats.info ?? 0}`
  const verdict = {
    高: `检出 ${stats.block ?? 0} 处高危问题，建议改完再发。`,
    中: `有 ${stats.warn ?? 0} 处建议修改项，发布前请逐条确认。`,
    低: `仅有少量用词提示，整体可以发布。`,
    无: '未检出风险词，可以发布。',
  }[level]

  return {
    title: opts.title || '内容合规检测报告',
    subject: opts.subject || '未命名文案',
    author: opts.author || '',
    date,
    score: String(score),
    level,
    levelText: RPT_LEVEL_TEXT[level] ?? level,
    gradeColor: RPT_GRADE_COLOR[level] ?? '#2f855a',
    summary: verdict,
    counts,
    stats: `全文 ${stats.chars ?? 0} 字 · 命中 ${stats.hits ?? 0} 处 · 涉及 ${stats.words ?? 0} 个词 · 耗时 ${stats.elapsed ?? 0} ms`,
    chars: String(stats.chars ?? 0),
    hits: String(stats.hits ?? 0),
    block: String(stats.block ?? 0),
    warn: String(stats.warn ?? 0),
    info: String(stats.info ?? 0),
    words: String(stats.words ?? 0),
    brand: opts.brand || '内容合规检测',
    footer: '本报告由本地词库自动生成，结论仅供参考，不替代平台最终判定与法务审核。正文未离开本机。',
  }
}

/**
 * 按严重度分组的命中；同词多处合并成一条并记次数（和面板口径一致）
 * @param {object} result 检测结果
 * @returns {Array<object>} 分组
 */
function rptGroupHits(result) {
  const hits = result?.hits ?? []

  return RPT_GROUPS
    .map(([severity, title, hint]) => {
      const map = new Map()

      for (const hit of hits) {
        if (hit.severity !== severity) continue
        const key = `${hit.category}:${hit.label || hit.word}`
        const found = map.get(key)

        if (found) found.count += 1
        else map.set(key, { ...hit, count: 1 })
      }

      return { severity, title, hint, items: [...map.values()] }
    })
    .filter((group) => group.items.length)
}

/**
 * HTML 正文（封面 + 结论 + 统计 + 范围 + 问题清单 + 页脚）
 * @param {object} result 检测结果
 * @param {object} meta 元信息
 * @returns {string} HTML
 */
function rptHtmlBody(result, meta) {
  const groups = rptGroupHits(result)
  const categories = result?.categories ?? []
  const grade = meta.gradeColor

  const findings = groups.map((group) => {
    const color = group.severity === 'block' ? '#c53030' : group.severity === 'warn' ? '#b7791f' : '#3182ce'
    const items = group.items.slice(0, 60).map((hit, index) => `
      <article class="rpt-finding">
        <div class="rpt-finding-head">
          <span class="rpt-seq">${index + 1}</span>
          <strong class="rpt-word">${rptEscapeHtml(hit.word)}</strong>
          <span class="rpt-tag">${rptEscapeHtml(rptCategoryLabel(categories, hit.category))}</span>
          ${hit.label ? `<span class="rpt-tag sub">${rptEscapeHtml(hit.label)}</span>` : ''}
          ${group.items.length > 1 && hit.count > 1 ? `<span class="rpt-times">×${hit.count}</span>` : ''}
        </div>
        ${hit.sentence ? `<p class="rpt-quote">${rptEscapeHtml(hit.sentence)}</p>` : ''}
        ${hit.suggestion ? `<p class="rpt-advice"><b>建议</b>${rptEscapeHtml(hit.suggestion)}</p>` : ''}
        ${hit.note ? `<p class="rpt-note"><b>依据</b>${rptEscapeHtml(hit.note)}</p>` : ''}
      </article>`).join('')

    const more = group.items.length > 60
      ? `<p class="rpt-more">……另有 ${group.items.length - 60} 处同类命中，见面板逐条查看。</p>`
      : ''

    return `
      <section class="rpt-section">
        <div class="rpt-section-head">
          <span class="rpt-sev-bar" style="background:${color}"></span>
          <h3>${rptEscapeHtml(group.title)}</h3>
          <span class="rpt-sev-count" style="color:${color}">${group.items.length}</span>
        </div>
        <p class="rpt-section-hint">${rptEscapeHtml(group.hint)}</p>
        ${items}${more}
      </section>`
  }).join('')

  const scope = categories.map((cat) => `
    <span class="rpt-chip">${rptEscapeHtml(cat.short || cat.label)} <i>${cat.hits ?? 0}</i></span>`).join('')

  const findingsHtml = findings || '<p class="rpt-empty">本次未检出任何风险词，可以发布。</p>'

  return `
  <div class="rpt-cover">
    <div class="rpt-cover-main">
      <div class="rpt-brand">${rptEscapeHtml(meta.brand)}</div>
      <h1>${rptEscapeHtml(meta.title)}</h1>
      <p class="rpt-subject">检测对象：${rptEscapeHtml(meta.subject)}</p>
      <p class="rpt-meta-line">${rptEscapeHtml(meta.date)}${meta.author ? ` · 检测方 ${rptEscapeHtml(meta.author)}` : ''}</p>
    </div>
    <div class="rpt-score">
      <div class="rpt-ring" style="--pct:${meta.score};--grade:${grade}">
        <div class="rpt-ring-inner"><b>${meta.score}</b><span>/100</span></div>
      </div>
      <span class="rpt-grade" style="color:${grade}">${rptEscapeHtml(meta.levelText)}</span>
    </div>
  </div>

  <div class="rpt-verdict"><span class="rpt-verdict-dot" style="background:${grade}"></span>${rptEscapeHtml(meta.summary)}</div>

  <div class="rpt-stats">
    <div class="rpt-stat"><span>全文</span><b>${meta.chars}</b><i>字</i></div>
    <div class="rpt-stat"><span>命中</span><b>${meta.hits}</b><i>处</i></div>
    <div class="rpt-stat hi"><span>高危</span><b>${meta.block}</b><i>处</i></div>
    <div class="rpt-stat mid"><span>建议</span><b>${meta.warn}</b><i>处</i></div>
    <div class="rpt-stat low"><span>提示</span><b>${meta.info}</b><i>处</i></div>
  </div>

  <div class="rpt-card">
    <h3 class="rpt-card-title">检测范围</h3>
    <div class="rpt-chips">${scope}</div>
    <p class="rpt-stats-line">${rptEscapeHtml(meta.stats)}</p>
  </div>

  <h2 class="rpt-h2">问题清单</h2>
  ${findingsHtml}

  <p class="rpt-footer">${rptEscapeHtml(meta.footer)}</p>`
}

/**
 * 完整 HTML 报告（选主题 → 套骨架 → 注入正文）
 * @param {object} result 检测结果
 * @param {object=} opts 选项（theme/title/subject/author/date）
 * @returns {string} HTML 文档
 */
export function reportHtml(result, opts = {}) {
  const theme = RPT_THEME_STYLE[opts.theme] ? opts.theme : 'business'
  const style = RPT_THEME_STYLE[theme]
  const meta = { ...rptMeta(result, opts), accent: style.accent }
  const body = rptHtmlBody(result, meta)

  const template = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{title}}</title>
<style>
:root { color-scheme: light; ${style.vars} }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.7 "PingFang SC","Microsoft YaHei",system-ui,sans-serif; }
main { max-width:860px; margin:0 auto; padding:28px 22px 56px; }
.rpt-cover { background:linear-gradient(135deg,var(--cover-a),var(--cover-b)); color:var(--cover-ink); border-radius:var(--radius); padding:30px 32px; display:flex; gap:22px; align-items:center; justify-content:space-between; box-shadow:var(--shadow); flex-wrap:wrap; }
.rpt-brand { font-size:12px; letter-spacing:2px; opacity:.85; margin-bottom:10px; }
.rpt-cover h1 { margin:0; font-size:28px; letter-spacing:.5px; }
.rpt-subject { margin:8px 0 0; font-size:14px; opacity:.92; }
.rpt-meta-line { margin:3px 0 0; font-size:12.5px; opacity:.78; }
.rpt-score { text-align:center; min-width:112px; }
.rpt-ring { width:96px; height:96px; border-radius:50%; margin:0 auto; display:grid; place-items:center; background:conic-gradient(var(--grade) calc(var(--pct)*1%), var(--ring-track) 0); }
.rpt-ring-inner { width:78px; height:78px; border-radius:50%; background:var(--page); display:flex; flex-direction:column; align-items:center; justify-content:center; }
.rpt-ring-inner b { font-size:32px; line-height:1; color:var(--ink); }
.rpt-ring-inner span { font-size:11px; color:var(--muted); }
.rpt-grade { display:inline-block; margin-top:8px; font-size:12px; font-weight:700; background:#fff; padding:2px 12px; border-radius:999px; }
.rpt-verdict { margin:16px 0; padding:13px 18px; background:var(--chip); border-left:4px solid var(--accent); border-radius:8px; font-size:14px; font-weight:600; }
.rpt-verdict-dot { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:10px; vertical-align:middle; }
.rpt-stats { display:grid; grid-template-columns:repeat(5,1fr); gap:10px; margin-bottom:16px; }
.rpt-stat { background:var(--page); border:1px solid var(--line); border-radius:10px; padding:12px 8px; text-align:center; }
.rpt-stat span { display:block; font-size:12px; color:var(--muted); }
.rpt-stat b { font-size:22px; line-height:1.3; }
.rpt-stat i { font-style:normal; font-size:11px; color:var(--muted); margin-left:2px; }
.rpt-stat.hi b { color:#c53030; } .rpt-stat.mid b { color:#b7791f; } .rpt-stat.low b { color:#3182ce; }
.rpt-card { background:var(--page); border:1px solid var(--line); border-radius:12px; padding:16px 18px; margin-bottom:8px; }
.rpt-card-title { margin:0 0 12px; font-size:14px; }
.rpt-chips { display:flex; flex-wrap:wrap; gap:8px; }
.rpt-chip { background:var(--chip); border-radius:999px; padding:4px 11px; font-size:12px; }
.rpt-chip i { font-style:normal; color:var(--accent); font-weight:700; margin-left:3px; }
.rpt-stats-line { margin:12px 0 0; font-size:12px; color:var(--muted); }
.rpt-h2 { font-size:18px; margin:28px 0 6px; }
.rpt-section { margin-bottom:18px; }
.rpt-section-head { display:flex; align-items:center; gap:10px; }
.rpt-sev-bar { width:4px; height:18px; border-radius:2px; }
.rpt-section-head h3 { margin:0; font-size:15px; }
.rpt-sev-count { margin-left:auto; font-weight:700; font-size:14px; }
.rpt-section-hint { margin:4px 0 10px; font-size:12px; color:var(--muted); }
.rpt-finding { background:var(--page); border:1px solid var(--line); border-radius:10px; padding:12px 15px; margin-bottom:9px; }
.rpt-finding-head { display:flex; align-items:center; gap:9px; flex-wrap:wrap; }
.rpt-seq { width:20px; height:20px; border-radius:50%; background:var(--chip); color:var(--muted); font-size:11px; display:grid; place-items:center; flex:none; }
.rpt-word { font-size:14px; }
.rpt-tag { font-size:11px; color:var(--accent); background:var(--chip); padding:1px 8px; border-radius:999px; }
.rpt-tag.sub { color:var(--muted); }
.rpt-times { margin-left:auto; font-size:12px; color:var(--muted); }
.rpt-quote { margin:8px 0 0; font-size:12.5px; color:var(--muted); background:var(--chip); padding:7px 10px; border-radius:6px; }
.rpt-advice { margin:8px 0 0; font-size:12.5px; }
.rpt-advice b, .rpt-note b { color:var(--accent); margin-right:8px; font-weight:700; }
.rpt-note { margin:5px 0 0; font-size:12px; color:var(--muted); }
.rpt-empty { background:var(--chip); border-radius:10px; padding:22px; text-align:center; color:var(--muted); }
.rpt-more { font-size:12px; color:var(--muted); }
.rpt-footer { margin-top:30px; padding-top:14px; border-top:1px solid var(--line); font-size:11.5px; color:var(--muted); }
${style.extra}
@media print { body{background:#fff} main{padding:0} .rpt-cover,.rpt-finding,.rpt-card{break-inside:avoid;box-shadow:none} }
@media (max-width:560px) { .rpt-stats{grid-template-columns:repeat(3,1fr)} .rpt-cover{padding:22px} }
</style>
</head>
<body>
<main>{{content}}</main>
</body>
</html>`

  return renderRptTemplate(template, { ...meta, content: body })
}

/**
 * 返回某主题的 HTML 模板源码（预览「模板」用，{{content}} 占位保留）
 * @param {string=} theme 主题
 * @returns {string} 模板源码
 */
export function rptTemplateSource(theme = 'business') {
  const full = reportHtml({ stats: {}, hits: [], categories: [] }, {
    theme,
    title: '{{title}}',
    subject: '{{subject}}',
    author: '{{author}}',
    date: '{{date}}',
  })

  // 把正文换成 {{content}} 占位，方便当作可编辑模板
  const start = full.indexOf('<main>')
  const end = full.indexOf('</main>')

  if (start < 0 || end < 0) return full

  return `${full.slice(0, start + 6)}{{content}}${full.slice(end)}`
}

/* ================= Markdown ================= */

/**
 * Markdown 正文
 * @param {object} result 检测结果
 * @param {object} meta 元信息
 * @param {boolean} brief 精简版
 * @returns {string} Markdown
 */
function rptMarkdownBody(result, meta, brief) {
  const groups = rptGroupHits(result)
  const categories = result?.categories ?? []
  const lines = []

  lines.push(`# ${meta.title}`)
  lines.push('')
  lines.push(`> 检测对象：${meta.subject}`)
  lines.push(`> 检测时间：${meta.date}${meta.author ? ` · 检测方 ${meta.author}` : ''}`)
  lines.push('')
  lines.push(`**结论：${meta.levelText}**　合规分 ${meta.score}/100`)
  lines.push('')
  lines.push(meta.stats)
  lines.push('')

  if (!result?.hits?.length) {
    lines.push('本次未检出任何风险词，可以发布。')
    return lines.join('\n')
  }

  const shown = brief ? groups.filter((group) => group.severity === 'block') : groups

  if (!shown.length) {
    lines.push('没有高危问题，精简版到此为止。')
    return lines.join('\n')
  }

  for (const group of shown) {
    lines.push(`## ${group.title}（${group.items.length}）`)
    lines.push('')
    lines.push(`> ${group.hint}`)
    lines.push('')

    group.items.slice(0, brief ? 20 : 60).forEach((hit, index) => {
      const cat = rptCategoryLabel(categories, hit.category)

      lines.push(`${index + 1}. **${hit.word}**　${cat}${hit.label ? `　·　${hit.label}` : ''}${hit.count > 1 ? `　×${hit.count}` : ''}`)

      if (hit.sentence) lines.push(`   > ${String(hit.sentence).replace(/\n/g, ' ').slice(0, 120)}`)
      if (!brief && hit.suggestion) lines.push(`   建议：${hit.suggestion}`)
      if (!brief && hit.note) lines.push(`   依据：${hit.note}`)
      lines.push('')
    })
  }

  return lines.join('\n')
}

/**
 * Markdown 报告
 * @param {object} result 检测结果
 * @param {object=} opts 选项（template/title/subject/author/date）
 * @returns {string} Markdown
 */
export function reportMarkdown(result, opts = {}) {
  const meta = rptMeta(result, opts)
  const brief = opts.template === 'brief'
  const body = rptMarkdownBody(result, meta, brief)

  return `${body}\n\n---\n\n${meta.footer}\n`
}

/* ================= Word（docx，浏览器安全） ================= */

/**
 * UTF-8 编码
 * @param {string} str 文本
 * @returns {Uint8Array} 字节
 */
function rptUtf8(str) {
  return new TextEncoder().encode(String(str ?? ''))
}

/**
 * 拼接字节数组
 * @param {Uint8Array[]} parts 分片
 * @returns {Uint8Array} 结果
 */
function rptConcat(parts) {
  let size = 0
  for (const part of parts) size += part.length

  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }

  return out
}

/** CRC32 表 */
const RPT_CRC_TABLE = (() => {
  const table = new Uint32Array(256)

  for (let i = 0; i < 256; i += 1) {
    let value = i
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[i] = value >>> 0
  }

  return table
})()

/**
 * CRC32
 * @param {Uint8Array} bytes 字节
 * @returns {number} 校验值
 */
function rptCrc32(bytes) {
  let value = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) value = RPT_CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

/**
 * 写 32 位小端
 * @param {Uint8Array} u8 目标
 * @param {number} off 偏移
 * @param {number} v 值
 */
function rptW32(u8, off, v) {
  u8[off] = v & 0xff; u8[off + 1] = (v >>> 8) & 0xff; u8[off + 2] = (v >>> 16) & 0xff; u8[off + 3] = (v >>> 24) & 0xff
}

/**
 * 写 16 位小端
 * @param {Uint8Array} u8 目标
 * @param {number} off 偏移
 * @param {number} v 值
 */
function rptW16(u8, off, v) {
  u8[off] = v & 0xff; u8[off + 1] = (v >>> 8) & 0xff
}

/**
 * 打包 zip（store，不压缩）
 * @param {Array<{name: string, data: Uint8Array}>} files 文件
 * @returns {Uint8Array} zip
 */
function rptZipStore(files) {
  const locals = []
  const centrals = []
  let offset = 0

  for (const file of files) {
    const name = rptUtf8(file.name)
    const data = file.data
    const crc = rptCrc32(data)
    const local = new Uint8Array(30 + name.length)

    rptW32(local, 0, 0x04034b50); rptW16(local, 4, 20); rptW16(local, 6, 0x0800)
    rptW32(local, 14, crc); rptW32(local, 18, data.length); rptW32(local, 22, data.length)
    rptW16(local, 26, name.length); local.set(name, 30)

    locals.push(local, data)

    const central = new Uint8Array(46 + name.length)

    rptW32(central, 0, 0x02014b50); rptW16(central, 4, 20); rptW16(central, 6, 20); rptW16(central, 8, 0x0800)
    rptW32(central, 16, crc); rptW32(central, 20, data.length); rptW32(central, 24, data.length)
    rptW16(central, 28, name.length); rptW32(central, 42, offset); central.set(name, 46)

    centrals.push(central)
    offset += local.length + data.length
  }

  const centralSize = centrals.reduce((sum, buffer) => sum + buffer.length, 0)
  const end = new Uint8Array(22)

  rptW32(end, 0, 0x06054b50); rptW16(end, 8, files.length); rptW16(end, 10, files.length)
  rptW32(end, 12, centralSize); rptW32(end, 16, offset)

  return rptConcat([...locals, ...centrals, end])
}

/**
 * 转义 XML
 * @param {string} text 文本
 * @returns {string} XML 文本
 */
function rptEscapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 段落 XML
 * @param {string} text 文本
 * @param {object=} opts 样式
 * @returns {string} XML
 */
function rptPara(text, opts = {}) {
  const style = opts.style ? `<w:pStyle w:val="${opts.style}"/>` : ''
  const color = opts.color ? `<w:color w:val="${opts.color}"/>` : ''
  const bold = opts.bold ? '<w:b/>' : ''
  const size = opts.size ? `<w:sz w:val="${opts.size}"/>` : ''
  const rpr = `${bold}${color}${size}` ? `<w:rPr>${rpr}</w:rPr>` : ''

  return `<w:p><w:pPr>${style}</w:pPr><w:r>${rpr}<w:t xml:space="preserve">${rptEscapeXml(text)}</w:t></w:r></w:p>`
}

/**
 * Markdown → Word 正文
 * @param {string} markdown Markdown
 * @returns {string} document.xml body
 */
function rptMdToXml(markdown) {
  const lines = String(markdown).split(/\r?\n/)
  const parts = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    if (!line.trim()) { index += 1; continue }

    const heading = line.match(/^(#{1,3})\s+(.*)$/)
    if (heading) {
      parts.push(rptPara(heading[2], { style: `Heading${heading[1].length}` }))
      index += 1; continue
    }

    if (/^\|.*\|$/.test(line)) {
      const rows = []
      while (index < lines.length && /^\|.*\|$/.test(lines[index])) {
        const cells = lines[index].split('|').slice(1, -1).map((cell) => cell.trim())
        if (!/^:?-{2,}:?$/.test(cells[0] ?? '')) rows.push(cells)
        index += 1
      }
      for (const row of rows) parts.push(rptPara(row.join('　|　')))
      continue
    }

    const clean = line.replace(/^\>\s?/, '').replace(/\*\*/g, '')
    parts.push(rptPara(clean, line.startsWith('>') ? { style: 'Quote' } : {}))
    index += 1
  }

  return parts.join('')
}

/** Word 样式 */
const RPT_WORD_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="微软雅黑"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="340" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="1E3A5F"/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="2B6CB0"/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="64748B"/></w:rPr></w:style>
</w:styles>`

/**
 * Word 报告
 * @param {object} result 检测结果
 * @param {object=} opts 选项
 * @returns {Uint8Array} docx 字节
 */
export function reportDocx(result, opts = {}) {
  const markdown = reportMarkdown(result, opts)
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${rptMdToXml(markdown)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`

  return rptZipStore([
    { name: '[Content_Types].xml', data: rptUtf8(contentTypes) },
    { name: '_rels/.rels', data: rptUtf8(rels) },
    { name: 'word/document.xml', data: rptUtf8(document) },
    { name: 'word/styles.xml', data: rptUtf8(RPT_WORD_STYLES) },
  ])
}

/**
 * 统一出口：按格式生成报告
 * @param {object} result 检测结果
 * @param {string} format html|markdown|docx
 * @param {object=} opts 选项
 * @returns {string|Uint8Array} 报告
 */
export function renderReport(result, format = 'html', opts = {}) {
  if (format === 'docx') return reportDocx(result, opts)
  if (format === 'markdown' || format === 'md') return reportMarkdown(result, opts)
  return reportHtml(result, opts)
}
