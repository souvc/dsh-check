/**
 * @description: Host 半片：注册 /check/api/* 路由，并把检测能力挂成 agent 工具 check_article。
 *
 *   GET    /check/api/meta            → 类别清单、词量、版本
 *   POST   /check/api/scan            → { text, categories?, minSeverity? } 检测
 *   GET    /check/api/dict?category=  → 某一类的词表（面板「词典」用）
 *   GET    /check/api/custom          → 自定义词库
 *   POST   /check/api/custom          → 整体覆盖；只传 { word } 则追加
 *   DELETE /check/api/custom?word=    → 删一个；不带 word 清空
 *
 * 全部本地计算，不联网、不上传正文。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildLexicon, dataDir, readCustom, resetLexiconCache, saveCustom, SEVERITIES } from './lib/lexicon.js'
import { scan } from './lib/scan.js'
import { toMarkdown, toSummary } from './lib/report.js'
import { renderReport, reportHtml, reportMarkdown, RPT_THEMES, RPT_MD_TEMPLATES } from './lib/report-templates.js'

/** 插件包名（路由段与 Client 模块 id 共用） */
export const name = 'dsh-check'

/** 路由前缀 */
const ROUTE_PREFIX = '/check'

/** 单次检测的正文上限（字） */
const MAX_CHARS = 60_000

/** 请求体上限（字节） */
const MAX_BODY = 2 * 1024 * 1024

/** 合法主题 / Markdown 模板 key */
const THEME_KEYS = RPT_THEMES.map((item) => item.key)
const MD_KEYS = RPT_MD_TEMPLATES.map((item) => item.key)

/** 包信息：版本号给面板页脚显示（同步读，避免顶层 await 影响加载器） */
let pkg = { version: '0.0.0' }

try {
  pkg = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'))
} catch {
  // 打包后读不到 package.json 也不影响功能
}

/**
 * 写 JSON 响应
 * @param {import('node:http').ServerResponse} res 响应
 * @param {number} status 状态码
 * @param {unknown} body 响应体
 */
function sendJson(res, status, body) {
  const payload = JSON.stringify(body)

  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/**
 * 旧版鉴权钩子：DSH < 0.2.2-rc.2 走 connection.requestRejection，
 * 新版由 webServer.register({ auth }) 在准入阶段鉴权。
 * @param {import('@deepseek-ai/cordis').Context} ctx Cordis 上下文
 * @returns {((req: import('node:http').IncomingMessage) => number|undefined)|null} 旧版鉴权函数
 */
function legacyRejection(ctx) {
  const connection = ctx.get('connection')
  const requestRejection = connection?.requestRejection

  if (typeof requestRejection !== 'function') return null

  return (req) => requestRejection.call(connection, { headers: req.headers })
}

/**
 * 读 JSON 请求体
 * @param {import('node:http').IncomingMessage} req 请求
 * @param {number=} limit 上限字节
 * @returns {Promise<Record<string, unknown>>} 解析结果
 */
async function readJson(req, limit = MAX_BODY) {
  const chunks = []
  let size = 0

  for await (const chunk of req) {
    size += chunk.length

    if (size > limit) throw new Error('请求体过大，请分段检测')

    chunks.push(chunk)
  }

  if (!chunks.length) return {}

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('请求体不是合法 JSON')
  }
}

/**
 * 跑一次检测
 * @param {string} text 正文
 * @param {{categories?: string[], minSeverity?: string}} options 选项
 * @returns {Promise<object>} 结果
 */
async function detect(text, options = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('正文为空')
  if (text.length > MAX_CHARS) throw new Error(`正文太长了：${text.length} 字，上限 ${MAX_CHARS}`)

  const lexicon = await buildLexicon(options.categories)
  const result = scan(text, lexicon, {
    categories: options.categories,
    minSeverity: options.minSeverity,
  })

  return { ...result, report: toMarkdown(result), summary: toSummary(result) }
}

/**
 * 生成可交付报告：按格式/主题套用模板
 * @param {object} result 检测结果
 * @param {{format?: string, theme?: string, template?: string, title?: string, subject?: string, author?: string, date?: string}} options 选项
 * @returns {{format: string, body: string|Uint8Array, mime: string, ext: string}} 报告
 */
