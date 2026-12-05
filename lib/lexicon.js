/**
 * @description: 词库装配（Host 侧）：从磁盘读词表 JSON，加自定义词库，按类别组合缓存。
 *   自定义词存在 $DSH_HOME/check/custom.json，插件升级不会覆盖。
 *   装配逻辑本身在 assemble.js，浏览器半片用同一份，两边结果必须一致。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { assembleLexicon, CATEGORY_KEYS, SEVERITIES } from './assemble.js'

/** 词库目录 */
const DICT_DIR = new URL('./dict/', import.meta.url)

export { CATEGORY_KEYS, SEVERITIES }

/** 内置词库缓存（进程内只读一次盘） */
let builtin = null

/**
 * 插件数据目录
 * @returns {string} 绝对路径
 */
export function dataDir() {
  if (process.env.DSH_CHECK_DIR) return process.env.DSH_CHECK_DIR

  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')

  return path.join(home, 'check')
}

/** 自定义词库文件 */
const customFile = () => path.join(dataDir(), 'custom.json')

/**
 * 读入全部内置词库
 * @returns {Promise<Array<object>>} 类别
 */
async function readBuiltin() {
  if (builtin) return builtin

  const list = []

  for (const key of CATEGORY_KEYS) {
    list.push(JSON.parse(await readFile(new URL(`${key}.json`, DICT_DIR), 'utf8')))
  }

  builtin = list

  return builtin
}

/**
 * 读自定义词库（文件坏了当空，不让插件挂掉）
 * @returns {Promise<Array<{word: string, severity: string, suggestion: string, note: string}>>} 词条
 */
export async function readCustom() {
  try {
    const data = JSON.parse(await readFile(customFile(), 'utf8'))
    const words = Array.isArray(data?.words) ? data.words : []

    return words
      .filter((item) => item && typeof item.word === 'string' && item.word.trim())
      .map((item) => ({
        word: item.word.trim(),
        severity: SEVERITIES.includes(item.severity) ? item.severity : 'warn',
        suggestion: typeof item.suggestion === 'string' ? item.suggestion : '',
        note: typeof item.note === 'string' ? item.note : '',
      }))
  } catch {
    return []
  }
}

/**
 * 覆盖写入自定义词库
 * @param {Array<{word: string, severity?: string, suggestion?: string, note?: string}>} words 词条
 * @returns {Promise<Array<object>>} 归一化后的词条
 */
export async function saveCustom(words) {
  const seen = new Set()
  const clean = []

  for (const item of words ?? []) {
    const word = String(item?.word ?? '').trim()

    if (!word || word.length > 30 || seen.has(word)) continue

    // 词里不能带空白与控制字符，否则拼进 AC/正则都会出问题；中文标点允许
    if (/[\s\u0000-\u001f]/.test(word)) continue

    seen.add(word)
    clean.push({
      word,
      severity: SEVERITIES.includes(item?.severity) ? item.severity : 'warn',
      suggestion: String(item?.suggestion ?? '').slice(0, 60),
      note: String(item?.note ?? '').slice(0, 120),
    })

    if (clean.length >= 2000) break
  }

  await mkdir(dataDir(), { recursive: true })
  await writeFile(customFile(), `${JSON.stringify({ words: clean }, null, 2)}\n`, 'utf8')

  resetLexiconCache()

  return clean
}

/** 装配结果缓存：类别组合 → 词库对象（对象身份稳定，scan 的自动机缓存才有意义） */
const LEXICON_CACHE = new Map()

/**
 * 装配扫描用的词条与规则
 * @param {string[]=} keys 选中的类别，缺省全部
 * @returns {Promise<{ entries: object[], rules: object[], categories: object[] }>} 装配结果
 */
export function buildLexicon(keys) {
  const signature = keys?.length ? [...keys].sort().join(',') : '*'
  const cached = LEXICON_CACHE.get(signature)

  if (cached) return cached

  const task = (async () => assembleLexicon(await readBuiltin(), await readCustom(), keys))()

  LEXICON_CACHE.set(signature, task)

  return task
}

/** 词库内容变了就扔掉缓存 */
export function resetLexiconCache() {
  LEXICON_CACHE.clear()
}

/** 自检用：清掉内存里的词库 */
export function resetCache() {
  builtin = null
  LEXICON_CACHE.clear()
}
