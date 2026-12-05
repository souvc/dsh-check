/**
 * 生成浏览器半片 client.js：把 lib/ 的引擎与 lib/dict 的词库原样内联进 client/ui.js。
 * 不做打包器，只做「去 ESM 语法 + 拼接」，所以宿主和浏览器跑的是同一份算法。
 *
 * 用法：node scripts/build-client.mjs [--check]
 *   --check 只对比，不写盘；不一致时退出码 1（自检用）
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const checkOnly = process.argv.includes('--check')

/** 按顺序内联的引擎模块（后者依赖前者） */
const ENGINE_FILES = ['lib/normalize.js', 'lib/scan.js', 'lib/report.js', 'lib/report-templates.js', 'lib/assemble.js']

/** 内置词库顺序 */
const DICT_KEYS = ['common', 'sensitive', 'xhs', 'ad', 'medical', 'bili']

/**
 * 去掉 ESM 语法：import 整行删掉，export 关键字去掉
 * @param {string} code 源码
 * @returns {string} 可直接放在函数体里的脚本
 */
function stripModuleSyntax(code) {
  return code
    .replace(/^import\s+[^;\n]+from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function|const|let|var|class)/gm, '')
    .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, '')
}

const engine = []

for (const file of ENGINE_FILES) {
  const code = stripModuleSyntax(await readFile(join(root, file), 'utf8')).trim()

  engine.push(`    /* ---- ${file} ---- */\n${code.replace(/^/gm, '    ')}`)
}

const dicts = []

for (const key of DICT_KEYS) {
  dicts.push(JSON.parse(await readFile(join(root, 'lib/dict', `${key}.json`), 'utf8')))
}

const ui = (await readFile(join(root, 'client/ui.js'), 'utf8')).trimEnd()

const output = `/**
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

${engine.join('\n\n')}

    /* ================= 词库（构建时从 lib/dict/ 内联） ================= */

    const BUILTIN_DICTS = ${JSON.stringify(dicts, null, 2).replace(/\n/g, '\n    ')}

${ui}
  },
})
`

const target = join(root, 'client.js')
const current = await readFile(target, 'utf8').catch(() => '')

if (checkOnly) {
  if (current !== output) {
    console.error('client.js 与源文件不一致，请执行 npm run build')
    process.exit(1)
  }

  console.log('client.js 已是最新')
} else {
  await writeFile(target, output, 'utf8')
  console.log(`client.js 已生成：${output.length} 字节 / ${output.split('\n').length} 行`)
}
