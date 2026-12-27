import React,{useState,useEffect,useRef,useSyncExternalStore} from 'react'
import {Workflow,Link2,Plus,FolderGit2,LibraryBig,PanelRightOpen,MessagesSquare,Link2Off,Play,ArrowUpRight,ArrowLeft,ChevronRight,RefreshCw,History,Layers3,Copy,Check,GitFork,GitBranch,GitMerge,Quote,X,Search,MessageCirclePlus,SquareCheck,MessageSquare,AlertTriangle,LoaderCircle,Clock3,CornerDownRight} from 'lucide-react'
import {Library} from './Library.jsx'
import {Button,Glyph,Select,SearchBox,Empty,CheckBox} from './library-ui.jsx'
import {Btn,Modal,Status,stamp,Field,Notice,statusLabels} from './ui.jsx'
import {LIB_KINDS,shortened} from '../shared/library.mjs'
import {createSessionIndex} from './session-index.mjs'
import {ContextPane,ContextShortcut,ContextMenuItem,ContextSummary} from './ContextPane.jsx'

const reasons={manual:'手动关联',launch:'发起运行',node:'节点会话',created:'从本聊天新建',inherited:'继承'}
const kindLabel={quote:'引用过',insert:'插入过',new:'新聊天草稿',inherited:'继承'}
const active=new Set(['running','waiting','stopping'])
function useIndex(controller){return useSyncExternalStore(controller.subscribe,controller.get,controller.get)}
function WorkflowButton({index,sid,menu=false,dismiss}){
  const row=useIndex(index).byId.get(sid)
  const total=row?.count||0
  const label=total?'关联编排 · '+total+' 个':'关联编排'
  const click=e=>{e.stopPropagation();dismiss?.();index.reveal(sid,'flows')}
  if(menu)return <button type="button" role="menuitem" className="sl-menu" onClick={click}><Workflow size={15}/><span>{label}</span></button>
  return <button type="button" data-flow-link={sid} className={'sl-action'+(total?' linked':'')} aria-label={label} title={label} onClick={click}>
    <Workflow size={14} strokeWidth={1.8}/>{total>0?<span>{total>99?'99+':total}</span>:null}
  </button>
}
function Indicator({index,sid,hover}){
  const row=useIndex(index).byId.get(sid)
  if(!row?.count&&!row?.contexts)return null
  const context=row.contexts?'已关联 '+row.contexts+' 项资料'+(row.paused?' · 已暂停':' · 可用 '+((row.auto||0)+row.once+row.always)):''
  if(hover)return <><div className="sl-hover">{!!row.count&&<><Workflow size={13}/>关联编排 {row.count} · {row.titles.map(t=>shortened(t,24)).join('、')}{row.count>3?'…':''}</>}</div>
    {context&&<div className="sl-hover"><Link2 size={13}/>{context}</div>}</>
  return <span className="sl-badge" data-flow-count={row.count} aria-label={['关联编排 '+row.count+' 个',context].filter(Boolean).join('，')}>
    {!!row.count&&<><Workflow size={13} strokeWidth={1.9}/>{row.count>99?'99+':row.count}</>}
    {context&&<><Link2 size={13}/>{row.contexts}</>}</span>
}
export function installSessionLinks(ctx,bridge,rpc,slot){
  const index=createSessionIndex(ctx,rpc,bridge)
  bridge.connectIndex(index)
  const entry={id:'flow-studio-session-links',order:55,label:()=> '关联编排'}
  slot('sidebar.workspaces.session.row.action',entry,({sessionId})=><WorkflowButton index={index} sid={sessionId}/>)
  slot('sidebar.session.row.trailing',entry,({sessionId})=><Indicator index={index} sid={sessionId}/>)
  slot('sidebar.session.row.hover',entry,({sessionId})=><Indicator index={index} sid={sessionId} hover/>)
  slot('sidebar.workspaces.session.menu.item',entry,function Menu({sessionId,useMenuOpenState}){
    const [,setOpen]=useMenuOpenState()
    return <WorkflowButton index={index} sid={sessionId} menu dismiss={()=>setOpen(false)}/>
  })
  slot('sidebar.workspaces.session.menu.item',{id:'flow-studio-context-menu',order:56,label:()=>'会话上下文'},function Menu({sessionId,useMenuOpenState}){
    const [,setOpen]=useMenuOpenState()
    return <ContextMenuItem bridge={bridge} sid={sessionId} dismiss={()=>setOpen(false)}/>
  })
  slot('conversation.input.left',{id:'flow-studio-context',order:47,inject:sessionId=>({contextId:sessionId})},
    props=><ContextShortcut bridge={bridge} sid={props.sessionId||props.contextId||bridge.main()}/>)
  ctx.inject(['commandUi'],scope=>scope.commandUi.register({
    name:'flow-context',label:()=> '会话上下文',description:()=> '为聊天添加提示词、项目、Skill、文档和会话，保存或套用组合',
    available:()=>true,ui:{kind:'action',run:s=>index.reveal(s?.sessionId||index.current(),'context')}
  }))
  ctx.inject(['commandUi'],scope=>scope.commandUi.register({
    name:'flow-links',label:()=> '关联编排',description:()=> '查看本次会话的工作流、运行记录和引用资源',
    available:()=>true,ui:{kind:'action',run:s=>index.reveal(s?.sessionId||index.current(),'flows')}
  }))
  ctx.effect(()=>()=>index.destroy(),'flow-studio: release session link index')
  return index
}
const menu=[['current','当前会话',MessagesSquare],['context','会话上下文',Link2],['library','快捷收藏',LibraryBig],['flows','关联编排',Workflow]]
export function SessionSide({sid,bridge,settings}){
  const index=bridge.links
  const shared=useIndex(index),nav=shared.nav
  const [page,select]=useState(()=>nav?.sid===sid?nav.page:'library')
  useEffect(()=>{if(nav?.sid===sid)select(nav.page)},[nav?.nonce,sid])
  return <div className="sl-side" data-linked-session={sid}>
    <div className="sl-tabs" role="group" aria-label="会话与编排">
      {menu.map(([id,label,Icon])=><button type="button" aria-label={label} aria-pressed={id===page} key={id} onClick={()=>{select(id);index.visit(sid,id)}}>
        <Icon size={15}/>{label}{id==='flows'&&shared.byId.get(sid)?.count>0?<span>{shared.byId.get(sid).count}</span>:null}
      </button>)}
    </div>
    <div className="sl-panes" hidden={page!=='library'}><Library bridge={bridge} sid={sid} settings={settings}/></div>
    {page==='context'&&<ContextPane key={sid+(nav?.sid===sid?nav.nonce:'')} bridge={bridge} sid={sid} initial={nav?.sid===sid?nav.source:null}/>}
    {page!=='library'&&page!=='context'&&<SessionPane key={sid+page} sid={sid} bridge={bridge} page={page} switchPage={id=>{index.visit(sid,id);select(id)}}/>}
  </div>
}
function ChooseLinks({target,data,source,back,save,busy}){
  const [flows,setFlows]=useState(()=>data.flows.filter(x=>!x.archived).map(x=>x.id))
  const [resources,setResources]=useState(()=>data.resources.filter(x=>!x.stale).map(x=>x.key))
  const contexts=(data.contexts||[]).filter(c=>c.status!=='skipped'&&!(c.spec.type==='chat'&&c.spec.id===target))
  const [kept,select]=useState(()=>contexts.map(c=>c.rev))
  const allowed=c=>c.spec.type!=='flow'||flows.includes(c.spec.flow)
  const chosen=contexts.filter(c=>allowed(c)&&kept.includes(c.rev)).map(({key,rev,mode,sensitive})=>({key,rev,auto:mode==='auto'&&!sensitive}))
  const toggle=(set,key,value)=>set(prev=>value?[...new Set([...prev,key])]:prev.filter(k=>k!==key))
  return <>
    <div className="sl-info">{source?'从「'+source+'」带入当前会话。':'建立新的空白聊天并继承勾选项。'}只关联所选内容，不复制历史消息、不运行工作流，也不向草稿添加正文。</div>
    <h4>关联编排</h4>
    {data.flows.filter(f=>!f.archived).map(f=><CheckBox key={f.id} checked={flows.includes(f.id)} onChange={v=>toggle(setFlows,f.id,v)}>{f.title}</CheckBox>)}
    {!data.flows.some(f=>!f.archived)&&<small>没有可继承的工作流</small>}
    <h4>常用资料</h4>
    {data.resources.map(r=><CheckBox key={r.key} disabled={r.stale} checked={resources.includes(r.key)} onChange={v=>toggle(setResources,r.key,v)}>{r.title}{r.stale?' · 已变化':''}</CheckBox>)}
    {!data.resources.length&&<small>没有资源引用</small>}
    {!!contexts.length&&<>
      <h4>会话上下文 · 复用所选资料</h4>
      <small>提示词保留发送方式，在新聊天中单独记录。其他资料按需读取。敏感资料及旧版设置仅保留入口，已有设置不会被覆盖。</small>
      {contexts.map(c=><CheckBox key={c.key} disabled={!allowed(c)} checked={allowed(c)&&kept.includes(c.rev)} onChange={v=>toggle(select,c.rev,v)}>{c.title}</CheckBox>)}
    </>}
    <div className="sl-bottom"><Button tone="ghost" onClick={back}>取消</Button><Button tone="primary" disabled={busy||!flows.length&&!resources.length&&!chosen.length} icon={source?GitMerge:MessageCirclePlus} onClick={()=>save(flows,resources,chosen)}>{source?'继承所选':'新建并继承'}</Button></div>
  </>
}
function Snapshot({flow,onOpen,onRun,remove,busy,showRun}){
  const last=flow.last
  return <article className={'sl-card '+(flow.archived?'sl-muted':'')} data-linked-flow={flow.id}>
    <div className="sl-row"><span className="sl-node"><Workflow size={17}/></span>
      <div className="sl-wide"><b>{flow.title}</b><small>v{flow.version} · {flow.nodes} 节点 · {reasons[flow.reason]||'已关联'}</small></div>
      <Button label={'解除关联 '+flow.title} tone="ghost tiny" icon={Link2Off} onClick={remove}/>
    </div>
    {flow.archived?<span className="sl-pill">已归档，可在工作台恢复</span>:
      <>
        <div className="sl-crumbs">{flow.projectNames.map((p,i)=><span key={i}>{p}</span>)}</div>
        {last?<button className="sl-last" type="button" onClick={showRun} disabled={last.status==='missing'}><span className={'sl-dot '+last.status}/><span className="sl-wide">{statusLabels[last.status]||'记录不可用'} · {stamp(last.started)}</span><ChevronRight size={14}/></button>:<small>此聊天尚未发起运行</small>}
        <div className="sl-actions"><Button tone="plain" icon={ArrowUpRight} onClick={onOpen}>打开编排</Button>
          <Button tone="soft" icon={active.has(last?.status)?History:Play} disabled={busy} onClick={active.has(last?.status)?showRun:onRun}>{active.has(last?.status)?'查看运行':'运行'}</Button>
        </div>
      </>}
  </article>
}
function SessionPane({sid,bridge,page,switchPage}){
  const index=bridge.links,shared=useIndex(index)
  const [data,setData]=useState(null),[error,fail]=useState(''),[mode,change]=useState('list')
  const [query,search]=useState(''),[busy,setBusy]=useState(false),[selected,choose]=useState(null)
  const [title,setTitle]=useState(''),[template,selectTemplate]=useState('blank'),[from,setFrom]=useState(null)
  const [plan,setPlan]=useState(null)
  const alive=useRef(true),request=useRef(0),lock=useRef(false)
  const load=async()=>{
    const current=++request.current
    try{
      const incoming=await index.call('session',{sid})
      if(current===request.current&&alive.current)setData(incoming)
    }catch(e){if(alive.current&&current===request.current)fail(e.message)}
  }
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;request.current++}},[sid,shared.rev])
  const polling=data?.flows?.some(f=>active.has(f.last?.status))
  useEffect(()=>{
    if(!polling)return
    const timer=setInterval(()=>{if(document.visibilityState==='visible')void load()},1350)
    return()=>clearInterval(timer)
  },[polling,sid])
  const wasRunning=useRef(false)
  useEffect(()=>{
    if(wasRunning.current&&!polling)void index.refresh()
    wasRunning.current=!!polling
  },[polling])
  const screen=(next='list',row=null)=>{change(next);choose(row);search('');fail('')}
  const back=()=>screen()
  const task=async fn=>{
    if(lock.current)return
    setBusy(true);lock.current=true;fail('')
    try{await fn()}catch(e){if(alive.current)fail(e.message);else bridge.toast(e.message,true)}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  const mutate=async(op,params,msg)=>{
    await index.mutate(op,{sid,...params});if(alive.current){back();await load()}
    bridge.toast(msg)
  }
  const bind=f=>task(()=>mutate('bind',{flow:f.id},'已关联「'+f.title+'」'))
  const create=()=>task(async()=>{
    const item=await index.mutate('create',{sid,title,template})
    bridge.toast('已新建并关联，尚未执行')
    if(alive.current)index.openStudio(sid,item.id)
  })
  const view=(flow,runId)=>index.openStudio(sid,flow.id,runId)
  const preview=flow=>task(async()=>{
    const record=await bridge.rpc('get',{id:flow.id})
    const {summary}=await bridge.rpc('inspect',{document:record.document})
    if(!alive.current)return
    setPlan({record,summary});screen('run',flow)
  })
  const start=()=>task(async()=>{
    if(index.current()!==sid)throw Error('当前会话已切换，请重新确认')
    await bridge.rpc('start',{id:selected.id,version:plan.record.version,options:{originSessionId:sid,confirmed:true,allowExternal:true}})
    await index.refresh()
    if(alive.current){back();await load();bridge.toast('已从当前会话启动编排')}
  })
  const carry=(flows,resources,contexts)=>task(async()=>{
    if(index.current()!==sid)throw Error('当前会话已变化，请重新选择')
    const target=from?sid:await index.newSession(data.workspace)
    const result=await index.mutate('inherit',{sid:target,from:from?.sessionId||sid,flows,resources,contexts})
    if(!from)await index.open(target,'current')
    else back()
    bridge.toast('已继承 '+result.flowCount+' 个编排、'+result.resourceCount+' 项资料'+(result.contextCount?'、'+result.contextCount+' 项上下文':''))
  })
  const rows=data?.flows.filter(f=>!f.archived)||[]
  const opts=data?.available.filter(f=>!query||f.title.toLowerCase().includes(query.toLowerCase()))||[]
  const sources=index.chats().filter(c=>c.id!==sid&&shared.byId.has(c.id)&&c.title.toLowerCase().includes(query.toLowerCase()))
  const titleMap={bind:'关联已有编排',create:'新建关联编排',unlink:'解除关联',inherit:'选择来源聊天',copy:'选择继承内容',run:'运行前确认'}
  const label=index.title(sid)
  return <div className="ql-lib sl-panel" data-session-page={page}>
    <div className="sl-title"><div className="sl-row">
      {mode!=='list'&&<Button label="返回关联列表" icon={ArrowLeft} tone="ghost tiny" onClick={back}/>}
      <h2 className="sl-wide">{titleMap[mode]||label}</h2>
      <Button icon={RefreshCw} tone="ghost tiny" label="刷新会话关联" onClick={()=>task(async()=>{await index.refresh();await load()})}/></div>
      {data&&<small><FolderGit2 size={13}/> {data.workspaceName||'未归入工作区'}{mode!=='list'?' · '+shortened(label,28):''}</small>}
    </div>
    {error&&<div className="ql-alert" role="alert">{error}</div>}
    {!data&&!error&&<Empty icon={LoaderCircle} title="载入会话关联"/>}
    {data&&<div className="ql-scroll sl-content">
      {mode==='list'&&page==='flows'&&<>
        <div className="sl-actions">
          <Button tone="primary" icon={Link2} onClick={()=>screen('bind')}>关联已有编排</Button>
          <Button tone="plain" icon={Plus} onClick={()=>{setTitle(label==='新会话'?'':label);screen('create')}}>新建编排</Button>
        </div>
        {!data.flows.length&&<Empty icon={Workflow} title="当前聊天还没有编排" subtitle="选择已有工作流，或为这次聊天新建一份。关联后可以从聊天行直接找回。"/>}
        {data.flows.map(f=><Snapshot key={f.id} flow={f} onOpen={()=>view(f)} onRun={()=>preview(f)} remove={()=>screen('unlink',f)} busy={busy} showRun={()=>view(f,f.last?.run)}/>)}
        <Button tone="ghost link" icon={GitMerge} onClick={()=>screen('inherit')}>从其他会话继承</Button>
      </>}
      {mode==='list'&&page==='current'&&<>
        <ContextSummary index={index} sid={sid} navigate={()=>switchPage('context')}/>
        <div className="sl-actions"><Button tone="soft" icon={GitMerge} onClick={()=>screen('inherit')}>从会话继承</Button>
          <Button tone="plain" icon={MessageCirclePlus} disabled={!data.workspace||!rows.length&&!data.resources.some(r=>!r.stale)&&!data.contexts?.some(c=>c.status!=='skipped')} onClick={()=>{setFrom(null);screen('copy')}}>带到新聊天</Button></div>
        <div className="sl-row"><h4 className="sl-wide">关联编排 · {rows.length}</h4><Button tone="ghost mini link" onClick={()=>switchPage('flows')}>管理 <ChevronRight size={14}/></Button></div>
        {rows.map(f=><button key={f.id} type="button" className="sl-flow-row" onClick={()=>view(f)}><Workflow size={15}/><b className="sl-wide">{f.title}</b><small>{reasons[f.reason]}</small><ArrowUpRight size={13}/></button>)}
        {!rows.length&&<p className="ql-muted">没有关联的工作流。</p>}
        {[[ 'projectNames','工作流涉及的项目'],['skillNames','工作流配置的技能'],['blockTitles','工作流提示词']].map(([k,t])=>{
          const all=[...new Set(rows.flatMap(f=>f[k]))]
          if(!all.length)return null
          return <div key={k}><h4>{t}</h4><div className="sl-crumbs">{all.map(x=><span key={x}>{x}</span>)}</div></div>
        })}
        <div className="sl-row"><h4 className="sl-wide">会话资料 · {data.resources.length}</h4><Button tone="ghost mini link" onClick={()=>switchPage('library')}>选取收藏 <ChevronRight size={14}/></Button></div>
        <p className="ql-muted">这里保留放入草稿或手动继承的收藏。点条目预览并重新引用。</p>
        {data.resources.map(r=><div key={r.key} className="sl-asset">
          <button type="button" className="sl-wide sl-flow-row" disabled={r.kind==='missing'} onClick={()=>bridge.quick(sid,null,{resource:r})}>
            <Glyph kind={r.kind} small/><div className="sl-wide"><b>{r.title}</b><small>{LIB_KINDS[r.kind]||'不可用'} · {r.stale?'已变动，需重新选择':kindLabel[r.mode]} · {stamp(r.used)}</small></div>
          </button>
          {r.kind!=='missing'&&<Button icon={Link2} label={'添加到会话上下文 '+r.title} tone="ghost tiny link" onClick={()=>index.reveal(sid,'context',{type:'library',id:r.id,section:r.section})}/>}
          <Button icon={X} label={'从会话移除 '+r.title} tone="ghost tiny" onClick={()=>task(()=>mutate('removeResource',{id:r.id,section:r.section},'已解除资料关联，原收藏不变'))}/>
        </div>)}
      </>}
      {mode==='bind'&&<>
        <SearchBox value={query} set={search} placeholder="查找已有工作流"/>
        {opts.map(f=><div className="sl-choice" key={f.id}><span className="sl-node"><Workflow size={16}/></span><div className="sl-wide"><b>{f.title}</b><small>v{f.version} · {stamp(f.updated)}</small></div><Button tone="soft" disabled={busy} label={'关联 '+f.title} onClick={()=>bind(f)}>关联</Button></div>)}
        {!opts.length&&<p className="ql-muted">{query?'没有匹配的工作流':'所有可用工作流都已关联。'}</p>}
        <p className="ql-muted">关联不会运行编排，也不会把聊天内容添加到工作流。</p>
      </>}
      {mode==='create'&&<>
        <label className="ql-field"><span>工作流名称</span><input aria-label="新编排名称" placeholder="例如 订单接口联调" value={title} maxLength={100} onChange={e=>setTitle(e.target.value)}/></label>
        <Select label="编排模板" value={template} onChange={selectTemplate} options={[[ 'blank','空白工作流'],['agent','跨仓开发模板'],['demo','本地领券测试']]}/>
        <div className="sl-info">保存后会打开画布。{template==='demo'?'示例使用临时站点。':'第一个项目会绑定当前工作区。'}不会自动执行。</div>
        <Button tone="primary" icon={Plus} disabled={busy||!title.trim()} onClick={create}>创建并关联</Button>
      </>}
      {mode==='unlink'&&<>
        <p>从本次聊天解除「{selected.title}」？</p>
        <p className="ql-muted">保留原工作流、运行历史、会话和其他关联。正在运行的任务不会被停止。</p>
        <div className="sl-bottom"><Button tone="ghost" onClick={back}>取消</Button><Button tone="danger plain" disabled={busy} onClick={()=>task(()=>mutate('unlink',{flow:selected.id},'已解除关联'))}>确认解除</Button></div>
      </>}
      {mode==='run'&&plan&&<>
        <strong>{selected.title} · v{plan.record.version}</strong>
        {Object.keys(plan.record.document.inputs).length>0&&<div className="sl-crumbs">{Object.keys(plan.record.document.inputs).map(id=><span key={id}>参数 · {id}</span>)}</div>}
        <div className="sl-info">本次运行来源为「{label}」。智能体节点各自创建独立会话；不会自动读取或发送本次聊天正文。</div>
        {plan.summary.rows.map((row,i)=><div key={i} className="sl-row"><span className="sl-num">{i+1}</span>{row.map(id=>plan.record.document.nodes.find(n=>n.id===id)?.title).join(' ＋ ')}</div>)}
        {plan.summary.errors.map((e,i)=><div key={i} className="ql-alert">{e.message}</div>)}
        {plan.summary.effects.map((e,i)=><div className="sl-notice" key={i}>{e}</div>)}
        <div className="sl-bottom"><Button tone="ghost" onClick={()=>view(selected)}>查看配置</Button><Button icon={Play} tone="primary" disabled={busy||!!plan.summary.errors.length} onClick={start}>确认运行</Button></div>
      </>}
      {mode==='inherit'&&<>
        <SearchBox value={query} set={search} placeholder="搜索有关联内容的会话"/>
        {sources.map(c=>{const m=shared.byId.get(c.id);return <button key={c.id} type="button" className="sl-flow-row" onClick={()=>task(async()=>{const chosen=await index.call('session',{sid:c.id});setFrom(chosen);screen('copy')})}>
          <MessageSquare size={16}/><div className="sl-wide"><b>{c.title}</b><small>{m.count} 个编排 · {m.resources} 项资料{m.contexts?' · '+m.contexts+' 项上下文':''} · {stamp(c.updatedAt)}</small></div><ChevronRight size={15}/></button>})}
        {!sources.length&&<Empty icon={GitMerge} title="没有可继承的其他会话" subtitle="这里只列出已关联编排、使用过收藏或设置过会话上下文的会话。"/>}
      </>}
      {mode==='copy'&&<ChooseLinks target={from?sid:null} data={from||data} source={from&&index.title(from.sessionId)} busy={busy} back={back} save={carry}/>}
    </div>}
  </div>
}
