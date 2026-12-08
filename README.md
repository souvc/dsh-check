# 内容合规检测 · dsh-check

[![CI](https://github.com/souvc/dsh-check/actions/workflows/ci.yml/badge.svg)](https://github.com/souvc/dsh-check/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

发之前扫一遍：敏感/灰产词、广告法极限词、小红书限流词、医疗宣称、B 站规则，还有模板里没替换的占位符。左边贴文案，右边标出位置给替换建议，能改的一键改掉。

**检测在浏览器本地跑**，词库和引擎随插件内联，不联网，正文不出本机。点「立即检测」一定有结果——不走接口，不会因为登录态或路由问题没反应。

![面板](docs/screenshot.png)

**目录**：[快速开始](#快速开始) · [面板](#面板) · [能查什么](#能查什么) · [报告模板](#报告模板) · [接口](#接口) · [目录结构](#目录结构) · [开发与自检](#开发与自检) · [说几句实在话](#说几句实在话) · [参与](#参与)

## 快速开始

Node 20 以上。零运行时依赖，不用 `npm install`。

```
plugin_manager action: install_bundle target: <本仓库路径>
```

装完侧边栏点「合规检测」，把标题、正文、话题标签一起粘到左边。边打边扫，点某条命中会跳回原文并选中；改完点「复制报告」。

手动装：profile 的 `package.json` 里加 `"dsh-check": "link:<本仓库路径>"`，加进 `dsh.profile.bundles`，然后 `dsh plugin add` 或 `pnpm install`。

## 面板

- **范围按类别开关**：只发小红书就关掉 B 站和医疗，关掉后立刻重算。
- **严格度三档**：全部问题 / 高危+建议 / 只看高危。
- **问题列表合并同类**：同一个词的多处命中收成一条，同类规则（比如 11 个没替换的占位符）也收成一条，用「第 2 处」逐个跳。
- **全文高亮**：红=高危，黄=建议，灰虚线=排版提示。
- **自定义词库**：一行一个，支持 `词 => 换成什么`。面板存本机 localStorage，Host 侧同步到 `~/.dsh/check/custom.json`。
- **内置词表可查**：按类别翻、按词搜，知道到底在拦什么。
- 关掉面板再回来，草稿还在。

左边贴原文，右边按「问题 / 全文高亮 / 报告」三个页签给结果，命中处直接标在句子里：

![全文高亮](docs/screenshot-mark.png)

## 能查什么

| 类别 | 词数 | 规则 | 典型命中 |
| --- | --- | --- | --- |
| 通用 `common` | 117 | 10 | 微信号、二维码、私信我、手机号、`[称呼]` 占位符、错别字与标点 |
| 敏感 `sensitive` | 71 | 1 | 刷单、高仿、代购、招商、赌博、资金盘、好评返现 |
| 小红书 `xhs` | 55 | 2 | 闭眼入、绝绝子、天花板、关注不迷路、评论区扣 1、主页链接自取 |
| 广告 `ad` | 179 | 7 | 国家级、最佳、第一品牌、全网最低价、稳赚不赔、保过、通过率 99% |
| 医疗 `medical` | 73 | 2 | 治疗、根治、抗癌、祛斑、美白、减肥、三天见效、治愈率 |
| B站 `bili` | 34 | 2 | 一键三连、搬运、网盘链接、磁力、恰饭不标注、拉踩引战 |
| 自定义 `custom` | — | — | 自己加的，默认高危 |

529 个词、24 条规则，人工挑的，不是从网上扒的十几万条大杂烩——那类词表一半是「最近」「第一次」这种误报源。口径按《广告法》第九、十七、二十四、二十五条，加上小红书、抖音的常见限流规则写，每条命中都带依据。

规避写法也认：`最 好`、`最*好`、`１００％`、`ＮＯ.1`、`蕞好`、`極品`、零宽字符、全角空格。命中位置做了偏移映射，高亮和报告指回的都是原文真实位置。

## 报告模板

检测完能直接出交付件，不用自己排版。

| 主题 | 风格 | 适合 |
| --- | --- | --- |
| 商务蓝 | 藏青封面 + 评分环 + 白底清单 | 交付客户、发给负责人 |
| 科技深色 | 深底霓虹强调 | 技术团队内部同步 |
| 暖橙活力 | 橙红渐变封面 | 自媒体、营销稿复盘 |
| 极简留白 | 黑白细线、衬线标题、无圆角 | 打印、归档 |
| 审计留痕 | 表格密集、配色克制 | 逐条审稿、留档追溯 |

![商务蓝报告](docs/screenshot-report.png)

每套是单文件 HTML：封面、合规分、一句话结论、统计卡、检测范围、按严重度分组的问题清单。同一个词多处命中合并成一条标 `×N`，和面板口径一致。

用法：报告页签选主题 → 填标题 / 检测对象 / 检测方（留空用默认值）→ 预览 → 下载 HTML / Word / Markdown。HTML 样式内联，`Ctrl+P` 存 PDF；Word 是真 `.docx`，抬头和措辞能继续改。抬头只存本机 `localStorage`。

## 接口

都挂在 `/check` 下，需要登录态。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/check/api/meta` | 类别、词量、版本、数据目录、主题与模板清单 |
| POST | `/check/api/scan` | `{ text, categories?, minSeverity? }` → 命中、统计、报告 |
| POST | `/check/api/report` | `{ text, format?, theme?, template?, title?, subject?, author? }` → 报告，docx 为 base64 |
| POST | `/check/api/report/download` | 同样的入参，直接回文件流，带 `Content-Disposition` |
| GET | `/check/api/dict?category=ad` | 某一类的词表 |
| GET | `/check/api/custom` | 自定义词库 |
| POST | `/check/api/custom` | `{ words: [...] }` 覆盖，或 `{ word, severity, suggestion }` 追加 |
| DELETE | `/check/api/custom?word=xxx` | 删一个；不带 `word` 清空 |

`format` 取 `html` / `markdown` / `docx`，`theme` 取上面 5 个主题，`template` 取 `standard` / `brief`（精简版只留高危）。正文上限 6 万字，请求体 2 MB。

会话里也可以直接说「帮我查一下这篇有没有违禁词」，走的是 `check_article` 工具：

```
check_article(text: "<正文>", categories: ["ad", "medical"], minSeverity: "block", format: "html")
```

返回 Markdown 报告、一行结论、统计（字数 / 命中数 / 合规分 / 风险等级）和逐条命中；要 `format: "html"` 时另带 `html` 字段。

## 目录结构

```
index.js                 Host 半片：/check/api/* 路由 + check_article 工具
client.js                浏览器半片（构建产物，勿手改）：词库 + 引擎 + 面板
client/ui.js             面板源码
locale/en.json           插件列表 / 详情页显示的名称与描述（英文）
locale/zh.json           同上（中文）
lib/assemble.js          词库装配（纯函数，两端共用）
lib/normalize.js         归一化（全角 / 异体 / 零宽 / 插符）+ 原文偏移映射
lib/scan.js              AC 自动机 + 正则规则 + 去重 + 计分
lib/report.js            Markdown 摘要报告
lib/report-templates.js  报告模板引擎：{{变量}} + 5 套 HTML + 2 套 Markdown + docx
lib/lexicon.js           Host 侧读词表、读写自定义词库、缓存
lib/dict/*.json          七类词表与规则（改词只动这里）
scripts/build-client.mjs 把 lib/ 和词库内联进 client.js
scripts/smoke.mjs        引擎自检
scripts/route-smoke.mjs  路由与工具自检
scripts/render-smoke.mjs React 渲染 + 点击交互 + 两端一致性
scripts/preview.mjs      静态预览页（输出到 .preview/）
docs/                    README 截图
```

改词库或引擎之后要重新生成浏览器半片，否则面板还在用旧的：

```bash
npm run build
```

## 开发与自检

```bash
npm test        # 构建一致性 + 引擎 23 项 + 路由 16 项 + 渲染 12 项
npm run smoke   # 引擎 + 路由
npm run render  # 真实 React 渲染 + 交互（需要 react / react-dom / jsdom）
npm run preview # 生成 .preview/panel*.html，浏览器直接打开
```

渲染自检读 `WF_REACT_BASE`（默认 `%TEMP%\wf-react-check`），找不到依赖就跳过，不算失败。CI 在 Node 20 和 22 上各跑一遍。

## 说几句实在话

- **词库规模不等于能力**。529 条覆盖高频雷区，行业黑话、方言谐音、新造梗照样会漏。词库是 JSON，看到漏的直接往 `lib/dict/*.json` 加一行，`npm run build` 后生效，别等更新。
- **占位符检测会误伤**。`[1]` 这种脚注不查，但 `[产品名]`、`{{标题}}` 只要长得像模板就会被标出来。本来就是给模板稿用的，写正式稿嫌吵就关掉通用词库。
- **平台规则一直在变**。同一句话小红书能发、抖音限流是常态。这里给的是「大概率有问题」的提示，不是平台最终判定。
- **只做文本**。图片里的字、视频口播、直播话术、封面标题都测不到，带图的自己再核一遍图上的文案。
- **不替代法务**。医疗、金融、教育、招商加盟这类强监管行业，最终还得有人按资质和审批口径过一遍。
- **没有云端词库同步**。这是取舍：正文不出本机，代价是规则自己更新。

## 更新

0.4.1 补齐插件列表里的中文名称与描述（`locale/*.json`），0.4.0 加了可交付报告模板，0.3.0 重做界面，0.2.0 把检测从 Host 接口下沉到浏览器本地。完整记录见 [CHANGELOG.md](CHANGELOG.md)。

## 参与

补词条是最快的参与方式：改 `lib/dict/*.json` 提 PR，记得 `npm run build`，并说明依据和「不该命中」的写法。漏检、误报、界面问题[提 issue](https://github.com/souvc/dsh-check/issues/new?template=bug_report.yml)。安全问题别开公开 issue，走 [SECURITY.md](SECURITY.md)。开发与提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

有需求、想聊用法，或者只是想提一句「这个词漏了」，扫码加微信：

<img src="docs/wechat-qr.png" width="200" alt="微信二维码">

## 许可

MIT
