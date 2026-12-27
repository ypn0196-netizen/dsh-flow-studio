import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {appendFileSync} from 'node:fs'
import {mkdir,writeFile} from 'node:fs/promises'
import {knowledgeResponse} from './knowledge.mjs'
export const inject=['llm','skills','mcpManager','connection','workspaceRegistry']
export function apply(ctx){
  if(!path.basename(process.env.DSH_HOME||'').startsWith('native-')||process.env.FLOW_TEST_ONLY!=='1')throw Error('Only for isolated automated tests')
  const provider='studio-local-fixture'
  if(process.env.FLOW_COMPOSER==='1')ctx.connection.rpc.handle('/flow-test-only',async(method,q,signal,peer)=>{
    if(peer?.principal?.kind!=='owner'||method!=='setup')throw Error('Only for the isolated owner')
    const workspaces=[]
    for(const [folder,title] of [['gateway','接口网关'],['billing','支付服务'],['storefront','商城前端']]){
      const root=path.join(process.env.DSH_HOME,folder)
      const skillRoot=path.join(root,'.dsh','skills','order-audit')
      await mkdir(skillRoot,{recursive:true})
      await mkdir(path.join(root,'.git'),{recursive:true})
      await writeFile(path.join(root,'package.json'),JSON.stringify({name:folder,dependencies:folder==='gateway'?{billing:'^1.0.0'}:folder==='storefront'?{gateway:'^1.0.0'}:{}}))
      await writeFile(path.join(skillRoot,'SKILL.md'),'---\nname: order-audit\ndescription: 订单接口联调核验\n---\n\n'+(folder==='billing'?'只读核验支付回调与订单状态。':'错误来源的技能不应加载。'))
      const result=await ctx.workspaceRegistry.create(root,title)
      workspaces.push({id:result.id,name:title})
    }
    return {ok:true,value:workspaces}
  })
  const info={provider,id:'local-test',name:'编排测试模型',inputModalities:['text'],context:{contextWindow:65536},defaultMaxTokens:4096}
  const adapter={
    providerInfo:id=>({id,name:'编排离线验证'}),
    providerRetryPolicy:()=>undefined,
    imageRequestPricing:()=>undefined,
    imageRequestTarget:(_p,_m,img)=>({...img,maxImageBytes:img.bytes,imageTargetBytes:img.bytes}),
    async listModels(){return [info]},
    async resolveModel(){return info},
    async prepareCall(){return {model:info,stream:options=>adapter.stream(options)}},
    async *stream(request){
      if(process.env.FLOW_KNOWLEDGE==='1'){yield* knowledgeResponse(request);return}
      const input=JSON.stringify(request.messages)
      const prompts=request.messages.filter(m=>m.source?.kind==='user')
      const current=JSON.stringify(prompts.at(-1)?.content||[])
      const policyCheck=current.match(/PROMPT_CASE_(\d+)/)?.[1]
      if(policyCheck){
        const added=request.messages.slice(request.messages.lastIndexOf(prompts.at(-1))+1)
        const payload=added.filter(m=>m.source?.kind==='dsh-flow-studio-context')
        const text=JSON.stringify(added.map(m=>m.content))
        const count=needle=>text.split(needle).length-1
        appendFileSync(path.join(process.env.DSH_HOME,'prompt-observations.jsonl'),JSON.stringify({
          n:Number(policyCheck),once:count('开场时请介绍模型名称'),retain:count('提交前核对规范'),
          every:count('每轮标明验收结果'),reminder:text.includes('沿用'),context:payload.length,
          entries:payload.reduce((n,m)=>n+m.source.entries.length,0),history:input.includes('开场时请介绍模型名称')
        })+'\n')
      }
      const marker=current.match(/CTX_CHECK_(\d+)/)?.[1]
      const probe=current.match(/FLOW_PICK_(\d+)/)?.[1]
      if(probe){
        const after=request.messages.slice(request.messages.lastIndexOf(prompts.at(-1))+1)
        const responses=after.filter(m=>m.role==='tool')
        const texts=responses.map(m=>m.content.filter(b=>b.type==='text').map(b=>b.text).join(''))
        const catalog=after.filter(m=>m.source?.kind==='dsh-flow-studio-catalog')
        const context=JSON.stringify(after.filter(m=>m.role==='user'))
        const answer=texts.at(-1)||''
        const target=({1:'skill',2:'doc',3:'project',4:'chat',5:'skill',6:'skill',7:'skill',8:'doc',9:'skill'})[probe]
        let args
        if(!responses.length&&target)args={action:'search',kind:target,query:target==='skill'?'回调核验':target==='project'?'支付服务':''}
        else if(responses.length===1){
          try{
            const id=JSON.parse(answer).matches?.[0]?.id
            if(id)args={action:'read',id,...target==='doc'?{query:'退款渠道'}:{}}
          }catch{}
        }
        const trace={probe,n:responses.length,catalog:catalog.length,personal:context.includes('取消订单必须幂等'),global:context.includes('答复用简体中文'),project:context.includes('先核对调用方'),
          hasSkill:context.includes('order-audit'),earlyBody:context.includes('只读核验支付回调与订单状态')||context.includes('原路退至银行卡')||context.includes('其他私密段落'),
          usesSkill:answer.includes('只读核验支付回调与订单状态')&&answer.includes('billing')&&answer.includes('<skill_content'),wrong:answer.includes('错误来源的技能'),
          usesDocument:answer.includes('原路退至银行卡'),leak:answer.includes('其他私密段落'),usesChat:answer.includes('请使用回调核验检查状态'),
          usesChain:answer.includes('接口网关')&&answer.includes('支付服务')&&answer.includes('billing'),toolError:responses.at(-1)?.isError===true,
          ...(responses.at(-1)?.isError?{reason:answer.slice(0,320)}:{})}
        appendFileSync(path.join(process.env.DSH_HOME,'context-observations.jsonl'),JSON.stringify(trace)+'\n')
        if(args){
          const id='flowcall'+probe+'-'+responses.length,name='flow_context',json=JSON.stringify(args)
          yield {type:'block-start',index:0,blockType:'tool-call'}
          yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:json}
          yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:json}}
          yield {type:'finish',reason:{kind:'tool-calls'}}
          return
        }
      }
      if(marker){
        const after=request.messages.slice(request.messages.lastIndexOf(prompts.at(-1))+1)
        const linked=after.filter(m=>m.source?.kind==='dsh-flow-studio-context')
        const material=JSON.stringify(linked.map(m=>m.content))
        const skills=after.filter(m=>m.source?.kind==='skill-invocation'&&m.source?.name==='order-audit')
        const loaded=JSON.stringify(skills.map(m=>m.content))
        const details={marker,count:linked.length,order:material.includes('订单提交接口联调'),document:material.includes('信用卡原路退回'),
          global:material.includes('答复用简体中文'),project:material.includes('先核对调用方'),personal:material.includes('取消订单必须幂等'),
          via:material.includes('当前项目 → 「接口网关」 → 「支付服务」')&&material.includes('取消后原路退回')&&material.includes('billing'),
          prior:material.includes('沿用'),skill:skills.length,correct:loaded.includes('只读核验支付回调与订单状态')&&loaded.includes('billing')&&loaded.includes('<skill_instructions>'),
          wrong:loaded.includes('错误来源的技能'),nativeForm:skills.every(m=>m.source.form==='instructions'),
          instruction:linked.some(m=>m.source.form==='instructions'),rawInput:current.includes('取消订单必须幂等')||current.includes('只读核验支付回调与订单状态'),
          other:material.includes('退款时必须校验租户'),unselected:material.includes('不要带这一段'),full:linked.flatMap(m=>m.source.entries.map(e=>e.full)),
          original:!current.includes('订单提交接口联调')&&!current.includes('信用卡原路退回'),history:input.includes('信用卡原路退回')}
        appendFileSync(path.join(process.env.DSH_HOME,'observations.jsonl'),JSON.stringify(details)+'\n')
      }
      let text=input.includes('FLOW_SCOPE_MARKER')?'已读取测试技能':'工作流模型返回'
      if(input.includes('订单提交接口联调'))text='订单提交接口联调'
      if(input.includes('订单回归测试'))text='订单回归测试'
      if(marker)text='已核对本轮资料 '+marker
      if(probe)text='按需核验完成 '+probe
      if(policyCheck)text='提示词检查完成 '+policyCheck
      if(input.includes('FLOW_STRUCTURED'))text=JSON.stringify({note:text,quantity:7})
      if(input.includes('Playwright 操作序列'))text=JSON.stringify([{op:'visit',path:'/'},{op:'expectVisible',selector:'h1'}])
      yield {type:'block-start',index:0,blockType:'text'}
      yield {type:'text-delta',index:0,text}
      yield {type:'block-end',index:0,block:{type:'text',text}}
      yield {type:'usage',usage:{inputTokens:36,outputTokens:12}}
      yield {type:'finish',reason:{kind:'stop'}}
    }
  }
  ctx.llm.registerAdapter([provider],adapter)
  ctx.skills.register({name:'studio-native-check',source:'runtime',description:'验证项目技能读取',content:'FLOW_SCOPE_MARKER 用于集成测试。'})
  ctx.mcpManager.register('flowdemo',{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp.cjs',import.meta.url))]})
}