function buildDeliverable(result, options = {}) {
  const format = options.format ?? 'html'
  const meta = {
    theme: THEME_KEYS.includes(options.theme) ? options.theme : 'business',
    template: MD_KEYS.includes(options.template) ? options.template : 'standard',
    title: typeof options.title === 'string' ? options.title : undefined,
    subject: typeof options.subject === 'string' ? options.subject : undefined,
    author: typeof options.author === 'string' ? options.author : undefined,
    date: typeof options.date === 'string' ? options.date : undefined,
  }

  if (format === 'docx') {
    const bytes = renderReport(result, 'docx', meta)

    return { format, body: Buffer.from(bytes), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' }
  }

  if (format === 'markdown' || format === 'md') {
    return { format: 'markdown', body: reportMarkdown(result, meta), mime: 'text/markdown; charset=utf-8', ext: 'md' }
  }

  return { format: 'html', body: reportHtml(result, meta), mime: 'text/html; charset=utf-8', ext: 'html' }
}

/**
 * 注册 HTTP 路由
 * @param {import('@deepseek-ai/cordis').Context} ctx Cordis 上下文
 */
function registerRoutes(ctx) {
  const rejectLegacy = legacyRejection(ctx)

  const handler = async (req, res) => {
    try {
      const rejection = rejectLegacy?.(req)

      if (rejection) {
        sendJson(res, rejection, { error: '未授权' })
        return
      }

      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const rest = url.pathname.slice(ROUTE_PREFIX.length)
      const method = (req.method ?? 'GET').toUpperCase()

      if (rest === '/api/meta') {
        const lexicon = await buildLexicon()

        sendJson(res, 200, {
          version: pkg.version,
          dataDir: dataDir(),
          severities: SEVERITIES,
          categories: lexicon.categories,
          totals: {
            words: lexicon.categories.reduce((sum, item) => sum + item.words, 0),
            rules: lexicon.rules.length,
          },
          themes: RPT_THEMES,
          mdTemplates: RPT_MD_TEMPLATES,
        })
        return
      }

      if (rest === '/api/report' || rest === '/api/report/download') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: '只支持 POST' })
          return
        }

        const body = await readJson(req)
        const lexicon = await buildLexicon(body.categories)
        const result = scan(body.text, lexicon, {
          categories: Array.isArray(body.categories) ? body.categories : undefined,
          minSeverity: SEVERITIES.includes(body.minSeverity) ? body.minSeverity : undefined,
        })
        const made = buildDeliverable(result, {
          format: body.format,
          theme: body.theme,
          template: body.template,
          title: body.title,
          subject: body.subject,
          author: body.author,
          date: body.date,
        })

        if (rest === '/api/report') {
          sendJson(res, 200, {
            format: made.format,
            ext: made.ext,
            body: typeof made.body === 'string' ? made.body : made.body.toString('base64'),
            summary: toSummary(result),
          })
          return
        }

        const stamp = new Date().toISOString().slice(0, 10)
        const download = made.format === 'docx' ? 'check-report' : `check-report-${stamp}.${made.ext}`
        const bytes = Buffer.isBuffer(made.body) ? made.body : Buffer.from(made.body, 'utf8')

        res.writeHead(200, {
          'content-type': made.mime,
          'content-disposition': `attachment; filename="${download}"; filename*=UTF-8''${encodeURIComponent(`合规检测报告-${stamp}.${made.ext}`)}`,
          'content-length': bytes.length,
          'cache-control': 'no-store',
        })
        res.end(bytes)
        return
      }

      if (rest === '/api/scan') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: '只支持 POST' })
          return
        }

        const body = await readJson(req)
        const result = await detect(body.text, {
          categories: Array.isArray(body.categories) ? body.categories : undefined,
          minSeverity: SEVERITIES.includes(body.minSeverity) ? body.minSeverity : undefined,
        })

        sendJson(res, 200, result)
        return
      }

      if (rest === '/api/dict') {
        const key = url.searchParams.get('category') ?? ''
        const lexicon = await buildLexicon()

        if (!lexicon.categories.some((item) => item.key === key)) {
          sendJson(res, 404, { error: '没有这个类别' })
          return
        }

        const words = lexicon.entries
          .filter((entry) => entry.category === key)
          .map((entry) => ({
            word: entry.word,
            severity: entry.severity,
            suggestion: entry.suggestion ?? '',
            note: entry.note ?? '',
          }))

        sendJson(res, 200, { category: key, words })
        return
      }

      if (rest === '/api/custom') {
        if (method === 'GET') {
          sendJson(res, 200, { words: await readCustom() })
          return
        }

        if (method === 'DELETE') {
          const word = (url.searchParams.get('word') ?? '').trim()
          const current = await readCustom()
          const next = word ? current.filter((item) => item.word !== word) : []

          sendJson(res, 200, { words: await saveCustom(next) })
          return
        }

        if (method !== 'POST') {
          sendJson(res, 405, { error: '只支持 GET / POST / DELETE' })
          return
        }

        const body = await readJson(req)
        let words

        if (Array.isArray(body.words)) {
          words = body.words
        } else if (typeof body.word === 'string') {
          words = [...(await readCustom()), { word: body.word, severity: body.severity, suggestion: body.suggestion, note: body.note }]
        } else {
          sendJson(res, 400, { error: '传 { words: [...] } 或 { word: "..." }' })
          return
        }

        sendJson(res, 200, { words: await saveCustom(words) })
        return
      }

      sendJson(res, 404, { error: '接口不存在' })
    } catch (error) {
      if (res.headersSent) {
        res.end()
        return
      }

      ctx.logger?.warn?.(`[check] 路由异常：${error?.message ?? error}`)
      sendJson(res, 400, { error: String(error?.message ?? error) })
    }
  }

  // auth: 'required' —— 新版 WebServer 在准入阶段鉴权（旧版忽略，由 legacy 钩子兜底）
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler, auth: 'required' }),
    'dsh-check: /check routes',
  )
}

