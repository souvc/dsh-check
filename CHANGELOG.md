# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.4.1] - 2026-12

### 修复

- 插件列表和设置页只显示裸包名 `dsh-check`、没有描述。补 `locale/en.json`、`locale/zh.json` 里的 `meta.title` / `meta.description`，并在 `exports` 里导出 `./locale/*.json` 与 `./package.json`。

## [0.4.0] - 2026-12

### 新增

- 可交付报告模板系统。内置 5 套 HTML 主题（商务蓝 / 科技深色 / 暖橙活力 / 极简留白 / 审计留痕）与 2 套 Markdown 模板（标准 / 精简）。
- 报告页签支持选主题、填抬头（标题 / 检测对象 / 检测方）、iframe 预览、导出 HTML / Word / Markdown。
- Word 导出用纯 `Uint8Array` 打包 docx，浏览器端直接下载，不经服务端。
- `check_article` 与 `/check/api/report` 支持 `format` / `theme` / 抬头参数。

## [0.3.0] - 2026-12

### 变更

- 界面重做。图标换成同一套 24×24 网格的矢量图，解决原手写路径在 14px 下糊成一团的问题。
- 头部、范围条、结果头、页签、筛选拆成独立层级，水平间距与控件高度统一定义。
- 窄侧边栏（≤420px）自动单列、范围条换行、页脚按钮只保留图标。

### 修复

- 头部「报告」按钮点击无反应的死分支。

## [0.2.0] - 2026-12

### 变更

- 检测从 Host 接口下沉到浏览器本地，插件路由被挡时不再「点了没反应」。
- 自定义词库改存本机 `localStorage`。

[0.4.0]: https://github.com/souvc/dsh-check/releases/tag/v0.4.0
[0.3.0]: https://github.com/souvc/dsh-check/releases/tag/v0.3.0
[0.2.0]: https://github.com/souvc/dsh-check/releases/tag/v0.2.0
