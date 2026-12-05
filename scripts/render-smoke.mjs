/**
 * 渲染 + 一致性自检：
 * - 用真实 React 在 jsdom 里渲染面板，抓「属性拼错 / 组件返回空 / hooks 用错」
 * - 模拟粘贴 → 看结果；模拟点「立即检测」与「替换」→ 看有没有反馈、正文有没有改
 * - 对比浏览器内联引擎与 Host 引擎的命中结果，防止两边跑偏
 * react / react-dom / jsdom 从 WF_REACT_BASE 读（默认 %TEMP%\wf-react-check）。
 * 用法：node scripts/render-smoke.mjs
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

process.env.DSH_CHECK_DIR = mkdtempSync(join(tmpdir(), 'dsh-check-render-'))

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const reactBase = process.env.WF_REACT_BASE || join(tmpdir(), 'wf-react-check')
const requireFromBase = createRequire(join(reactBase, 'index.js'))

let React
let renderToStaticMarkup
let JSDOM

try {
  React = requireFromBase('react')
  ;({ renderToStaticMarkup } = requireFromBase('react-dom/server'))
  ;({ JSDOM } = requireFromBase('jsdom'))
} catch {
  console.error(`跳过渲染自检：找不到 react / react-dom / jsdom（${reactBase}）`)
  process.exit(0)
}

/* ---- 在 jsdom 里装载浏览器半片 -------------------------------------------- */

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
})

// react-dom/client 会直接读全局 window / document，Node 里补上
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Element = dom.window.Element
globalThis.Node = dom.window.Node
globalThis.getComputedStyle = dom.window.getComputedStyle

// react-dom 19 在模块初始化时读 navigator.userAgent 判断浏览器类型。
// navigator 是 Node 21 才加的全局，且是只读 getter：Node 18/20 没有，Node 21+ 赋值会抛错，
// 所以统一用 defineProperty 覆盖，保证三个 Node 版本都能跑。
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
  writable: true,
})

// 面板会顺手同步一次自定义词库，这里直接让它失败，走本地分支
dom.window.fetch = async () => {
  throw new Error('offline')
}

let loaded = null

dom.window.__ModuleLoader__ = { load: (module) => { loaded = module } }
dom.window.require = (name) => (name === 'react' ? React : undefined)
dom.window.eval(await readFile(join(root, 'client.js'), 'utf8'))

if (!loaded) throw new Error('client.js 没有通过 __ModuleLoader__ 注册模块')
if (loaded.id !== 'dsh-check') throw new Error('模块 id 不对')

const client = loaded.factory(dom.window.require)
const { Panel, DictDialog, SidebarIcon, groupHits, segments } = client.__components
const engine = client.__engine

let passed = 0

/**
 * 断言并计数（异步用例串行执行，避免两个 React 根互相踩）
 * @param {string} label 用例
 * @param {Function} fn 断言体
 */
async function test(label, fn) {
  await fn()
  passed += 1
  console.log(`  ok  ${label}`)
}

/**
 * 挂载一个面板，返回容器与卸载函数
 * @param {string} draft 初始草稿
 * @returns {Promise<{ container: object, unmount: Function }>} 挂载结果
 */
async function mount(draft) {
  const { createRoot } = requireFromBase('react-dom/client')
  const container = dom.window.document.createElement('div')

  dom.window.localStorage.setItem('dsh-check:draft', draft)
  dom.window.document.body.appendChild(container)

  const rootNode = createRoot(container)

  rootNode.render(React.createElement(Panel))
  await new Promise((resolve) => setTimeout(resolve, 120))

  return {
    container,
    unmount() {
      rootNode.unmount()
      container.remove()
    },
  }
}

await test('侧边栏图标能渲染', () => {
  const html = renderToStaticMarkup(React.createElement(SidebarIcon, { size: 20, active: true }))

  if (!html.includes('<svg')) throw new Error('图标没渲染出 svg')
})

