/**
 * 路由冒烟：把 Host 半片当真实服务跑一遍，验证面板会发的请求都能被正确处理。
 * 用法：node scripts/route-smoke.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'

process.env.DSH_CHECK_DIR = mkdtempSync(join(tmpdir(), 'dsh-check-route-'))

const { apply } = await import('../index.js')

/* ---- 假上下文 ------------------------------------------------------------- */

const routes = []
const tools = []

const ctx = {
  get: () => undefined,
  effect: (factory) => {
    const dispose = factory()

    return typeof dispose === 'function' ? dispose : () => {}
  },
  inject: (_deps, callback) => callback(ctx),
  webServer: {
    register: (options) => {
      routes.push(options)

      return () => {}
    },
  },
  tools: {
    register: (definition) => {
      tools.push(definition)

      return () => {}
    },
  },
  logger: { warn: () => {} },
}

apply(ctx)

assert.equal(routes.length, 1, '应注册一条 /check 前缀路由')
assert.equal(routes[0].path, '/check')
assert.equal(tools.length, 1, '应注册 check_article 工具')
assert.equal(tools[0].name, 'check_article')

/* ---- 假请求/响应 ---------------------------------------------------------- */

function makeReq(method, url, payload) {
  const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload), 'utf8')
  const req = body ? Readable.from([body]) : Readable.from([])

  req.method = method
  req.url = `/check${url}`
  req.headers = {}

  return req
}

function makeRes() {
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(chunk)
      done()
    },
  })

  res.statusCode = 200
  res.headers = {}
  res.writeHead = (status, headers) => {
    res.statusCode = status
    Object.assign(res.headers, headers ?? {})

    return res
  }
  res.json = () => JSON.parse(Buffer.concat(chunks).toString('utf8'))

  return res
}

async function call(method, url, payload) {
  const res = makeRes()

  await routes[0].handler(makeReq(method, url, payload), res)

  return { status: res.statusCode, body: res.json() }
}

let passed = 0

/**
 * 断言并计数
 * @param {string} label 用例
 * @param {Function} fn 断言体
 */
async function test(label, fn) {
  await fn()
  passed += 1
  console.log(`  ok  ${label}`)
}

/* ---- 用例 ----------------------------------------------------------------- */

await test('GET /api/meta 返回类别与词量', async () => {
  const response = await call('GET', '/api/meta')

  assert.equal(response.status, 200)
  assert.equal(response.body.categories.length, 7)
  assert.ok(response.body.totals.words > 500)
  assert.ok(response.body.totals.rules > 10)
})

await test('POST /api/scan 返回命中与报告', async () => {
  const response = await call('POST', '/api/scan', {
    text: '全网最低价，三天见效，加微信 abc_12345',
  })

  assert.equal(response.status, 200)
  assert.ok(response.body.hits.length >= 3)
  assert.ok(response.body.report.includes('内容合规检测报告'))
  assert.equal(response.body.stats.level, '高')
})

await test('类别过滤只查选中的类别', async () => {
  const response = await call('POST', '/api/scan', {
    text: '全网最低价，三天见效',
    categories: ['medical'],
  })

  assert.equal(response.status, 200)
  assert.ok(response.body.hits.every((hit) => hit.category === 'medical'))
})

await test('minSeverity=block 只回高危', async () => {
  const response = await call('POST', '/api/scan', {
    text: '最好用，效果立竿见影',
    minSeverity: 'block',
  })

  assert.ok(response.body.hits.every((hit) => hit.severity === 'block'))
})

await test('空正文返回 400 而不是 500', async () => {
  const response = await call('POST', '/api/scan', { text: '   ' })

  assert.equal(response.status, 400)
  assert.ok(response.body.error.includes('正文为空'))
})

await test('GET /api/dict 返回词表', async () => {
  const response = await call('GET', '/api/dict?category=ad')

  assert.equal(response.status, 200)
  assert.ok(response.body.words.length > 80)
  assert.ok(response.body.words[0].word)
})