/**
 * 注册 agent 工具：模型可以直接在会话里调用检测
 * @param {import('@deepseek-ai/cordis').Context} ctx Cordis 上下文
 */
function registerTool(ctx) {
  ctx.tools.register({
    name: 'check_article',
    description:
      '检测中文文案的合规风险：通用风险（微信号/手机号/二维码/站外链接、模板里未替换的占位符、错别字与标点）、敏感/灰产词、小红书限流词、广告法极限词与金融/教育行业承诺、医疗与化妆品越界宣称、B站社区规则。返回命中位置、严重度与替换建议，适合在发布公众号/小红书/抖音/B站内容前自查。',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: '要检测的正文，支持 Markdown；标题和正文一起传效果最好',
        },
        categories: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['common', 'sensitive', 'xhs', 'ad', 'medical', 'bili', 'custom'],
          },
          description: '只查这些类别，缺省全查',
        },
        minSeverity: {
          type: 'string',
          enum: ['block', 'warn', 'info'],
          description: '最低严重度：block 只看高危，warn 看高危+建议，info 全都要（默认）',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'html'],
          description: 'report 字段的排版：markdown 纯文本（默认）或 html 可交付报告',
        },
        theme: {
          type: 'string',
          enum: THEME_KEYS,
          description: 'html 报告主题，默认 business 商务蓝；可选 dark/warm/minimal/audit',
        },
        title: { type: 'string', description: '报告标题，缺省「内容合规检测报告」' },
        subject: { type: 'string', description: '检测对象名称，写在报告抬头' },
        author: { type: 'string', description: '检测方名称，写在报告抬头' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          report: { type: 'string' },
          summary: { type: 'string' },
          score: { type: 'number' },
          level: { type: 'string' },
          stats: { type: 'object', additionalProperties: true },
          hits: { type: 'array', items: { type: 'object', additionalProperties: true } },
          markdown: { type: 'string' },
          html: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value?.summary ?? '检测失败' }],
    },
    async execute(args) {
      const result = await detect(args?.text, {
        categories: Array.isArray(args?.categories) ? args.categories : undefined,
        minSeverity: SEVERITIES.includes(args?.minSeverity) ? args.minSeverity : undefined,
      })

      const meta = { theme: args?.theme, title: args?.title, subject: args?.subject, author: args?.author }
      const wantHtml = args?.format === 'html'
      const formatted = wantHtml ? reportHtml(result, meta) : reportMarkdown(result, meta)

      return {
        report: formatted,
        summary: result.summary,
        score: result.stats.score,
        level: result.stats.level,
        stats: result.stats,
        hits: result.hits,
        markdown: reportMarkdown(result, meta),
        html: reportHtml(result, meta),
      }
    },
  })
}

/**
 * 插件入口
 * @param {import('@deepseek-ai/cordis').Context} ctx Cordis 上下文
 */
export function apply(ctx) {
  registerRoutes(ctx)

  // 工具服务可能没装（headless / 精简组装），有就注册，没有不影响面板
  ctx.inject(['tools'], (scope) => registerTool(scope))

  ctx.effect(
    () => () => resetLexiconCache(),
    'dsh-check: lexicon cache reset',
  )
}

/** 依赖 Web 承载服务：没有它插件保持不激活 */
export const inject = ['webServer']
