import {randomUUID,createHash} from 'node:crypto'
import {cleanText,scrub,asText} from '../shared/template.mjs'
import {nativeRoots,resolveRoot} from './projects.mjs'
const take=(ctx,name)=>{try{return ctx?.get?.(name)??ctx?.[name]}catch{return undefined}}
const textOf=content=>Array.isArray(content)?content.filter(b=>b.type==='text').map(b=>b.text).join('\n'):''
const mcp=name=>/^mcp__[\w-]+__/.test(name)
const hashes=text=>createHash('sha256').update(text).digest('hex').slice(0,12)
const publicTools=new Set(['read','read_file','list_directory','ls','glob','grep','search_files','find_files','file_search','text_search','list_files','read_many_files','lsp','tool_search','ToolSearch','todo','todo_write','update_plan'])
function denyReason(name,node,allow) {
  if(mcp(name))return allow.has(name)?undefined:'此 MCP 工具没有加入本节点的允许列表'
  if(node.kind==='mcp')return 'MCP 调试只能使用选中的工具'
  if(['skill','load_skill','subagent','spawn_agent','delegate','spawn','fork','task','schedule','cron','list_mcp_resources','read_mcp_resource','list_mcp_resource_templates'].includes(name))return '节点只使用显式绑定的技能和工具，不允许额外委派或扩展'
  if(node.mode!=='write'&&!publicTools.has(name))return '此节点处于只读模式，未允许工具 '+name
}
export function harnessAdapter(ctx,{roots=[]}={}){
  const rootsNow=()=>ctx?nativeRoots(ctx):roots
  const allTools=(scope)=>{try{return [...(take(ctx,'tools')?.getAll?.(scope)||[])]}catch{return []}}
  const services=()=>take(ctx,'mcpManager')
  const defaultModel=()=>{try{return take(ctx,'agentDefaultModel')?.currentSelection?.()||{}}catch{return {}}}
  async function inventory(doc){
    const roots=rootsNow(),catalog=[],alerts=[],registry=take(ctx,'skills')
    if(registry){
      const distinct=new Map()
      for(const p of doc?.projects||[])if(p.root&&roots.some(r=>r.path===p.root))distinct.set(p.root,true)
      if(!distinct.size)distinct.set(undefined,true)
      for(const cwd of distinct.keys()){
        try{
          const list=await registry.list(cwd?{cwd}:{})
          for(const item of list){
            const row={id:'dsh:'+item.name,name:item.name,description:cleanText(item.description,550),source:item.source,
              provider:item.provider,available:item.invocation?.modelInvocable!==false}
            const projects=doc?.projects?.filter(p=>p.root===cwd)||[]
            if(!cwd)catalog.push(row)
            else for(const p of projects)catalog.push({...row,project:p.id})
          }
        }catch(e){alerts.push('技能扫描失败 · '+cleanText(e.message,250))}
      }
    }
    const servers=(services()?.list?.()||[]).map(s=>({name:s.name,state:s.status?.state,configured:s.configured,
      count:s.status?.toolCount||0,error:cleanText(s.status?.lastError,400)}))
    const tools=allTools().filter(t=>mcp(t.name)).map(t=>({name:t.name,server:t.name.split('__')[1],description:cleanText(t.description,600),parameters:scrub(t.parameters,1600),
      deferred:!!t.deferLoading,available:true}))
    return {native:!!ctx,roots,skills:catalog,tools,servers,model:defaultModel(),alerts,manager:!!services()}
  }
  async function skill(id,project,signal){
    if(!id.startsWith('dsh:'))throw Error('技能标识错误')
    const cwd=project?.root?await resolveRoot(project,rootsNow()):undefined
    const hit=await take(ctx,'skills')?.get(id.slice(4),{...(cwd?{cwd}:{}),signal})
    if(!hit||hit.invocation?.modelInvocable===false)throw Error('技能未找到或禁止用于模型 '+id)
    if(hit.content.length>60000)throw Error('技能内容过长 '+id)
    return {id,name:hit.name,content:hit.content,source:hit.source,revision:hashes(hit.content)}
  }
  async function manager(action,name,signal){
    const service=services()
    if(!service?.list().some(s=>s.name===name&&s.configured))throw Error('DSH 中未找到配置的 MCP 服务')
    const at=Date.now()
    if(action==='probe'){
      const result=await service.probe(name,{signal})
      return {ms:Date.now()-at,result:scrub(result,800)}
    }
    if(action==='restart'){await service.restart(name);return {ms:Date.now()-at,restarted:true}}
    throw Error('未知的 MCP 管理操作')
  }
  async function scoped({node,project,tools,signal,onSession},fn){
    if(!ctx)throw Error('需要 DeepSeek Harness 宿主')
    const agents=take(ctx,'agents'),presets=take(ctx,'agentPresets')
    const cwd=await resolveRoot(project,rootsNow())
    const sessionId='session-'+randomUUID()
    const agentPreset=presets?(await presets.resolve(node.agentPreset||undefined)).id:undefined
    const model=defaultModel()
    if(node.provider)model.provider=node.provider
    if(node.model)model.model=node.model
    if(node.effort)model.reasoningEffort=node.effort
    const allowed=new Set(tools)
    const handle=await agents.create({sessionId,meta:{cwd,...(agentPreset?{agentPreset}:{})},agentOptions:model,signal,
      setup:async(scope,agent)=>{
        if(presets)await presets.mount(scope,agentPreset)
        const registry=scope.tools
        if(typeof registry.guard!=='function')throw Error('此 DSH 缺少工具权限接口，已停止运行')
        const block=name=>denyReason(name,node,allowed)
        registry.guard(exec=>block(exec.name))
        const forbidden=registry.getAll(agent).map(x=>x.name).filter(n=>n!=='run_code'&&block(n))
        if(forbidden.length)registry.restrict({deny:forbidden})
      }})
    const agent=handle.agent
    const abort=()=>{try{agent.cancel({kind:'user'})}catch{}}
    signal.addEventListener('abort',abort,{once:true})
    try{
      signal.throwIfAborted()
      if(node.kind==='agent'){
        const workspace=rootsNow().find(w=>w.path===cwd)
        const w=ctx.workspaceRegistry.list().find(w=>w.id===workspace?.id)
        if(w?.attachSession)await w.attachSession(sessionId)
        await onSession?.(sessionId)
      }
      return await fn(agent,model)
    }finally{
      signal.removeEventListener('abort',abort)
      await handle.dispose()
    }
  }
  async function callTool(opts,args){
    const name=opts.node.tool
    if(!mcp(name)||!opts.tools.includes(name))throw Error('只允许调用已选的 MCP 工具')
    return scoped(opts,async agent=>{
      const service=agent.ctx.tools
      if(!service.get(name,agent))throw Error('当前 DSH 作用域没有工具 '+name)
      const call={type:'tool-call',id:randomUUID(),name,arguments:JSON.stringify(args)}
      const out=await service.execute({calls:[call],signal:opts.signal,agent})
      opts.signal.throwIfAborted()
      const result=out.results[0]?.result
      if(!result||result.isError)throw Error(cleanText(result?.error?.message||textOf(result?.content)||'MCP 调用未成功'))
      const value=result.value??textOf(result.content)
      return {value,text:textOf(result.content)||asText(value)}
    })
  }
  async function ask(opts,prompt){
    return scoped(opts,async(agent,model)=>{
      let reason,output='',usage={},failure
      const calls=[]
      const off=agent.ctx.on('session/event',(session,event)=>{
        if(session!==agent.session)return
        if(event.type==='assistant/message'){
          const text=textOf(event.data?.message?.content)
          if(text)output=text
          for(const [key,count] of Object.entries(event.data?.usage||{}))if(typeof count==='number')usage[key]=(usage[key]||0)+count
        }
        if(event.type==='tool/call')calls.push({name:event.data?.name||event.data?.call?.name,at:Date.now()})
        if(event.type==='turn/end')reason=event.data.reason
      })
      const offError=agent.ctx.on('agent/error',e=>{if(e.agent===agent)failure=e.error})
      try{
        agent.followup({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text:prompt}]})
        await agent.whenIdle()
        opts.signal.throwIfAborted()
        if(reason?.kind!=='completed')throw Error(reason?.error?.message||failure?.message||'DSH 未完成本次请求 · '+(reason?.kind||'无结束事件'))
        if(!output)throw Error('没有收到 DSH 文本结果')
        return {text:output,usage,calls,model}
      }finally{off();offError()}
    })
  }
  return {inventory,rootsNow,skill,manager,callTool,ask}
}
