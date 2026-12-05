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
