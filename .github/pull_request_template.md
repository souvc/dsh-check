## 改了什么

<!-- 一句话说清这个 PR 解决什么问题 -->

## 改动类型

- [ ] 词库 / 规则（`lib/dict/*.json`）
- [ ] 检测引擎（`lib/scan.js`、`lib/normalize.js`、`lib/assemble.js`）
- [ ] 报告模板（`lib/report-templates.js`、`lib/report.js`）
- [ ] 面板 UI（`client/ui.js`）
- [ ] Host 侧（`index.js`）
- [ ] 脚本 / 构建 / CI
- [ ] 文档

## 自检

- [ ] 改了 `lib/` 或 `client/ui.js` 之后执行过 `npm run build`，`client.js` 已重新生成（CI 会校验一致性）
- [ ] `npm test` 通过（引擎 23 项 + 路由 16 项 + 渲染 12 项；缺 react/jsdom 时渲染部分会自动跳过）
- [ ] 新增词条已确认不会大面积误伤（举 2-3 个不该命中的正常写法验证过）
- [ ] 没提交 `.preview/`、`node_modules/`、日志等本地产物

## 关联 Issue

<!-- Closes #123 -->
