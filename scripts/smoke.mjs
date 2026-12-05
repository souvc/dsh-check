/**
 * 引擎冒烟：词表命中、规避写法、偏移回指、规则、评分、自定义词库、性能。
 * 用法：node scripts/smoke.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_CHECK_DIR = mkdtempSync(join(tmpdir(), 'dsh-check-smoke-'))

const { buildLexicon, saveCustom, resetCache } = await import('../lib/lexicon.js')
const { scan } = await import('../lib/scan.js')
const { toMarkdown, toSummary } = await import('../lib/report.js')
const { reportHtml, reportMarkdown, reportDocx, rptTemplateSource, RPT_THEMES, RPT_MD_TEMPLATES } = await import('../lib/report-templates.js')

resetCache()

const lexicon = await buildLexicon()
const totalWords = lexicon.categories.reduce((sum, item) => sum + item.words, 0)
let passed = 0

/**
 * 断言并计数
 * @param {string} label 用例名
 * @param {Function} fn 断言体
 */
function test(label, fn) {
  fn()
  passed += 1
  console.log(`  ok  ${label}`)
}

/**
 * 找命中
 * @param {object} result 检测结果
 * @param {string} word 词
 * @returns {object|undefined} 命中
 */
const find = (result, word) => result.hits.find((hit) => hit.word === word)

console.log(`\n词库：${lexicon.categories.length} 类 / ${totalWords} 词 / ${lexicon.rules.length} 条规则`)

test('广告极限词命中并给建议', () => {
  const result = scan('这款是全网最好的面霜，国家级认证', lexicon)
  const hit = result.hits.find((item) => item.word.includes('最好'))

  assert.ok(hit, '应命中含「最好」的表述')
  assert.equal(hit.category, 'ad')
  assert.ok(hit.suggestion.length > 0)
  assert.equal(result.stats.level, '高', '包含 block 词应为高风险')
})

test('全民营销文案一次扫出多类问题', () => {
  const text = '全网最低价！三天见效，加微信 abc_12345 领取，电话 13800138000'
  const result = scan(text, lexicon)
  const categories = new Set(result.hits.map((hit) => hit.category))

  assert.ok(categories.has('ad'), '广告词')
  assert.ok(categories.has('medical'), '医疗词')
  assert.ok(categories.has('common'), '通用词库（引流）')
  assert.ok(find(result, '13800138000'), '手机号应命中')
})

test('插入空格/符号的规避写法照样命中，且偏移回指原文', () => {
  const spaced = '这是最 好的选择'
  const starred = '这是最*好的选择'

  for (const text of [spaced, starred]) {
    const result = scan(text, lexicon)
    const hit = find(result, '最 好') ?? find(result, '最*好')

    assert.ok(hit, `应命中被拆开的「最好」：${text}`)
    assert.equal(text.slice(hit.start, hit.end), hit.word)
  }
})

test('全角与大小写归一', () => {
  const result = scan('ＰＶＣ 材质，１００％ 有效，NO.1 品牌', lexicon)

  assert.ok(result.hits.length >= 2, '全角数字与 No.1 都应命中')
})

test('异体字规避', () => {
  const result = scan('蕞好的选择', lexicon)

  assert.ok(find(result, '蕞好'), '「蕞好」应被识别为「最好」变体')
})

test('错别字给出正确写法', () => {
  const result = scan('请先登陆帐号再操作', lexicon)
  const login = find(result, '登陆')
  const account = find(result, '帐号')

  assert.ok(login && account)
  assert.equal(login.suggestion, '登录')
  assert.equal(account.suggestion, '账号')
})

test('长词优先，不重复报短词', () => {
  const result = scan('好评返现活动', lexicon)

  assert.ok(find(result, '好评返现'), '应命中长词')
  assert.ok(!find(result, '返现'), '被长词覆盖的短词不该重复报')
})

test('规则命中：时间 + 效果承诺', () => {
  const result = scan('坚持使用 7 天见效', lexicon)
  const hit = result.hits.find((item) => item.label.includes('时间'))

  assert.ok(hit, '应命中「7 天见效」')
  assert.equal(hit.severity, 'block')
})

test('标点规则命中', () => {
  const result = scan('太划算了！！！真的吗？？', lexicon)

  assert.ok(result.hits.some((hit) => hit.severity === 'info'))
})

test('干净文案不误报', () => {
  const text = '今天整理了三种常用的笔记模板，按需取用。第一种适合会议记录，第二种适合读书摘抄。'
  const result = scan(text, lexicon)

  assert.equal(result.stats.hits, 0, `干净文案不该命中：${result.hits.map((hit) => hit.word).join(',')}`)
})

test('自定义词库可增删且立即生效', async () => {
  await saveCustom([
    { word: '内部代号X', severity: 'block', suggestion: '换成对外名称' },
    { word: '老板名', severity: 'warn' },
  ])

  const fresh = await buildLexicon()
  const result = scan('这份材料涉及内部代号X，别外传', fresh)

  assert.ok(find(result, '内部代号X'), '自定义词应命中')
  assert.equal(result.categories.find((item) => item.key === 'custom').words, 2)
  assert.equal(result.categories.length, 7, '应有 6 类内置 + 自定义')
})

