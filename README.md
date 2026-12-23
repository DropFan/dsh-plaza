# DSH Plaza

DSH Plaza 是一个面向 DeepSeek Harness 的原生插件市场界面，专注于让插件发现、筛选、比较、查看详情和安装更加清晰可靠。

## 项目目标

- 使用等高规则网格和紧凑列表，拒绝瀑布流。
- 提供明确、可组合、可恢复的搜索、筛选与排序。
- 在 DSH 内查看插件详情，只有明确的外部链接才打开浏览器。
- 复用 DSH 官方 `pluginMarket` 和 `pluginManager`，不重复实现包管理事务。
- 独立于 `dshmarket` 运行，不依赖其接口或状态文件。

## 架构原则

```text
DSH Plaza Client
├── pluginMarket：目录、搜索、兼容性、详情
├── pluginManager：安装和插件生命周期
├── plugins.tab：DSH 原生页面入口
└── Format 1 Index：可配置插件索引
```

DSH Plaza 不直接运行 pnpm，不直接修改 Profile、Lockfile 或 Loader 配置。

## 当前能力

DSH Plaza 已完成浏览、详情和官方安装核心链路；完整安装异常场景仍在验证：

- 通过 `plugins.tab` 注册 DSH 原生 Plaza 页面。
- 管理可配置的 Format 1 索引源。
- 支持搜索、分类、标签、组合筛选、索引排序和分页。
- 提供等高规则网格与紧凑列表，并按来源恢复查询、已加载数量和滚动位置。
- 在应用内以 GitHub 风格渲染 GFM Markdown（含标题悬停锚点、表格、任务列表、脚注、语法高亮代码块、单波浪删除线、`mark`、GitHub alerts 和 emoji shortcode）、KaTeX 数学公式与按需加载的 Mermaid 图表、经过白名单净化的常见 README HTML，以及远程和包内图片（含 picture 暗色图与 img srcset）；相对链接会解析到对应仓库页面。
- 当官方详情来源提供多种语言的 README（支持 `README.zh-CN.md`、`README_JA.md`、`README.es.md` 等常见命名）时，可在详情页原地切换语言。
- 详情首屏聚焦一次决策：汇总推荐版本、安装状态、DSH 兼容性、包来源与安装目标，只保留一个主要操作，并说明安装或更新将由官方安装器执行；完整版本列表默认收起，按需展开。
- 支持兼容性与安装状态的客户端筛选；启用时自动读取服务端查询的全部分页，显示扫描进度，可取消并继续扫描，避免遗漏后续页中的匹配插件。
- 展示索引说明、最近错误、读取时间，以及插件关键词、自定义排序指标和仓库子目录。
- 提供显式刷新索引，刷新当前查询时保留视图和滚动位置。
- 顶部汇总加载或激活失败、可更新、已停用、只读和配置被覆盖的插件；只读展示诊断并通过官方 Installed 页面处理。
- 通过 `plugins.tab` Owner 的 `install(...)` 调用官方安装流程；已安装条目通过 `openPackage(...)` 进入官方 Installed 详情。
- 跟踪 Plaza 发起的安装与更新：显示进度、日志、取消、需重启、覆盖、失败与旧版本恢复结果，刷新后可从会话中的提示重新观察仍在进行的 Host 任务。
- 支持中英文、深浅主题、窄屏筛选面板和键盘操作；详情采用 Tab 内双状态页面并在返回时恢复焦点。

详细设计、边界与阶段状态见 [产品与技术方案](docs/product-and-technical-plan.md)，项目结构与验证方式见 [开发与验证说明](docs/scaffold.md)。

## 开发

当前要求 DSH `>=0.2.2-rc.1 <0.3.0 || >=0.3.0-rc.1 <0.4.0`，并依赖官方实验 Plugin Market Bundle 提供唯一的 `pluginMarket` Host Service。源码和构建契约已在 DSH `0.3.0-rc.1` 复核。

```sh
pnpm install
pnpm check
```

`pnpm check` 会运行严格类型检查、源码测试、Host/Client 构建和 Client 产物契约测试。

## 开发状态

当前版本为 `0.3.0`，尚未发布，也尚未承诺稳定 API。代码已在真实 DSH Desktop Profile 中验证，并以 4000 条索引自动测试覆盖全分页读取；控制器纯逻辑在 4000 条规模下低于 1 ms，后续重点是已认证真实浏览器的渲染/滚动基线、更多官方安装异常场景和并行试用。
