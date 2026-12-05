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
export function normalize(text) {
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
export function sentenceAt(source, start, end, limit = 90) {
  let left = start
  let right = end

  while (left > 0 && !BOUNDARY.test(source[left - 1]) && start - left < limit) left -= 1
  while (right < source.length && !BOUNDARY.test(source[right]) && right - end < limit) right += 1

  const before = source.slice(Math.max(0, start - 18), start)
  const after = source.slice(end, Math.min(source.length, end + 18))

  return { text: source.slice(left, right).trim(), before, after }
}