await test('空态面板结构完整', () => {
  const html = renderToStaticMarkup(React.createElement(Panel))

  for (const marker of ['ck-root', 'ck-editor', 'ck-scope', 'ck-summary', '还没有内容']) {
    if (!html.includes(marker)) throw new Error(`面板缺少 ${marker}`)
  }
})

await test('词库弹层能渲染', () => {
  const html = renderToStaticMarkup(React.createElement(DictDialog, {
    lexicon: engine.assembleLexicon(engine.BUILTIN_DICTS, []),
    custom: [],
    onSave: () => {},
    onClose: () => {},
    notify: () => {},
  }))

  if (!html.includes('自定义')) throw new Error('弹层缺页签')
})

await test('分组把同一个词的多处命中合并', () => {
  const hits = [
    { id: 'a', word: '最好', category: 'ad', severity: 'warn', suggestion: '', note: '', start: 2, end: 4, sentence: '这是最好的' },
    { id: 'b', word: '最好', category: 'ad', severity: 'warn', suggestion: '', note: '', start: 20, end: 22, sentence: '还是最好' },
    { id: 'c', word: '稳赚', category: 'ad', severity: 'block', suggestion: '', note: '', start: 9, end: 11, sentence: '稳赚不赔' },
  ]
  const groups = groupHits(hits)

  if (groups.length !== 2) throw new Error(`应合并成 2 组，实际 ${groups.length}`)
  if (groups[0].severity !== 'block') throw new Error('高危应排前面')
  if (groups[1].hits.length !== 2) throw new Error('同词两处应归到一组')
})

await test('高亮片段覆盖全文且不重叠', () => {
  const text = '前面最好后面最差结尾'
  const hits = [
    { word: '最好', start: 2, end: 4, severity: 'warn' },
    { word: '最差', start: 6, end: 8, severity: 'block' },
  ]
  const parts = segments(text, hits)
  const joined = parts.map((part) => part.text).join('')

  if (joined !== text) throw new Error('片段拼回来和原文不一致')
  if (parts.filter((part) => part.hit).length !== 2) throw new Error('应有两个高亮片段')
})

await test('粘贴文案后本地就能扫出结果（不靠接口）', async () => {
  const view = await mount('这款面霜是全网最好用的，三天就见效，加微信 beauty_2026')

  try {
    const html = view.container.innerHTML

    if (!html.includes('ck-score-num')) throw new Error('没有渲染出分数')
    if (!html.includes('全网最好')) throw new Error('没有渲染出命中词')
    if (!html.includes('广告词') && !html.includes('通用词库')) throw new Error('没有渲染出类别标签')
    if (!html.includes('处命中')) throw new Error('没有渲染出命中统计')
  } finally {
    view.unmount()
  }
})

await test('模板占位符会被标出来', async () => {
  const view = await mount('我是[称呼]，现在在[城市]做[工作或学习]。')

  try {
    const html = view.container.innerHTML

    if (!html.includes('未替换的占位符')) throw new Error('没有标出占位符')
    if (!html.includes('[称呼]')) throw new Error('没有回指原文')
  } finally {
    view.unmount()
  }
})

await test('点「立即检测」会给出反馈，而不是没反应', async () => {
  const view = await mount('今天天气不错，出去走了走。')

  try {
    const button = [...view.container.querySelectorAll('button')].find((node) => node.textContent.includes('立即检测'))

    if (!button) throw new Error('找不到检测按钮')

    button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 80))

    const toast = view.container.querySelector('.ck-toast')

    if (!toast) throw new Error('点击后没有任何提示')
    if (!toast.textContent.includes('扫完')) throw new Error(`提示不对：${toast.textContent}`)

    if (!view.container.innerHTML.includes('没有命中词条')) throw new Error('没有命中时也该明确说“扫完了没命中”')
  } finally {
    view.unmount()
  }
})

await test('点「替换」会把正文里的错别字改掉', async () => {
  const view = await mount('请先登陆帐号，帐号异常会提示')

  try {
    const button = [...view.container.querySelectorAll('button')].find((node) => node.textContent.includes('替换为「账号」'))

    if (!button) throw new Error('没有渲染出替换按钮')

    button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))

    const value = view.container.querySelector('textarea').value

    if (value.includes('帐号')) throw new Error(`错别字没替换干净：${value}`)
    if (!value.includes('请先登陆账号，账号异常会提示')) throw new Error(`替换结果不对：${value}`)
  } finally {
    view.unmount()
  }
})

