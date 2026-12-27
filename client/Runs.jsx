import React,{useEffect,useState,useRef} from 'react'
import {Activity,Download,Play,RefreshCw,History,ChevronRight,ArrowUpRight,Copy,Check,GitCompareArrows,FlaskConical,Pause,Square,StepForward,RotateCcw,Layers,FileText,Sparkles,Eye,Image,ArrowRight,Workflow,FilePlus2} from 'lucide-react'
import {Btn,Field,Heading,Select,Modal,Status,Notice,Empty,stamp,elapsed,download,ListEditor} from './ui.jsx'
import {asText,scrub} from '../shared/template.mjs'
import {uid} from '../shared/defaults.mjs'
import {diffLines} from 'diff'
import {makeRepair} from '../shared/assist.mjs'
export async function fetchArtifact(rpc,run,node,ref){
  const parts=[];let offset=0
  if(ref.bytes>200*1024*1024)throw Error('附件超过 200 MB，请在宿主数据目录查看')
  do{
    const result=await rpc('artifact',{id:run,node,file:ref.file,offset})
    if(result.offset<=offset||ref.bytes!==undefined&&result.total!==ref.bytes)throw Error('附件已变化')
    ref={...ref,bytes:result.total}
    offset=result.offset;const bin=atob(result.data)
    parts.push(Uint8Array.from(bin,c=>c.charCodeAt(0)))
  }while(offset<ref.bytes)
  return new Blob(parts,{type:ref.type})
}
function Case({studio,run,node,c}){
  const [url,setURL]=useState('')
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
  async function artifact(a){
    const file=await fetchArtifact(studio.rpc,run.id,node.id,a)
    if(a.type==='image/png')setURL(URL.createObjectURL(file))
    else download(file,c.id+'-'+a.file.split('/').at(-1))
  }
  return <details className="fs-case" open={c.status==='failed'||c.status==='running'}>
    <summary><ChevronRight size={16}/><b>{c.id}</b><span className="fs-muted">{c.steps.length} 步 · {elapsed(c.ms)}</span><Status value={c.status}/></summary>
    <div className="fs-case-inner fs-stack">
      {c.error&&<Notice error>{c.error}</Notice>}{c.cleanupError&&<Notice error>清理未完成 · {c.cleanupError}</Notice>}
      {c.traceWarning&&<Notice>{c.traceWarning}</Notice>}
      <div className="fs-log">{c.steps.map((s,i)=><div className="fs-log-line" key={i}>
        <span className="fs-muted">{i+1}</span><div><b>{s.cleanup?'清理 · ':''}{s.title}{s.total>1?' ('+s.iteration+'/'+s.total+')':''}</b>
        <small>{s.role}{s.expected!==undefined?'　期望 '+asText(s.expected)+' · 实际 '+asText(s.actual):''}</small>
        {s.error&&<small className="fs-red">{s.error}</small>}</div>
        <span className="fs-muted">{elapsed(s.ms)}</span><Status value={s.status}/>
      </div>)}</div>
      {c.network?.length>0&&<details className="fs-section"><summary>网络请求 · {c.network.length}</summary>
        <pre className="fs-code">{c.network.map(x=>x.status+'  '+x.method+'  '+x.path+'  · '+x.role).join('\n')}</pre></details>}
      {c.console?.length>0&&<details className="fs-section"><summary>浏览器日志 · {c.console.length}</summary><pre className="fs-code">{c.console.map(x=>x.role+' · '+x.type+'  '+x.text).join('\n')}</pre></details>}
      {c.artifacts?.length>0&&<div className="fs-row wrap">{c.artifacts.map(a=><Btn key={a.file} icon={a.type==='image/png'?Image:Download} disabled={studio.busy||run.status==='running'} onClick={()=>studio.task(()=>artifact(a))}>{a.label} · {Math.ceil(a.bytes/1024)} KB</Btn>)}</div>}
    </div>
    {url&&<Modal wide title={c.id+' · 失败现场'} close={()=>setURL('')} footer={<Btn icon={Download} onClick={()=>{const a=document.createElement('a');a.href=url;a.download=c.id+'.png';a.click()}}>保存图片</Btn>}><img className="fs-proof" src={url} alt="测试失败时的页面"/></Modal>}
  </details>
}
const modes={full:'完整运行',step:'单步调试',retry:'复测',fault:'故障演示',target:'指定节点'}
export function Runs({studio}){
  const {run,setRun,doc,rpc,host,isLive,task,ask,confirm,notify,record,edit}=studio
  const [items,setItems]=useState([]),[other,setOther]=useState(null),[answer,setAnswer]=useState(''),[compare,setCompare]=useState(null),[error,fail]=useState('')
  const current=other||run
  const writable=doc.projects.filter(p=>p.root&&!p.readOnly)
  const [repairProject,pickProject]=useState('')
  const refresh=async()=>{
    const data=await rpc('history',{flow:doc.id})
    setItems(data)
    if(!run&&data.length)setRun(await rpc('status',{id:data[0].id,full:true}))
  }
  useEffect(()=>{void refresh().catch(e=>fail(e.message))},[doc.id,run?.id,run?.status])
  useEffect(()=>{setOther(null);setCompare(null);setAnswer('')},[run?.id])
  useEffect(()=>{
    if(!run?.id||isLive||run.nodes.some(n=>n.prompt!==undefined))return
    let active=true
    rpc('status',{id:run.id,full:true}).then(v=>{if(active)setRun(v)}).catch(e=>fail(e.message))
    return ()=>{active=false}
  },[run?.id,run?.status])
  const control=action=>task(async()=>{
    if(action==='cancel'&&!await confirm('停止这次运行？','已完成的改动不会自动撤销，测试会尝试清理数据。','停止运行',true))return
    const next=await rpc('control',{id:run.id,action,answer});setRun(next);setAnswer('')
  })
  async function saveAs(n,type){
    const r=await ask({title:type==='skill'?'沉淀为工作流技能':'保存为提示词片段',description:'请先删除临时路径和敏感信息，调整后仅保存到当前编辑中的工作流。',kind:'text',value:(type==='skill'?n.text:n.prompt)||n.text,action:'加入工作流'})
    if(!r||!r.value.trim())return
    edit(d=>{if(type==='skill')d.skills.push({id:uid('skill'),name:n.title+' · 运行提取',body:r.value,description:'源自 '+current.id,requires:[]})
      else d.blocks.push({id:uid('part'),title:n.title+' · 运行提取',body:r.value})})
    notify('已加入，记得保存工作流')
  }
  async function diagnose(n){
    const description='运行 '+current.title+'，节点 '+n.title+'\n'+n.error+'\n'+asText(n.report?.cases.filter(c=>c.error).map(c=>({error:c.error,steps:c.steps,network:c.network})))
    const root=doc.projects.find(p=>p.id===n.project)?.root||studio.inventory.roots[0]?.path
    if(!root||!studio.inventory.native)return ask({title:'失败分析材料',kind:'show',value:description})
    const choice=await ask({kind:'text',title:'用 DSH 分析失败',value:description,description:'以下内容将发给默认模型，只读分析，不修改断言和代码。',action:'开始分析'})
    if(!choice)return
    const result=await rpc('aiDraft',{description:choice.value,root,type:'diagnose',confirmed:true})
    await ask({title:'DSH 分析建议',kind:'show',value:result.text})
  }
  async function repair(n){
    const next=makeRepair(doc,n,current,repairProject||writable[0]?.id)
    if(await confirm('生成独立的修复流程？','创建只读分析、人工确认、代码修复和复测四个节点。当前不会调用模型或改动代码。','生成草稿'))await studio.addWorkflow(next)
  }
  const rows=items.map(x=>x.id===run?.id?run:x)
  if(run&&!rows.some(x=>x.id===run.id))rows.unshift(run)
  return <ListEditor title="执行历史" items={rows} selected={current?.id} onPick={id=>task(async()=>{setCompare(null);setOther(id===run?.id?null:await rpc('status',{id,full:true}))})}
    extra={<Btn icon={RefreshCw} tone="ghost" onClick={()=>task(refresh)}>刷新记录</Btn>}
    renderRow={x=><><div className="fs-between"><b>{modes[x.mode]||'运行'}</b><Status value={x.status}/></div><small>{stamp(x.started)} · v{x.version}</small></>}>
    {error&&<Notice error>{error}</Notice>}
    {!current?<Empty icon={History} title="还没有运行记录" description="预检工作流后即可运行。内置领券流程不需要模型密钥。"><Btn tone="primary" icon={Play} onClick={()=>studio.execute()}>运行当前工作流</Btn></Empty>:
      <div className="fs-content roomy">
        {other&&isLive&&<Btn tone="subtle" onClick={()=>setOther(null)}>返回正在运行的任务</Btn>}
        <Heading title={current.title} description={stamp(current.started)+' · v'+current.version+' · '+(current.ended?elapsed(current.ended-current.started):modes[current.mode])}>
          <Status value={current.status}/>
          {!other&&isLive?<>{run.status==='running'&&<Btn icon={Pause} onClick={()=>control('pause')}>下一步暂停</Btn>}<Btn icon={Square} tone="danger" onClick={()=>control('cancel')}>停止</Btn></>:<>
            {current.status==='failed'&&<Btn icon={RotateCcw} disabled={isLive||studio.busy||studio.dirty||record.version!==current.version} onClick={()=>studio.execute({retry:current.id,target:current.options?.target,impact:current.options?.impact})}>复测失败项</Btn>}
            <Btn icon={Download} onClick={()=>download(scrub(current,48000),current.id+'.json')}>导出记录</Btn>
            {current.ended&&<Btn tone="subtle" icon={Download} disabled={studio.busy} onClick={()=>task(async()=>{
              if(!await confirm('导出证据包？','包含 HTML、JUnit、JSON 和相关截图与 Trace。原始附件可能含有测试数据，分享前请检查。','下载 ZIP'))return
              const file=await fetchArtifact(rpc,current.id,'$report',{file:'evidence.zip',type:'application/zip'})
              download(file,current.id+'.zip')
            })}>证据包</Btn>}
          </>}
        </Heading>
        {current.originSessionId&&host?.links&&<div className="fs-between fs-card wrap">
          <div><small className="fs-muted">来源会话</small><h3>{host.links.title(current.originSessionId)}</h3></div>
          <Btn icon={ArrowUpRight} tone="subtle" onClick={()=>host.links.reveal(current.originSessionId,'flows')}>回到来源聊天</Btn>
        </div>}
        {current.mode==='fault'&&<Notice>这是故障注入运行。管理端计数被故意增加，用于核对定位能力。</Notice>}
        {current.error&&<Notice error>{current.error}</Notice>}
        {!other&&current.waiting&&<div className="fs-card fs-stack waiting">
          <h3>{current.waiting.kind==='gate'?'需要你确认':'已暂停'}</h3><pre className="fs-code">{current.waiting.prompt}</pre>
          {current.waiting.kind==='gate'?<><Field title="答复" multi={3} value={answer} onChange={setAnswer} placeholder="可选，将答复传给下游节点"/><Btn tone="primary" icon={Check} onClick={()=>control('approve')}>确认并继续</Btn></>:
            <div className="fs-row"><Btn icon={StepForward} onClick={()=>control('next')}>执行下一步</Btn><Btn icon={Play} tone="primary" onClick={()=>control('continue')}>继续全部</Btn></div>}
        </div>}
        <div className="fs-card fs-stack">
          <div className="fs-between wrap"><h3>执行详情</h3>
            {items.length>1&&<Select aria-label="选择对比运行" placeholder="对比其他运行" value={compare?.id} options={items.filter(r=>r.id!==current.id).map(r=>[r.id,stamp(r.started)+' · v'+r.version])} onChange={v=>task(async()=>setCompare(v?await rpc('status',{id:v,full:true}):null))}/>}
          </div>
          {current.projects?.length>0&&<details className="fs-section"><summary>仓库快照</summary><pre className="fs-code">{asText(current.projects)}</pre></details>}
          {current.nodes.map((n,i)=>{
            const base=compare?.nodes.find(x=>x.id===n.id)
            return <div key={n.id} className="fs-run-node"><div className="fs-between wrap">
              <div className="fs-row"><span className="fs-index">{i+1}</span><b>{n.title}</b><span className="fs-muted">{elapsed(n.ms)}</span></div>
              <div className="fs-row"><Status value={n.status}/>{n.sessionId&&host&&<Btn tone="ghost ink" icon={ArrowUpRight} onClick={()=>host.openSession(n.sessionId)}>打开会话</Btn>}</div>
            </div>
            {n.replay&&<Notice>离线回放 · 样本时间 {stamp(n.sampleTime)}，未调用实际工具。</Notice>}
            {n.error&&!n.report&&<p className="fs-red">{n.error}</p>}
            {n.error&&<div className="fs-row"><Btn icon={Sparkles} disabled={studio.busy} onClick={()=>task(()=>diagnose(n))}>{studio.inventory.native?'分析失败':'查看分析材料'}</Btn></div>}
            {n.status==='failed'&&n.report&&studio.inventory.native&&writable.length>0&&current.version===record.version&&!studio.dirty&&doc.suites.some(s=>s.id===n.report.suite&&s.baseURL!=='demo://coupon')&&<div className="fs-row wrap">
              <Select aria-label="修复项目" value={repairProject||writable[0].id} options={writable} onChange={pickProject}/>
              <Btn icon={Workflow} disabled={isLive||studio.busy} onClick={()=>task(()=>repair(n))}>生成修复流程</Btn></div>}
            {n.report?.cases.map(c=><Case key={c.id} studio={studio} run={current} node={n} c={c}/>)}
            {(n.text||n.prompt)&&<details className="fs-section"><summary>查看输入与输出{n.tokens?' · 约 '+n.tokens+' tokens':''}</summary>
              {n.prompt&&<><small className="fs-muted">提示词</small><pre className="fs-code">{n.prompt}</pre></>}
              {n.text&&n.text!==n.prompt&&<><small className="fs-muted">输出</small><pre className="fs-code">{n.text}</pre></>}
              {(n.skills?.length>0||n.tools?.length>0||n.model)&&<pre className="fs-code">{asText({skills:n.skills,tools:n.tools,model:n.model,usage:n.usage,calls:n.calls})}</pre>}
              <div className="fs-row wrap"><Btn tone="ghost ink" icon={Copy} onClick={()=>studio.copyText(n.text||n.prompt)}>复制</Btn>
                {host&&<Btn tone="ghost ink" icon={ArrowUpRight} onClick={()=>host.draft(studio.inventory.roots.find(r=>r.path===doc.projects.find(p=>p.id===n.project)?.root)?.id,n.text||n.prompt)}>追加到会话草稿</Btn>}
                {n.prompt&&<Btn tone="ghost ink" icon={FilePlus2} onClick={()=>saveAs(n,'prompt')}>提取提示词</Btn>}
                {n.text&&<Btn tone="ghost ink" icon={Layers} onClick={()=>saveAs(n,'skill')}>提取技能</Btn>}</div>
            </details>}
            {compare&&<div className="fs-compare">{base?<><div className="fs-row"><Status value={base.status}/><span className="fs-muted">{elapsed(base.ms)} → {elapsed(n.ms)}　预估输入 {base.tokens||0} → {n.tokens||0} tokens</span></div>
              {base.text!==n.text&&<pre className="fs-code">{diffLines(base.text||'',n.text||'',{timeout:200})?.map((d,j)=><span key={j} className={d.added?'fs-add':d.removed?'fs-remove':''}>{d.value}</span>)||'结果差异过大'}</pre>}</>:<span>另一版本没有此节点</span>}</div>}
            </div>
          })}
        </div>
      </div>}
  </ListEditor>
}
