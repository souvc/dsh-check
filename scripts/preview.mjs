/**
 * 生成一张静态预览：把真实面板用 jsdom + React 渲染出来，接口走真实引擎，
 * 存成 .preview/panel.html，便于在没有 Harness 的机器上看排版。
 * 用法：node scripts/preview.mjs
 */
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, '.preview')
const reactBase = process.env.WF_REACT_BASE || join(tmpdir(), 'wf-react-check')
const requireFromBase = createRequire(join(reactBase, 'index.js'))

const React = requireFromBase('react')
const { createRoot } = requireFromBase('react-dom/client')
const { JSDOM } = requireFromBase('jsdom')


const SAMPLE = [
  '想了半天第一篇发什么，还是先和大家打个招呼吧👋',
  '',
  '我是[称呼]，现在在[城市]做[工作或学习]。日常除了[常做的事]，还很喜欢[一个具体兴趣]，一聊到[话题]就容易停不下来。',
  '',
  '最近正在慢慢学[技能]。目前的水平是[真实状态]，也有过[一件小糗事]，所以这里大概会出现不少边做边改的记录🌱',
  '',
  '想把[分享内容]留在这个小角落：有用过的东西、踩过的坑，也有很普通但想记住的一天。',
  '',
  '如果你也喜欢[兴趣]，以后应该会经常碰面。今天就从这篇开始啦📒',
  '',
  '#自我介绍 #生活记录 #慢慢来',
].join('\n')

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
})

globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Element = dom.window.Element
globalThis.Node = dom.window.Node
globalThis.getComputedStyle = dom.window.getComputedStyle

dom.window.localStorage.setItem('dsh-check:draft', SAMPLE)

/* ---- 面板现在纯本地检测，接口只用于同步自定义词库：这里让它失败 ---- */

dom.window.fetch = async () => {
  throw new Error('offline')
}

/* ---- 装载浏览器半片并渲染 -------------------------------------------------- */

let loaded = null

dom.window.__ModuleLoader__ = { load: (module) => { loaded = module } }
dom.window.require = (name) => (name === 'react' ? React : undefined)
dom.window.eval(await readFile(join(root, 'client.js'), 'utf8'))

const client = loaded.factory(dom.window.require)
const { Panel } = client.__components
const container = dom.window.document.getElementById('root')

createRoot(container).render(React.createElement(Panel))
await new Promise((resolve) => setTimeout(resolve, 1500))

/**
 * 按文字点一个按钮（React 的事件挂在根节点上，dispatch 也能触发）
 * @param {string} selector CSS 选择器
 * @param {string} label 按钮文字
 */
async function clickByText(selector, label) {
  const nodes = [...container.querySelectorAll(selector)]
  const target = nodes.find((node) => node.textContent.trim().startsWith(label))

  if (!target) throw new Error(`找不到按钮：${label}`)

  target.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
  await new Promise((resolve) => setTimeout(resolve, 500))
}

/**
 * 把当前 DOM 存成一张独立预览页
 * @param {string} name 文件名（不含扩展名）
 * @param {Element} [node] 要导出的节点，默认主面板
 */
async function snapshot(name, node = container) {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>dsh-check 面板预览 · ${name}</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { background: #f4f3ef; display: grid; place-items: center; padding: 20px; }
  #stage { width: 100%; height: 100%; max-width: 1180px; max-height: 760px; background: #fff; border: 1px solid #e7e5df; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,.06); }
  #root { width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="stage"><div id="root">${node.innerHTML}</div></div>
</body>
</html>
`

  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, `${name}.html`), html, 'utf8')

  console.log(`预览：${join(outDir, `${name}.html`)}`)
}

/* 空态：没有草稿时第一次打开看到的样子 */
dom.window.localStorage.removeItem('dsh-check:draft')
const emptyHost = dom.window.document.createElement('div')
dom.window.document.body.appendChild(emptyHost)
createRoot(emptyHost).render(React.createElement(Panel))
await new Promise((resolve) => setTimeout(resolve, 1200))
await snapshot('panel-empty', emptyHost)

await snapshot('panel')

await clickByText('.ck-tab', '全文高亮')
await snapshot('panel-mark')

await clickByText('.ck-tab', '报告')
await snapshot('panel-report')

await clickByText('.ck-tab', '问题')
await clickByText('.ck-btn', '词库')
await snapshot('panel-dict')