await test('报告页签渲染模板选择器/抬头/导出按钮', async () => {
  const view = await mount('全网最好，稳赚不赔，加微信 abc123')

  try {
    const tabs = [...view.container.querySelectorAll('button')]

    // 切到「报告」页签
    const reportTab = tabs.find((node) => node.className.includes('ck-tab') && node.textContent.trim().startsWith('报告'))

    assert.ok(reportTab, '找不到报告页签')
    reportTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 100))

    const html = view.container.innerHTML

    for (const marker of ['ck-themes', 'ck-theme', 'ck-report-input', 'ck-report-actions', 'ck-report-pre']) {
      if (!html.includes(marker)) throw new Error(`报告页签缺少 ${marker}`)
    }

    // 5 套主题按钮都渲染出来
    const themes = view.container.querySelectorAll('.ck-theme')

    if (themes.length !== 5) throw new Error(`应有 5 套主题，实际 ${themes.length}`)

    // 导出按钮齐全
    for (const label of ['预览', 'HTML', 'Word', 'Markdown', '复制']) {
      if (![...view.container.querySelectorAll('button')].some((node) => node.textContent.trim() === label)) {
        throw new Error(`缺导出按钮 ${label}`)
      }
    }
  } finally {
    view.unmount()
  }
})

await test('内联的报告引擎能生成 HTML/Markdown/docx', () => {
  const html = engine.reportHtml({ stats: { score: 88, level: '低', hits: 0, block: 0, warn: 0, info: 0 }, hits: [], categories: [] }, { subject: '测试' })

  if (!html.includes('<!doctype html>') || !html.includes('测试')) throw new Error('内联 HTML 报告异常')

  const md = engine.reportMarkdown({ stats: { score: 88, level: '低', hits: 0 }, hits: [], categories: [] }, {})

  if (!md.includes('内容合规检测报告')) throw new Error('内联 Markdown 报告异常')

  const docx = engine.renderReport({ stats: { score: 88, level: '低', hits: 0 }, hits: [], categories: [] }, 'docx', {})

  // jsdom 跨 realm，instanceof Uint8Array 不可靠，按字节特征判断
  if (!docx || docx.length < 100 || docx[0] !== 0x50 || docx[1] !== 0x4b) throw new Error('内联 docx 生成异常')
  if (engine.RPT_THEMES.length !== 5) throw new Error('内联主题数量不对')
})

await test('浏览器内联引擎与 Host 引擎结果一致', async () => {
  const { buildLexicon } = await import('../lib/lexicon.js')
  const { scan } = await import('../lib/scan.js')

  const hostLexicon = await buildLexicon()
  const localLexicon = engine.assembleLexicon(engine.BUILTIN_DICTS, [])
  const corpus = [
    '这款是全网最好的面霜，三天见效，加微信 abc_12345',
    '稳赚不赔，年化收益 30%，加群领资料',
    '我是[称呼]，现在在[城市]做[工作或学习]',
    '姐妹们闭眼入，主页链接自取，记得一键三连',
    '请先登陆帐号，再点击链接！！！',
    '纯文本，没有任何问题的一段话。',
  ]

  for (const text of corpus) {
    const fromHost = scan(text, hostLexicon)
    const fromLocal = engine.scan(text, localLexicon)
    const shape = (result) => JSON.stringify(result.hits.map((hit) => [hit.word, hit.start, hit.end, hit.category, hit.severity]))

    if (shape(fromHost) !== shape(fromLocal)) {
      throw new Error(`两端结果不一致：\n${text}\nHost: ${shape(fromHost)}\n本地: ${shape(fromLocal)}`)
    }

    if (fromHost.stats.score !== fromLocal.stats.score) throw new Error('两端评分不一致')
  }
})

console.log(`\n通过 ${passed} 项\n`)