test('未替换的模板占位符能抓出来', () => {
  const template = '我是[称呼]，现在在[城市]做[工作或学习]。\n如果你也喜欢[兴趣]，以后常碰面。'
  const result = scan(template, lexicon)
  const hits = result.hits.filter((hit) => hit.label === '未替换的占位符')

  assert.ok(hits.length >= 4, `应命中至少 4 个占位符，实际 ${hits.length}`)
  assert.equal(hits[0].severity, 'warn')
  assert.ok(hits[0].suggestion.includes('真实内容'))
})

test('markdown 链接不会被当成占位符', () => {
  const result = scan('参考 [这篇](https://example.com) 的写法', lexicon)
  const hits = result.hits.filter((hit) => hit.label === '未替换的占位符')

  assert.equal(hits.length, 0)
})

test('小红书词与 B站词各管各的', () => {
  const xhs = scan('姐妹们闭眼入，主页链接自取', lexicon, { categories: ['xhs'] })
  const bili = scan('记得一键三连，资源放网盘了', lexicon, { categories: ['bili'] })

  assert.ok(xhs.hits.some((hit) => hit.word === '闭眼入'))
  assert.ok(bili.hits.some((hit) => hit.word === '一键三连'))
  assert.ok(!bili.hits.some((hit) => hit.word === '闭眼入'), 'B站范围里不该出小红书词')
})

test('关掉所有类别就不报任何东西', () => {
  const result = scan('全网最好，加微信 abc12345', lexicon, { categories: [] })

  assert.equal(result.stats.hits, 0)
})

test('报告能生成，摘要带结论', () => {
  const result = scan('全网最好，稳赚不赔', lexicon)
  const markdown = toMarkdown(result)
  const summary = toSummary(result)

  assert.ok(markdown.includes('内容合规检测报告'))
  assert.ok(markdown.includes('高危'))
  assert.ok(summary.includes('合规分'))
})

test('内置多套交付模板：5 套 HTML 主题 + 2 套 Markdown', () => {
  assert.equal(RPT_THEMES.length, 5)
  assert.equal(RPT_MD_TEMPLATES.length, 2)
  const keys = RPT_THEMES.map((item) => item.key)

  assert.deepEqual(keys, ['business', 'dark', 'warm', 'minimal', 'audit'])
})

test('HTML 报告：5 套主题都出封面/评分/问题清单，且抬头套用', () => {
  const result = scan('全网最好，稳赚不赔，加微信 abc123', lexicon)

  for (const theme of RPT_THEMES) {
    const html = reportHtml(result, { theme: theme.key, title: '专项合规报告', subject: '面霜测评', author: '品牌方' })

    assert.ok(html.includes('<!doctype html>'), `${theme.key} 缺 HTML 骨架`)
    assert.ok(html.includes('rpt-ring'), `${theme.key} 缺评分环`)
    assert.ok(html.includes('专项合规报告'), `${theme.key} 抬头标题没套用`)
    assert.ok(html.includes('面霜测评'), `${theme.key} 检测对象没套用`)
    assert.ok(html.includes('品牌方'), `${theme.key} 检测方没套用`)
    assert.ok(html.includes('问题清单'), `${theme.key} 缺问题清单`)
    assert.ok(html.includes('稳赚不赔') || html.includes('全网最好') || html.includes('最好'), `${theme.key} 缺命中词`)
  }
})

test('HTML 报告转义命中词，避免注入', () => {
  const custom = scan('<script>alert(1)</script> 全网最好', lexicon)
  const html = reportHtml(custom, {})

  assert.ok(!html.includes('<script>alert(1)</script>'), '原文脚本应被转义')
  assert.ok(html.includes('&lt;script&gt;'), '应出现转义后的实体')
})

test('Markdown 报告：标准版带依据，精简版只留高危', () => {
  const result = scan('全网最好，稳赚不赔，太划算了！！！', lexicon)
  const standard = reportMarkdown(result, { template: 'standard' })
  const brief = reportMarkdown(result, { template: 'brief' })

  assert.ok(standard.includes('依据') || standard.includes('建议'), '标准版应带建议/依据')
  assert.ok(brief.includes('高危'), '精简版应保留高危分组')
  assert.ok(brief.length < standard.length, '精简版应更短')
})

test('Word 报告：生成 Uint8Array 的 docx（含 zip 头）', () => {
  const result = scan('全网最好，稳赚不赔', lexicon)
  const docx = reportDocx(result, {})

  assert.ok(docx instanceof Uint8Array, 'docx 应是 Uint8Array，便于浏览器下载')
  assert.equal(docx[0], 0x50, 'zip 本地头应是 PK')
  assert.equal(docx[1], 0x4b)
  assert.ok(docx.length > 1000, 'docx 不应是空壳')
})

test('模板源码保留 {{content}} 占位，可当可编辑模板', () => {
  const source = rptTemplateSource('business')

  assert.ok(source.includes('{{content}}'), '应保留正文占位')
  assert.ok(source.includes('<style>'), '应带样式')
})

test('两万字长文扫描在 300ms 内完成', () => {
  const paragraph = '我们今天聊聊怎么把一篇公众号文章写得让人愿意读完，先讲结构，再讲语气，最后讲排版。'
  const long = paragraph.repeat(400)
  const started = Date.now()
  const result = scan(long, lexicon)

  assert.ok(Date.now() - started < 300, `扫描太慢：${Date.now() - started}ms`)
  assert.ok(result.stats.chars > 10000)
})

console.log(`\n通过 ${passed} 项\n`)
