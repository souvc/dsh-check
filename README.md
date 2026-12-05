# 内容合规检测 · dsh-check

[![CI](https://github.com/souvc/dsh-check/actions/workflows/ci.yml/badge.svg)](https://github.com/souvc/dsh-check/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

发之前扫一遍：通用风险、敏感/灰产词、小红书限流词、广告法极限词与行业承诺、医疗与化妆品宣称、B 站规则，外加模板里没替换的占位符。左边贴文案，右边标出位置、给替换建议，能改的直接一键替换。

**检测全在浏览器本地跑**：词库和引擎随插件内联，不调接口、不联网，正文不出本机。点「立即检测」一定有结果，不会因为登录态或路由问题没反应。

![面板](docs/screenshot.png)

**目录**：[30 秒上手](#30-秒上手) · [面板里有什么](#面板里有什么) · [能查什么](#能查什么) · [可交付报告模板](#可交付报告模板) · [让模型自己查](#让模型自己查) · [接口](#接口) · [目录](#目录) · [自检](#自检) · [说几句实在话](#说几句实在话) · [更新](#更新) · [反馈与参与](#反馈与参与)

## 30 秒上手

1. 装到自己的 profile：`plugin_manager action: install_bundle target: D:\workgithub\deepseek-harness\dsh-check`
2. 侧边栏点「**合规检测**」，把要发的文案粘进左边（标题、正文、话题标签一起）。
3. 边打边扫，右边实时出结果；点某条命中会跳回左侧原文并选中。
4. 要改的地方按建议改，错别字和自定义词可以点「一键替换可改项」。
5. 改完点「复制报告」，把检测结论贴进审稿单，或者直接发。

环境要求：Node 20 以上（CI 在 20 / 22 上各跑一遍）。插件零运行时依赖，不需要 `npm install`。

手动装也行：在 profile 的 `package.json` 里加 `"dsh-check": "link:D:/workgithub/deepseek-harness/dsh-check"`，把它加进 `dsh.profile.bundles`，然后 `dsh plugin add` 或 `pnpm install`。

## 面板里有什么

- **检测范围按类别开关**：只发小红书就关掉 B 站，只写图文就关掉医疗；关掉后结果立刻重算。
- **严​格度三档**：全部问题 / 高危+建议 / 只看高危。急着发就看最高危那几条。
- **问题列表**：同一个词的多处出现合并成一条；同类规则命中（比如 11 个没替换的占位符）也收成一条，用「第 2 处 / 第 3 处」逐个跳。标出类别、依据、改写建议。
- **全文高亮**：一眼看清句子里哪里出问题，红=高危、黄=建议、灰虚线下划线=排版提示。
- **报告**：Markdown 格式，带结论、合规分、逐步命中清单，能直接复制走。
- **自定义词库**：公司禁用词、竞品名、老板不让说的词；一行一个，支持「词 => 换成什么」；存本机 `~/.dsh/check/custom.json`。
- **内置词表可查**：词库弹层里能按类别翻词、搜词，知道到底在拦什么。
- **草稿自动留**：关掉面板再回来，正文还在。

左边贴原文，右边按「问题 / 全文高亮 / 报告」三个页签给结果，命中处直接标在句子里：

![全文高亮](docs/screenshot-mark.png)

## 能查什么

| 类别 | 词数 | 规则 | 典型命中 |
| --- | --- | --- | --- |
| 通用词库 `common` | 117 | 10 | 微信号、二维码、私信我、手机号、`[称呼]` 占位符、错别字与标点 |
| 敏感词 `sensitive` | 71 | 1 | 刷单、高仿、代购、招商、赌博、资金盘、好评返现 |
| 小红书词 `xhs` | 55 | 2 | 闭眼入、绝绝子、天花板、关注不迷路、评论区扣 1、主页链接自取 |
| 广告词 `ad` | 179 | 7 | 国家级、最佳、第一品牌、全网最低价、稳赚不赔、保过、通过率 99% |
| 医疗词 `medical` | 73 | 2 | 治疗、根治、抗癌、祛斑、美白、减肥、三天见效、治愈率 |
| B站词 `bili` | 34 | 2 | 一键三连、搬运、网盘链接、磁力、恰饭不标注、拉踩引战 |
| 自定义 `custom` | — | — | 你自己加的，默认高危 |

合计 529 个词、24 条规则，是**人工挑过的核心词表**，不是从网上扒的十几万条大杂烩——那类词库里一半是「最近」「第一次」这种误报源。判定口径按《广告法》第九条、第十七条、第二十四条、第二十五条，以及小红书/抖音的常见限流规则来写，每条命中都带依据说明。

### 规避写法也认

- 中间插空格、`*`、`·`、下划线：`最 好`、`最*好` 一样命中；
- 全角字母数字：`１００％`、`ＮＯ.1`；
- 异体字/繁体：`蕞好`、`極品`、`國家級`；
- 零宽字符、全角空格。

命中位置有偏移映射，报告和高亮指回的都是原文的真实位置，不是归一化后的假位置。

## 可交付报告模板

检测完不止能复制一段 Markdown。报告页签现在是一套**能直接交付客户的模板系统**：选主题、填抬头、看预览、导出文件，都在面板里完成，正文依旧不出本机。

![商务蓝报告](docs/screenshot-report.png)

### 内置 5 套模板

| 主题 | 风格 | 适合场景 |
| --- | --- | --- |
| **商务蓝** | 藏青封面 + 评分环 + 白底清单 | 正式交付客户、发给负责人 |
| **科技深色** | 深底霓虹强调 | 技术团队内部同步 |
| **暖橙活力** | 橙红渐变封面 | 自媒体、营销稿复盘 |
| **极简留白** | 黑白细线、衬线标题、无圆角 | 打印、归档 |
| **审计留痕** | 表格密集、配色克制 | 逐条审稿、留档追溯 |

每套都是完整单文件：封面（标题 / 检测对象 / 检测方 / 时间）+ 合规分评分环 + 一句话结论 + 统计卡 + 检测范围 + 按严重度分组的问题清单（原文 / 建议 / 依据 / 出现次数）+ 免责声明。同一词多处命中会合并成一条并标 `×N`，和面板口径一致。

### 怎么用

1. 切到「报告」页签，先在「模板」那行点一个主题（5 个小色块）；
2. 下面三个输入框填**报告标题 / 检测对象 / 检测方**，留空就用默认值；改动实时生效，下次导出直接用；
3. 点「**预览**」在弹层里看排版好的 HTML 报告，满意就点「下载 HTML」；
4. 或直接点工具条的「**HTML** / **Word** / **Markdown**」下载对应文件，「复制」则复制 Markdown 文本。

HTML 是单文件（样式内联），浏览器打开后 `Ctrl+P` 就能存成 PDF；Word 是真正可编辑的 `.docx`，能继续改抬头和措辞；抬头信息只存本机 `localStorage`。

### 给模型和接口用

`check_article` 工具新增 `format`（`html`/`markdown`）、`theme`、`title`、`subject`、`author` 参数，返回结果里同时带 `html` 和 `markdown` 两个字段：

```
check_article(text: "...", format: "html", theme: "business", subject: "公众号推文")
```

Host 侧也加了两个接口：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/check/api/report` | `{ text, format, theme, template, title, subject, author }` → `{ format, ext, body, summary }`（docx 的 body 是 base64） |
| POST | `/check/api/report/download` | 同样的入参，直接回二进制文件流，带 `Content-Disposition` |

`format` 支持 `html` / `markdown`（`md`）/ `docx`；`theme` 取 5 套主题 key，`template` 取 `standard` / `brief`（Markdown 精简版，只留高危）。

## 让模型自己查

插件还注册了一个工具 `check_article`，在会话里直接说「帮我查一下这篇有没有违禁词」就行；也可以指定范围：

```
check_article(text: "<正文>", categories: ["ad", "medical", "xhs"], minSeverity: "block")
```

返回 `report`（Markdown，和面板「复制报告」一致）、`summary`（一行结论）、`stats`（字数/命中数/合规分/风险等级）和逐条 `hits`。模型可以先扫一遍，再按建议改，改完复检。

## 接口

都挂在 `/check` 下，需要登录态（`auth: required`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/check/api/meta` | 类别、词量、版本、数据目录、主题/模板清单 |
| POST | `/check/api/scan` | `{ text, categories?, minSeverity? }` → 命中、统计、报告 |
| POST | `/check/api/report` | `{ text, format?, theme?, title?, subject?... }` → 可交付报告（docx 为 base64） |
| POST | `/check/api/report/download` | 同上入参，直接下载文件流 |
| GET | `/check/api/dict?category=ad` | 某一类的词表 |
| GET | `/check/api/custom` | 自定义词库 |
| POST | `/check/api/custom` | `{ words: [...] }` 覆盖，或 `{ word, severity, suggestion }` 追加 |
| DELETE | `/check/api/custom?word=xxx` | 删一个；不带 `word` 清空 |

正文上限 6 万字，请求体上限 2 MB。

## 目录

```
index.js                 Host 半片：/check/api/* 路由 + check_article 工具
client.js                浏览器半片（构建产物，勿手改）：词库 + 引擎 + 面板
client/ui.js             面板源码（手写）
lib/assemble.js          词库装配（纯函数，两端共用）
lib/normalize.js         归一化（全角/异体/零宽/插符）+ 原文偏移映射
lib/scan.js              AC 自动机 + 正则规则 + 去重 + 计分
lib/report.js            Markdown 摘要报告（toMarkdown / toSummary）
lib/report-templates.js  可交付模板引擎：{{变量}} + 5 套 HTML 主题 + 2 套 Markdown + Word(docx)
lib/lexicon.js           Host 侧读词表文件、读写自定义词库、缓存
lib/dict/*.json          七类词表与规则（改词只动这里，然后 npm run build）
scripts/build-client.mjs 把 lib/ 和词库内联进 client.js
scripts/smoke.mjs        引擎自检（命中、规避、偏移、占位符、性能）
scripts/route-smoke.mjs  路由与工具自检
scripts/render-smoke.mjs 真实 React 渲染 + 点击交互 + 两端一致性自检
scripts/preview.mjs      导出静态预览页（.preview/*.html）
docs/                    README 截图（面板 / 全文高亮 / 报告）
.github/workflows/ci.yml CI：构建一致性 + 引擎/路由/渲染自检
CONTRIBUTING.md          本地跑起来、加词条、提交规范
SECURITY.md              漏洞上报与安全边界
CHANGELOG.md             版本历史
```

改词库或引擎之后要重新生成浏览器半片，否则面板还在用旧的：

```bash
npm run build
```

## 自检

```bash
npm test           # 构建一致性 + 引擎 23 项 + 路由 16 项 + 渲染/交互 12 项
npm run smoke      # 引擎 + 路由
npm run render     # 真实 React 渲染 + 点击交互 + 两端一致性（需要 react/react-dom/jsdom）
npm run preview    # 生成 .preview/panel*.html
```

渲染自检默认读 `%TEMP%\wf-react-check`，没有就跳过；可用 `WF_REACT_BASE` 指到自己的 node_modules。

## 说几句实在话

- **词库规模不等于能力**。核心词表 529 条覆盖高频雷区，行业黑话、方言谐音、新造梗仍会漏；词库是 JSON，看到漏的直接往 `lib/dict/*.json` 加一行，`npm run build` 后生效，别等我们更新。
- **占位符检测会误伤**。`[1]` 这类脚注不查，但 `[产品名]`、`{{标题}}` 只要长得像模板就会被标出来——本来就是给模板稿用的，写正式稿时嫌吵可以关掉「通用词库」。
- **平台规则一直在变**。同一句话在小红书能发、在抖音限流，是常态。本插件给的是「大概率有问题」的提示，不是平台的最终判定。
- **只做文本**。图片里的字、视频口播、直播话术、封面标题都测不到；带图的笔记请自己再核一遍图上的文案。
- **不替代法务**。医疗、金融、教育、招商加盟这类强监管行业，最终还是要有人按资质和审批口径过一遍。
- **没有云端词库同步**。这是取舍：正文不出本机，代价是规则要自己更新。

## 更新

- **0.4.0**：新增可交付报告模板系统。内置商务蓝 / 科技深色 / 暖橙活力 / 极简留白 / 审计留痕 5 套 HTML 主题 + 标准 / 精简 2 套 Markdown 模板；报告页签支持选主题、填抬头（标题 / 检测对象 / 检测方）、iframe 预览、导出 HTML / Word / Markdown；Word 用纯 `Uint8Array` 打包 docx，浏览器端直接下载；`check_article` 与 `/check/api/report` 同步支持 `format`/`theme`/抬头参数。
- **0.3.0**：界面重做一遍。图标换成同一套 24×24 网格的矢量图（原来的手写路径在 14px 下会糊成一团）；头部、范围条、结果头、页签、筛选分成独立层级，水平间距和控件高度统一定义；窄侧边栏（≤420px）自动单列、范围条换行、页脚按钮只剩图标；顺手修好头部「报告」按钮点了没反应的死分支。
- **0.2.0**：检测从 Host 接口下沉到浏览器本地，插件路由被挡时也不会「点了没反应」；自定义词库改存本机 localStorage。

完整历史见 [CHANGELOG.md](CHANGELOG.md)。

## 反馈与参与

- **漏检 / 误报 / 界面异常**：[提 issue](https://github.com/souvc/dsh-check/issues/new?template=bug_report.yml)，附原文片段（脱敏）和期望结果。
- **补词条**：直接改 `lib/dict/*.json` 提 PR 最快，记得跑 `npm run build`，并说明依据与「不该命中」的写法。
- **安全问题**：不要开公开 issue，走 [SECURITY.md](SECURITY.md)。
- 开发、自检、提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

MIT
