# 参与 dsh-check

这个项目不复杂：一个检测引擎 + 一套词库 + 一块面板，零运行时依赖。最有价值的贡献其实不是写代码，是**补词**和**报误报**。

## 提问题

- 漏检、误报、界面异常走 [Bug 报告](https://github.com/souvc/dsh-check/issues/new?template=bug_report.yml)。
- 新词库、新平台规则、报告模板走 [功能建议](https://github.com/souvc/dsh-check/issues/new?template=feature_request.yml)。
- 安全相关**不要开公开 issue**，见 [SECURITY.md](SECURITY.md)。

贴原文时请脱敏。这是合规工具，反馈里带真实客户文案或未公开稿件，本身就违规。

## 本地跑起来

要求 Node 20 以上（CI 在 20 / 22 上各跑一遍），不需要 `npm install`——项目没有运行时依赖。

```bash
node scripts/build-client.mjs --check   # 校验 client.js 与源码是否一致
node scripts/smoke.mjs                  # 引擎自检，23 项
node scripts/route-smoke.mjs            # 路由与工具自检，16 项
npm test                                # 以上全部 + 渲染自检
```

渲染自检需要 `react` / `react-dom` / `jsdom`。本机没有时会**自动跳过**（不算失败）。想跑全的话：

```bash
npm install --no-save --prefix "$TEMP/wf-react-check" react react-dom jsdom
WF_REACT_BASE="$TEMP/wf-react-check" npm test
```

想看面板长什么样，不用装 DSH：

```bash
npm run preview   # 用 jsdom 渲染出 .preview/panel.html，浏览器直接打开
```

## 加词条

词库都在 `lib/dict/*.json`，一行一条，改完必须重新构建，否则面板还在用旧词库：

```bash
# 1. 改 lib/dict/ad.json 等
# 2. 重新生成浏览器半片
npm run build
# 3. 跑自检
npm run smoke
```

提词条时请一并说明：

- **依据**：法规条款、平台规则原文或官方说明。没有依据的词很容易被误判成「拍脑袋加词」。
- **不该命中的写法**：举 2-3 个正常文案，证明这条不会大面积误伤。这是词库类 PR 最容易被卡的地方。

`client.js` 是构建产物，**不要手改**——改了下次 `npm run build` 就被覆盖，CI 也会报不一致。

## 提交规范

提交信息用 `<类型>: <一句话>`，类型取 `feat` / `fix` / `docs` / `chore` / `test` / `refactor`：

```
feat: 广告词库补 12 条医疗美容类极限词
fix: 全角数字归一化后偏移映射错位
docs: README 补报告模板导出说明
```

一个提交只做一件事。词库改动和引擎改动分开提，方便回溯是哪边引起的行为变化。

PR 前过一遍 `.github/pull_request_template.md` 里的清单，特别是「改完 `lib/` 要 `npm run build`」这条——CI 会检查 `client.js` 是否与源码同步，不一致直接挂。
