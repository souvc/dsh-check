/**
 * 内容合规检测 · 浏览器半片
 * 由 scripts/build-client.mjs 生成，请勿手改；改 client/ui.js 或 lib/ 后执行 npm run build。
 * 检测全在本机跑：词库与引擎随包内联，不依赖 Host 接口，所以「点检测」不会因为接口不通而没反应。
 */
window.__ModuleLoader__.load({
  id: 'dsh-check',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    /* ================= 引擎（构建时从 lib/ 内联） ================= */

    /* ---- lib/normalize.js ---- */
    /**
     * @description: 文本归一化：把「最 好」「最*好」「全角／繁体／零宽字符」这类规避写法
     *   压成同一串字符再匹配，同时记住每个字符在原文里的位置，命中后能精确回指。
     */
    
    /** 匹配规则用的分隔符：写作时插在词中间用来躲检测，归一化时直接丢掉 */
    const DROP = new Set([
      ' ', '\t', '\r', '\n', '\u3000', '\u00a0', '\u2007', '\u202f',
      '*', '·', '•', '・', '･', '_', '~', '～', '|', '｜', '\\', "'", '’', '"', '”', '“',
    ])
    
    /** 零宽 / 控制字符：肉眼不可见，全是干扰符 */
    const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/
    
    /** 异体字 / 繁体 / 圈码数字 → 常用字形（只收词库里真会出现的字，不做全量繁简转换） */
    const VARIANT = new Map([
      ['蕞', '最'], ['冣', '最'], ['朂', '最'],
      ['苐', '第'], ['弍', '二'], ['壹', '一'],
      ['極', '极'], ['級', '级'], ['頂', '顶'], ['國', '国'], ['際', '际'], ['專', '专'], ['業', '业'],
      ['領', '领'], ['權', '权'], ['絕', '绝'], ['對', '对'], ['獨', '独'], ['創', '创'], ['質', '质'],
      ['優', '优'], ['標', '标'], ['準', '准'], ['數', '数'], ['賣', '卖'], ['銷', '销'], ['額', '额'],
      ['僅', '仅'], ['適', '适'], ['稱', '称'], ['譽', '誉'], ['讚', '赞'], ['萬', '万'], ['億', '亿'],
      ['醫', '医'], ['療', '疗'], ['藥', '药'], ['證', '证'], ['營', '营'], ['養', '养'],
      ['①', '1'], ['②', '2'], ['③', '3'], ['④', '4'], ['⑤', '5'],
      ['⑥', '6'], ['⑦', '7'], ['⑧', '8'], ['⑨', '9'], ['⑩', '10'],
    ])
    
    /** 全角数字/字母与少数符号 → 半角（中文全角标点不在其列，否则「，」会变成「,」） */
    const FULLWIDTH = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a\uff05\uff20\uff03\uff06]/
    
    /**
     * 全角 → 半角，只针对字母数字和 % @ # &
     * @param {string} char 单字符
     * @returns {string} 半角字符
     */
    function toHalfwidth(char) {
      return FULLWIDTH.test(char) ? String.fromCharCode(char.charCodeAt(0) - 0xfee0) : char
    }
    
    /**
     * 归一化一段文本
     * @param {string} text 原文
     * @returns {{ chars: string[], starts: number[], ends: number[], text: string }} 归一化字符、原文起止偏移、拼好的串
     */
    function normalize(text) {
      const chars = []
      const starts = []
      const ends = []
      let offset = 0
    
      for (const char of text) {
        const start = offset
    
        offset += char.length
    
        if (INVISIBLE.test(char)) continue
        if (DROP.has(char)) continue
        if (/\s/.test(char)) continue
    
        let value = VARIANT.get(char) ?? char
    
        value = toHalfwidth(value)
        if (value >= 'A' && value <= 'Z') value = value.toLowerCase()
    
        // 变体映射可能展开成两个字符（⑩ → 10），逐个记位置：都算命中原文的这一个字
        for (const piece of value) {
          chars.push(piece)
          starts.push(start)
          ends.push(offset)
        }
      }
    
      return { chars, starts, ends, text: chars.join('') }
    }
    
    /** 句子边界：用来给命中项摘上下文 */
    const BOUNDARY = /[。！？!?；;\n]/
    
    /**
     * 取命中位置所在的句子（太长就截断）
     * @param {string} source 原文
     * @param {number} start 命中起点
     * @param {number} end 命中终点
     * @param {number=} limit 上下文最大长度
     * @returns {{ text: string, before: string, after: string }} 句子与前后文
     */
    function sentenceAt(source, start, end, limit = 90) {
      let left = start
      let right = end
    
      while (left > 0 && !BOUNDARY.test(source[left - 1]) && start - left < limit) left -= 1
      while (right < source.length && !BOUNDARY.test(source[right]) && right - end < limit) right += 1
    
      const before = source.slice(Math.max(0, start - 18), start)
      const after = source.slice(end, Math.min(source.length, end + 18))
    
      return { text: source.slice(left, right).trim(), before, after }
    }

    /* ---- lib/scan.js ---- */
    /**
     * @description: 扫描引擎：归一化后跑 Aho-Corasick（词）+ 正则（规则），
     *   命中回指原文偏移，按严重度算分给结论。纯函数，不碰网络与磁盘。
     */
    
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
    function compileEntries(entries) {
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
    function prepare(lexicon) {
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
    function scan(text, lexicon, options = {}) {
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

    /* ---- lib/report.js ---- */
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
    function toMarkdown(result, meta = {}) {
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
    function toSummary(result) {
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

    /* ---- lib/report-templates.js ---- */
    /**
     * 可交付报告模板引擎：把 scan 的 result 渲染成能直接给客户的 HTML / Word / Markdown。
     * 纯函数，Host 与浏览器共用；不碰 Buffer / fs，Word 用 Uint8Array 打包，内联进 client.js 也能跑。
     */
    
    /** 内置 HTML 主题（面板模板选择器据此渲染） */
    const RPT_THEMES = [
      { key: 'business', label: '商务蓝', desc: '藏青封面 · 克制专业，适合交付客户', swatch: '#2c5282' },
      { key: 'dark', label: '科技深色', desc: '深底霓虹 · 适合技术团队内部同步', swatch: '#0f172a' },
      { key: 'warm', label: '暖橙活力', desc: '橙红渐变 · 适合自媒体与营销复盘', swatch: '#dd6b20' },
      { key: 'minimal', label: '极简留白', desc: '黑白细线 · 适合打印与归档', swatch: '#2d3748' },
      { key: 'audit', label: '审计留痕', desc: '表格密集 · 适合逐条审稿留档', swatch: '#2c3e50' },
    ]
    
    /** 内置 Markdown 模板 */
    const RPT_MD_TEMPLATES = [
      { key: 'standard', label: '标准版', desc: '结论 + 分组命中 + 依据，适合贴审稿单' },
      { key: 'brief', label: '精简版', desc: '只保留结论与高危项，适合群里快速同步' },
    ]
    
    /** 模板里可用的变量 */
    const RPT_TEMPLATE_VARIABLES = [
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
    function renderRptTemplate(template, vars) {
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
    function reportHtml(result, opts = {}) {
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
    function rptTemplateSource(theme = 'business') {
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
    function reportMarkdown(result, opts = {}) {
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
    function reportDocx(result, opts = {}) {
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
    function renderReport(result, format = 'html', opts = {}) {
      if (format === 'docx') return reportDocx(result, opts)
      if (format === 'markdown' || format === 'md') return reportMarkdown(result, opts)
      return reportHtml(result, opts)
    }

    /* ---- lib/assemble.js ---- */
    /**
     * @description: 词库装配（纯函数）：内置词表 + 自定义词 → 扫描引擎能吃的条目。
     *   Host 侧从磁盘读 JSON 后调它，浏览器侧直接把 JSON 内联进来调它，两边结果必须一致。
     */
    
    /** 内置类别顺序 = 面板上的 chip 顺序 */
    const CATEGORY_KEYS = ['common', 'sensitive', 'xhs', 'ad', 'medical', 'bili']
    
    /** 合法严重度 */
    const SEVERITIES = ['block', 'warn', 'info']
    
    /** 自定义类别元信息 */
    const CUSTOM_META = {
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
    function assembleLexicon(dicts, customWords = [], keys) {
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

    /* ================= 词库（构建时从 lib/dict/ 内联） ================= */

    const BUILTIN_DICTS = [
      {
        "key": "common",
        "label": "通用词库",
        "short": "通用",
        "severity": "warn",
        "desc": "所有平台通用的风险：联系方式/导流、未替换的占位符、错别字与标点",
        "words": [
          [
            "微信号",
            "block",
            "删掉，平台内沟通也要走官方私信"
          ],
          [
            "加微信",
            "block",
            "删掉"
          ],
          [
            "私人微信",
            "block",
            "删掉"
          ],
          [
            "微信联系",
            "warn",
            "改成「平台内私信沟通」"
          ],
          [
            "加vx",
            "block",
            "删掉"
          ],
          [
            "加v",
            "block",
            "删掉"
          ],
          [
            "vx",
            "warn",
            "删掉或换成「私信」"
          ],
          [
            "v信",
            "block",
            "谐音规避，同样会被识别"
          ],
          [
            "薇信",
            "block",
            "谐音规避，同样会被识别"
          ],
          [
            "徽信",
            "block",
            "谐音规避，同样会被识别"
          ],
          [
            "wechat",
            "warn",
            "删掉"
          ],
          [
            "whatsapp",
            "warn",
            "删掉"
          ],
          [
            "telegram",
            "warn",
            "删掉"
          ],
          [
            "私信我",
            "warn",
            "换成「有问题可以留言」"
          ],
          [
            "私信领取",
            "warn",
            "换成「评论区留言」"
          ],
          [
            "私聊",
            "warn",
            "换成「留言」"
          ],
          [
            "私我",
            "warn",
            "换成「留言」"
          ],
          [
            "扫码",
            "warn",
            "删掉二维码引导"
          ],
          [
            "扫二维码",
            "warn",
            "删掉二维码引导"
          ],
          [
            "二维码",
            "warn",
            "正文尽量不放二维码"
          ],
          [
            "长按识别",
            "warn",
            "删掉"
          ],
          [
            "点击链接",
            "warn",
            "改成「见主页」或删掉"
          ],
          [
            "复制链接",
            "warn",
            "删掉"
          ],
          [
            "淘宝",
            "info",
            "提站外平台名有导流风险，按平台规则判断"
          ],
          [
            "天猫",
            "info",
            "提站外平台名有导流风险"
          ],
          [
            "拼多多",
            "info",
            "提站外平台名有导流风险"
          ],
          [
            "闲鱼",
            "info",
            "提站外平台名有导流风险"
          ],
          [
            "京东",
            "info",
            "提站外平台名有导流风险"
          ],
          [
            "关注公众号",
            "warn",
            "删掉站外引导"
          ],
          [
            "公众号",
            "info",
            "公众号文章里正常，社媒属引流"
          ],
          [
            "qq群",
            "warn",
            "删掉"
          ],
          [
            "微信群",
            "warn",
            "删掉"
          ],
          [
            "加群",
            "warn",
            "删掉"
          ],
          [
            "联系方式",
            "warn",
            "改成「平台内沟通」"
          ],
          [
            "电话咨询",
            "warn",
            "改成「私信咨询」"
          ],
          [
            "邮件联系",
            "info",
            "2B 内容正常，社媒内容属引流"
          ],
          [
            "私域",
            "warn",
            "运营黑话，平台会识别为引流"
          ],
          [
            "引流",
            "warn",
            "运营黑话，别写进正文"
          ],
          [
            "免费领取",
            "warn",
            "换成「活动赠品」并写清条件"
          ],
          [
            "0元购",
            "warn",
            "换成「0 元下单」并写清条件"
          ],
          [
            "羊毛",
            "warn",
            "换成「优惠」"
          ],
          [
            "内部优惠",
            "warn",
            "改成「活动价」并写清条件"
          ],
          [
            "帐号",
            "warn",
            "账号",
            "错别字：「帐」用于帐幕"
          ],
          [
            "登陆",
            "warn",
            "登录",
            "错别字：网站用「登录」"
          ],
          [
            "其它",
            "info",
            "其他"
          ],
          [
            "做为",
            "warn",
            "作为"
          ],
          [
            "既使",
            "warn",
            "即使"
          ],
          [
            "按装",
            "warn",
            "安装"
          ],
          [
            "必竟",
            "warn",
            "毕竟"
          ],
          [
            "部份",
            "warn",
            "部分"
          ],
          [
            "按耐不住",
            "warn",
            "按捺不住"
          ],
          [
            "一如继往",
            "warn",
            "一如既往"
          ],
          [
            "迫不急待",
            "warn",
            "迫不及待"
          ],
          [
            "变本加利",
            "warn",
            "变本加厉"
          ],
          [
            "不径而走",
            "warn",
            "不胫而走"
          ],
          [
            "谈笑风声",
            "warn",
            "谈笑风生"
          ],
          [
            "甘败下风",
            "warn",
            "甘拜下风"
          ],
          [
            "自抱自弃",
            "warn",
            "自暴自弃"
          ],
          [
            "针贬",
            "warn",
            "针砭"
          ],
          [
            "泊来品",
            "warn",
            "舶来品"
          ],
          [
            "脉博",
            "warn",
            "脉搏"
          ],
          [
            "松驰",
            "warn",
            "松弛"
          ],
          [
            "精萃",
            "warn",
            "精粹"
          ],
          [
            "防碍",
            "warn",
            "妨碍"
          ],
          [
            "幅射",
            "warn",
            "辐射"
          ],
          [
            "气慨",
            "warn",
            "气概"
          ],
          [
            "凑和",
            "warn",
            "凑合"
          ],
          [
            "侯车室",
            "warn",
            "候车室"
          ],
          [
            "挖墙角",
            "warn",
            "挖墙脚"
          ],
          [
            "一诺千斤",
            "warn",
            "一诺千金"
          ],
          [
            "不落巢臼",
            "warn",
            "不落窠臼"
          ],
          [
            "烩炙人口",
            "warn",
            "脍炙人口"
          ],
          [
            "打腊",
            "warn",
            "打蜡"
          ],
          [
            "死皮癞脸",
            "warn",
            "死皮赖脸"
          ],
          [
            "兰天白云",
            "warn",
            "蓝天白云"
          ],
          [
            "鼎立相助",
            "warn",
            "鼎力相助"
          ],
          [
            "再接再励",
            "warn",
            "再接再厉"
          ],
          [
            "老俩口",
            "warn",
            "老两口"
          ],
          [
            "黄梁美梦",
            "warn",
            "黄粱美梦"
          ],
          [
            "水笼头",
            "warn",
            "水龙头"
          ],
          [
            "杀戳",
            "warn",
            "杀戮"
          ],
          [
            "痉孪",
            "warn",
            "痉挛"
          ],
          [
            "罗唆",
            "warn",
            "啰嗦"
          ],
          [
            "萎糜不振",
            "warn",
            "萎靡不振"
          ],
          [
            "沉缅",
            "warn",
            "沉湎"
          ],
          [
            "名列前矛",
            "warn",
            "名列前茅"
          ],
          [
            "修茸",
            "warn",
            "修葺"
          ],
          [
            "亲睐",
            "warn",
            "青睐"
          ],
          [
            "搔扰",
            "warn",
            "骚扰"
          ],
          [
            "欣尝",
            "warn",
            "欣赏"
          ],
          [
            "追朔",
            "warn",
            "追溯"
          ],
          [
            "鬼鬼崇崇",
            "warn",
            "鬼鬼祟祟"
          ],
          [
            "金榜提名",
            "warn",
            "金榜题名"
          ],
          [
            "走头无路",
            "warn",
            "走投无路"
          ],
          [
            "趋之若骛",
            "warn",
            "趋之若鹜"
          ],
          [
            "迁徒",
            "warn",
            "迁徙"
          ],
          [
            "门可落雀",
            "warn",
            "门可罗雀"
          ],
          [
            "世外桃园",
            "warn",
            "世外桃源"
          ],
          [
            "脏款",
            "warn",
            "赃款"
          ],
          [
            "装祯",
            "warn",
            "装帧"
          ],
          [
            "饮鸠止渴",
            "warn",
            "饮鸩止渴"
          ],
          [
            "坐阵",
            "warn",
            "坐镇"
          ],
          [
            "旁证博引",
            "warn",
            "旁征博引"
          ],
          [
            "编篡",
            "warn",
            "编纂"
          ],
          [
            "坐想其成",
            "warn",
            "坐享其成"
          ],
          [
            "明枪暗剑",
            "warn",
            "明枪暗箭"
          ],
          [
            "慢延",
            "warn",
            "蔓延"
          ],
          [
            "不容质疑",
            "warn",
            "不容置疑"
          ],
          [
            "在次",
            "warn",
            "再次"
          ],
          [
            "即然",
            "warn",
            "既然"
          ],
          [
            "以经",
            "warn",
            "已经"
          ],
          [
            "因该",
            "warn",
            "应该"
          ],
          [
            "震憾",
            "warn",
            "震撼"
          ],
          [
            "名符其实",
            "warn",
            "名副其实"
          ],
          [
            "出奇不意",
            "warn",
            "出其不意"
          ],
          [
            "一股作气",
            "warn",
            "一鼓作气"
          ],
          [
            "曾加",
            "warn",
            "增加"
          ]
        ],
        "rules": [
          {
            "id": "common-placeholder",
            "label": "未替换的占位符",
            "pattern": "\\[[\\u4e00-\\u9fa5][\\u4e00-\\u9fa5A-Za-z0-9·、\\s]{0,13}\\](?!\\()",
            "severity": "warn",
            "suggestion": "换成真实内容，或删掉方括号",
            "note": "模板/生成稿里的占位符，发布前必须换掉"
          },
          {
            "id": "common-brace-placeholder",
            "label": "未替换的花括号变量",
            "pattern": "\\{\\{?[\\u4e00-\\u9fa5][\\u4e00-\\u9fa5A-Za-z0-9_]{0,13}\\}?\\}",
            "severity": "warn",
            "suggestion": "换成真实内容，或删掉花括号",
            "note": "文案模板、AI 生成稿常见残留"
          },
          {
            "id": "common-phone",
            "label": "手机号",
            "pattern": "(?<!\\d)1[3-9]\\d{9}(?!\\d)",
            "severity": "block",
            "suggestion": "删掉手机号",
            "note": "正文出现手机号基本等于导流"
          },
          {
            "id": "common-qq",
            "label": "QQ 号",
            "pattern": "(?i)qq\\s*[:：]?\\s*\\d{5,11}",
            "severity": "warn",
            "suggestion": "删掉 QQ 号",
            "note": "站外联系方式"
          },
          {
            "id": "common-url",
            "label": "站外链接",
            "pattern": "(?i)(?:https?:\\/\\/|www\\.)[a-z0-9][a-z0-9.-]*\\.[a-z]{2,}[^\\s，。；、）)]*",
            "severity": "warn",
            "suggestion": "社媒正文里的外链会被限流，能删就删",
            "note": "平台普遍限制外链"
          },
          {
            "id": "common-email",
            "label": "邮箱地址",
            "pattern": "[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}",
            "severity": "warn",
            "suggestion": "按平台规则决定是否保留",
            "note": "站外联系方式"
          },
          {
            "id": "common-exclaim",
            "label": "多感叹号堆叠",
            "pattern": "[!！]{2,}",
            "severity": "info",
            "suggestion": "一个感叹号足够",
            "note": "过多感叹号会被判标题党"
          },
          {
            "id": "common-ellipsis",
            "label": "省略号写法不规范",
            "pattern": "(?:\\.{4,}|。{3,}|·{3,})",
            "severity": "info",
            "suggestion": "中文用「……」",
            "note": "排版规范"
          },
          {
            "id": "common-repeat-punct",
            "label": "标点重复",
            "pattern": "[，,]{2,}|[、]{2,}|[；;]{2,}|。{2,}",
            "severity": "info",
            "suggestion": "去掉多余标点",
            "note": "排版规范"
          },
          {
            "id": "common-half-comma",
            "label": "中文里的半角逗号",
            "pattern": "(?<=[\\u4e00-\\u9fa5]),(?=[\\u4e00-\\u9fa5])",
            "severity": "info",
            "suggestion": "中文正文用全角逗号「，」",
            "note": "排版规范"
          }
        ]
      },
      {
        "key": "sensitive",
        "label": "敏感风险词",
        "short": "敏感",
        "severity": "warn",
        "desc": "灰产、违规交易、涉赌涉毒，以及容易被平台直接下架的表述",
        "words": [
          [
            "刷单",
            "block",
            "删掉，正常经营不要提",
            "平台判罚最重的一类，属于虚假交易"
          ],
          [
            "刷好评",
            "block",
            "删掉"
          ],
          [
            "刷销量",
            "block",
            "删掉"
          ],
          [
            "刷流量",
            "block",
            "删掉"
          ],
          [
            "刷粉",
            "block",
            "删掉"
          ],
          [
            "买赞",
            "block",
            "删掉"
          ],
          [
            "买粉",
            "block",
            "删掉"
          ],
          [
            "涨粉神器",
            "warn",
            "换成「内容更容易被看到」"
          ],
          [
            "一手货源",
            "warn",
            "换成「工厂直供」并写清主体"
          ],
          [
            "高仿",
            "block",
            "不得销售/宣传仿品"
          ],
          [
            "A货",
            "block",
            "不得销售/宣传仿品"
          ],
          [
            "复刻",
            "block",
            "不得销售/宣传仿品"
          ],
          [
            "原单",
            "block",
            "涉嫌走私/仿品"
          ],
          [
            "尾单",
            "warn",
            "需说明来源"
          ],
          [
            "莆田鞋",
            "block",
            "仿品高风险词"
          ],
          [
            "假货",
            "block",
            "删掉"
          ],
          [
            "三无产品",
            "block",
            "删掉"
          ],
          [
            "走私",
            "block",
            "违法内容"
          ],
          [
            "水货",
            "block",
            "违法内容"
          ],
          [
            "传销",
            "block",
            "违法内容"
          ],
          [
            "拉人头",
            "block",
            "违法内容"
          ],
          [
            "资金盘",
            "block",
            "违法内容"
          ],
          [
            "杀猪盘",
            "block",
            "违法内容"
          ],
          [
            "赌博",
            "block",
            "违法内容"
          ],
          [
            "博彩",
            "block",
            "违法内容"
          ],
          [
            "时时彩",
            "block",
            "违法内容"
          ],
          [
            "六合彩",
            "block",
            "违法内容"
          ],
          [
            "私彩",
            "block",
            "违法内容"
          ],
          [
            "代充",
            "warn",
            "需说明是否官方渠道"
          ],
          [
            "毒品",
            "block",
            "违法内容"
          ],
          [
            "冰毒",
            "block",
            "违法内容"
          ],
          [
            "大麻",
            "block",
            "违法内容"
          ],
          [
            "枪支",
            "block",
            "违法内容"
          ],
          [
            "仿真枪",
            "block",
            "违法内容"
          ],
          [
            "管制刀具",
            "block",
            "违法内容"
          ],
          [
            "迷药",
            "block",
            "违法内容"
          ],
          [
            "窃听器",
            "block",
            "违法内容"
          ],
          [
            "办证",
            "block",
            "违法内容"
          ],
          [
            "假证",
            "block",
            "违法内容"
          ],
          [
            "代开发票",
            "block",
            "违法内容"
          ],
          [
            "黑客",
            "warn",
            "违法/灰产联想"
          ],
          [
            "破解版",
            "warn",
            "换成「正版」相关表述"
          ],
          [
            "翻墙",
            "block",
            "违规内容"
          ],
          [
            "网赚",
            "warn",
            "换成「副业」并去掉收益承诺"
          ],
          [
            "兼职日结",
            "warn",
            "换成「兼职」并写清岗位"
          ],
          [
            "打字员兼职",
            "warn",
            "典型诈骗话术"
          ],
          [
            "手工活外发",
            "warn",
            "典型诈骗话术"
          ],
          [
            "微商",
            "warn",
            "换成「个体商家」"
          ],
          [
            "代购",
            "warn",
            "需说明合法来源与税费"
          ],
          [
            "招商",
            "warn",
            "平台对招商加盟有资质要求"
          ],
          [
            "加盟",
            "warn",
            "平台对招商加盟有资质要求"
          ],
          [
            "代理",
            "info",
            "招标代理/代理商属正常用法，按语境判断"
          ],
          [
            "分销",
            "warn",
            "多级分销敏感，写清层级"
          ],
          [
            "一件代发",
            "warn",
            "写清供货主体"
          ],
          [
            "免费领取",
            "warn",
            "换成「活动赠品」并写清条件"
          ],
          [
            "0元购",
            "warn",
            "换成「0 元下单」并写清条件"
          ],
          [
            "薅羊毛",
            "warn",
            "换成「优惠」"
          ],
          [
            "众筹",
            "warn",
            "金融类众筹需资质"
          ],
          [
            "拼团",
            "info",
            "正常电商玩法，注意价格表述"
          ],
          [
            "返利",
            "warn",
            "写清返利形式与上限"
          ],
          [
            "返现",
            "warn",
            "写清返现形式与上限"
          ],
          [
            "好评返现",
            "block",
            "属于诱导虚假评价"
          ],
          [
            "秒杀",
            "info",
            "大促词，注意价格真实性"
          ],
          [
            "限时抢购",
            "info",
            "写清活动起止时间"
          ],
          [
            "库存告急",
            "info",
            "写真实库存"
          ],
          [
            "闭店清仓",
            "info",
            "写真实闭店计划"
          ],
          [
            "风水",
            "warn",
            "封建迷信类内容平台限流"
          ],
          [
            "算命",
            "warn",
            "封建迷信类内容平台限流"
          ],
          [
            "转运",
            "warn",
            "封建迷信类内容平台限流"
          ],
          [
            "开光",
            "warn",
            "封建迷信类内容平台限流"
          ],
          [
            "招财符",
            "warn",
            "封建迷信类内容平台限流"
          ]
        ],
        "rules": [
          {
            "id": "sensitive-contact-deal",
            "label": "疑似私下交易话术",
            "pattern": "(?:私(?:下|聊)?(?:交易|成交)|线下(?:交易|付款|转账)|先付(?:定金|全款))",
            "severity": "warn",
            "suggestion": "引导到平台内下单，避免站外交易",
            "note": "站外交易既违规也难维权"
          }
        ]
      },
      {
        "key": "xhs",
        "label": "小红书词",
        "short": "小红书",
        "severity": "warn",
        "desc": "小红书限流高发区：站内导流、诱导互动、种草黑话、夸大功效",
        "words": [
          [
            "主页链接",
            "warn",
            "改成「主页看看」也算导流，最好不写"
          ],
          [
            "店铺链接",
            "warn",
            "删掉链接引导"
          ],
          [
            "链接在评论区",
            "warn",
            "典型导流话术"
          ],
          [
            "评论区自取",
            "warn",
            "典型导流话术"
          ],
          [
            "私信自取",
            "warn",
            "典型导流话术"
          ],
          [
            "首页有链接",
            "warn",
            "典型导流话术"
          ],
          [
            "淘宝搜同款",
            "warn",
            "站外导流"
          ],
          [
            "全网同名",
            "info",
            "同平台多账号可以写，跨平台属导流"
          ],
          [
            "同名账号",
            "info",
            "跨平台属导流"
          ],
          [
            "小红书号",
            "warn",
            "删掉账号引导"
          ],
          [
            "抖音号",
            "warn",
            "删掉账号引导"
          ],
          [
            "微博",
            "info",
            "提站外平台有导流风险"
          ],
          [
            "站外",
            "warn",
            "别写进正文"
          ],
          [
            "外链",
            "warn",
            "删掉"
          ],
          [
            "领资料",
            "warn",
            "改成「评论区留言」"
          ],
          [
            "闭眼入",
            "warn",
            "带货黑话，容易被判夸大宣传"
          ],
          [
            "绝绝子",
            "warn",
            "热词堆砌，权重下降"
          ],
          [
            "yyds",
            "info",
            "热词，别当卖点"
          ],
          [
            "天花板",
            "warn",
            "极限化表述，容易被判绝对化"
          ],
          [
            "王炸",
            "warn",
            "夸大宣传"
          ],
          [
            "神仙",
            "warn",
            "夸大表述，慎用"
          ],
          [
            "无敌",
            "warn",
            "绝对化表述"
          ],
          [
            "爆款",
            "info",
            "正常电商词，注意别配极限词"
          ],
          [
            "全网爆火",
            "warn",
            "无法举证的从众表述"
          ],
          [
            "传疯了",
            "warn",
            "标题党"
          ],
          [
            "震惊",
            "warn",
            "标题党，平台会限流"
          ],
          [
            "太可怕了",
            "warn",
            "标题党"
          ],
          [
            "速看",
            "warn",
            "标题党"
          ],
          [
            "紧急通知",
            "warn",
            "标题党，非真实通知慎用"
          ],
          [
            "必看",
            "warn",
            "标题党，容易降权"
          ],
          [
            "必买",
            "warn",
            "绝对化 + 标题党"
          ],
          [
            "手慢无",
            "warn",
            "饥饿营销，慎用"
          ],
          [
            "不迷路",
            "info",
            "正常表述"
          ],
          [
            "关注不迷路",
            "warn",
            "典型诱导关注话术"
          ],
          [
            "点赞",
            "warn",
            "正常互动可以留，但不要「点赞抽奖」这类交换条件"
          ],
          [
            "关注我",
            "warn",
            "少用命令式引导"
          ],
          [
            "评论区扣1",
            "warn",
            "典型诱导互动话术"
          ],
          [
            "扣1",
            "warn",
            "典型诱导互动话术"
          ],
          [
            "转发抽奖",
            "warn",
            "抽奖需报备，且不得强制转发"
          ],
          [
            "抽奖",
            "warn",
            "抽奖活动需平台报备"
          ],
          [
            "免费送",
            "warn",
            "写清活动规则"
          ],
          [
            "送福利",
            "warn",
            "写清活动规则"
          ],
          [
            "主页领取",
            "warn",
            "属于站内导流，按平台规则判断"
          ],
          [
            "收藏起来",
            "info",
            "正常表述"
          ],
          [
            "学生党必入",
            "warn",
            "夸大 + 诱导，慎用"
          ],
          [
            "平价替代",
            "info",
            "正常表述，别贬低同类品牌"
          ],
          [
            "自用好物",
            "info",
            "正常表述"
          ],
          [
            "纯分享",
            "warn",
            "常与「无广」一起被判虚假标注"
          ],
          [
            "无广",
            "warn",
            "有合作却不标注属虚假标注"
          ],
          [
            "亲测有效",
            "warn",
            "效果承诺，需能举证"
          ],
          [
            "种草",
            "info",
            "正常用语"
          ],
          [
            "安利",
            "info",
            "正常用语"
          ],
          [
            "拔草",
            "info",
            "正常用语"
          ],
          [
            "好物分享",
            "info",
            "正常用语"
          ],
          [
            "医美",
            "warn",
            "医疗美容需资质，普通账号慎提"
          ]
        ],
        "rules": [
          {
            "id": "xhs-bargain",
            "label": "诱导互动组合",
            "pattern": "(?:点赞|关注|收藏|转发|评论)[^。！？\\n]{0,6}(?:抽奖|送|领|福利|红包)",
            "severity": "warn",
            "suggestion": "去掉交换条件，改成「喜欢可以看看其他笔记」",
            "note": "小红书对「互动换利益」判得最重"
          },
          {
            "id": "xhs-link-word",
            "label": "引导去站外",
            "pattern": "(?:去|到|在)(?:淘宝|天猫|京东|拼多多|闲鱼|抖音|微信)[^。！？\\n]{0,6}(?:买|下单|搜|找|看)",
            "severity": "warn",
            "suggestion": "改成「平台内搜索同款」",
            "note": "站外导流是小红书限流主因之一"
          }
        ]
      },
      {
        "key": "ad",
        "label": "广告极限词",
        "short": "广告",
        "severity": "block",
        "desc": "《广告法》第九条绝对化用语，加上金融收益承诺、教育培训承诺这些行业广告禁区",
        "words": [
          [
            "国家级",
            "block",
            "写明具体资质或检测报告编号",
            "《广告法》第九条明确禁用"
          ],
          [
            "世界级",
            "block",
            "写具体排名/认证"
          ],
          [
            "最高级",
            "block",
            "写具体等级"
          ],
          [
            "最高档",
            "block",
            "写具体材质/配置"
          ],
          [
            "最佳",
            "block",
            "换成「比较合适」「更合适」",
            "《广告法》第九条明列"
          ],
          [
            "最好",
            "warn",
            "换成「很好」「比较好」，或直接写参数",
            "口语里最常见，也最容易被判定绝对化"
          ],
          [
            "最优",
            "block",
            "换成「更优」"
          ],
          [
            "最强",
            "warn",
            "换成「更强」"
          ],
          [
            "最大",
            "warn",
            "写具体尺寸/容量"
          ],
          [
            "最先进",
            "block",
            "写具体技术代际"
          ],
          [
            "最专业",
            "block",
            "写资质、年限、案例数"
          ],
          [
            "最权威",
            "block",
            "写颁发机构"
          ],
          [
            "最正宗",
            "block",
            "写产地、工艺"
          ],
          [
            "最低价",
            "block",
            "写具体价格与对比条件"
          ],
          [
            "最便宜",
            "block",
            "写具体价格"
          ],
          [
            "最实惠",
            "warn",
            "写具体单价/赠品"
          ],
          [
            "最新科学",
            "block",
            "写论文或专利出处"
          ],
          [
            "最新技术",
            "warn",
            "写技术名称"
          ],
          [
            "最新配方",
            "warn",
            "写成分升级点"
          ],
          [
            "顶级",
            "block",
            "换成「高端」并给出依据"
          ],
          [
            "顶尖",
            "warn",
            "换成「一线」"
          ],
          [
            "极品",
            "warn",
            "换成「优质」"
          ],
          [
            "极佳",
            "warn",
            "换成「很好」"
          ],
          [
            "绝佳",
            "warn",
            "换成「不错」"
          ],
          [
            "极致",
            "warn",
            "换成「到位」"
          ],
          [
            "唯一",
            "block",
            "换成「少数」「之一」",
            "绝对化 + 排他，风险最高的词之一"
          ],
          [
            "独家",
            "warn",
            "确有授权再写，或换成「合作款」"
          ],
          [
            "首家",
            "block",
            "写具体时间与出处"
          ],
          [
            "首个",
            "warn",
            "写具体时间与出处"
          ],
          [
            "首创",
            "warn",
            "写专利号"
          ],
          [
            "首款",
            "warn",
            "写上市时间"
          ],
          [
            "首选",
            "block",
            "换成「可选」「常用」"
          ],
          [
            "独一无二",
            "block",
            "换成「有辨识度」"
          ],
          [
            "史无前例",
            "block",
            "换成「少见」"
          ],
          [
            "前所未有",
            "block",
            "换成「少见」"
          ],
          [
            "填补空白",
            "warn",
            "写具体解决了什么"
          ],
          [
            "世界领先",
            "block",
            "写第三方评测"
          ],
          [
            "国内领先",
            "warn",
            "写第三方评测"
          ],
          [
            "行业领先",
            "warn",
            "写市占率数据来源"
          ],
          [
            "遥遥领先",
            "warn",
            "写具体差距"
          ],
          [
            "领导者",
            "block",
            "换成「参与者」「供应商」"
          ],
          [
            "领跑者",
            "warn",
            "写榜单名称"
          ],
          [
            "王牌",
            "warn",
            "换成「主力」"
          ],
          [
            "王牌产品",
            "warn",
            "换成「主力产品」"
          ],
          [
            "第一品牌",
            "block",
            "写榜单与统计口径"
          ],
          [
            "全网第一",
            "block",
            "写榜单与统计口径"
          ],
          [
            "全国第一",
            "block",
            "写榜单与统计口径"
          ],
          [
            "全球第一",
            "block",
            "写榜单与统计口径"
          ],
          [
            "世界第一",
            "block",
            "写榜单与统计口径"
          ],
          [
            "销量第一",
            "block",
            "写统计周期与数据来源"
          ],
          [
            "排名第一",
            "block",
            "写榜单名称"
          ],
          [
            "行业第一",
            "block",
            "写市占率来源"
          ],
          [
            "同类第一",
            "warn",
            "写对比范围"
          ],
          [
            "驰名商标",
            "block",
            "需商标局认定，不得用于广告宣传"
          ],
          [
            "国家免检",
            "block",
            "免检制度已取消"
          ],
          [
            "免检产品",
            "block",
            "免检制度已取消"
          ],
          [
            "质量免检",
            "block",
            "免检制度已取消"
          ],
          [
            "国宴专用",
            "block",
            "不得借国家名义宣传"
          ],
          [
            "国礼",
            "block",
            "不得借国家名义宣传"
          ],
          [
            "特供",
            "block",
            "不得宣传特供/专供"
          ],
          [
            "专供",
            "block",
            "不得宣传特供/专供"
          ],
          [
            "内部特供",
            "block",
            "不得宣传特供/专供"
          ],
          [
            "军队特供",
            "block",
            "不得宣传特供/专供"
          ],
          [
            "央视上榜品牌",
            "block",
            "不得虚构权威背书"
          ],
          [
            "CCTV上榜",
            "block",
            "不得虚构权威背书"
          ],
          [
            "315推荐",
            "block",
            "不得虚构权威背书"
          ],
          [
            "3·15推荐",
            "block",
            "不得虚构权威背书"
          ],
          [
            "诺贝尔奖技术",
            "block",
            "不得虚构权威背书"
          ],
          [
            "专家推荐",
            "warn",
            "写清专家姓名与身份"
          ],
          [
            "权威认证",
            "warn",
            "写认证机构与证书编号"
          ],
          [
            "国际认证",
            "warn",
            "写认证机构与证书编号"
          ],
          [
            "万能",
            "block",
            "换成「多种场景可用」"
          ],
          [
            "百分百",
            "warn",
            "换成「大部分」或写实测数据"
          ],
          [
            "100%",
            "warn",
            "换成「大部分」或写实测数据"
          ],
          [
            "永久",
            "warn",
            "写质保年限"
          ],
          [
            "终身",
            "warn",
            "写清「终身」的具体定义与期限"
          ],
          [
            "一次见效",
            "block",
            "写真实使用周期"
          ],
          [
            "立竿见影",
            "block",
            "写真实使用周期"
          ],
          [
            "无任何副作用",
            "block",
            "医疗/保健类禁用，改成「个体差异请遵医嘱」"
          ],
          [
            "纯天然",
            "warn",
            "需有依据，可换成「含天然成分」"
          ],
          [
            "无添加",
            "warn",
            "需有依据，可换成「未额外添加 XX」"
          ],
          [
            "零添加",
            "warn",
            "需有依据，可换成「未额外添加 XX」"
          ],
          [
            "史上最低",
            "block",
            "价格类绝对化，禁用"
          ],
          [
            "全网最低价",
            "block",
            "价格类绝对化，禁用"
          ],
          [
            "全网最低",
            "block",
            "价格类绝对化，禁用"
          ],
          [
            "底价",
            "warn",
            "换成「到手价」并写清条件"
          ],
          [
            "亏本甩卖",
            "warn",
            "换成「活动价」"
          ],
          [
            "血亏",
            "warn",
            "换成「让利」"
          ],
          [
            "清仓甩卖",
            "warn",
            "换成「清仓」"
          ],
          [
            "仅此一次",
            "warn",
            "换成「本次活动」"
          ],
          [
            "最后一天",
            "warn",
            "写具体活动截止时间"
          ],
          [
            "错过再等一年",
            "warn",
            "写具体下期时间"
          ],
          [
            "错过等一年",
            "warn",
            "写具体下期时间"
          ],
          [
            "不容错过",
            "warn",
            "换成「值得看看」"
          ],
          [
            "全网首发",
            "warn",
            "写具体首发平台与时间"
          ],
          [
            "全网独家",
            "warn",
            "确有授权再写"
          ],
          [
            "官方指定",
            "warn",
            "写授权文件"
          ],
          [
            "官方唯一",
            "block",
            "写授权文件"
          ],
          [
            "顶级配置",
            "warn",
            "写具体配置"
          ],
          [
            "顶级品质",
            "warn",
            "写具体工艺/检测"
          ],
          [
            "极致体验",
            "warn",
            "换成「体验不错」"
          ],
          [
            "御用",
            "warn",
            "换成「同款」"
          ],
          [
            "纯手工",
            "warn",
            "需有依据，写工艺细节"
          ],
          [
            "手工打造",
            "info",
            "需能说明工艺，否则容易被打假"
          ],
          [
            "祖传",
            "warn",
            "写清来源，避免虚构历史"
          ],
          [
            "稳赚不赔",
            "block",
            "删掉收益承诺",
            "《广告法》第二十五条：不得对未来效果作保证性承诺"
          ],
          [
            "稳赚不亏",
            "block",
            "删掉收益承诺"
          ],
          [
            "稳赚",
            "block",
            "换成「存在波动」并做风险提示"
          ],
          [
            "躺赚",
            "block",
            "删掉"
          ],
          [
            "保本保收益",
            "block",
            "资管新规后不得承诺保本"
          ],
          [
            "保本保息",
            "block",
            "资管新规后不得承诺保本"
          ],
          [
            "保证收益",
            "block",
            "换成「历史业绩不代表未来」"
          ],
          [
            "零风险",
            "block",
            "换成「风险等级 R2」等客观表述"
          ],
          [
            "无风险",
            "block",
            "换成「风险较低」"
          ],
          [
            "高收益",
            "warn",
            "写清风险等级与历史区间"
          ],
          [
            "高回报",
            "warn",
            "写清风险等级"
          ],
          [
            "收益翻倍",
            "block",
            "删掉收益承诺"
          ],
          [
            "翻十倍",
            "block",
            "删掉收益承诺"
          ],
          [
            "暴利",
            "warn",
            "换成「利润空间」"
          ],
          [
            "暴富",
            "block",
            "换成「增收」"
          ],
          [
            "一夜暴富",
            "block",
            "换成「增收」"
          ],
          [
            "日入过万",
            "block",
            "收入承诺，删掉"
          ],
          [
            "月入十万",
            "block",
            "收入承诺，删掉"
          ],
          [
            "年入百万",
            "block",
            "收入承诺，删掉"
          ],
          [
            "内幕消息",
            "block",
            "涉嫌内幕交易"
          ],
          [
            "荐股",
            "block",
            "需证券投顾资质"
          ],
          [
            "带单",
            "block",
            "需相应资质"
          ],
          [
            "带你炒股",
            "block",
            "需证券投顾资质"
          ],
          [
            "牛股",
            "warn",
            "换成「个股」"
          ],
          [
            "涨停",
            "warn",
            "换成「上涨」，不做预测"
          ],
          [
            "原始股",
            "block",
            "涉嫌非法发行"
          ],
          [
            "资金盘",
            "block",
            "违法内容"
          ],
          [
            "庞氏",
            "block",
            "违法内容"
          ],
          [
            "套现",
            "block",
            "信用卡/花呗套现属违规"
          ],
          [
            "洗钱",
            "block",
            "违法内容"
          ],
          [
            "征信修复",
            "block",
            "不存在合法「修复」业务"
          ],
          [
            "停息挂账",
            "warn",
            "需债务协商资质"
          ],
          [
            "反催收",
            "block",
            "灰产服务"
          ],
          [
            "贷款包过",
            "block",
            "承诺审批结果，违规"
          ],
          [
            "高利贷",
            "block",
            "违法内容"
          ],
          [
            "套路贷",
            "block",
            "违法内容"
          ],
          [
            "外汇跟单",
            "block",
            "需资质，且常为诈骗"
          ],
          [
            "数字货币投资",
            "warn",
            "境内相关业务受限"
          ],
          [
            "秒批",
            "warn",
            "换成「快速审核」"
          ],
          [
            "低息",
            "warn",
            "写清年化利率区间"
          ],
          [
            "免息",
            "warn",
            "写清免息条件与期限"
          ],
          [
            "无门槛",
            "warn",
            "写清准入条件"
          ],
          [
            "内部渠道",
            "warn",
            "换成「合作渠道」"
          ],
          [
            "一级市场额度",
            "block",
            "涉嫌违规募集"
          ],
          [
            "保过",
            "block",
            "换成「未通过可重修」",
            "《广告法》第二十四条：不得对升学、通过考试作保证性承诺"
          ],
          [
            "包过",
            "block",
            "换成「未通过可重修」"
          ],
          [
            "保分",
            "block",
            "换成「阶段性测评提分」"
          ],
          [
            "保就业",
            "block",
            "换成「推荐就业机会」"
          ],
          [
            "包就业",
            "block",
            "换成「推荐就业机会」"
          ],
          [
            "包分配",
            "block",
            "换成「推荐岗位」"
          ],
          [
            "泄题",
            "block",
            "违法内容"
          ],
          [
            "押题",
            "warn",
            "换成「考点梳理」"
          ],
          [
            "真题泄露",
            "block",
            "违法内容"
          ],
          [
            "代考",
            "block",
            "违法内容"
          ],
          [
            "替考",
            "block",
            "违法内容"
          ],
          [
            "论文代写",
            "block",
            "违规服务"
          ],
          [
            "代写",
            "warn",
            "违规服务"
          ],
          [
            "包发表",
            "block",
            "违规承诺"
          ],
          [
            "名校保录",
            "block",
            "违规承诺"
          ],
          [
            "留学保录",
            "block",
            "违规承诺"
          ],
          [
            "免考拿证",
            "block",
            "违规承诺"
          ],
          [
            "快速拿证",
            "warn",
            "写清学制与考试要求"
          ],
          [
            "学历包过",
            "block",
            "违规承诺"
          ],
          [
            "提分",
            "warn",
            "写清测评口径与周期"
          ],
          [
            "名师",
            "warn",
            "写清教师资质与姓名"
          ],
          [
            "一对一辅导",
            "info",
            "正常表述，注意不要承诺效果"
          ],
          [
            "内部资料",
            "warn",
            "换成「自编讲义」"
          ],
          [
            "零基础包会",
            "block",
            "效果承诺"
          ],
          [
            "一周学会",
            "warn",
            "换成「一周入门」"
          ],
          [
            "三天精通",
            "warn",
            "换成「三天了解」"
          ],
          [
            "通过率99%",
            "block",
            "需可核验，否则属虚假宣传"
          ],
          [
            "100%通过",
            "block",
            "绝对化承诺"
          ],
          [
            "推荐就业",
            "info",
            "写清推荐形式，别写成包就业"
          ],
          [
            "不过退费",
            "warn",
            "写清退费条件与比例"
          ]
        ],
        "rules": [
          {
            "id": "ad-zui",
            "label": "疑似绝对化用语「最…」",
            "pattern": "最(划算|靠谱|放心|安心|舒心|省心|贴心|耐用|好吃|好用|好看|超值|劲爆|火爆|热销|抢手|值得|懂你|良心|良心价|给力|牛)",
            "severity": "warn",
            "suggestion": "换成「比较…」或直接写具体数据",
            "note": "《广告法》第九条：不得使用「国家级」「最高级」「最佳」等用语"
          },
          {
            "id": "ad-rank",
            "label": "排名类绝对化表述",
            "pattern": "(?:全国|全球|全网|行业|世界|同类|销量|排名|口碑|人气|国内)(?:第一|最好|最佳|最优|领先|之首|冠军|no\\.?1)",
            "severity": "block",
            "suggestion": "写清榜单名称、统计周期与数据来源",
            "note": "排名必须有可核验出处，否则属于虚假宣传"
          },
          {
            "id": "ad-no1",
            "label": "「No.1」类表述",
            "pattern": "(?i)no\\.?\\s*1(?!\\d)",
            "severity": "warn",
            "suggestion": "换成「之一」或写具体排名出处",
            "note": "同绝对化用语"
          },
          {
            "id": "ad-baifen",
            "label": "「百分之百」类表述",
            "pattern": "百分之(?:百|100)",
            "severity": "warn",
            "suggestion": "换成「绝大多数」或写实测比例",
            "note": "难以举证，易被判定虚假宣传"
          },
          {
            "id": "finance-yield",
            "label": "收益率承诺",
            "pattern": "(?:年化|日化|月化|保底)?\\s*(?:收益|回报|利率|利息)\\s*(?:高达|可达|高达至|超过|不低于)?\\s*\\d+(?:\\.\\d+)?\\s*%",
            "severity": "warn",
            "suggestion": "改成「历史年化 X%（不代表未来收益）」并补风险提示",
            "note": "收益必须可核验，且不得暗示确定性"
          },
          {
            "id": "finance-promise",
            "label": "确定性与稳赚类话术",
            "pattern": "(?:保证|承诺|必定|一定能)(?:赚|盈利|赚钱|收益|回本)",
            "severity": "block",
            "suggestion": "删掉承诺，补「投资有风险」",
            "note": "《广告法》第二十五条"
          },
          {
            "id": "edu-pass-rate",
            "label": "通过率/上岸率宣称",
            "pattern": "(?:通过率|上岸率|录取率|提分率)\\s*(?:高达|超|达)?\\s*\\d+\\s*%",
            "severity": "warn",
            "suggestion": "写清样本量与统计口径，或改成「往期学员反馈」",
            "note": "比率必须可核验"
          }
        ]
      },
      {
        "key": "medical",
        "label": "医疗健康词",
        "short": "医疗",
        "severity": "warn",
        "desc": "疗效承诺、疾病治疗、化妆品越界宣称；非医疗类目出现即高危",
        "words": [
          [
            "治疗",
            "block",
            "非医疗机构禁用，换成「护理」「改善」",
            "《广告法》第十七条：非医疗广告不得涉及疾病治疗功能"
          ],
          [
            "治愈",
            "block",
            "换成「缓解」并注明个体差异"
          ],
          [
            "根治",
            "block",
            "换成「改善」"
          ],
          [
            "痊愈",
            "block",
            "换成「恢复」"
          ],
          [
            "药到病除",
            "block",
            "换成「按说明使用」"
          ],
          [
            "包治百病",
            "block",
            "换成「适用人群有限」"
          ],
          [
            "特效药",
            "block",
            "换成「产品」"
          ],
          [
            "神药",
            "block",
            "换成「产品」"
          ],
          [
            "抗癌",
            "block",
            "非医疗类目禁用"
          ],
          [
            "防癌",
            "block",
            "非医疗类目禁用"
          ],
          [
            "抗肿瘤",
            "block",
            "非医疗类目禁用"
          ],
          [
            "降血压",
            "block",
            "改成「辅助健康管理」并注明不能替代药物"
          ],
          [
            "降血糖",
            "block",
            "改成「辅助健康管理」并注明不能替代药物"
          ],
          [
            "降血脂",
            "block",
            "改成「辅助健康管理」并注明不能替代药物"
          ],
          [
            "降三高",
            "block",
            "改成「健康管理」"
          ],
          [
            "溶栓",
            "block",
            "医疗行为，非医疗内容禁用"
          ],
          [
            "处方药",
            "warn",
            "处方药广告受限，需资质"
          ],
          [
            "祖传秘方",
            "block",
            "换成「配方」"
          ],
          [
            "宫廷秘方",
            "block",
            "换成「配方」"
          ],
          [
            "偏方",
            "warn",
            "换成「做法」"
          ],
          [
            "壮阳",
            "block",
            "违规宣称"
          ],
          [
            "丰胸",
            "block",
            "违规宣称"
          ],
          [
            "缩阴",
            "block",
            "违规宣称"
          ],
          [
            "增高",
            "warn",
            "换成「显高」"
          ],
          [
            "疗效",
            "warn",
            "换成「使用感受」"
          ],
          [
            "速效",
            "block",
            "换成「按周期使用」"
          ],
          [
            "见效",
            "warn",
            "换成「有变化」并写清周期"
          ],
          [
            "疗程",
            "warn",
            "换成「使用周期」"
          ],
          [
            "药用",
            "warn",
            "换成「添加 XX 成分」"
          ],
          [
            "医用级",
            "warn",
            "需有械字号/资质依据"
          ],
          [
            "医用面膜",
            "warn",
            "需有械字号依据"
          ],
          [
            "械字号",
            "info",
            "写清注册证编号即可，别当卖点夸大"
          ],
          [
            "修复",
            "warn",
            "化妆品可写「修护」，避免暗示治疗"
          ],
          [
            "再生",
            "warn",
            "换成「修护」"
          ],
          [
            "激活细胞",
            "block",
            "伪科学宣称"
          ],
          [
            "干细胞",
            "block",
            "非医疗机构禁用"
          ],
          [
            "排毒",
            "warn",
            "换成「清洁」"
          ],
          [
            "消炎",
            "block",
            "医疗用语，化妆品禁用"
          ],
          [
            "杀菌",
            "warn",
            "需检测报告，普通化妆品慎用"
          ],
          [
            "抑菌",
            "warn",
            "需检测报告"
          ],
          [
            "增强免疫力",
            "warn",
            "保健食品功能声称，普通食品禁用"
          ],
          [
            "提高免疫力",
            "warn",
            "保健食品功能声称，普通食品禁用"
          ],
          [
            "调节内分泌",
            "block",
            "医疗宣称"
          ],
          [
            "无副作用",
            "block",
            "绝对化 + 医疗承诺"
          ],
          [
            "无激素",
            "warn",
            "需检测报告"
          ],
          [
            "纯中药",
            "block",
            "需药品资质"
          ],
          [
            "药食同源",
            "info",
            "写清具体食材即可"
          ],
          [
            "医美",
            "warn",
            "医疗美容需资质，普通账号慎提"
          ],
          [
            "美白针",
            "block",
            "未获批项目，禁用"
          ],
          [
            "瘦脸针",
            "warn",
            "医疗美容项目，需资质"
          ],
          [
            "水光针",
            "warn",
            "医疗美容项目，需资质"
          ],
          [
            "溶脂",
            "warn",
            "医疗美容项目，需资质"
          ],
          [
            "抽脂",
            "warn",
            "医疗美容项目，需资质"
          ],
          [
            "植发",
            "warn",
            "医疗项目，需资质"
          ],
          [
            "生发",
            "warn",
            "换成「养发」并写清非医疗"
          ],
          [
            "防脱",
            "warn",
            "特殊化妆品需备案，写清证书"
          ],
          [
            "祛斑",
            "warn",
            "美白祛斑属特殊化妆品，需特证"
          ],
          [
            "美白",
            "warn",
            "特殊化妆品需特证，普通产品写「提亮」"
          ],
          [
            "祛痘",
            "warn",
            "换成「控油」「舒缓」"
          ],
          [
            "除皱",
            "warn",
            "换成「淡纹」"
          ],
          [
            "抗皱",
            "warn",
            "换成「淡纹」"
          ],
          [
            "抗衰",
            "warn",
            "换成「抗初老」并写清依据"
          ],
          [
            "淡斑",
            "warn",
            "换成「提亮肤色」"
          ],
          [
            "减肥",
            "warn",
            "换成「体重管理」，不得承诺效果"
          ],
          [
            "瘦身",
            "warn",
            "换成「体态管理」"
          ],
          [
            "燃脂",
            "warn",
            "换成「运动消耗」"
          ],
          [
            "暴瘦",
            "block",
            "效果承诺，禁用"
          ],
          [
            "三天瘦",
            "block",
            "时间 + 效果承诺，禁用"
          ],
          [
            "月瘦",
            "block",
            "时间 + 效果承诺，禁用"
          ],
          [
            "包瘦",
            "block",
            "效果承诺，禁用"
          ],
          [
            "不反弹",
            "block",
            "效果承诺，禁用"
          ],
          [
            "永久脱毛",
            "warn",
            "换成「长效」"
          ],
          [
            "无痛",
            "warn",
            "医疗场景属效果承诺，慎用"
          ]
        ],
        "rules": [
          {
            "id": "medical-days",
            "label": "时间 + 效果承诺",
            "pattern": "(?:[一二三四五六七八九十\\d]+\\s*(?:天|日|周|月|个疗程)\\s*(?:就|即可|马上|便能|就能)?\\s*(?:见效|瘦|白|好|去除|消除|改善|逆转))",
            "severity": "block",
            "suggestion": "删掉时间承诺，改成「坚持使用有变化」",
            "note": "时间 + 效果是最典型的虚假宣传组合"
          },
          {
            "id": "medical-cure-rate",
            "label": "有效率/治愈率宣称",
            "pattern": "(?:治愈率|有效率|好转率)\\s*(?:高达)?\\s*\\d+\\s*%",
            "severity": "block",
            "suggestion": "删掉比率，改成「部分使用者反馈」",
            "note": "医疗广告需审批，比率数据需可核验"
          }
        ]
      },
      {
        "key": "bili",
        "label": "B站词",
        "short": "B站",
        "severity": "warn",
        "desc": "B站社区规则：未授权搬运、网盘资源、恰饭不标注、拉踩引战",
        "words": [
          [
            "一键三连",
            "warn",
            "诱导互动，别当硬性要求"
          ],
          [
            "三连",
            "warn",
            "诱导互动话术"
          ],
          [
            "投币",
            "warn",
            "诱导互动话术"
          ],
          [
            "充电",
            "info",
            "正常功能，别诱导充电换资源"
          ],
          [
            "恰饭",
            "info",
            "恰饭可以，商单必须标注"
          ],
          [
            "商单",
            "warn",
            "商单需走官方报备并标注"
          ],
          [
            "商务合作",
            "info",
            "写清合作方式即可"
          ],
          [
            "广告合作",
            "warn",
            "需标注广告"
          ],
          [
            "代投",
            "warn",
            "代投广告属违规"
          ],
          [
            "搬运",
            "warn",
            "未授权搬运会被下架"
          ],
          [
            "转载未授权",
            "block",
            "必须取得授权并注明出处"
          ],
          [
            "无授权",
            "warn",
            "写清授权来源"
          ],
          [
            "二创",
            "info",
            "二创需注意原作授权范围"
          ],
          [
            "破解",
            "block",
            "破解内容违规"
          ],
          [
            "破解版",
            "block",
            "换成「正版」相关表述"
          ],
          [
            "绿色版",
            "warn",
            "软件破解的委婉说法，慎用"
          ],
          [
            "硬盘版",
            "warn",
            "同「绿色版」，谨防版权问题"
          ],
          [
            "网盘链接",
            "warn",
            "资源分享类内容审核更严"
          ],
          [
            "资源链接",
            "warn",
            "写清版权来源"
          ],
          [
            "磁力",
            "block",
            "涉盗版资源"
          ],
          [
            "种子",
            "warn",
            "涉盗版资源，谨慎提及"
          ],
          [
            "外链",
            "warn",
            "站外链接会被限流"
          ],
          [
            "站外",
            "warn",
            "别写进正文"
          ],
          [
            "加群",
            "warn",
            "站外导流"
          ],
          [
            "拉踩",
            "warn",
            "拉踩引战会被限流"
          ],
          [
            "引战",
            "warn",
            "引战内容会被限流"
          ],
          [
            "开团",
            "warn",
            "引战话术，慎用"
          ],
          [
            "挂人",
            "block",
            "人身攻击，违规"
          ],
          [
            "网暴",
            "warn",
            "相关内容审核严格"
          ],
          [
            "擦边",
            "warn",
            "低俗边缘内容会被限流"
          ],
          [
            "福利",
            "info",
            "正常用词，注意别配低俗内容"
          ],
          [
            "充电专属",
            "info",
            "付费内容需说明"
          ],
          [
            "抽奖",
            "warn",
            "抽奖活动需平台报备"
          ],
          [
            "免费抽",
            "warn",
            "抽奖需报备，写清规则"
          ]
        ],
        "rules": [
          {
            "id": "bili-resource",
            "label": "资源分享话术",
            "pattern": "(?:资源|链接|文件)[^。！？\\n]{0,6}(?:在|见|放)(?:评论区|简介|置顶|网盘)",
            "severity": "warn",
            "suggestion": "版权内容别引导下载，改成「正版渠道观看」",
            "note": "B站对未授权资源分享判罚很重"
          },
          {
            "id": "bili-like4like",
            "label": "互赞互关",
            "pattern": "(?:互赞|互关|互粉|回关|点赞过\\d+|投币过\\d+)",
            "severity": "warn",
            "suggestion": "删掉互换条件",
            "note": "诱导互动，B站明确禁止"
          }
        ]
      }
    ]

    /* ================= 界面 ================= */

    const PANEL_ID = 'check'
    const API_BASE = `${typeof location === 'undefined' ? '' : location.origin}/check/`
    const DRAFT_KEY = 'dsh-check:draft'
    const CUSTOM_KEY = 'dsh-check:custom'
    const PREVIEW_LIMIT = 6000

    const SEVERITY = {
      block: { label: '高危', cls: 'bad' },
      warn: { label: '建议', cls: 'warn' },
      info: { label: '提示', cls: 'info' },
    }

    /** 结果筛选页签顺序 */
    const FILTERS = [['all', '全部'], ['block', '高危'], ['warn', '建议'], ['info', '提示']]

    const SAMPLE = [
      '这款面霜是全网最好用的，用了一周就见效，敏感肌也能放心用。',
      '今天下单立减 100，仅此一天，错过再等一年！',
      '想了解更多的姐妹加微信 beauty_2026，我拉你进群。',
      '我自己是干皮，冬天用下来确实不刺激，比之前那瓶好用。',
      '',
      '#护肤 #面霜推荐 #冬日好物',
    ].join('\n')

    /* ================= 工具 ================= */

    /**
     * 调 Host 接口
     * @param {string} path 相对路径
     * @param {RequestInit=} init fetch 参数
     * @returns {Promise<any>} 响应体
     */
    async function api(path, init) {
      const response = await fetch(`${API_BASE}${path}`, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        ...init,
      })

      let body = null

      try {
        body = await response.json()
      } catch {
        body = null
      }

      if (!response.ok) throw new Error(body?.error ?? `请求失败（${response.status}）`)

      return body
    }

    /**
     * 写剪贴板：优先 Clipboard API，失败退回隐藏 textarea
     * @param {string} text 文本
     * @returns {Promise<boolean>} 是否成功
     */
    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text)

        return true
      } catch {
        try {
          const area = document.createElement('textarea')

          area.value = text
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          const ok = document.execCommand('copy')

          document.body.removeChild(area)

          return ok
        } catch {
          return false
        }
      }
    }

    /**
     * 触发浏览器下载
     * @param {string|Uint8Array} content 内容
     * @param {string} filename 文件名
     * @param {string} type MIME
     */
    function saveBlob(content, filename, type) {
      const blob = content instanceof Uint8Array
        ? new Blob([content], { type })
        : new Blob([content], { type })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')

      anchor.href = url
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    }

    /**
     * 报告抬头（标题/检测对象/检测方/主题）存本地，导出时套用
     * @returns {object} 抬头
     */
    function readReportMeta() {
      try {
        const raw = JSON.parse(localStorage.getItem('dsh-check:report-meta') ?? '{}')

        return raw && typeof raw === 'object' ? raw : {}
      } catch {
        return {}
      }
    }

    /**
     * 存报告抬头
     * @param {object} meta 抬头
     */
    function writeReportMeta(meta) {
      try {
        localStorage.setItem('dsh-check:report-meta', JSON.stringify(meta ?? {}))
      } catch {
        // 隐私模式写不了，忽略
      }
    }

    /** 读草稿 */
    function readDraft() {
      try {
        return localStorage.getItem(DRAFT_KEY) ?? ''
      } catch {
        return ''
      }
    }

    /**
     * 存草稿
     * @param {string} text 正文
     */
    function writeDraft(text) {
      try {
        localStorage.setItem(DRAFT_KEY, text)
      } catch {
        // 隐私模式下写不了，忽略
      }
    }

    /** 读本机自定义词库（接口不通时的唯一来源） */
    function readCustomLocal() {
      try {
        const raw = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? '[]')

        return Array.isArray(raw) ? raw.filter((item) => item && typeof item.word === 'string' && item.word) : []
      } catch {
        return []
      }
    }

    /**
     * 存本机自定义词库
     * @param {Array<object>} words 词条
     */
    function writeCustomLocal(words) {
      try {
        localStorage.setItem(CUSTOM_KEY, JSON.stringify(words ?? []))
      } catch {
        // 隐私模式下写不了，忽略
      }
    }

    /**
     * 数字数（不含空白），接口没回来的兜底
     * @param {string} text 正文
     * @returns {number} 字数
     */
    function countChars(text) {
      return Array.from(text ?? '').filter((char) => !/\s/.test(char)).length
    }

    /**
     * 建议里是否就是一个可直接替换的词
     * @param {string} suggestion 建议
     * @returns {boolean} 能直接替换
     */
    function isLiteral(suggestion) {
      return /^[\u4e00-\u9fa5a-zA-Z0-9]{1,8}$/.test(String(suggestion ?? '').trim())
    }

    /**
     * 把命中按「词」聚成组，同词多出处只占一行
     * @param {Array<object>} hits 命中
     * @returns {Array<object>} 分组
     */
    function groupHits(hits) {
      const map = new Map()

      for (const hit of hits) {
        // 规则命中按规则聚（11 个占位符只占一行），词表命中按词聚
        const key = `${hit.category}:${hit.label || hit.word}`
        const exists = map.get(key)

        if (exists) {
          exists.hits.push(hit)
          continue
        }

        map.set(key, {
          key,
          title: hit.label || hit.word,
          word: hit.word,
          category: hit.category,
          severity: hit.severity,
          suggestion: hit.suggestion,
          note: hit.note,
          label: hit.label,
          hits: [hit],
        })
      }

      return [...map.values()].sort((left, right) => {
        const rank = { block: 0, warn: 1, info: 2 }

        return (rank[left.severity] ?? 3) - (rank[right.severity] ?? 3) || left.hits[0].start - right.hits[0].start
      })
    }

    /**
     * 把正文切成「普通文本 / 命中」的片段，供高亮渲染
     * @param {string} text 正文
     * @param {Array<object>} hits 命中
     * @returns {Array<{text: string, hit?: object}>} 片段
     */
    function segments(text, hits) {
      const parts = []
      let cursor = 0

      for (const hit of hits) {
        if (hit.start < cursor) continue
        if (hit.start > text.length) break
        if (hit.start > cursor) parts.push({ text: text.slice(cursor, hit.start) })
        parts.push({ text: text.slice(hit.start, hit.end), hit })
        cursor = hit.end
      }

      if (cursor < text.length) parts.push({ text: text.slice(cursor) })

      return parts
    }

    /* ================= 图标 ================= */

    /**
     * 图标：全部画在同一张 24×24 栅格上（边长 24、主轮廓落在 4~20 之间、
     * 圆角端点），缩到 13~20 px 也不会糊、不会被拉扁。
     * 一个图标 = 若干条 path，按顺序叠画。
     */
    const ICON_PATHS = {
      shield: [
        'M20 13c0 5-3.5 7.4-7.6 8.9a1 1 0 0 1-.8 0C7.5 20.4 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z',
        'M9 11.8l2.1 2.1 4-4.1',
      ],
      close: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
      copy: [
        'M9.5 9.5h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 8 19v-8a1.5 1.5 0 0 1 1.5-1.5z',
        'M15.5 7.5V5A1.5 1.5 0 0 0 14 3.5H6A1.5 1.5 0 0 0 4.5 5v8A1.5 1.5 0 0 0 6 14.5h2.5',
      ],
      books: [
        'M12 7.2v13',
        'M3.2 18.6a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1h4.6a3.8 3.8 0 0 1 3.8 3.8 3.8 3.8 0 0 1 3.8-3.8h4.6a1 1 0 0 1 1 1v13.2a1 1 0 0 1-1 1h-5.4a3 3 0 1 0-6 0z',
      ],
      file: [
        'M14.6 3.2H6.8A1.8 1.8 0 0 0 5 5v14a1.8 1.8 0 0 0 1.8 1.8h10.4A1.8 1.8 0 0 0 19 19V7.6z',
        'M14.4 3.4v3.4a1.8 1.8 0 0 0 1.8 1.8h3.4',
        'M8.6 13h6.8',
        'M8.6 16.6h4.2',
      ],
      trash: [
        'M4 6.4h16',
        'M18.6 6.4V19a1.6 1.6 0 0 1-1.6 1.6H7A1.6 1.6 0 0 1 5.4 19V6.4',
        'M9.2 6.4V4.6A1.4 1.4 0 0 1 10.6 3.2h2.8a1.4 1.4 0 0 1 1.4 1.4v1.8',
        'M10.4 11v5.4',
        'M13.6 11v5.4',
      ],
      paste: [
        'M14.4 3.2H9.6a1 1 0 0 0-1 1v1.6a1 1 0 0 0 1 1h4.8a1 1 0 0 0 1-1V4.2a1 1 0 0 0-1-1z',
        'M8.6 4.6H7A1.8 1.8 0 0 0 5.2 6.4V19A1.8 1.8 0 0 0 7 20.8h10a1.8 1.8 0 0 0 1.8-1.8V6.4A1.8 1.8 0 0 0 17 4.6h-1.6',
        'M9.4 13.4h5.2',
        'M9.4 17h3.4',
      ],
      upload: [
        'M20.4 15.4V19a1.8 1.8 0 0 1-1.8 1.8H5.4A1.8 1.8 0 0 1 3.6 19v-3.6',
        'M16.2 7.8 12 3.6 7.8 7.8',
        'M12 3.8v10.8',
      ],
      check: ['M19.4 6.4 9.6 16.2 4.6 11.2'],
      plus: ['M12 5.2v13.6', 'M5.2 12h13.6'],
      undo: [
        'M3.4 12a8.6 8.6 0 1 0 8.6-8.6 9.3 9.3 0 0 0-6.4 2.6L3.4 8.2',
        'M3.4 3.4v4.8h4.8',
      ],
      search: [
        'M11 4.4a6.6 6.6 0 1 0 0 13.2 6.6 6.6 0 0 0 0-13.2z',
        'M15.9 15.9 20.4 20.4',
      ],
      sliders: [
        'M4 8h9',
        'M17.4 8h2.6',
        'M17.4 8a2.4 2.4 0 1 0-4.8 0 2.4 2.4 0 0 0 4.8 0z',
        'M20 16h-9',
        'M6.6 16H4',
        'M6.6 16a2.4 2.4 0 1 0 4.8 0 2.4 2.4 0 0 0-4.8 0z',
      ],
      sparkle: [
        'M12 3.6l1.8 4.6 4.6 1.8-4.6 1.8L12 16.4l-1.8-4.6L5.6 10l4.6-1.8z',
        'M18.4 15.6l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
      ],
      download: [
        'M12 3.8v10.8',
        'M7.8 10.4 12 14.6l4.2-4.2',
        'M4.4 16.4v2a1.8 1.8 0 0 0 1.8 1.8h11.6a1.8 1.8 0 0 0 1.8-1.8v-2',
      ],
      eye: [
        'M2.6 12S6 5.8 12 5.8 21.4 12 21.4 12 18 18.2 12 18.2 2.6 12 2.6 12z',
        'M12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z',
      ],
      x: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
    }

    /**
     * 线性图标
     * @param {{name: string, size?: number, strokeWidth?: number}} props 属性
     */
    function Icon({ name, size = 15, strokeWidth = 1.6 }) {
      const paths = ICON_PATHS[name] ?? ICON_PATHS.check

      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          focusable: 'false',
          'aria-hidden': 'true',
          style: { display: 'block', flex: 'none' },
        },
        paths.map((d, index) => h('path', { key: index, d })),
      )
    }

    /**
     * 品牌标：盾牌 + 勾，和侧边栏、空状态共用
     * @param {{size?: number}} props 属性
     */
    function BrandIcon({ size = 19 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          focusable: 'false',
          'aria-hidden': 'true',
          style: { display: 'block' },
        },
        ICON_PATHS.shield.map((d, index) => h('path', { key: index, d })),
      )
    }

    /** 侧边栏入口 */
    function SidebarIcon({ size = 20, active }) {
      return h(
        'span',
        {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: active ? 'var(--dsw-alias-brand-primary)' : 'currentColor',
          },
        },
        h(BrandIcon, { size }),
      )
    }

    /* ================= 小组件 ================= */

    /**
     * 按钮
     * @param {object} props 属性（icon / kbd 都是可选的）
     */
    function Btn({ variant = 'default', icon, children, onClick, disabled, title, className = '', kbd }) {
      return h(
        'button',
        {
          type: 'button',
          className: `ck-btn ${variant}${className ? ` ${className}` : ''}`,
          onClick,
          disabled,
          title,
        },
        icon ? h(Icon, { name: icon, size: 15 }) : null,
        children ? h('span', { className: 'ck-btn-text' }, children) : null,
        kbd ? h('kbd', { className: 'ck-kbd' }, kbd) : null,
      )
    }

    /**
     * 严重度小圆点
     * @param {{severity: string}} props 严重度
     */
    function Dot({ severity }) {
      return h('span', { className: `ck-dot ${SEVERITY[severity]?.cls ?? 'info'}`, 'aria-hidden': 'true' })
    }

    /**
     * 空状态
     * @param {{title: string, hint: string, action?: object, icon?: string}} props 属性
     */
    function Empty({ title, hint, action, icon }) {
      return h(
        'div',
        { className: 'ck-empty' },
        h('span', { className: 'ck-empty-icon' }, icon ? h(Icon, { name: icon, size: 22 }) : h(BrandIcon, { size: 22 })),
        h('strong', null, title),
        h('p', null, hint),
        action ? h(Btn, action) : null,
      )
    }

    /* ================= 主面板 ================= */

    /**
     * HTML 报告预览弹层：面板内 iframe 打开，避免被宿主拦截 window.open
     * @param {{html: string, title: string, onDownload: Function, onClose: Function}} props 属性
     */
    function ReportDialog({ html, title, onDownload, onClose }) {
      const [downloaded, setDownloaded] = useState(false)

      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') onClose()
        }

        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])

      return h(
        'div',
        { className: 'ck-overlay', onClick: onClose },
        h(
          'div',
          { className: 'ck-dialog ck-dialog-report', onClick: (event) => event.stopPropagation() },
          h(
            'header',
            { className: 'ck-dialog-head' },
            h('strong', null, '报告预览'),
            h('span', { className: 'ck-dialog-sub' }, title),
            h(
              'span',
              { className: 'ck-dialog-actions' },
              h(Btn, {
                variant: 'ghost',
                icon: downloaded ? 'check' : 'download',
                onClick: () => { onDownload(); setDownloaded(true) },
                title: '下载 HTML 报告',
              }, downloaded ? '已下载' : '下载 HTML'),
              h('button', { type: 'button', className: 'ck-icon-btn', onClick: onClose, title: '关闭' }, h(Icon, { name: 'x', size: 16 })),
            ),
          ),
          h('iframe', {
            className: 'ck-report-frame',
            title: '报告预览',
            sandbox: '',
            srcDoc: html,
          }),
        ),
      )
    }

    /* ================= 主面板 ================= */

    function Panel() {
      const [text, setText] = useState(readDraft)
      const [customWords, setCustomWords] = useState(readCustomLocal)
      const [enabled, setEnabled] = useState(() => new Set([...CATEGORY_KEYS, 'custom']))
      const [strict, setStrict] = useState('info')
      const [tab, setTab] = useState('issues')
      const [filter, setFilter] = useState('all')
      const [activeKey, setActiveKey] = useState('')
      const [dialog, setDialog] = useState('')
      const [undoText, setUndoText] = useState('')
      const [toast, setToast] = useState('')
      const [nonce, setNonce] = useState(0)
      const [reportMeta, setReportMeta] = useState(readReportMeta)
      const editorRef = useRef(null)
      const fileRef = useRef(null)
      const toastTimer = useRef(null)

      /**
       * 顶部小提示
       * @param {string} message 文案
       */
      const notify = useCallback((message) => {
        setToast(message)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 2400)
      }, [])

      // 正文存本地草稿
      useEffect(() => {
        writeDraft(text)
      }, [text])

      // 自定义词存本地；接口通了再跟 Host 对一次（工具那边要用同一份）
      useEffect(() => {
        writeCustomLocal(customWords)
      }, [customWords])

      useEffect(() => {
        let alive = true

        api('api/custom')
          .then((data) => {
            if (!alive || !Array.isArray(data?.words) || !data.words.length) return
            // 本地已经加过词就不覆盖，避免把离线改的内容冲掉
            setCustomWords((current) => (current.length ? current : data.words))
          })
          .catch(() => {})

        return () => {
          alive = false
        }
      }, [])

      // 词库 = 内置 + 自定义，纯本地装配，不依赖接口
      const lexicon = useMemo(() => assembleLexicon(BUILTIN_DICTS, customWords), [customWords])
      const totalWords = useMemo(
        () => lexicon.categories.reduce((sum, item) => sum + item.words, 0),
        [lexicon],
      )

      // 检测：纯函数，输入一变结果立刻变，没有网络、没有静默失败
      const result = useMemo(() => {
        if (!text.trim()) return null

        return scan(text, lexicon, { categories: [...enabled], minSeverity: strict })
      }, [text, lexicon, enabled, strict, nonce])

      const meta = useMemo(() => ({
        theme: reportMeta.theme || 'business',
        template: reportMeta.template || 'standard',
        title: reportMeta.title || '',
        subject: reportMeta.subject || '',
        author: reportMeta.author || '',
      }), [reportMeta])
      const reportHtmlText = useMemo(() => (result ? reportHtml(result, meta) : ''), [result, meta])
      const reportMdText = useMemo(() => (result ? reportMarkdown(result, meta) : ''), [result, meta])
      const report = reportMdText
      const groups = useMemo(() => groupHits(result?.hits ?? []), [result])
      const shownGroups = useMemo(
        () => (filter === 'all' ? groups : groups.filter((group) => group.severity === filter)),
        [groups, filter],
      )
      const labelOf = useCallback(
        (key) => lexicon.categories.find((item) => item.key === key)?.label ?? key,
        [lexicon],
      )

      /**
       * 跳到某个命中的原文位置
       * @param {object} hit 命中
       */
      const focusHit = useCallback((hit) => {
        const editor = editorRef.current

        setActiveKey(`${hit.category}:${hit.word}`)

        if (!editor) return

        editor.focus()
        editor.setSelectionRange(hit.start, hit.end)
        editor.scrollTop = Math.max(0, (hit.start / Math.max(1, text.length)) * editor.scrollHeight - editor.clientHeight / 3)
      }, [text])

      /**
       * 用建议替换某个词的全部出现位置
       * @param {object} group 命中分组
       */
      const replaceGroup = useCallback((group) => {
        const replacement = String(group.suggestion ?? '').trim()

        if (!isLiteral(replacement) || !group.hits.length) return

        let next = text

        for (const hit of [...group.hits].sort((left, right) => right.start - left.start)) {
          next = `${next.slice(0, hit.start)}${replacement}${next.slice(hit.end)}`
        }

        setUndoText(text)
        setText(next)
        notify(`已替换 ${group.hits.length} 处「${group.word}」→「${replacement}」`)
      }, [text, notify])

      /** 一旦能直接替换，就一次改完（从后往前，偏移不互相影响） */
      const replaceAll = useCallback(() => {
        const targets = groups
          .filter((group) => isLiteral(group.suggestion) && (group.category === 'common' || group.category === 'custom'))
          .flatMap((group) => group.hits.map((hit) => ({ hit, to: group.suggestion.trim() })))
          .sort((left, right) => right.hit.start - left.hit.start)

        if (!targets.length) {
          notify('没有能一键替换的词，逐条按建议改更稳')
          return
        }

        let next = text

        for (const target of targets) {
          next = `${next.slice(0, target.hit.start)}${target.to}${next.slice(target.hit.end)}`
        }

        setUndoText(text)
        setText(next)
        notify(`已替换 ${targets.length} 处`)
      }, [groups, text, notify])

      /** 撤销上一步替换 */
      const undo = useCallback(() => {
        if (!undoText) return
        setText(undoText)
        setUndoText('')
        notify('已撤销')
      }, [undoText, notify])

      /** 立即检测：给个明确反馈，不再「点了没反应」 */
      const runNow = useCallback(() => {
        if (!text.trim()) {
          notify('先把文案贴进来')
          return
        }

        const fresh = scan(text, lexicon, { categories: [...enabled], minSeverity: strict })

        setNonce((value) => value + 1)
        notify(fresh.stats.hits ? `扫完：命中 ${fresh.stats.hits} 处` : `扫完：${fresh.stats.chars} 字，没命中词条`)
      }, [text, lexicon, enabled, strict, notify])

      /**
       * 从剪贴板读正文
       */
      const pasteFromClipboard = useCallback(async () => {
        try {
          const clip = await navigator.clipboard.readText()

          if (!clip.trim()) {
            notify('剪贴板里没有文字')
            return
          }

          setText(clip)
          notify('已从剪贴板粘贴')
        } catch {
          notify('浏览器不让读剪贴板，请直接 Ctrl+V')
        }
      }, [notify])

      /**
       * 导入 .txt/.md 文件
       * @param {Event} event 文件选择事件
       */
      const importFile = useCallback(async (event) => {
        const file = event.target.files?.[0]

        event.target.value = ''

        if (!file) return

        if (file.size > 2 * 1024 * 1024) {
          notify('文件太大了，先去掉配图说明再检测')
          return
        }

        setText(await file.text())
        notify(`已导入 ${file.name}`)
      }, [notify])

      /** 复制报告 */
      const copyReport = useCallback(async () => {
        if (!report) {
          notify('还没有检测结果')
          return
        }

        notify((await copyText(report)) ? '报告已复制' : '复制失败，请手动选择')
      }, [report, notify])

      /** 更新报告抬头并落本地 */
      const updateMeta = useCallback((patch) => {
        setReportMeta((current) => {
          const next = { ...current, ...patch }

          writeReportMeta(next)
          return next
        })
      }, [])

      /** 报告文件名：合规检测报告-YYYY-MM-DD */
      const reportFileName = useCallback((ext) => {
        const stamp = new Date().toISOString().slice(0, 10)

        return `合规检测报告-${stamp}.${ext}`
      }, [])

      /** 导出 HTML 报告 */
      const exportHtml = useCallback(() => {
        if (!result) return notify('还没有检测结果')
        saveBlob(reportHtmlText, reportFileName('html'), 'text/html;charset=utf-8')
        notify('HTML 报告已下载，浏览器打开即可打印成 PDF')
      }, [result, reportHtmlText, reportFileName, notify])

      /** 导出 Word 报告 */
      const exportDocx = useCallback(() => {
        if (!result) return notify('还没有检测结果')
        const bytes = renderReport(result, 'docx', meta)

        saveBlob(bytes, reportFileName('docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        notify('Word 报告已下载')
      }, [result, meta, reportFileName, notify])

      /** 导出 Markdown 报告 */
      const exportMd = useCallback(() => {
        if (!result) return notify('还没有检测结果')
        saveBlob(reportMdText, reportFileName('md'), 'text/markdown;charset=utf-8')
        notify('Markdown 报告已下载')
      }, [result, reportMdText, reportFileName, notify])

      /** 复制正文 */
      const copyBody = useCallback(async () => {
        notify((await copyText(text)) ? '正文已复制' : '复制失败')
      }, [text, notify])

      /**
       * 保存自定义词库：本地先落，接口能通就同步一份给 agent 工具
       * @param {Array<object>} next 新词库
       */
      const commitCustom = useCallback(async (next) => {
        setCustomWords(next)
        writeCustomLocal(next)

        try {
          await api('api/custom', { method: 'POST', body: JSON.stringify({ words: next }) })
        } catch {
          notify('已存本机；接口不可用时不会同步给 agent 工具')
        }
      }, [notify])

      const stats = result?.stats
      const levelCls = stats ? (stats.level === '高' ? 'bad' : stats.level === '中' ? 'warn' : 'ok') : 'idle'
      const levelText = stats ? (stats.level === '无' ? '未见风险' : `${stats.level}风险`) : '待检测'
      const dirty = Boolean(undoText)
      const canReplaceAll = groups.some(
        (group) => isLiteral(group.suggestion) && (group.category === 'common' || group.category === 'custom'),
      )
      const chars = stats?.chars ?? countChars(text)

      return h(
        'div',
        { className: 'ck-root' },
        h('style', null, CSS),

        h(
          'header',
          { className: 'ck-head' },
          h('span', { className: 'ck-brand-mark' }, h(BrandIcon, { size: 18 })),
          h(
            'span',
            { className: 'ck-title' },
            h('strong', null, '内容合规检测'),
            h(
              'span',
              { className: 'ck-sub' },
              h('span', null, `${totalWords} 词`),
              h('i', null, '·'),
              h('span', null, `${lexicon.rules.length} 条规则`),
              h('i', null, '·'),
              h('span', null, '正文不出本机'),
            ),
          ),
          h(
            'span',
            { className: 'ck-head-actions' },
            stats ? h('span', { className: 'ck-scan' }, `扫完 ${stats.elapsed} ms`) : null,
            dirty ? h(Btn, { variant: 'ghost', icon: 'undo', onClick: undo, title: '撤销上一步替换' }, '撤销') : null,
            h('span', { className: 'ck-head-sep' }),
            h(Btn, { variant: 'ghost', icon: 'books', onClick: () => setDialog('dict'), title: '查看内置词库、维护自定义词' }, '词库'),
            h(Btn, {
              variant: 'ghost',
              icon: 'file',
              onClick: () => {
                if (!result) {
                  notify('还没有检测结果，先在左边贴文案')
                  return
                }
                setTab('report')
              },
              title: '切到报告页签，可整段复制',
            }, '报告'),
          ),
        ),

        h(
          'div',
          { className: 'ck-scope' },
          h('span', { className: 'ck-scope-label' }, h(Icon, { name: 'search', size: 13 }), '范围'),
          lexicon.categories.map((category) => {
            const on = enabled.has(category.key)
            const hitCount = result?.categories.find((item) => item.key === category.key)?.hits ?? 0

            return h(
              'button',
              {
                key: category.key,
                type: 'button',
                className: 'ck-chip',
                'data-on': String(on),
                'aria-pressed': String(on),
                title: `${category.desc}｜${category.words} 词${hitCount ? `，本次命中 ${hitCount} 处` : ''}`,
                onClick: () => {
                  const next = new Set(enabled)

                  if (next.has(category.key)) next.delete(category.key)
                  else next.add(category.key)

                  setEnabled(next)
                },
              },
              on ? h('span', { className: 'ck-chip-tick' }, h(Icon, { name: 'check', size: 11, strokeWidth: 2.2 })) : null,
              h('span', null, category.short),
              h('i', null, category.words),
              hitCount ? h('span', { className: 'ck-chip-dot', title: `本次命中 ${hitCount} 处` }) : null,
            )
          }),
          h('span', { className: 'ck-scope-gap' }),
          h(
            'span',
            { className: 'ck-field', title: '严格度：只看高危就只显示必改的' },
            h(Icon, { name: 'sliders', size: 13 }),
            h(
              'select',
              {
                className: 'ck-select',
                value: strict,
                'aria-label': '严格度',
                onChange: (event) => setStrict(event.target.value),
              },
              h('option', { value: 'info' }, '全部问题'),
              h('option', { value: 'warn' }, '高危 + 建议'),
              h('option', { value: 'block' }, '只看高危'),
            ),
          ),
        ),

        h(
          'div',
          { className: 'ck-split' },

          // 左：输入
          h(
            'section',
            { className: 'ck-pane' },
            h('textarea', {
              ref: editorRef,
              className: 'ck-editor',
              value: text,
              spellCheck: false,
              placeholder: '把要发的文案粘进来：标题、正文、话题标签一起检测更准。\n\n也可以导入 .txt / .md 文件，或点下面的「示例」看效果。',
              onChange: (event) => setText(event.target.value),
              onKeyDown: (event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault()
                  runNow()
                }
              },
            }),
            h(
              'footer',
              { className: 'ck-foot' },
              h(
                'span',
                { className: 'ck-foot-meta' },
                h('span', { className: 'ck-num' }, h('b', null, String(chars)), ' 字'),
              ),
              h('span', { className: 'ck-divider' }),
              h(
                'span',
                { className: 'ck-foot-tools' },
                h(Btn, { variant: 'ghost', icon: 'paste', onClick: pasteFromClipboard, title: '从剪贴板粘贴' }, '粘贴'),
                h(Btn, { variant: 'ghost', icon: 'upload', onClick: () => fileRef.current?.click(), title: '导入 txt / md' }, '导入'),
                h(Btn, {
                  variant: 'ghost',
                  icon: 'sparkle',
                  onClick: () => {
                    setText(SAMPLE)
                    notify('示例已填入，看看右边怎么标')
                  },
                  title: '填一段带问题的示例文案',
                }, '示例'),
                text
                  ? h(Btn, {
                    variant: 'ghost',
                    icon: 'trash',
                    onClick: () => {
                      setUndoText('')
                      setText('')
                    },
                    title: '清空正文',
                  }, '清空')
                  : null,
              ),
              h('span', { className: 'ck-scope-gap' }),
              h(Btn, { variant: 'ghost', onClick: copyBody, disabled: !text, title: '复制左侧正文' }, '复制正文'),
              h(Btn, {
                variant: 'primary',
                icon: 'check',
                onClick: runNow,
                disabled: !text.trim(),
                kbd: '⌘↵',
                title: '立即重新检测一遍（⌘/Ctrl + Enter）',
              }, '立即检测'),
            ),
            h('input', {
              ref: fileRef,
              type: 'file',
              accept: '.txt,.md,.markdown,text/plain',
              style: { display: 'none' },
              onChange: importFile,
            }),
          ),

          // 右：结果
          h(
            'section',
            { className: 'ck-pane' },
            h(
              'div',
              { className: 'ck-summary' },
              h(
                'div',
                { className: `ck-score-card${stats ? ` ${levelCls}` : ' idle'}` },
                h('span', { className: `ck-score-num${stats ? '' : ' muted'}` }, stats ? String(stats.score) : '—'),
                h(
                  'span',
                  { className: 'ck-score-side' },
                  h('span', { className: `ck-level ${stats ? levelCls : 'idle'}` }, stats ? levelText : '待检测'),
                  h('span', { className: 'ck-meter' }, h('i', { style: { width: `${stats ? Math.max(0, Math.min(100, stats.score)) : 0}%` } })),
                ),
              ),
              stats
                ? h(
                  'div',
                  { className: 'ck-counts' },
                  h('span', { className: 'ck-count all' }, h('b', null, String(stats.hits)), ' 处命中'),
                  h('span', { className: 'ck-count bad' }, '高危', h('b', null, String(stats.block))),
                  h('span', { className: 'ck-count warn' }, '建议', h('b', null, String(stats.warn))),
                  h('span', { className: 'ck-count info' }, '提示', h('b', null, String(stats.info))),
                )
                : h('div', { className: 'ck-counts' }, h('span', { className: 'ck-count all' }, '左边写完，右边自动出结果')),
              h('span', { className: 'ck-scope-gap' }),
              canReplaceAll
                ? h(Btn, { variant: 'ghost', icon: 'check', onClick: replaceAll, title: '只替换错别字和自定义词的直替建议' }, '一键替换可改项')
                : null,
            ),

            h(
              'div',
              { className: 'ck-tabs' },
              h('button', { type: 'button', className: 'ck-tab', 'data-on': String(tab === 'issues'), onClick: () => setTab('issues') },
                '问题', h('i', null, String(stats?.hits ?? 0))),
              h('button', { type: 'button', className: 'ck-tab', 'data-on': String(tab === 'mark'), onClick: () => setTab('mark') }, '全文高亮'),
              h('button', { type: 'button', className: 'ck-tab', 'data-on': String(tab === 'report'), onClick: () => setTab('report') }, '报告'),
              result ? h(Btn, { variant: 'ghost', icon: 'copy', onClick: copyReport, className: 'ck-tab-act', title: '把整份报告复制成 Markdown' }, '复制报告') : null,
            ),

            tab === 'issues'
              ? h(
                'div',
                { className: 'ck-filters' },
                h('span', { className: 'ck-filters-label' }, '筛选'),
                FILTERS.map(([key, label]) => {
                  const count = key === 'all' ? groups.length : groups.filter((group) => group.severity === key).length

                  return h(
                    'button',
                    {
                      key,
                      type: 'button',
                      className: 'ck-filter',
                      'data-on': String(filter === key),
                      disabled: !count && key !== 'all',
                      onClick: () => setFilter(key),
                    },
                    label,
                    h('i', null, String(count)),
                  )
                }),
              )
              : null,

            h(
              'div',
              { className: 'ck-result' },
              !enabled.size
                ? h(Empty, { icon: 'search', title: '没有勾选检测范围', hint: '上面至少留一类，不然没什么可查的。' })
                : null,
              enabled.size && !result
                ? h(Empty, {
                  icon: 'file',
                  title: '还没有内容',
                  hint: '粘贴文案后会自动检测；也可以点下面的示例先看看效果。',
                  action: { children: '填入示例', onClick: () => setText(SAMPLE) },
                })
                : null,
              result && !result.stats.hits
                ? h(Empty, {
                  icon: 'shield',
                  title: `扫完 ${result.stats.chars} 字，没有命中词条`,
                  hint: `已扫 ${enabled.size} 类、${totalWords} 个词、${lexicon.rules.length} 条规则。发之前再确认一遍事实描述有没有夸大。`,
                })
                : null,

              tab === 'issues' && result?.stats.hits
                ? shownGroups.map((group) =>
                  h(
                    'article',
                    {
                      key: group.key,
                      className: 'ck-item',
                      'data-sev': group.severity,
                      'data-on': String(activeKey === group.key),
                      onClick: () => focusHit(group.hits[0]),
                    },
                    h(
                      'div',
                      { className: 'ck-item-head' },
                      h(Dot, { severity: group.severity }),
                      h('span', { className: 'ck-word' }, group.title),
                      h('span', { className: 'ck-tag' }, labelOf(group.category)),
                      group.label ? h('span', { className: 'ck-tag sub' }, group.label) : null,
                      group.hits.length > 1 ? h('span', { className: 'ck-count-badge' }, `×${group.hits.length}`) : null,
                      h(
                        'span',
                        { className: 'ck-item-btns' },
                        isLiteral(group.suggestion)
                          ? h(Btn, {
                            variant: 'ghost',
                            onClick: (event) => {
                              event.stopPropagation()
                              replaceGroup(group)
                            },
                            title: `把 ${group.hits.length} 处「${group.word}」换成「${group.suggestion}」`,
                          }, `替换为「${group.suggestion}」`)
                          : null,
                      ),
                    ),
                    h('p', { className: 'ck-sentence' }, renderSentence(group.hits[0].sentence, group.word)),
                    group.suggestion && !isLiteral(group.suggestion)
                      ? h('p', { className: 'ck-advice' }, h('em', null, '建议'), group.suggestion)
                      : null,
                    group.note ? h('p', { className: 'ck-note' }, h('em', null, '依据'), group.note) : null,
                    group.hits.length > 1
                      ? h(
                        'p',
                        { className: 'ck-more' },
                        group.hits.slice(1, 4).map((hit, index) =>
                          h('button', {
                            key: hit.id,
                            type: 'button',
                            className: 'ck-jump',
                            onClick: (event) => {
                              event.stopPropagation()
                              focusHit(hit)
                            },
                          }, `第 ${index + 2} 处`),
                        ),
                        group.hits.length > 4 ? h('span', null, `等 ${group.hits.length} 处`) : null,
                      )
                      : null,
                  ),
                )
                : null,

              tab === 'mark' && result
                ? h(
                  'div',
                  { className: 'ck-mark-view' },
                  h('p', { className: 'ck-mark-hint' }, `点高亮词可以跳回左侧对应位置（只显示前 ${PREVIEW_LIMIT} 字）`),
                  h(
                    'div',
                    { className: 'ck-doc' },
                    segments(text.slice(0, PREVIEW_LIMIT), result.hits.filter((hit) => hit.end <= PREVIEW_LIMIT)).map((part, index) =>
                      part.hit
                        ? h(
                          'mark',
                          {
                            key: index,
                            className: `ck-mark ${SEVERITY[part.hit.severity]?.cls ?? 'info'}`,
                            title: `${labelOf(part.hit.category)}${part.hit.suggestion ? ` · ${part.hit.suggestion}` : ''}`,
                            onClick: () => {
                              setTab('issues')
                              focusHit(part.hit)
                            },
                          },
                          part.text,
                        )
                        : h('span', { key: index }, part.text),
                    ),
                    text.length > PREVIEW_LIMIT ? h('span', { className: 'ck-cut' }, '……（后面省略）') : null,
                  ),
                )
                : null,

              tab === 'report' && result
                ? h(
                  'div',
                  { className: 'ck-report' },
                  h(
                    'div',
                    { className: 'ck-report-bar' },
                    h('span', { className: 'ck-report-bar-label' }, h(Icon, { name: 'file', size: 13 }), '模板'),
                    h(
                      'div',
                      { className: 'ck-themes' },
                      RPT_THEMES.map((theme) =>
                        h(
                          'button',
                          {
                            key: theme.key,
                            type: 'button',
                            className: 'ck-theme',
                            'data-on': String(meta.theme === theme.key),
                            title: theme.desc,
                            onClick: () => updateMeta({ theme: theme.key }),
                          },
                          h('span', { className: 'ck-theme-dot', style: { background: theme.swatch } }),
                          h('span', null, theme.label),
                        ),
                      ),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'ck-report-meta' },
                    h('input', {
                      className: 'ck-report-input',
                      value: reportMeta.title ?? '',
                      placeholder: '报告标题（默认：内容合规检测报告）',
                      onChange: (event) => updateMeta({ title: event.target.value }),
                    }),
                    h('input', {
                      className: 'ck-report-input',
                      value: reportMeta.subject ?? '',
                      placeholder: '检测对象，如「公众号推文 - 面霜测评」',
                      onChange: (event) => updateMeta({ subject: event.target.value }),
                    }),
                    h('input', {
                      className: 'ck-report-input',
                      value: reportMeta.author ?? '',
                      placeholder: '检测方（可选），如品牌名或团队名',
                      onChange: (event) => updateMeta({ author: event.target.value }),
                    }),
                  ),
                  h('p', { className: 'ck-report-hint' }, '模板与抬头改动会实时套用到下面的报告与导出文件；「商务蓝」封面适合直接交付客户。'),
                  h(
                    'div',
                    { className: 'ck-report-actions' },
                    h(Btn, { variant: 'ghost', icon: 'eye', onClick: () => setDialog('preview'), title: '在弹层里预览美观的 HTML 报告' }, '预览'),
                    h(Btn, { variant: 'ghost', icon: 'download', onClick: exportHtml, title: '导出单文件 HTML，可打印成 PDF' }, 'HTML'),
                    h(Btn, { variant: 'ghost', icon: 'download', onClick: exportDocx, title: '导出可编辑的 Word 报告' }, 'Word'),
                    h(Btn, { variant: 'ghost', icon: 'download', onClick: exportMd, title: '导出 Markdown 报告' }, 'Markdown'),
                    h(Btn, { variant: 'ghost', icon: 'copy', onClick: copyReport, title: '复制 Markdown 文本' }, '复制'),
                  ),
                  h('pre', { className: 'ck-report-pre' }, report),
                )
                : null,
            ),
          ),
        ),

        dialog === 'dict'
          ? h(DictDialog, {
            lexicon,
            custom: customWords,
            onSave: commitCustom,
            onClose: () => setDialog(''),
            notify,
          })
          : null,
        dialog === 'preview' && result
          ? h(ReportDialog, {
            html: reportHtmlText,
            title: meta.title === '内容合规检测报告' ? 'HTML 报告' : meta.title,
            onDownload: exportHtml,
            onClose: () => setDialog(''),
          })
          : null,
        toast ? h('div', { className: 'ck-toast' }, toast) : null,
      )
    }

    /**
     * 句子里的命中词加粗（只高亮第一处，够用）
     * @param {string} sentence 句子
     * @param {string} word 词
     * @returns {Array} React 子节点
     */
    function renderSentence(sentence, word) {
      if (!sentence) return null

      const index = word ? sentence.indexOf(word) : -1

      if (index < 0) return sentence

      return [
        sentence.slice(0, index),
        h('b', { key: 'hit' }, word),
        sentence.slice(index + word.length),
      ]
    }

    /* ================= 词库弹层 ================= */

    /* ================= 词库弹层 ================= */

    function DictDialog({ lexicon, custom, onSave, onClose, notify }) {
      const [tab, setTab] = useState('custom')
      const [draft, setDraft] = useState('')
      const [severity, setSeverity] = useState('block')
      const [suggestion, setSuggestion] = useState('')
      const [category, setCategory] = useState('common')
      const [keyword, setKeyword] = useState('')

      const builtin = lexicon.entries.filter((entry) => entry.category !== 'custom' && entry.category === category)
      const words = builtin.filter((item) => !keyword.trim() || item.word.includes(keyword.trim()))
      const totalWords = lexicon.categories.reduce((sum, item) => sum + item.words, 0)

      /** 添加：一行一个词，也支持「词 => 建议」 */
      const add = () => {
        const rows = draft
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const [word, tip] = line.split(/\s*=>\s*/)

            return { word: word.trim(), severity, suggestion: (tip ?? suggestion).trim() }
          })
          .filter((item) => item.word)

        if (!rows.length) {
          notify('先写要拦的词')
          return
        }

        const merged = [...(custom ?? [])]

        for (const row of rows) {
          const index = merged.findIndex((item) => item.word === row.word)

          if (index >= 0) merged[index] = { ...merged[index], ...row }
          else merged.push(row)
        }

        onSave(merged)
        setDraft('')
        setSuggestion('')
        notify(`已保存 ${rows.length} 个词`)
      }

      return h(
        'div',
        { className: 'ck-overlay', onClick: onClose },
        h(
          'div',
          { className: 'ck-dialog', onClick: (event) => event.stopPropagation() },
          h(
            'header',
            { className: 'ck-dialog-head' },
            h('strong', null, '词库'),
            h(
              'span',
              { className: 'ck-dialog-tabs' },
              h('button', { type: 'button', className: 'ck-tab', 'data-on': String(tab === 'custom'), onClick: () => setTab('custom') },
                '自定义',
                h('i', null, custom?.length ?? 0)),
              h('button', { type: 'button', className: 'ck-tab', 'data-on': String(tab === 'builtin'), onClick: () => setTab('builtin') },
                '内置词表',
                h('i', null, totalWords)),
            ),
            h('button', { type: 'button', className: 'ck-icon-btn', onClick: onClose, title: '关闭' }, h(Icon, { name: 'close', size: 16 })),
          ),

          tab === 'custom'
            ? h(
              'div',
              { className: 'ck-dialog-body' },
              h(
                'p',
                { className: 'ck-hint' },
                '公司禁用词、竞品名、老板不让说的词都可以放这儿。一行一个词，想带建议就写「词 => 换成什么」。存在本机，插件升级不覆盖；接口通时会同步一份给 agent 工具。',
              ),
              h('textarea', {
                className: 'ck-dialog-input',
                value: draft,
                rows: 4,
                placeholder: '竞品名\n绝对第一 => 换成「排名靠前」\n内部代号 => 别写进正文',
                onChange: (event) => setDraft(event.target.value),
              }),
              h(
                'div',
                { className: 'ck-dialog-row' },
                h(
                  'select',
                  { className: 'ck-select', value: severity, onChange: (event) => setSeverity(event.target.value) },
                  h('option', { value: 'block' }, '高危'),
                  h('option', { value: 'warn' }, '建议修改'),
                  h('option', { value: 'info' }, '仅提示'),
                ),
                h('input', {
                  className: 'ck-input',
                  value: suggestion,
                  placeholder: '默认替换词（可不填，只能填一个词）',
                  onChange: (event) => setSuggestion(event.target.value),
                }),
                h(Btn, { variant: 'primary', icon: 'plus', onClick: add }, '添加'),
              ),
              h(
                'div',
                { className: 'ck-wordlist' },
                (custom ?? []).length
                  ? custom.map((item) =>
                    h(
                      'div',
                      { key: item.word, className: 'ck-word-row' },
                      h(Dot, { severity: item.severity }),
                      h('span', { className: 'ck-word' }, item.word),
                      item.suggestion ? h('span', { className: 'ck-word-tip' }, `→ ${item.suggestion}`) : null,
                      h('button', {
                        type: 'button',
                        className: 'ck-icon-btn',
                        title: '删除',
                        onClick: () => onSave((custom ?? []).filter((entry) => entry.word !== item.word)),
                      }, h(Icon, { name: 'trash', size: 14 })),
                    ),
                  )
                  : h('p', { className: 'ck-hint' }, '还没有自定义词。'),
              ),
            )
            : h(
              'div',
              { className: 'ck-dialog-body' },
              h(
                'div',
                { className: 'ck-dialog-row' },
                h(
                  'select',
                  { className: 'ck-select', value: category, onChange: (event) => setCategory(event.target.value) },
                  lexicon.categories.filter((item) => item.key !== 'custom').map((item) =>
                    h('option', { key: item.key, value: item.key }, `${item.label}（${item.words}）`),
                  ),
                ),
                h('input', {
                  className: 'ck-input',
                  value: keyword,
                  placeholder: '搜词',
                  onChange: (event) => setKeyword(event.target.value),
                }),
                h('span', { className: 'ck-word-tip' }, `${words.length} 条`),
              ),
              h(
                'div',
                { className: 'ck-wordlist' },
                words.slice(0, 400).map((item) =>
                  h(
                    'div',
                    { key: `${item.category}:${item.word}`, className: 'ck-word-row' },
                    h(Dot, { severity: item.severity }),
                    h('span', { className: 'ck-word' }, item.word),
                    item.suggestion ? h('span', { className: 'ck-word-tip' }, item.suggestion) : null,
                  ),
                ),
                words.length > 400 ? h('p', { className: 'ck-hint' }, `还有 ${words.length - 400} 条，搜关键词缩小范围。`) : null,
              ),
            ),
        ),
      )
    }


    const CSS = `
.ck-root {
  --ck-bg: var(--dsw-alias-bg-base, #ffffff);
  --ck-layer: var(--dsw-alias-bg-layer-1, #ffffff);
  --ck-layer2: var(--dsw-alias-bg-layer-2, #f7f6f3);
  --ck-layer3: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #f7f6f3) 55%, transparent);
  --ck-border: var(--dsw-alias-border-l1, #e7e5df);
  --ck-border2: var(--dsw-alias-border-l2, #d5d2ca);
  --ck-brand: var(--dsw-alias-brand-primary, #2f6f4f);
  --ck-label: var(--dsw-alias-label-primary, #1e1d1a);
  --ck-label2: var(--dsw-alias-label-secondary, #6d6a63);
  --ck-label3: color-mix(in srgb, var(--ck-label2) 62%, transparent);
  --ck-bad: var(--dsw-alias-state-error-primary, #d0443a);
  --ck-warn: var(--dsw-alias-state-warn-primary, #b8791c);
  --ck-ok: var(--dsw-alias-state-success-primary, #2c7a4b);
  /* 一套固定节奏：所有横向内边距、控件高度、圆角都从这里取 */
  --ck-pad: 18px;
  --ck-h: 28px;
  --ck-h-sm: 24px;
  --ck-r: 9px;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--ck-bg);
  color: var(--ck-label);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}
.ck-root *, .ck-root *::before, .ck-root *::after { box-sizing: border-box; }
.ck-root :is(h1, h2, h3, p, pre) { margin: 0; }
.ck-root button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
.ck-root button:disabled { cursor: default; opacity: .38; }
.ck-root :is(.ck-result, .ck-dialog-body, .ck-doc) { scrollbar-width: thin; scrollbar-color: var(--ck-border2) transparent; overscroll-behavior: contain; }
.ck-root :focus-visible { outline: 2px solid color-mix(in srgb, var(--ck-brand) 42%, transparent); outline-offset: 1px; }

/* 顶栏 */
.ck-head { display: flex; align-items: center; gap: 11px; height: 54px; padding: 0 var(--ck-pad); flex: none; border-bottom: 1px solid var(--ck-border); }
.ck-brand-mark { display: grid; place-items: center; width: 31px; height: 31px; flex: none; border-radius: 10px; color: var(--ck-brand); background: color-mix(in srgb, var(--ck-brand) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ck-brand) 18%, transparent); }
.ck-title { display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0; }
.ck-title strong { font-size: 13.5px; font-weight: 650; letter-spacing: .2px; }
.ck-sub { display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--ck-label3); white-space: nowrap; overflow: hidden; }
.ck-sub i { font-style: normal; opacity: .55; }
.ck-head-actions { margin-left: auto; display: flex; align-items: center; gap: 2px; flex: none; }
.ck-head-sep { width: 1px; height: 16px; background: var(--ck-border); margin: 0 6px; }
.ck-scan { font-size: 10.5px; color: var(--ck-label3); font-variant-numeric: tabular-nums; padding: 3px 8px; border-radius: 999px; background: var(--ck-layer2); margin-right: 4px; }

/* 按钮 */
.ck-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: var(--ck-h); padding: 0 11px; border-radius: 8px; border: 1px solid var(--ck-border); background: var(--ck-layer); color: var(--ck-label); font-size: 12px; font-weight: 500; white-space: nowrap; transition: background .14s ease, border-color .14s ease, color .14s ease, box-shadow .14s ease; }
.ck-btn:hover:not(:disabled) { background: var(--ck-layer2); border-color: var(--ck-border2); }
.ck-btn .ck-btn-text { display: inline-block; }
.ck-btn.primary { background: var(--ck-brand); border-color: transparent; color: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.14); }
.ck-btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--ck-brand) 86%, #000); border-color: transparent; }
.ck-btn.ghost { border-color: transparent; background: transparent; color: var(--ck-label2); }
.ck-btn.ghost:hover:not(:disabled) { background: var(--ck-layer2); color: var(--ck-label); }
.ck-kbd { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; line-height: 1; padding: 2px 4px; border-radius: 4px; background: rgba(255,255,255,.18); color: rgba(255,255,255,.9); }
.ck-icon-btn { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 7px; color: var(--ck-label3); flex: none; }
.ck-icon-btn:hover { background: var(--ck-layer2); color: var(--ck-label); }

/* 检测范围 */
.ck-scope { display: flex; align-items: center; gap: 6px; height: 46px; padding: 0 var(--ck-pad); flex: none; border-bottom: 1px solid var(--ck-border); overflow-x: auto; scrollbar-width: none; background: var(--ck-layer3); }
.ck-scope::-webkit-scrollbar { height: 0; }
.ck-scope-label { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--ck-label3); flex: none; margin-right: 2px; }
.ck-scope-gap { flex: 1; min-width: 8px; }
.ck-chip { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--ck-border); background: var(--ck-layer); font-size: 11.5px; color: var(--ck-label2); white-space: nowrap; flex: none; transition: background .14s ease, border-color .14s ease, color .14s ease; }
.ck-chip:hover { border-color: var(--ck-border2); color: var(--ck-label); }
.ck-chip[data-on="true"] { border-color: color-mix(in srgb, var(--ck-brand) 40%, transparent); background: color-mix(in srgb, var(--ck-brand) 9%, transparent); color: var(--ck-label); font-weight: 600; }
.ck-chip-tick { display: inline-flex; color: var(--ck-brand); margin-left: -2px; }
.ck-chip i { font-style: normal; font-size: 10px; font-weight: 400; color: var(--ck-label3); font-variant-numeric: tabular-nums; }
.ck-chip-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--ck-warn); flex: none; }
.ck-field { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 6px 0 9px; border: 1px solid var(--ck-border); border-radius: 999px; background: var(--ck-layer); color: var(--ck-label3); flex: none; }
.ck-field:focus-within { border-color: color-mix(in srgb, var(--ck-brand) 40%, transparent); }
.ck-select { height: var(--ck-h-sm); border: 1px solid var(--ck-border); border-radius: 7px; background: var(--ck-layer); color: var(--ck-label2); font-size: 11.5px; padding: 0 6px; flex: none; outline: none; }
.ck-field .ck-select { height: 22px; border: 0; border-radius: 0; background: transparent; padding: 0 2px; }
.ck-input { height: var(--ck-h); flex: 1; min-width: 80px; border: 1px solid var(--ck-border); border-radius: 8px; background: var(--ck-layer); color: var(--ck-label); padding: 0 10px; font-size: 12px; outline: none; }
.ck-input:focus, .ck-select:focus { border-color: color-mix(in srgb, var(--ck-brand) 40%, transparent); }

/* 双栏 */
.ck-split { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(320px, 1fr) minmax(360px, 1.04fr); }
.ck-pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.ck-pane + .ck-pane { border-left: 1px solid var(--ck-border); background: var(--ck-layer); }
.ck-editor { flex: 1; min-height: 0; width: 100%; resize: none; border: 0; outline: none; padding: 16px var(--ck-pad) 20px; font: inherit; font-size: 13.5px; line-height: 1.95; background: transparent; color: var(--ck-label); }
.ck-editor::placeholder { color: var(--ck-label3); line-height: 1.95; }
.ck-foot { display: flex; align-items: center; gap: 4px; padding: 8px var(--ck-pad); border-top: 1px solid var(--ck-border); font-size: 11.5px; color: var(--ck-label3); flex: none; flex-wrap: wrap; row-gap: 6px; background: var(--ck-layer3); }
.ck-foot-meta { font-variant-numeric: tabular-nums; padding-right: 2px; }
.ck-foot-meta b { color: var(--ck-label2); font-weight: 600; }
.ck-foot-tools { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }
.ck-foot-tools .ck-btn { height: 26px; padding: 0 8px; font-size: 11.5px; }
.ck-btn .ck-btn-text { display: inline-block; }
.ck-num { font-variant-numeric: tabular-nums; }
.ck-divider { width: 1px; height: 14px; background: var(--ck-border); margin: 0 5px; flex: none; }

/* 结果头 */
.ck-summary { display: flex; align-items: center; gap: 12px; padding: 12px var(--ck-pad); flex: none; border-bottom: 1px solid var(--ck-border); flex-wrap: wrap; row-gap: 8px; }
.ck-score-card { display: flex; align-items: center; gap: 10px; padding: 6px 12px; border-radius: 10px; border: 1px solid var(--ck-border); background: var(--ck-layer2); flex: none; }
.ck-score-num { font-size: 22px; font-weight: 700; letter-spacing: -.6px; line-height: 1; font-variant-numeric: tabular-nums; color: var(--ck-label); }
.ck-score-num.muted { color: var(--ck-label3); }
.ck-score-side { display: flex; flex-direction: column; gap: 5px; min-width: 64px; }
.ck-level { font-size: 10.5px; letter-spacing: .2px; color: var(--ck-label2); }
.ck-level.bad { color: var(--ck-bad); }
.ck-level.warn { color: var(--ck-warn); }
.ck-level.ok { color: var(--ck-ok); }
.ck-level.idle { color: var(--ck-label3); }
.ck-score-card.bad { background: color-mix(in srgb, var(--ck-bad) 7%, transparent); border-color: color-mix(in srgb, var(--ck-bad) 20%, transparent); }
.ck-score-card.bad .ck-score-num { color: var(--ck-bad); }
.ck-score-card.warn { background: color-mix(in srgb, var(--ck-warn) 7%, transparent); border-color: color-mix(in srgb, var(--ck-warn) 20%, transparent); }
.ck-score-card.warn .ck-score-num { color: var(--ck-warn); }
.ck-meter { display: block; height: 3px; border-radius: 999px; background: color-mix(in srgb, var(--ck-label) 12%, transparent); overflow: hidden; }
.ck-meter i { display: block; height: 100%; border-radius: 999px; background: var(--ck-ok); transition: width .28s ease; }
.ck-score-card.bad .ck-meter i { background: var(--ck-bad); }
.ck-score-card.warn .ck-meter i { background: var(--ck-warn); }
.ck-score-card.idle .ck-meter i { background: var(--ck-border2); }
.ck-counts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ck-count { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 9px; border-radius: 999px; font-size: 11px; color: var(--ck-label2); background: var(--ck-layer2); white-space: nowrap; }
.ck-count b { font-variant-numeric: tabular-nums; font-weight: 650; color: var(--ck-label); }
.ck-count.bad { background: color-mix(in srgb, var(--ck-bad) 9%, transparent); }
.ck-count.bad b { color: var(--ck-bad); }
.ck-count.warn { background: color-mix(in srgb, var(--ck-warn) 10%, transparent); }
.ck-count.warn b { color: var(--ck-warn); }
.ck-count.info b { color: var(--ck-label2); }

/* 页签 */
.ck-tabs { display: flex; align-items: center; gap: 2px; height: 40px; padding: 0 var(--ck-pad); flex: none; border-bottom: 1px solid var(--ck-border); }
.ck-tab { position: relative; display: inline-flex; align-items: center; gap: 5px; height: 100%; padding: 0 10px; font-size: 12px; color: var(--ck-label3); }
.ck-tab:hover { color: var(--ck-label); }
.ck-tab[data-on="true"] { color: var(--ck-label); font-weight: 600; }
.ck-tab[data-on="true"]::after { content: ''; position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; border-radius: 2px 2px 0 0; background: var(--ck-brand); }
.ck-tab i { font-style: normal; display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px; font-size: 10px; font-weight: 600; color: var(--ck-label2); background: var(--ck-layer2); font-variant-numeric: tabular-nums; }
.ck-tab[data-on="true"] i { color: var(--ck-brand); background: color-mix(in srgb, var(--ck-brand) 12%, transparent); }
.ck-tab-act { margin-left: auto; height: 26px; }

/* 筛选 */
.ck-filters { display: flex; align-items: center; gap: 4px; padding: 7px var(--ck-pad); flex: none; border-bottom: 1px solid var(--ck-border); background: var(--ck-layer3); }
.ck-filters-label { font-size: 10.5px; color: var(--ck-label3); margin-right: 2px; flex: none; }
.ck-filter { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border-radius: 6px; font-size: 11px; color: var(--ck-label3); }
.ck-filter:hover:not(:disabled) { background: var(--ck-layer2); color: var(--ck-label); }
.ck-filter[data-on="true"] { background: var(--ck-layer); color: var(--ck-label); box-shadow: inset 0 0 0 1px var(--ck-border2); font-weight: 600; }
.ck-filter i { font-style: normal; font-size: 10px; color: var(--ck-label3); font-variant-numeric: tabular-nums; }

/* 结果列表 */
.ck-result { flex: 1; min-height: 0; overflow: auto; padding: 0 0 24px; }
.ck-item { position: relative; padding: 12px var(--ck-pad); border-bottom: 1px solid var(--ck-border); cursor: pointer; transition: background .14s ease; }
.ck-item::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 2px; background: transparent; transition: background .14s ease; }
.ck-item:hover { background: var(--ck-layer3); }
.ck-item[data-on="true"] { background: color-mix(in srgb, var(--ck-brand) 6%, transparent); }
.ck-item[data-on="true"]::before { background: var(--ck-brand); }
.ck-item-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.ck-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; display: inline-block; background: currentColor; box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 16%, transparent); }
.ck-dot.bad { color: var(--ck-bad); }
.ck-dot.warn { color: var(--ck-warn); }
.ck-dot.info { color: var(--ck-label3); }
.ck-word { font-weight: 600; font-size: 13px; letter-spacing: .1px; }
.ck-tag { font-size: 10.5px; color: var(--ck-label3); border: 1px solid var(--ck-border); border-radius: 5px; padding: 1px 5px; background: var(--ck-layer2); }
.ck-tag.sub { border-style: dashed; background: transparent; }
.ck-count-badge { font-size: 10.5px; color: var(--ck-label2); font-variant-numeric: tabular-nums; background: var(--ck-layer2); border-radius: 999px; padding: 1px 6px; }
.ck-item-btns { margin-left: auto; display: flex; gap: 4px; opacity: 0; transition: opacity .14s ease; }
.ck-item:hover .ck-item-btns, .ck-item[data-on="true"] .ck-item-btns, .ck-item:focus-within .ck-item-btns { opacity: 1; }
.ck-item-btns .ck-btn { height: var(--ck-h-sm); font-size: 11px; padding: 0 8px; border-color: var(--ck-border); background: var(--ck-layer); }
.ck-sentence { margin-top: 7px; font-size: 12px; color: var(--ck-label2); line-height: 1.65; }
.ck-sentence b { color: var(--ck-label); background: color-mix(in srgb, var(--ck-warn) 18%, transparent); border-radius: 3px; padding: 0 2px; font-weight: 600; }
.ck-advice, .ck-note { margin-top: 4px; font-size: 11.5px; color: var(--ck-label2); line-height: 1.65; }
.ck-advice em, .ck-note em { font-style: normal; font-size: 10px; letter-spacing: .3px; color: var(--ck-label3); margin-right: 6px; }
.ck-note { color: var(--ck-label3); }
.ck-more { margin-top: 6px; display: flex; gap: 6px; flex-wrap: wrap; font-size: 10.5px; color: var(--ck-label3); align-items: center; }
.ck-jump { font-size: 10.5px; color: var(--ck-label2); border-bottom: 1px dotted var(--ck-border2); }
.ck-jump:hover { color: var(--ck-brand); }

/* 高亮视图 */
.ck-mark-view { padding: 14px var(--ck-pad) 26px; }
.ck-mark-hint { font-size: 11px; color: var(--ck-label3); margin-bottom: 10px; }
.ck-doc { font-size: 13px; line-height: 2; white-space: pre-wrap; word-break: break-word; color: var(--ck-label2); }
.ck-doc .ck-mark { border-radius: 3px; padding: 1px; color: var(--ck-label); cursor: pointer; border-bottom: 2px solid currentColor; background: color-mix(in srgb, currentColor 12%, transparent); }
.ck-mark.bad { color: var(--ck-bad); }
.ck-mark.warn { color: var(--ck-warn); }
.ck-mark.info { color: var(--ck-label2); border-bottom-style: dotted; }
.ck-cut { color: var(--ck-label3); }

/* 报告 */
.ck-report { padding: 14px var(--ck-pad) 28px; }
.ck-report-pre { font: inherit; font-size: 12px; line-height: 1.8; white-space: pre-wrap; word-break: break-word; color: var(--ck-label2); background: var(--ck-layer3); border: 1px solid var(--ck-border); border-radius: 10px; padding: 12px 14px; margin: 10px 0 0; max-height: 320px; overflow: auto; }
.ck-report-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ck-report-bar-label { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--ck-label3); }
.ck-themes { display: flex; gap: 5px; flex-wrap: wrap; }
.ck-theme { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--ck-border); background: var(--ck-layer); color: var(--ck-label2); font-size: 11.5px; cursor: pointer; transition: border-color .14s, background .14s, color .14s; }
.ck-theme:hover { border-color: var(--ck-brand); }
.ck-theme[data-on="true"] { border-color: var(--ck-brand); background: color-mix(in srgb, var(--ck-brand) 10%, var(--ck-layer)); color: var(--ck-brand); font-weight: 600; }
.ck-theme-dot { width: 9px; height: 9px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.12); }
.ck-report-meta { display: grid; grid-template-columns: 1fr; gap: 6px; margin-top: 11px; }
.ck-report-input { height: 30px; padding: 0 10px; border: 1px solid var(--ck-border); border-radius: 8px; background: var(--ck-layer); color: var(--ck-label); font-size: 12px; font-family: inherit; outline: none; }
.ck-report-input:focus { border-color: var(--ck-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ck-brand) 14%, transparent); }
.ck-report-input::placeholder { color: var(--ck-label3); }
.ck-report-hint { margin: 8px 0 0; font-size: 11px; line-height: 1.6; color: var(--ck-label3); }
.ck-report-actions { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 11px; }
.ck-dialog-sub { font-size: 11.5px; color: var(--ck-label3); margin-left: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ck-dialog-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.ck-dialog-report { width: min(920px, 94vw); height: min(820px, 92vh); display: flex; flex-direction: column; }
.ck-report-frame { flex: 1; width: 100%; border: 0; background: #fff; border-radius: 0 0 var(--ck-r) var(--ck-r); }
@media (max-width: 420px) {
  .ck-report-actions .ck-btn-text { font-size: 11px; }
  .ck-theme { padding: 0 7px; }
}

/* 空态 */
.ck-empty { display: flex; flex-direction: column; align-items: center; gap: 9px; padding: 44px 32px; text-align: center; color: var(--ck-label3); }
.ck-empty-icon { display: grid; place-items: center; width: 46px; height: 46px; margin-bottom: 2px; border-radius: 14px; color: var(--ck-brand); background: color-mix(in srgb, var(--ck-brand) 9%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ck-brand) 16%, transparent); }
.ck-empty strong { font-size: 13px; color: var(--ck-label2); font-weight: 600; }
.ck-empty p { font-size: 11.5px; max-width: 300px; line-height: 1.7; }
.ck-empty .ck-btn { margin-top: 6px; }
.ck-error { margin: 16px var(--ck-pad); padding: 10px 12px; border-radius: 8px; font-size: 12px; color: var(--ck-bad); background: color-mix(in srgb, var(--ck-bad) 8%, transparent); border: 1px solid color-mix(in srgb, var(--ck-bad) 22%, transparent); }

/* 弹层 */
.ck-overlay { position: absolute; inset: 0; background: color-mix(in srgb, #000 24%, transparent); display: grid; place-items: center; padding: 24px; z-index: 20; }
.ck-dialog { width: min(680px, 100%); max-height: min(620px, 100%); display: flex; flex-direction: column; background: var(--ck-layer); border: 1px solid var(--ck-border); border-radius: 14px; box-shadow: 0 20px 52px rgba(0,0,0,.18); overflow: hidden; }
.ck-dialog-head { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--ck-border); }
.ck-dialog-head strong { font-size: 13px; font-weight: 650; }
.ck-dialog-head .ck-icon-btn { margin-left: auto; }
.ck-dialog-tabs { display: flex; align-items: center; gap: 2px; margin-left: 6px; padding-left: 10px; border-left: 1px solid var(--ck-border); }
.ck-dialog-head .ck-tab { height: 26px; padding: 0 9px; border-radius: 6px; }
.ck-dialog-head .ck-tab:hover { background: var(--ck-layer2); }
.ck-dialog-head .ck-tab[data-on="true"] { background: var(--ck-layer2); }
.ck-dialog-head .ck-tab[data-on="true"]::after { display: none; }
.ck-dialog-body { padding: 14px 16px 20px; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
.ck-dialog-input { width: 100%; border: 1px solid var(--ck-border); border-radius: 8px; background: var(--ck-bg); color: var(--ck-label); padding: 9px 11px; font: inherit; font-size: 12px; line-height: 1.7; resize: vertical; outline: none; }
.ck-dialog-input:focus { border-color: color-mix(in srgb, var(--ck-brand) 40%, transparent); }
.ck-dialog-row { display: flex; align-items: center; gap: 8px; }
.ck-hint { font-size: 11.5px; color: var(--ck-label3); line-height: 1.7; }
.ck-hint code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; background: var(--ck-layer2); padding: 1px 4px; border-radius: 3px; }
.ck-wordlist { display: flex; flex-direction: column; border-top: 1px solid var(--ck-border); }
.ck-word-row { display: flex; align-items: center; gap: 8px; padding: 7px 2px; border-bottom: 1px solid var(--ck-border); font-size: 12px; }
.ck-word-row .ck-word { font-weight: 500; font-size: 12.5px; }
.ck-word-tip { font-size: 11px; color: var(--ck-label3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ck-word-row .ck-icon-btn { margin-left: auto; }
.ck-error-line { font-size: 11.5px; color: var(--ck-bad); }
.ck-toast { position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%); max-width: calc(100% - 48px); padding: 8px 14px; border-radius: 10px; background: color-mix(in srgb, var(--ck-label) 94%, transparent); color: var(--ck-bg); font-size: 11.5px; box-shadow: 0 8px 24px rgba(0,0,0,.18); z-index: 30; }

@media (max-width: 940px) {
  .ck-scan { display: none; }
}
@media (max-width: 520px) {
  .ck-sub > span:nth-child(3), .ck-sub > i:nth-of-type(2) { display: none; }
}
@media (max-width: 380px) {
  .ck-sub > span:nth-child(5), .ck-sub > i { display: none; }
}
@media (max-width: 760px) {
  .ck-root { --ck-pad: 14px; }
  .ck-head { height: 50px; }
  .ck-split { grid-template-columns: 1fr; grid-template-rows: minmax(180px, 44%) minmax(0, 1fr); }
  .ck-pane + .ck-pane { border-left: 0; border-top: 1px solid var(--ck-border); }
  .ck-score-card { min-width: 0; }
  .ck-scope { height: auto; min-height: 46px; flex-wrap: wrap; row-gap: 6px; padding-top: 8px; padding-bottom: 8px; overflow-x: visible; }
  .ck-scope-gap { flex: none; min-width: 0; margin-left: auto; }
  .ck-chip { height: 24px; padding: 0 9px; }
  .ck-chip i { display: none; }
  .ck-foot-tools .ck-btn-text { display: none; }
  .ck-foot-tools .ck-btn { padding: 0 7px; }
  .ck-foot-meta { padding-right: 0; }
}
@media (max-height: 660px) {
  .ck-empty { padding: 26px 24px; gap: 7px; }
  .ck-empty-icon { width: 40px; height: 40px; border-radius: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .ck-root * { animation-duration: .001ms !important; transition-duration: .001ms !important; }
}
`

    return {
      inject: ['slots', 'layout'],
      /** 仅自检用：渲染脚本直接渲染这些组件 */
      __components: { Panel, DictDialog, ReportDialog, SidebarIcon, groupHits, segments },
      /** 仅自检用：和 Host 侧对比命中结果，保证两端一致 */
      __engine: { scan, assembleLexicon, toMarkdown, BUILTIN_DICTS, CATEGORY_KEYS, normalize, reportHtml, reportMarkdown, renderReport, RPT_THEMES },
      apply(ctx) {
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, Panel),
        )

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 7, label: () => '合规检测' },
            SidebarIcon,
          ),
        )
      },
    }
  },
})
