import {randomUUID,createHash} from 'node:crypto'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'
import {Ajv} from '../dist/vendor.mjs'
import {plan,downstream,upstream,checkDocument} from '../shared/plan.mjs'
import {compose,requirements,matches,render,cleanText,scrub,asText,plain} from '../shared/template.mjs'
import {runSuite} from './e2e.mjs'
import {writeReports} from './report.mjs'
import {inspectProject,projectInputs} from './projects.mjs'
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const shortError=e=>cleanText(e?.message||e,1200)
const copy=v=>structuredClone(v)
const deadline=seconds=>AbortSignal.timeout(Math.floor(Math.max(1,Math.min(3600,Number(seconds)||180))*1000))
function validateSchema(schema,value){
  const ajv=new Ajv({strict:false,allErrors:false,validateFormats:false,ownProperties:true,addUsedSchema:false})
  const valid=ajv.compile(schema)
  if(value!==undefined&&!valid(value))throw Error('结构校验未通过 · '+ajv.errorsText(valid.errors,{separator:'，'}))
}
export function parseResult(text,schema){
  let value
  try{value=JSON.parse(text.trim().replace(/^~~~(?:json)?\s*/i,'').replace(/~~~$/,'').replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\x60{3}$/,''))}
  catch{throw Error('输出需要有效的 JSON')}
  validateSchema(schema,value)
  return value
}
function projectedRun(row){
  return {id:row.id,title:row.title,flow:row.flow,version:row.version,mode:row.mode,status:row.status,started:row.started,
    ended:row.ended,error:row.error,waiting:row.waiting,source:row.source,originSessionId:row.originSessionId,
    nodes:row.nodes.map(n=>({...n,prompt:undefined,text:n.text?.slice(0,7000),output:undefined}))}
}
export class Runner{
  constructor(store,adapter,options={}){
    this.store=store;this.adapter=adapter;this.jobs=new Map();this.options=options
  }
  async inspect(doc,options={}){
    const inventory=await this.adapter.inventory(doc)
    const summary=plan(doc,inventory,options)
    for(const node of doc.nodes){
      if(!summary.selected.includes(node.id))continue
      try{
        if(node.schema)validateSchema(node.schema)
        const project=doc.projects.find(p=>p.id===node.project)
        const keys=summary.previews[node.id]?.nodeRefs||[]
        if(project&&keys.some(k=>/^(projects|git|files)\./.test(k)))await projectInputs(doc,node,keys,inventory.roots)
        if(node.kind==='mcp'&&!node.replay){
          const schema=inventory.tools.find(t=>t.name===node.tool)?.parameters
          if(schema&&!JSON.stringify(node.args||{}).includes('{{'))validateSchema(schema,node.args||{})
        }
      }catch(e){summary.errors.push({node:node.id,message:shortError(e)})}
    }
    return {summary,inventory}
  }
  async start(doc,version,options={}){
    checkDocument(doc)
    if(this.jobs.size>=3||[...this.jobs.values()].some(j=>j.row.flow===doc.id))throw Error('此工作流正在运行或已达到并发上限')
    if(this.options.localOnly&&doc.suites.some(s=>s.baseURL!=='demo://coupon')&&!options.allowExternal)throw Error('非示例测试请先确认目标站点')
    const {summary,inventory}=await this.inspect(doc,options)
    if(summary.errors.length)throw Error(summary.errors.map(x=>[x.node,x.message].filter(Boolean).join(' · ')).join('\n'))
    if(summary.effects.length&&!options.confirmed)throw Error('此工作流包含模型、外部工具或站点操作，请先确认')
    if(options.fault&&!doc.suites.some(s=>s.baseURL==='demo://coupon'))throw Error('故障演示仅适用于内置场景')
    const source=options.retry?await this.store.getRun(options.retry):null
    if(source&&(source.flow!==doc.id||source.fingerprint!==digest(doc)))throw Error('工作流版本已变动，请重新运行，避免误用旧结果')
    const startAt=Date.now(),id='run-'+startAt+'-'+randomUUID().slice(0,8)
    const row={id,flow:doc.id,title:doc.title,version,started:startAt,fingerprint:digest(doc),status:'running',
      mode:options.fault?'fault':options.retry?'retry':options.step?'step':options.target?'target':'full',
      nodes:summary.rows.flat().map(key=>{const node=doc.nodes.find(n=>n.id===key);return {id:key,kind:node.kind,title:node.title,status:'pending',project:node.project}}),
      source:source?.id,originSessionId:options.originSessionId||source?.originSessionId,options:scrub({target:options.target,impact:options.impact,cases:options.cases}),projects:[]}
    const run={row,controller:new AbortController(),doc,inventory,summary,options,source,step:!!options.step,debugSteps:!!options.debugSteps,outputs:Object.create(null)}
    if(this.jobs.size>=3||[...this.jobs.values()].some(j=>j.row.flow===doc.id))throw Error('此工作流正在运行或已达到并发上限')
    this.jobs.set(id,run)
    try{await this.store.putRun(row)}catch(e){this.jobs.delete(id);throw e}
    run.done=this.drive(run).catch(e=>{row.error=shortError(e);row.status='failed';this.options.onError?.(e)}).finally(()=>this.jobs.delete(id))
    return copy(projectedRun(row))
  }
  async status(id,full=false){
    const job=this.jobs.get(id)
    const row=job?.row||await this.store.getRun(id)
    if(!job&&['running','waiting','stopping'].includes(row.status)){
      row.status='interrupted';row.error='宿主已重启或该运行属于另一个进程，未确认完成'
    }
    const result=copy(full?row:projectedRun(row))
    if(job&&row.ended){result.status='running';delete result.ended}
    return result
  }
  control(id,action,answer=''){
    const job=this.jobs.get(id)
    if(!job)throw Error('运行已经结束，请刷新记录')
    if(action==='cancel'){
      job.row.status='stopping'
      job.controller.abort(Error('用户已停止运行'))
      job.resume?.()
    }else if(action==='pause'){
      job.step=true
    }else if(['continue','next','approve'].includes(action)){
      if(!job.resume)throw Error('运行未处于暂停状态')
      if(job.row.waiting?.kind==='gate'&&action!=='approve')throw Error('请明确确认此节点')
      if(job.row.waiting?.kind==='e2e')job.debugSteps=action==='next'
      else if(action!=='approve')job.step=action==='next'
      job.resume(String(answer).slice(0,8000))
    }else throw Error('不支持的控制命令')
    return projectedRun(job.row)
  }
  async wait(job,kind,node,prompt,signal=job.controller.signal){
    const {row,controller}=job
    signal.throwIfAborted()
    const waiting={kind,node,prompt:cleanText(prompt,6000)}
    // A client can request a screenshot as soon as it observes 'waiting'.
    // Publish the pause only after the matching artifact manifest is durable.
    await this.store.putRun({...copy(row),status:'waiting',waiting})
    signal.throwIfAborted()
    row.status='waiting';row.waiting=waiting
    const pending=new Promise(resolve=>{job.resume=resolve})
    const abort=()=>job.resume?.()
    signal.addEventListener('abort',abort,{once:true})
    try{
      const value=await pending
      signal.throwIfAborted()
      return value
    }finally{
      signal.removeEventListener('abort',abort)
      job.resume=undefined;delete row.waiting
      row.status=controller.signal.aborted?'stopping':'running'
    }
  }
  async drive(job){
    const {summary,controller,doc,row,options,inventory,source}=job, signal=controller.signal
    try{
      if(row.originSessionId)await this.options.trackSession?.(row)
      const needed=new Set(row.nodes.map(n=>n.project))
      for(const p of doc.projects)if(p.root&&needed.has(p.id)){
        const {git}=await inspectProject(p,inventory.roots)
        row.projects.push({id:p.id,branch:git.branch,commit:git.commit,changed:git.changed})
      }
      const rejectReuse=new Set(source?downstream(doc.nodes,source.nodes.filter(n=>!['passed','reused'].includes(n.status)).map(n=>n.id)):[])
      if(source&&digest(row.projects)!==digest(source.projects))throw Error('仓库状态已变更，请完整重跑')
      let completed=0
      for(const layer of summary.rows){
        signal.throwIfAborted()
        const group=layer.map(k=>row.nodes.find(n=>n.id===k))
        // Single-step, approval and shared writable roots are always scheduled serially.
        const ordered=group.filter(n=>n.kind==='gate'||n.kind==='e2e'||doc.nodes.find(v=>v.id===n.id)?.mode==='write')
        const parallel=group.filter(n=>!ordered.includes(n))
        const schedule=async n=>{
          signal.throwIfAborted()
          const node=doc.nodes.find(v=>v.id===n.id)
          const old=source?.nodes.find(x=>x.id===n.id)
          if(old&&!rejectReuse.has(n.id)&&old.output!==undefined&&n.kind!=='gate'){
            Object.assign(n,{status:'reused',output:old.output,text:old.text,ms:0,source:source.id})
            job.outputs[n.id]=copy(old.output);return
          }
          if(node.needs.some(k=>['blocked','failed','cancelled'].includes(row.nodes.find(m=>m.id===k)?.status))){
            n.status='blocked';n.error='上游节点失败';return
          }
          if(job.step&&completed>0&&node.kind!=='gate')await this.wait(job,'step',n.id,'下一步 · '+n.title)
          completed++
          await this.execute(job,n,node)
        }
        // Limit simultaneous browser/agent launches and preserve independent results.
        const concurrent=job.step?1:3
        for(let i=0;i<parallel.length;i+=concurrent){
          const batch=parallel.slice(i,i+concurrent)
          if(job.step){for(const n of batch)await schedule(n)}
          else await Promise.all(batch.map(schedule))
        }
        for(const n of ordered)await schedule(n)
        await this.store.putRun(copy(row))
      }
      signal.throwIfAborted()
      const failed=row.nodes.filter(n=>n.status==='failed')
      row.status=failed.length?'failed':'passed'
      if(failed.length)row.error=failed.map(n=>n.title+' · '+n.error).join(' / ').slice(0,1400)
    }catch(e){
      row.status=signal.aborted?'cancelled':'failed';row.error=shortError(signal.reason||e)
    }finally{
      row.ended=Date.now();delete row.waiting
      for(const n of row.nodes)if(['running','pending','waiting'].includes(n.status))n.status=signal.aborted?'cancelled':'blocked'
      try{await writeReports(this.store.runDir(row.id),row)}catch(e){row.reportError=shortError(e)}
      await this.store.putRun(copy(row))
    }
  }
  async execute(job,n,node){
    const {row,doc,options,inventory,controller,outputs}=job
    const project=doc.projects.find(p=>p.id===node.project)
    const jobSignal=controller.signal
    const signal=node.kind==='gate'?jobSignal:AbortSignal.any([jobSignal,deadline(node.timeout)])
    const allowed=new Set(upstream(doc.nodes,node.needs))
    const steps=Object.fromEntries(Object.entries(outputs).filter(([id])=>allowed.has(id)))
    const scope={steps,project,input:doc.inputs,env:doc.environment}
    n.status='running';n.started=Date.now()
    try{
      if(!matches(node.when,scope)){n.status='skipped';outputs[n.id]={skipped:true};return}
      const {skills,tools}=requirements(doc,node)
      const bodies=Object.create(null)
      n.skills=[];n.tools=tools
      for(const key of skills){
        const local=doc.skills.find(s=>s.id===key)
        if(local)n.skills.push({id:key,source:'workflow',revision:digest(local.body).slice(0,12)})
        else{
          const s=await this.adapter.skill(key,project,signal)
          bodies[key]=s.content;n.skills.push({id:key,source:s.source,revision:s.revision})
        }
      }
      Object.assign(scope,await projectInputs(doc,node,job.summary.previews[node.id]?.nodeRefs,inventory.roots))
      const prepared=compose(doc,node,scope,{skillBodies:bodies})
      const request={node,project,tools,signal,onSession:async id=>{
        n.sessionId=id
        await this.options.trackSession?.(row,n)
      }}
      const text=prepared.text
      n.prompt=cleanText(text,48000);n.tokens=prepared.tokens
      let output={text}
      signal.throwIfAborted()
      if(node.kind==='agent'){
        const result=await this.adapter.ask(request,text)
        Object.assign(n,{usage:result.usage,calls:result.calls,model:result.model})
        output={text:result.text}
      }else if(node.kind==='mcp'&&node.replay===true){
        const sample=doc.replays?.[node.tool]
        if(!sample)throw Error('未保存回放样本')
        output={...copy(sample.result),replay:true}
        n.replay=true;n.sampleTime=sample.created
      }else if(node.kind==='mcp'){
        const args=render(node.args??{},scope)
        const schema=inventory.tools.find(t=>t.name===node.tool)?.parameters
        if(schema)validateSchema(schema,args)
        output=await this.adapter.callTool(request,args)
        if(asText(output).length>160000)throw Error('MCP 结果过大，请在参数中缩小查询范围')
      }else if(node.kind==='gate'){
        n.status='waiting'
        const answer=await this.wait(job,'gate',node.id,text||node.title)
        output={text:answer||'已确认',approved:true}
      }else if(node.kind==='e2e'){
        const dir=path.join(this.store.runDir(row.id),node.id)
        await mkdir(dir,{recursive:true})
        const suite=doc.suites.find(s=>s.id===node.suite)
        const previous=job.source?.nodes.find(x=>x.id===n.id)?.report
        const failedCases=previous?.cases.filter(c=>c.status!=='passed').map(c=>c.id)||[]
        const cases=options.cases?.[node.id]||failedCases
        const debug=this.options.cli?undefined:{
          active:()=>job.debugSteps,
          pause:(info,pauseSignal)=>this.wait(job,'e2e',node.id,'用例 '+info.case+' · 下一步 '+info.next+'\n'+asText({变量:info.variables,上一步:info.previous}),pauseSignal)
        }
        n.report=await runSuite({doc,suite,signal,dir,flowContext:scope,cases,debug,fault:options.fault===true,onChange:report=>{n.report=report}})
        if(n.report.failed)throw Error(n.report.cases.filter(c=>c.status!=='passed').map(c=>c.id+' · '+(c.error||c.cleanupError)).join(' / '))
        output={text:n.report.passed+' 个用例通过',passed:n.report.passed,failed:n.report.failed}
      }
      signal.throwIfAborted()
      if(node.schema){
        const structured=output.value?.structuredContent
        if(structured!==undefined){validateSchema(node.schema,structured);output.value=structured}
        else output.value=parseResult(output.text,node.schema)
      }
      if(asText(output).length>200000)throw Error('节点输出过长，请减小数据量')
      outputs[node.id]=output
      n.text=cleanText(output.text,48000);n.output=scrub(output,48000);n.status='passed'
    }catch(e){n.status=jobSignal.aborted?'cancelled':'failed';n.error=shortError(signal.aborted?signal.reason:e)}
    finally{n.ms=Date.now()-n.started}
  }
  async close(){
    const jobs=[...this.jobs.values()]
    for(const j of jobs)this.control(j.row.id,'cancel')
    await Promise.allSettled(jobs.map(j=>j.done))
  }
}
