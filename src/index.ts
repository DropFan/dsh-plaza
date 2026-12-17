import { registerMermaidAsset } from './mermaid-asset.js'
import { registerReadmeRoutes, type PlazaHostContext } from './readme.js'

/** Host 入口注册多语言 README 与 Mermaid 资源的只读路由；市场能力仍由官方 pluginMarket 提供。 */
export const inject = ['pluginMarket', 'connection']

export function apply(ctx: PlazaHostContext): void {
  registerReadmeRoutes(ctx)
  registerMermaidAsset(ctx)
}
