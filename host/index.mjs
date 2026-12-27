import {createService,ownerRpc} from './service.mjs'
import {installContextHooks} from './context.mjs'
import {installKnowledgeHooks} from './knowledge-chat.mjs'
export const name='dsh-flow-studio'
export const inject=['connection','workspaceRegistry','agents','tools','skills','agentDefaultModel','sessionQuery','sessions']
export function apply(ctx){
  const service=createService({ctx})
  installContextHooks(ctx,service.chat)
  installKnowledgeHooks(ctx,service.knowledge)
  ctx.connection.rpc.handle('/flow-studio',ownerRpc(service))
  ctx.effect(()=>()=>service.close(),'flow-studio: stop owned executions')
  ctx.logger.info('开发编排已加载 · 1.5.0 · 本轮产出与聊天知识库')
}
