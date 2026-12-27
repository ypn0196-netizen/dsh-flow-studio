import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {Workflow,Braces,Layers3,Plug,FolderGit2,FlaskConical,History,Save,Play,Plus,Check,ChevronDown,ChevronLeft,Ellipsis,Download,Upload,Copy,Archive,RotateCcw,Undo2,Redo2,GitCompareArrows,FilePlus2,LoaderCircle,AlertTriangle,SquareCheck,StepForward,FileJson,FileStack,Settings2,X} from 'lucide-react'
import {diffLines} from 'diff'
import {blank,demo,agentTemplate,uid} from '../shared/defaults.mjs'
import {plan,checkDocument} from '../shared/plan.mjs'
import {asText,plain,scrub} from '../shared/template.mjs'
import {Btn,Select,Field,Empty,Modal,ValueDialog,Notice,Toggle,download,fileText,stamp} from './ui.jsx'
import {Workspace} from './Workspace.jsx'
import {Prompts,Skills,Mcp,Projects} from './Resources.jsx'
import {Scenarios} from './Scenarios.jsx'
import {Runs} from './Runs.jsx'
import {LinkedChats} from './LinkedChats.jsx'
import {MessagesSquare} from 'lucide-react'
const tabs=[
  ['flow','工作流',Workflow,Workspace],['prompts','提示词',Braces,Prompts],['skills','技能库',Layers3,Skills],['mcp','MCP 工具',Plug,Mcp],
  ['projects','项目关联',FolderGit2,Projects],['tests','E2E 场景',FlaskConical,Scenarios],['runs','运行记录',History,Runs]
]
const live=status=>['running','waiting','stopping'].includes(status)
const memory=new WeakMap()
export function App({rpc,host}){
  const [route]=useState(()=>host?.links?.takeRoute())
  const [origin,setOrigin]=useState(route?.sid||''),[related,setRelated]=useState(false)
  const [record,setRecord]=useState(null),[doc,setDoc]=useState(null),[list,setList]=useState([])
  const [tab,setTab]=useState('flow'),[modal,setModal]=useState(null),[toast,setToast]=useState(null),[menu,setMenu]=useState('')
  const [inventory,setInv]=useState({roots:[],skills:[],tools:[],servers:[]})
  const [run,setRun]=useState(null),[busy,setBusy]=useState(false),[fatal,setFatal]=useState('')
  const [selected,setSelected]=useState(''),[versionView,setVersionView]=useState(null)
  const [refresh,setRefresh]=useState(0)
  const timer=useRef(),history=useRef([]),future=useRef([]),latest=useRef(),popup=useRef(),busyRef=useRef(false)
  const dirty=!!doc&&JSON.stringify(doc)!==JSON.stringify(record?.document)
  const current=doc?.nodes.find(n=>n.id===selected)||doc?.nodes[0]
  const summary=useMemo(()=>doc?plan(doc,inventory):null,[doc,inventory])
  latest.current={doc,record,tab,selected,run,dirty}
  function notify(text,error=false){
    clearTimeout(timer.current);setToast({text,error});timer.current=setTimeout(()=>setToast(null),error?8500:2900)
  }
  const task=async(fn,silent=false)=>{
    if(busyRef.current&&!silent)return
    if(!silent){busyRef.current=true;setBusy(true)}
    try{return await fn()}catch(e){notify(e?.message||String(e),true)}
    finally{if(!silent){busyRef.current=false;setBusy(false)}}
  }
  function ask(data){
    setMenu('')
    return new Promise(resolve=>setModal({...data,resolve}))
  }
  async function confirm(title,description,action='确定',danger=false){
    return !!(await ask({title,description,kind:'confirm',action,danger}))
  }
  function edit(fn){
    const current=latest.current.doc
    if(!current)return
    const next=structuredClone(current)
    fn(next)
    if(JSON.stringify(current)===JSON.stringify(next))return
    history.current.push(current);if(history.current.length>65)history.current.shift()
    future.current=[];latest.current.doc=next;setDoc(next)
  }
  function changeHistory(redo=false){
    const from=redo?future:history,to=redo?history:future
    if(!from.current.length)return
    to.current.push(latest.current.doc)
    const next=from.current.pop();latest.current.doc=next;setDoc(next)
  }
  async function install(r,draft){
    if(latest.current.doc?.id&&latest.current.doc.id!==r.document.id)setOrigin('')
    setRecord(r);setDoc(draft||r.document);history.current=[];future.current=[]
    setRun(null);setSelected('');setTab('flow');setMenu('');setVersionView(null)
    setList(await rpc('list'))
    void host?.links?.refresh()
    const logs=await rpc('history',{flow:r.document.id})
    if(logs[0]&&live(logs[0].status))setRun(await rpc('status',{id:logs[0].id}))
  }
  async function start(){
    setFatal('')
    try{
      const rows=await rpc('list')
      const cached=memory.get(rpc)
      if(route?.flow&&!rows.some(x=>!x.archived&&x.id===route.flow)){
        setOrigin('');notify('关联的编排已归档或移除，本次未指定来源会话。',true)
      }
      const id=rows.find(x=>!x.archived&&x.id===route?.flow)?.id||rows.find(x=>!x.archived&&x.id===cached?.last)?.id||rows.find(x=>!x.archived)?.id||rows[0]?.id
      const prior=cached?.entries.get(id)
      const r=await rpc('get',{id})
      const use=prior?.doc?.id===id&&prior.record?.version===r.version
      await install(r,use?prior.doc:undefined)
      if(route?.flow===id){
        setTab(route.tab||'flow')
        if(route.runId){
          const record=await rpc('status',{id:route.runId,full:true})
          if(record.flow===id)setRun(record)
        }
      }else if(use){setTab(prior.tab);setSelected(prior.selected);if(prior.run?.id)setRun(await rpc('status',{id:prior.run.id}))}
    }catch(e){setFatal(e.message)}
  }
  useEffect(()=>{void start();return()=>{
    const item=latest.current
    if(item?.doc){
      const entries=memory.get(rpc)?.entries||new Map()
      entries.delete(item.doc.id);entries.set(item.doc.id,item)
      if(entries.size>20)entries.delete(entries.keys().next().value)
      memory.set(rpc,{last:item.doc.id,entries})
    }
    clearTimeout(timer.current)
  }},[rpc])
  const rootKey=doc?.projects.map(p=>p.id+'='+p.root).join('|')
  useEffect(()=>{
    if(!doc)return
    let active=true
    rpc('inventory',{document:doc}).then(value=>{if(active)setInv(value)}).catch(e=>notify(e.message,true))
    return ()=>{active=false}
  },[rootKey,doc?.id,refresh])
  useEffect(()=>{
    if(!run||!live(run.status))return
    let active=true,id
    async function sync(){
      try{
        const updated=await rpc('status',{id:run.id})
        if(!active)return
        setRun(updated)
        if(!live(updated.status)){void host?.links?.refresh();notify(updated.status==='passed'?'运行完成':updated.error||'运行结束',updated.status==='failed');return}
      }catch(e){if(active)notify(e.message,true)}
      if(active)id=setTimeout(sync,650)
    }
    id=setTimeout(sync,280)
    return ()=>{active=false;clearTimeout(id)}
  },[run?.id,live(run?.status)])
  useEffect(()=>{
    if(!menu)return
    const dismiss=e=>{if(!popup.current?.contains(e.target))setMenu('')}
    const esc=e=>{if(e.key==='Escape')setMenu('')}
    document.addEventListener('pointerdown',dismiss);document.addEventListener('keydown',esc)
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',esc)}
  },[menu])
  useEffect(()=>{
    if(!dirty)return
    const protect=e=>{e.preventDefault();e.returnValue=''}
    window.addEventListener('beforeunload',protect);return()=>window.removeEventListener('beforeunload',protect)
  },[dirty])
  async function save(){
    const snapshot=latest.current.doc
    checkDocument(snapshot)
    const r=await rpc('save',{document:snapshot,version:latest.current.record.version})
    setRecord(r);latest.current.record=r
    setList(await rpc('list'))
    void host?.links?.refresh()
    return r
  }
  async function beforeSwitch(){
    if(!dirty)return true
    if(!await confirm('保存当前改动后切换？','当前工作流有未保存内容。取消会保留编辑界面。','保存并继续'))return false
    await save();return true
  }
  function switchTo(id){
    if(!id||id===doc.id)return
    void task(async()=>{if(await beforeSwitch())await install(await rpc('get',{id}))})
  }
  async function create(kind){
    setMenu('')
    let value
    if(kind==='import'){
      const file=await fileText();if(!file)return
      value=JSON.parse(file.text);checkDocument(value)
      for(const p of value.projects)p.root=''
    }else if(kind==='copy')value=structuredClone(doc)
    else value=kind==='agent'?agentTemplate():kind==='demo'?demo():blank()
    const result=await ask({title:kind==='import'?'导入为新工作流':'新建工作流',kind:'name',value:value.title+(kind==='copy'?' 副本':''),description:kind==='import'?'导入后请重新绑定工作区。导入不会运行任何节点。':undefined,action:'创建'})
    if(!result||!await beforeSwitch())return
    value.id=uid('flow');value.title=result.value
    await install(await rpc('save',{document:value,version:0}));void host?.links?.refresh();notify('已创建工作流')
  }
  async function execute(options={},checkOnly=false){
    if(live(run?.status))return setTab('runs')
    const snapshot=latest.current.doc
    const res=await rpc('inspect',{document:snapshot,options});setInv(res.inventory)
    const p=res.summary
    const issue=p.errors.length>0
    if(checkOnly||issue||p.effects.length||options.fault||options.retry||origin){
      const text=p.rows.map((row,i)=><div className="fs-plan-line" key={i}><span>{i+1}</span>{row.map(k=>snapshot.nodes.find(n=>n.id===k)?.title||k).join(' ＋ ')}</div>)
      const outcome=await ask({title:issue?'预检未通过':checkOnly?'预检通过':'确认运行范围',kind:checkOnly||issue?'show':'confirm',
        value:undefined,action:'确认运行',description:issue?'修正下列问题后再运行。':p.selected.length+' 个节点 · '+p.rows.length+' 个阶段'+(dirty?' · 将保存本次编辑':''),
        extra:<div className="fs-stack">{origin&&<div className="fs-note">来源会话 · {host.links.title(origin)}。仅记录关联，不读取或发送聊天内容。</div>}{p.errors.map((e,i)=><Notice error key={i}>{e.node&&e.node+' · '}{e.message}</Notice>)}
        {p.warnings.map((e,i)=><Notice key={i}>{e.message}</Notice>)}{p.effects.map(e=><Notice key={e}>{e}</Notice>)}
        {options.fault&&<Notice>将在本地示例的管理端多显示一张券，预期触发断言失败。</Notice>}
        {options.retry&&<Notice>沿用相同版本中成功节点的已保存输出，重跑失败分支和测试。此操作可能再次调用模型或工具。</Notice>}{text}</div>})
      if(issue||checkOnly||!outcome)return
    }
    if(latest.current.doc!==snapshot)throw Error('预检期间配置有改动，请重新确认')
    const r=await save()
    const launched=await rpc('start',{id:r.document.id,version:r.version,options:{...options,originSessionId:origin||undefined,confirmed:true,allowExternal:true}})
    void host?.links?.refresh()
    setRun(launched);setTab('runs');setMenu('')
  }
  async function reviewVersion(version){
    const r=await rpc('get',{id:doc.id,version})
    setVersionView(r);setMenu('')
  }
  async function copyText(value){
    try{await navigator.clipboard.writeText(value);notify('已复制')}
    catch{await ask({kind:'show',title:'请选中内容复制',value})}
  }
  const studio={rpc,host,record,doc,edit,dirty,inventory,summary,refresh:()=>setRefresh(v=>v+1),
    originSessionId:origin,setOrigin,
    notify,task,ask,confirm,tab,go:setTab,run,setRun,isLive:live(run?.status),selected:current,select:setSelected,
    execute:(options,check=false)=>task(()=>execute(options,check)),busy,copyText,save,
    addWorkflow:async value=>{if(await beforeSwitch())await install(await rpc('save',{document:value,version:0}))}}
  if(fatal)return <div className="fs-root"><Empty icon={AlertTriangle} title="无法载入开发编排" description={fatal}><Btn onClick={start}>重新加载</Btn></Empty></div>
  if(!doc||!record)return <div className="fs-root"><Empty icon={LoaderCircle} title="正在载入工作流"/></div>
  const Panel=tabs.find(t=>t[0]===tab)?.[3]||Workspace
  const menuItem=(icon,label,onClick,disabled=false)=><Btn key={label} tone="ghost" icon={icon} disabled={disabled} onClick={()=>{setMenu('');void task(onClick)}}>{label}</Btn>
  return <div className="fs-root" lang="zh-CN" onKeyDown={e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();e.stopPropagation();if(!modal)void task(async()=>{await save();notify('已保存')})}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!/INPUT|TEXTAREA/.test(e.target.tagName)&&!modal){e.preventDefault();changeHistory(e.shiftKey)}
  }}>
    <div className="fs-top">
      <div className="fs-row fs-brand">{host&&<Btn icon={ChevronLeft} label="返回 DSH 会话" tone="ghost" onClick={host.back}/>}<span className="fs-logo"><Workflow size={19} strokeWidth={2.2}/></span><b>开发编排</b></div>
      <span className="fs-divider"/>
      <div className="fs-picker"><Select aria-label="切换工作流" value={doc.id} onChange={switchTo} options={list.filter(x=>!x.archived)} disabled={busy}/></div>
      <div className="fs-row smallgap" ref={popup}>
        <Btn label="新建或管理工作流" icon={Plus} tone="ghost" onClick={()=>setMenu(menu?'':'file')}/>
        <Btn label="版本与更多操作" icon={Ellipsis} tone="ghost" onClick={()=>setMenu(menu?'':'more')}/>
        {menu&&<div className="fs-menu">
          {menu==='file'?<>
            {menuItem(FilePlus2,'空白工作流',()=>create('blank'))}
            {menuItem(FolderGit2,'跨仓开发模板',()=>create('agent'))}
            {menuItem(FlaskConical,'领券测试模板',()=>create('demo'))}
            {menuItem(Copy,'另存为副本',()=>create('copy'))}
            {menuItem(Upload,'导入工作流 JSON',()=>create('import'))}
          </>:<>
            {menuItem(Settings2,'重命名',async()=>{const a=await ask({kind:'name',title:'工作流名称',value:doc.title});if(a)edit(d=>d.title=a.value)})}
            {menuItem(GitCompareArrows,'版本对比与恢复',()=>reviewVersion(record.versions[1]?.version||record.version))}
            {menuItem(FileJson,'编辑完整配置',async()=>{const a=await ask({kind:'json',title:'工作流配置',value:doc,validate:v=>{checkDocument(v);if(v.id!==doc.id)return '不可更改工作流标识'}});if(a)edit(d=>{for(const k of Object.keys(d))delete d[k];Object.assign(d,a.value)})})}
            {menuItem(Download,'导出脱敏模板',()=>{const exportDoc=scrub(doc,120000);for(const p of exportDoc.projects)p.root='';download(exportDoc,doc.id+'.json')})}
            {menuItem(RotateCcw,'重新载入',async()=>{if(!dirty||await confirm('放弃未保存的修改？','仅重新载入当前工作流。','重新载入',true))await install(await rpc('get',{id:doc.id}))})}
            {menuItem(Archive,'归档当前工作流',async()=>{if(!await confirm('归档当前工作流？','历史和配置仍会保留。','归档')||!await beforeSwitch())return;await rpc('archive',{id:doc.id,archived:true});await install(await rpc('get',{id:list.find(x=>!x.archived&&x.id!==doc.id).id}))},list.filter(x=>!x.archived).length<2||studio.isLive)}
            {list.filter(x=>x.archived).map(x=>menuItem(RotateCcw,'恢复 · '+x.title,async()=>{await rpc('archive',{id:x.id,archived:false});setList(await rpc('list'))}))}
          </>}
        </div>}
      </div>
      <div className="fs-spacer"/>
      <div className="fs-row fs-actions">
        {host?.links&&<Btn tone={origin?'subtle':'ghost'} label="关联会话" icon={MessagesSquare} onClick={()=>setRelated(true)}><span className="sl-chat-label">{origin?'来源 · '+host.links.title(origin):'关联会话'}</span></Btn>}
        <span className={'fs-saved '+(dirty?'dirty':'')}>{dirty?'有修改':'v'+record.version+' · 已保存'}</span>
        <span className="fs-row smallgap fs-undo"><Btn label="撤销" tone="ghost" icon={Undo2} disabled={!history.current.length} onClick={()=>changeHistory()}/><Btn label="重做" tone="ghost" icon={Redo2} disabled={!future.current.length} onClick={()=>changeHistory(true)}/></span>
        <Btn label="保存工作流 (Ctrl+S)" icon={Save} disabled={busy||!dirty} onClick={()=>task(async()=>{await save();notify('已保存')})}/>
        <Btn icon={SquareCheck} disabled={busy} onClick={()=>studio.execute({},true)}>预检</Btn>
        <Btn icon={studio.isLive?History:Play} tone="primary" disabled={busy} onClick={()=>studio.isLive?setTab('runs'):studio.execute()}>{studio.isLive?'查看运行':'运行'}</Btn>
      </div>
    </div>
    <nav className="fs-tabs" aria-label="开发工具">{tabs.map(([id,title,Icon])=><button type="button" key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}><Icon size={16}/>{title}{id==='runs'&&studio.isLive&&<i className="fs-live"/>}</button>)}</nav>
    <main className={'fs-body view-'+tab}><Panel key={doc.id+tab} studio={studio}/></main>
    {related&&<LinkedChats studio={studio} close={()=>setRelated(false)}/>}
    {modal&&<ValueDialog config={modal} close={value=>{modal.resolve(value);setModal(null)}}/>}
    {versionView&&<Modal title="版本对比与恢复" wide close={()=>setVersionView(null)} footer={<><Btn onClick={()=>setVersionView(null)}>关闭</Btn><Btn icon={RotateCcw} tone="primary" onClick={()=>{edit(d=>{for(const k of Object.keys(d))delete d[k];Object.assign(d,structuredClone(versionView.document))});setVersionView(null);notify('已载入选中版本，保存后生效')}}>载入此版本</Btn></>}>
      <Select title="选择历史版本" options={record.versions.map(v=>[v.version,'v'+v.version+' · '+stamp(v.updated)+' · '+v.title])} value={versionView.version} onChange={v=>task(()=>reviewVersion(Number(v)))}/>
      <div className="fs-muted">红色为历史版本，绿色为当前编辑。载入后仍可以撤销。</div>
      <pre className="fs-code">{diffLines(asText(versionView.document),asText(doc),{timeout:300})?.map((s,i)=><span key={i} className={s.added?'fs-add':s.removed?'fs-remove':''}>{s.value}</span>)||'差异过大，请导出后比较。'}</pre></Modal>}
    {toast&&<div role={toast.error?'alert':'status'} className={'fs-toast '+(toast.error?'bad':'')}><span>{toast.error?<AlertTriangle size={17}/>:<Check size={17}/>}</span><div>{toast.text}</div><Btn label="关闭提示" icon={X} tone="ghost" onClick={()=>setToast(null)}/></div>}
  </div>
}