await test('自定义词库增删查，扫描立即生效', async () => {
  const added = await call('POST', '/api/custom', { word: '代号K', severity: 'block', suggestion: '换成对外名称' })

  assert.equal(added.status, 200)
  assert.equal(added.body.words.length, 1)

  const scanned = await call('POST', '/api/scan', { text: '这是代号K的资料' })

  assert.ok(scanned.body.hits.some((hit) => hit.word === '代号K'))

  const removed = await call('DELETE', '/api/custom?word=代号K')

  assert.equal(removed.body.words.length, 0)

  const again = await call('POST', '/api/scan', { text: '这是代号K的资料' })

  assert.ok(!again.body.hits.some((hit) => hit.word === '代号K'))
})

await test('整体覆盖自定义词库', async () => {
  const response = await call('POST', '/api/custom', {
    words: [
      { word: '禁用词A', severity: 'warn' },
      { word: '禁用词B', severity: 'block' },
    ],
  })

  assert.equal(response.body.words.length, 2)

  const list = await call('GET', '/api/custom')

  assert.equal(list.body.words.length, 2)
})

await test('GET /api/meta 带出主题与 Markdown 模板清单', async () => {
  const response = await call('GET', '/api/meta')

  assert.equal(response.body.themes.length, 5)
  assert.equal(response.body.mdTemplates.length, 2)
})

await test('POST /api/report 生成 HTML 报告（含抬头/主题）', async () => {
  const response = await call('POST', '/api/report', {
    text: '全网最好，稳赚不赔',
    format: 'html',
    theme: 'dark',
    title: '专项合规报告',
    subject: '面霜测评',
  })

  assert.equal(response.status, 200)
  assert.equal(response.body.format, 'html')
  assert.ok(response.body.body.includes('<!doctype html>'))
  assert.ok(response.body.body.includes('专项合规报告'))
})

await test('POST /api/report 生成 Markdown 与 docx', async () => {
  const md = await call('POST', '/api/report', { text: '全网最好', format: 'markdown', template: 'brief' })

  assert.equal(md.body.format, 'markdown')
  assert.ok(md.body.body.includes('内容合规检测报告'))

  const docx = await call('POST', '/api/report', { text: '全网最好', format: 'docx' })

  assert.equal(docx.body.format, 'docx')
  assert.ok(docx.body.body.length > 100, 'docx base64 不应为空')
})

await test('POST /api/report/download 直接下载 docx', async () => {
  const res = makeRes()

  await routes[0].handler(makeReq('POST', '/api/report/download', { text: '全网最好', format: 'docx' }), res)

  assert.equal(res.statusCode, 200)
  assert.ok(res.headers['content-disposition'].includes('.docx'))
  assert.ok(res.headers['content-type'].includes('wordprocessingml'))
})

await test('未知接口 404', async () => {
  const response = await call('GET', '/api/nothing')

  assert.equal(response.status, 404)
})

await test('check_article 工具能跑通并返回可读报告', async () => {
  const result = await tools[0].execute({ text: '这是全网最好的产品，稳赚不赔' })

  assert.ok(result.report.includes('高危'))
  assert.ok(result.score <= 100)
  assert.ok(result.hits.length >= 2)

  const rendered = tools[0].output.render({}, result)

  assert.equal(rendered[0].type, 'text')
  assert.ok(rendered[0].text.includes('合规分'))
})

await test('check_article 工具 format=html 返回可交付报告', async () => {
  const result = await tools[0].execute({ text: '全网最好，稳赚不赔', format: 'html', theme: 'warm', subject: '测评稿' })

  assert.ok(result.html.includes('<!doctype html>'), '应返回 html 字段')
  assert.ok(result.markdown.includes('内容合规检测报告'), '应同时返回 markdown')
  assert.ok(result.report.includes('<!doctype html>'), 'format=html 时 report 也应是 html')
  assert.ok(result.report.includes('测评稿'), '抬头 subject 应套用')
})

await test('工具参数为空时给出明确错误', async () => {
  await assert.rejects(() => tools[0].execute({ text: '' }), /正文为空/)
})

console.log(`\n通过 ${passed} 项\n`)
