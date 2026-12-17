import { registerReadmeRoutes, type PlazaHostContext } from './readme.js'

/** Host 入口只注册多语言 README 的只读路由；市场能力仍由官方 pluginMarket 提供。 */
export const inject = ['pluginMarket', 'connection']

export function apply(ctx: PlazaHostContext): void {
  registerReadmeRoutes(ctx)
}
