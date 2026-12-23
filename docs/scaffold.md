# DSH Plaza 脚手架

## 目录

- `package.json`：Bundle、Client 注入关系、构建与测试命令。
- `cordis.patch.yml`：只插入一个 `dsh-plaza` Loader row。
- `src/index.ts`：轻量 Host 入口，注册多语言 README 与 Mermaid runtime 的只读路由。
- `src/readme.ts`：README 变体发现、文本/图片读取与短时缓存。
- `src/mermaid-asset.ts`：按需提供 Mermaid runtime 的只读路由。
- `src/shared/readme.ts`：README 语言识别与 Host/Client 共享类型。
- `src/client/index.tsx`：Locale 注册与 `plugins.tab` Slot 注册。
- `src/client/Plaza.tsx`：市场列表、来源管理、详情、版本列表和 Owner 操作适配。
- `src/client/controller.ts`：索引、稳定分页、详情读取和 Host 事件控制器。
- `src/client/persistence.ts`：每来源查询、已加载数量、视图和滚动位置恢复。
- `src/client/Markdown.tsx`：GFM、alerts、emoji shortcode、白名单 HTML、语法高亮代码块、KaTeX 数学公式、Mermaid 图表、图片/相对链接与标题悬停锚点的 GitHub 风格渲染。
- `src/client/MermaidBlock.tsx`：按需加载 Mermaid runtime，渲染 SVG 并在失败时回退到源码。
- `src/client/emoji.ts`：来自 github/gemoji 的 emoji shortcode 映射表（MIT）。
- `src/client/links.ts`：README 相对链接到 GitHub/GitLab 仓库页面的解析。
- `src/client/install.ts`：精确版本、兼容性、来源和官方安装 Owner 适配。
- `src/client/attention.ts` / `AttentionPanel.tsx`：读取官方 Bundle/Plugin 状态并汇总需要处理的插件，写操作仍交给官方页面。
- `src/client/tasks.ts` / `TaskPanel.tsx`：观察 Plaza 发起的安装/更新任务、日志、取消与恢复结果。
- `src/client/query.ts` / `sources.ts`：查询与索引来源纯逻辑。
- `src/client/plaza.css`：只使用 DSH Theme Token 的响应式样式。
- `locale/`：Plugin Manager 展示用中英文元数据。
- `tests/`：控制器、状态恢复、Markdown 安全、安装参数和 Client 产物契约测试。

## 构建边界

Host 不提供市场后端，也不保存权威状态；它只为多语言 README 的变体发现、文本和图片以及 Mermaid runtime 注册只读路由，缓存仅限短时请求层。Client 调用官方 `remote.pluginMarket` 读取和配置 Format 1 索引，并把精确安装目标交给 `plugins.tab` Owner 的 `install`；已安装条目调用 `openPackage` 进入官方 Installed 详情。Plaza 不调用 pnpm、不直接写 Profile，也不复制安装、更新、卸载、构建审批、恢复或重启事务。

Plaza Bundle 只提供 UI row。运行时必须由官方 `@deepseek-ai/dsh-experimental-plugin-market-bundle` 或等价的唯一 Owner 提供 `pluginMarket` Host Service；重复声明 Host row 会使 Settings 无法定位权威配置入口。

## 验证

```sh
pnpm install
pnpm check
```

构建输出为 `lib/index.js`、DSH Client Module Loader 可加载的 `client/client.js` 与独立的 `client/mermaid.min.js`。Client 产物测试会拒绝 Node builtin `require`，并限制 Markdown 管线加入后的体积预算。真实 Profile 测试必须通过官方 Plugin Manager 安装工作区 Bundle；测试插件也只通过官方安装和移除流程管理。

## 当前限制

- 契约由运行中的 DSH、升级指南、实时 `cordis_inspect` 和已发布类型包交叉核对。
- 当前已实现列表、组合查询、规则网格/列表、详情图片路由与多语言 README 切换，以及每来源查询、兼容性/安装状态筛选、已加载数量和滚动位置恢复；启用客户端筛选时会自动读取服务端查询的全部分页，显示扫描进度，可取消并继续扫描；显式刷新当前索引时保留查询、视图和滚动位置。
- 已呈现 Format 1 与官方 Market Remote 提供的插件元数据、推荐/已安装版本、逐版本兼容要求与精确来源、详情来源、索引说明/错误/读取时间。
- 详情首屏以单一主要操作呈现安装推荐版本、Git 更新或查看已安装，并汇总安装状态、兼容性、包来源与安装目标；完整版本列表默认收起，可展开查看次要版本。
- 详情使用 `react-markdown`、`remark-gfm`、`remark-math`、`rehype-raw`、`rehype-sanitize`、`rehype-katex` 渲染 GFM（含单波浪删除线、脚注、表格和任务列表）、GitHub alerts、emoji shortcode、`mark`、常见 README HTML 和 KaTeX 数学公式；脚本、事件属性、内联样式、iframe 和危险协议会被移除。代码块复用 DSH primitives 的 `FenceCodeBlock` 做语法高亮；Mermaid 代码块按需加载 `client/mermaid.min.js`，以 `securityLevel: 'strict'` 渲染 SVG，失败时回退显示源码。标题生成 GitHub 风格锚点、悬停链接图标并支持页内跳转；远程图片通过浏览器加载，包内图片走只读详情路由，`picture` 的 `source` 与 `img` 的 `srcset`/`sizes` 同样受路径校验保护；相对链接按 README 来源解析到对应 GitHub/GitLab 仓库文件，无法确定时保留为不可点击文本。
- README 切换保留官方详情作为默认内容，只在发布包或仓库至少提供两种语言的 README 时显示；支持 `README.zh-CN.md`、`README_JA.md`、`README.es.md` 等常见命名，并结合文件内容识别基础 README 的语言。语言识别与变体选择逻辑在 `src/shared/readme.ts`。探测支持 npm 公共源、github.com 与 gitlab.com，其它私有源回退为仅官方详情。
- 已接入官方安装核心链路：推荐版本与精确版本调用 Owner `install`，已安装 Git Bundle 的可更新版本调用回滚安全的 Owner `update`，其他已安装或 DSH 提供的条目调用 `openPackage`。启停、配置、卸载和恢复仍由官方 Installed/Plugin Manager 负责。
- 未实现收藏、评论、分组、备注、备份或自建包管理事务。
- 已在 DSH Desktop `0.2.2-rc.1` 完成集成验证，在 `0.2.2-rc.2` 复核核心链路，并在 `0.3.0-rc.1` 复核当前 Slot、Remote、React 19 类型和 Client 产物契约；构建脚本默认拒绝与显式审批重试已在真实 Profile 验证。取消、断线恢复、需重启和 Git 回滚仍待专用测试环境覆盖。
- 测试索引使用 dshmarket 文档公开推荐的独立 Format 1 地址 `https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`；不调用 dshmarket 私有 API，也不读取其状态文件。
- Plaza Bundle 只声明 UI row；官方实验 Market Bundle 是 `pluginMarket` Host row 的唯一 Owner，避免重复行导致 Settings 无法保存来源。
