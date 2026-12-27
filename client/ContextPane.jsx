import React,{useSyncExternalStore,useState,useEffect,useRef} from 'react'
import {Link2,Plus,BookmarkPlus,Boxes,SquarePen,Undo2,ChevronDown,ArrowLeft,Pause,Play,RefreshCw,LibraryBig,Workflow,EyeOff,ChevronRight,Layers3,Settings,Trash2,History} from 'lucide-react'
import {Button,Empty,Glyph,ItemEditor,SearchBox,blankItem} from './library-ui.jsx'
import {ChatPicker,ExtractPicker,DocumentPicker,LibraryPicker,FlowPicker,Sensitive} from './ContextPickers.jsx'
import {PromptEditor,ProjectEditor,SkillEditor} from './ContextEditors.jsx'
import {ContextSets} from './ContextSets.jsx'
import {CONTEXT_LIMIT,contextKey,SCOPES} from '../shared/context.mjs'
import {LIB_KINDS,shortened,normalized,fieldsOf,fillFields,typedResource,isSensitive} from '../shared/library.mjs'
import {stamp} from './ui.jsx'

const rootPage={name:'list'}
const ref=({key,rev})=>({key,rev})
const useInfo=(index,sid)=>useSyncExternalStore(index.subscribe,index.get,index.get).byId.get(sid)
const legacyActive=row=>row.mode==='once'||row.mode==='always'
const oncePrompt=row=>row?.kind==='prompt'&&row.mode==='auto'&&(row.policy??'once')==='once'
const sentOnce=row=>oncePrompt(row)&&row.delivered===true
const enabled=row=>row.mode==='auto'&&!sentOnce(row)||legacyActive(row)
const warning=row=>row.status==='skipped'||row.status==='retry'
const summaryText=info=>info?.paused?'会话上下文已暂停':info?.overLimit?'上下文配置超限':info?.skipped||info?.retry?'有 '+((info.skipped||0)+(info.retry||0))+' 项需要核对':
  info?.contexts?'已加入 '+info.contexts+' 项资料':'添加提示词、项目、Skill、文档和会话'
const kindOf=row=>row.spec?.type==='skill'?'原生 Skill':row.kind==='skill'?'技能快照':row.kind==='chat'?'关联会话':LIB_KINDS[row.kind]
const editable=spec=>['prompt','project','skill'].includes(spec.type)
const groups=[
  ['prompt','提示词','添加提示词'],
  ['project','关联项目','添加关联项目'],
  ['skill','关联 Skill','添加关联 Skill'],
  ['doc','关联文档','添加关联文档'],
  ['chat','关联会话','关联会话']
]
const pages={settings:'会话设置',prompt:'添加提示词',project:'关联项目',skill:'关联 Skill',saveSet:'保存组合',sets:'常用组合',
  newDoc:'新建文档',chats:'选择来源会话',extract:'选择关键消息',library:'选取收藏',doc:'选取文档段落',flow:'选取编排资料',preview:'核对上下文'}
const readyText={session:'加入会话',project:'加入项目默认',global:'加入全局默认'}
const legacyText={linked:'旧版 · 仅保存',once:'旧版 · 下次用一次',always:'旧版 · 持续使用'}
const promptPolicies={
  once:['只发一次','随下一次发送的消息带入完整正文。'],
  retain:['长期保留','正文还在模型上下文中时沿用，历史压缩后缺失时补发。'],
  every:['每轮都发','每次发送消息都带入完整正文。']
}
const validPolicy=policy=>policy==='lazy'||Object.hasOwn(promptPolicies,policy)
const actions={prompt:'应用提示词',read:'读取正文',skill:'加载技能',project:'使用项目关系',lookup:'查询资料目录',legacy:'旧版注入'}
const glyphKind=kind=>kind==='chat'?'clip':kind

function sourceText(row){
  if(row.source&&typeof row.source==='string')return [row.source,row.provider].filter(Boolean).join(' · ')
  if(row.source&&typeof row.source==='object')return [row.source.name||row.source.title,row.source.path,row.source.provider].filter(Boolean).join(' · ')
  return [row.origin,row.provider].filter(Boolean).join(' · ')
}

export function ContextMenuItem({bridge,sid,dismiss}){
  const destination=bridge.main()||bridge.links.current()
  const add=destination&&sid!==destination
  return <button type="button" role="menuitem" className="sl-menu cx-menu" onClick={event=>{
    event.stopPropagation()
    dismiss()
    if(add&&bridge.main()&&bridge.main()!==destination)return bridge.toast('当前会话已切换，请重新选择',true)
    bridge.links.reveal(destination||sid,'context',add?{type:'chat',id:sid,title:bridge.links.title(sid)}:null)
  }}><Link2 size={15}/>{add?'关联到当前会话':'会话上下文'}</button>
}

export function ContextShortcut({bridge,sid}){
  const index=bridge.links,info=useInfo(index,sid)
  const auto=info?.auto||0
  const total=auto+(info?.once||0)+(info?.always||0)
  const pendingPrompt=info?.promptPending??auto
  const issue=info?.skipped||info?.retry||info?.overLimit
  // One-shots can be consumed without a session list event.
  useEffect(()=>{
    if(!sid||!(info?.once||pendingPrompt)||info?.paused||info?.overLimit)return
    let live=true,pending=false
    const timer=setInterval(async()=>{
      if(pending||document.visibilityState!=='visible'||index.current()!==sid)return
      pending=true
      try{
        const fresh=await bridge.rpc('context.list',{sid,scope:'session'})
        if(live&&(fresh.paused||fresh.items.filter(row=>row.mode==='once').length!==(info?.once||0)||
          fresh.items.filter(row=>row.mode==='auto'&&!sentOnce(row)).length!==auto))await index.refresh()
      }catch{}finally{pending=false}
    },info?.once?1800:2800)
    return()=>{live=false;clearInterval(timer)}
  },[sid,info?.once,info?.paused,info?.overLimit,auto,pendingPrompt])
  return <button type="button" data-context-open={sid} className={'ql-native cx-icon '+(issue?'issue':info?.paused?'paused':total?'armed':'')}
    aria-label="会话上下文" title={summaryText(info)} onPointerDown={event=>event.preventDefault()} onClick={()=>index.reveal(sid,'context')}>
    <Layers3 size={17}/>{!!(issue||info?.paused||total)&&<span>{issue?'!':info?.paused?'Ⅱ':total}</span>}</button>
}

export function ContextSummary({index,sid,navigate}){
  const info=useInfo(index,sid)
  return <button className="sl-flow-row cx-summary" type="button" onClick={navigate}><span className="sl-node"><Link2 size={17}/></span>
    <div className="sl-wide"><b>会话上下文</b><small>{summaryText(info)}</small></div><ChevronRight size={16}/></button>
}

function LinkedItem({row,label,busy,scope,view,edit,remove,hide,disable}){
  const inherited=!!row.scope&&scope!==row.scope
  const hidden=scope==='session'&&!inherited&&row.overrides&&row.mode==='linked'&&!warning(row)
  const state=warning(row)?(row.status==='retry'?'等待重试':'来源待核对'):hidden?'已隐藏默认':
    scope==='session'&&sentOnce(row)?'已发送':row.kind==='prompt'&&row.mode==='auto'?
      row.policy==='lazy'?'按需读取':promptPolicies[row.policy||'once']?.[0]:legacyText[row.mode]
  const provenance=inherited?SCOPES[row.scope]:row.overrides?'覆盖'+SCOPES[row.overrides]:''
  const actionName=inherited?'隐藏':row.overrides?'恢复默认':'移除'
  const detail=[provenance,row.spec.type==='project'&&row.summary?row.summary:sourceText(row)||kindOf(row)].filter(Boolean).join(' · ')
  return <article className="cx-item" data-context-row={row.kind} data-mode={row.mode} data-origin={row.scope}>
    <div className="sl-row">
      <button className="cx-item-link sl-wide" type="button" aria-label={'查看 '+label} disabled={busy} onClick={view}>
        <span className="sl-wide"><b title={label}>{label}</b><small title={state?state+' · '+detail:detail} className={warning(row)?'cx-warning':''}>
          {state&&<><span>{state}</span> · </>}{detail}
        </small></span>
      </button>
      {editable(row.spec)&&<Button tone="ghost tiny" disabled={busy} label={'编辑 '+label} icon={SquarePen} onClick={edit}/>}
      {(!inherited||row.mode!=='linked')&&<Button tone="ghost tiny" disabled={busy} label={actionName+' '+label}
        icon={inherited?EyeOff:row.overrides?Undo2:Trash2} onClick={inherited?hide:remove}/>}
    </div>
    {!hidden&&row.mode!=='auto'&&<div className="cx-legacy-actions">
      <Button tone="ghost mini link" aria-label={'改为按需 '+label} disabled={busy} onClick={view}>改为按需</Button>
      {!inherited&&legacyActive(row)&&<Button tone="ghost mini" aria-label={'停用 '+label} disabled={busy} onClick={disable}>停用</Button>}
    </div>}
  </article>
}

function SourceGroup({group,rows,add,render,busy,searching}){
  const [id,title,label]=group
  const [fold,toggle]=useState(false)
  const hasRows=!!rows.length
  const expanded=hasRows&&(!fold||searching)
  return <section className="cx-group" data-context-group={id}>
    <div className="cx-group-head">
      {hasRows&&!searching?
        <button type="button" className="cx-group-title" aria-expanded={expanded} onClick={()=>toggle(!fold)}>
          <Glyph kind={glyphKind(id)} small/><b>{title}</b><small>{rows.length}</small>{expanded?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
        </button>:
        <div className="cx-group-title"><Glyph kind={glyphKind(id)} small/><b>{title}</b>{hasRows&&<small>{rows.length}</small>}</div>}
      <Button tone="soft tiny" icon={Plus} label={label} disabled={busy} onClick={add}/>
    </div>
    {expanded&&rows.map(render)}
  </section>
}

function UsageRecord({usage}){
  const records=usage?.items||[]
  const used=records.filter(row=>row.action!=='lookup')
  const lookups=records.filter(row=>row.action==='lookup')
  const count=new Set(used.map(row=>row.kind+'|'+row.id)).size
  return <details className="cx-fold">
    <summary><History size={15} aria-hidden="true"/><b>实际使用记录</b>
      <small>{usage?.at?count+' 项已使用':'暂无记录'}</small></summary>
    <div className="cx-fold-body">
      {usage?.at?<small>最近一轮 · {stamp(usage.at)}</small>:<small>下一轮实际读取或使用资料后会显示记录。</small>}
      {used.map((row,index)=><div className="cx-use-entry" key={row.action+'|'+row.kind+'|'+row.id+'|'+index}>
        <Glyph kind={glyphKind(row.kind)} small/><div><b>{row.title}</b><small>{actions[row.action]||'使用资料'}{row.detail?' · '+row.detail:''}</small></div>
      </div>)}
      {lookups.map((row,index)=><small className="cx-use-lookup" key={row.id+'|'+index}>{actions.lookup}{row.title?' · '+row.title:''}{row.detail?' · '+row.detail:''}</small>)}
    </div>
  </details>
}

function draftFor(row,fallbackPolicy){
  return {aliasText:row?.aliases?.join('、')||'',scene:row?.scene||'',
    policy:validPolicy(row?.policy)?row.policy:validPolicy(fallbackPolicy)?fallbackPolicy:'once'}
}

function aliasValues(text){
  const aliases=new Map()
  for(const raw of text.split(/[,，、\n]+/)){
    const value=raw.trim()
    if(value&&!aliases.has(normalized(value)))aliases.set(normalized(value),value)
  }
  return [...aliases.values()]
}

function FillPrompt({item,preview,working}){
  const fields=fieldsOf(item.body)
  const [values,enter]=useState({})
  const complete=fields.every(key=>typeof values[key]==='string'&&values[key].trim())
  return <div className="cxe-group"><small>填好后将生成独立的提示词，保留原模板。</small>
    {fields.map(key=><label key={key} className="ql-field"><span>{key}</span>
      <input aria-label={'填入 '+key} value={Object.hasOwn(values,key)?values[key]:''} onChange={event=>enter({...values,[key]:event.target.value})}/></label>)}
    <Button tone="soft" disabled={working||!complete} onClick={()=>preview({type:'prompt',id:item.spec.type==='prompt'?item.spec.id:crypto.randomUUID(),
      title:shortened(item.title,80),body:fillFields(item.body,values),saveFavorite:item.saveFavorite})}>预览填写结果</Button>
  </div>
}

function PromptPolicy({value,readOnly,delivered,working,choose}){
  const explanation=readOnly?'正文超过 16,000 字符，会按需读取。':
    value==='lazy'?'目前按需读取，也可以选一种发送方式。':
    value==='once'&&delivered?'这条提示词已发送，可以手动安排再发一次。':promptPolicies[value][1]
  return <div className="cx-prompt-policy">
    {readOnly?<b>按需读取</b>:<div className="cx-policy-options" role="group" aria-label="提示词发送方式">
      {Object.entries(promptPolicies).map(([policy,[label]])=><button key={policy} type="button" aria-pressed={value===policy}
        disabled={working} onClick={()=>choose(policy)}>{label}</button>)}
    </div>}
    <small>{explanation}</small>
  </div>
}

function Preview({item,run,save,working,scope,edit,reselect,fill,legacy,draft,changeDraft,api,bridge,sid,data}){
  const [ack,confirm]=useState(false)
  const aliases=aliasValues(draft.aliasText)
  const invalidAlias=aliases.length>12||aliases.some(alias=>alias.length>32)
  const isPrompt=item.kind==='prompt'
  const tooLong=item.spec.type==='prompt'&&item.chars>CONTEXT_LIMIT
  const readOnlyPolicy=isPrompt&&item.chars>CONTEXT_LIMIT
  const policy=readOnlyPolicy?'lazy':draft.policy
  const previous=item.previous&&{...item.previous,kind:item.previous.kind??item.kind,
    policy:item.previous.policy??item.policy,delivered:item.previous.delivered??item.delivered}
  const current=data?.items.find(row=>row.key===previous?.key&&row.rev===previous?.rev)
  const canRearm=scope==='session'&&isPrompt&&policy==='once'&&!item.changed&&(sentOnce(current)||sentOnce(previous))
  const sensitiveMetadata=isSensitive([draft.scene,...aliases].join('\n'))
  const unavailable=working||tooLong||item.sensitive&&!ack||item.needsInput||invalidAlias||sensitiveMetadata||draft.scene.length>200
  const detail=[item.category,sourceText(item),Number.isFinite(item.chars)?item.chars.toLocaleString()+' 字符':''].filter(Boolean).join(' · ')
  const submit=rearm=>run(()=>save(item,'auto',ack,{aliases,scene:draft.scene.trim(),...(isPrompt?{policy}:{}),...(rearm?{rearm:true}:{})}))
  return <>
    <div className="sl-row cx-preview-heading"><Glyph kind={glyphKind(item.kind)}/><div className="sl-wide"><b>{item.title}</b><small>{detail}</small></div>
      {item.spec.type==='chat'&&<Button tone="ghost link mini" onClick={reselect} disabled={working}>重选消息</Button>}
      {editable(item.spec)&&<Button tone="ghost link mini" icon={SquarePen} onClick={edit} disabled={working}>返回修改</Button>}</div>
    {item.changed&&<div className="sl-notice">来源内容已变化，请重新核对。</div>}
    {item.spec.type==='skill'&&<small>从所选工作区按需加载 DSH 原生技能。</small>}
    {item.spec.type!=='skill'&&item.kind==='skill'&&<small>收藏的技能文字快照。</small>}
    {isPrompt&&<PromptPolicy value={policy} readOnly={readOnlyPolicy} delivered={canRearm}
      working={working} choose={value=>changeDraft({policy:value})}/>}
    {item.saveFavorite&&<small>加入后会同时保存到快捷收藏。</small>}
    {item.summary&&<section className="cx-preview-summary"><b>自动摘要</b><p>{item.summary}</p></section>}
    <pre className="cx-body">{item.body}</pre>
    {item.needsInput&&(item.kind==='prompt'?<FillPrompt item={item} preview={fill} working={working}/>:<div className="sl-notice">此模板有待填项，请先在快捷收藏中填写。</div>)}
    <details className="cx-fold">
      <summary><b>用途与别名</b></summary>
      <div className="cx-fold-body">
        <label className="ql-field"><span>别名</span>
          <input aria-label="别名" maxLength={600} value={draft.aliasText} disabled={working} onChange={event=>changeDraft({aliasText:event.target.value})}
            placeholder="例如 编码规范、代码风格" aria-invalid={invalidAlias||undefined}/>
          <small className={invalidAlias?'cx-warning':''}>用逗号分隔，最多 12 个，每个 32 字。</small>
        </label>
        <label className="ql-field"><span>使用场景 <small>{draft.scene.length} / 200</small></span>
          <textarea aria-label="使用场景" rows={2} maxLength={200} value={draft.scene} disabled={working}
            onChange={event=>changeDraft({scene:event.target.value})} placeholder="什么时候需要这项资料？"/>
        </label>
        {sensitiveMetadata&&<small className="cx-warning" role="status">请移除别名或使用场景中的敏感信息。</small>}
      </div>
    </details>
    {item.sensitive&&<Sensitive value={ack} change={confirm}/>}
    {scope==='session'&&item.previous?.mode==='auto'&&!item.changed&&!data.paused&&
      <Button tone="plain" disabled={working} onClick={()=>run(async()=>{
        const captured=bridge.capture(sid)
        const prepared=await api('reference',ref(item.previous))
        await bridge.put({sid,mode:'insert',prepared,captured})
      })}>在草稿中指定这项资料</Button>}
    {tooLong&&<div className="ql-alert">提示词超过 16,000 字符，请精简正文。</div>}
    <div className="cx-sticky cx-actions">
      <Button tone="primary" disabled={unavailable} onClick={()=>submit(false)}>
        {legacy?'改为按需':isPrompt&&item.previous?.mode==='auto'?'保存修改':readyText[scope]}
      </Button>
      {canRearm&&<Button tone="plain" disabled={unavailable} onClick={()=>submit(true)}>再发一次</Button>}
    </div>
  </>
}

function SettingsPage({data,enter,working,refresh}){
  return <div className="cx-settings">
    <p className="ql-muted">会话内的设置优先于项目默认和全局默认。</p>
    <Button tone="plain" icon={ChevronRight} disabled={working||!data?.workspace} onClick={()=>enter('project')}>项目默认</Button>
    <small>{data?.workspace?data.workspaceName||'当前工作区':'此会话没有关联工作区。'}</small>
    <Button tone="plain" icon={ChevronRight} disabled={working} onClick={()=>enter('global')}>全局默认</Button>
    <small>用于所有工作区的会话。</small>
    <Button tone="ghost link" icon={RefreshCw} disabled={working} onClick={refresh}>刷新上下文</Button>
  </div>
}

export function ContextPane({bridge,sid,initial}){
  const index=bridge.links,shared=useSyncExternalStore(index.subscribe,index.get,index.get)
  const [data,setData]=useState(null),[page,view]=useState(rootPage),[busy,wait]=useState(false),[error,fail]=useState('')
  const [scope,switchScope]=useState('session'),[query,search]=useState('')
  const local=scope==='session'
  const live=useRef(false),lock=useRef(false),request=useRef(0),opened=useRef(false),scroll=useRef(null)
  const targetWorkspace=useRef('')
  const api=(name,q={})=>bridge.rpc('context.'+name,{...q,sid,scope,...scope==='project'&&targetWorkspace.current?{targetWorkspace:targetWorkspace.current}:{}})
  const active=()=>live.current&&index.current()===sid
  const show=(name,extra={})=>{
    if(!live.current)return
    fail('')
    view({name,...extra})
    if(scroll.current)scroll.current.scrollTop=0
  }
  const back=()=>show('list')
  const forward=(name,extra={})=>show(name,{backPage:page,...extra})
  const run=async fn=>{
    if(lock.current)return
    lock.current=true
    wait(true)
    fail('')
    try{
      if(!active())throw Error('当前会话已切换，请重新选择')
      await fn()
    }catch(err){
      if(live.current)fail(err.message)
      else bridge.toast(err.message,true)
    }finally{
      lock.current=false
      if(live.current)wait(false)
    }
  }
  const load=async(quiet=false)=>{
    const seq=++request.current
    try{
      const result=await api('list')
      if(!live.current||request.current!==seq||quiet&&lock.current)return
      setData(result)
      if(initial&&!opened.current){
        opened.current=true
        if(initial.type==='chat')show('extract',{source:initial,prev:result.items.find(item=>item.key===contextKey(initial)),backPage:rootPage})
        else preview(initial,{backPage:rootPage})
      }
    }catch(err){
      if(!quiet&&live.current&&seq===request.current)fail(err.message)
    }
  }
  useEffect(()=>{live.current=true;return()=>{live.current=false;request.current++}},[])
  useEffect(()=>{void load()},[sid,scope,shared.rev])
  const pendingPrompt=data?.items.some(row=>oncePrompt(row)&&!sentOnce(row))
  useEffect(()=>{
    if(!local||page.name!=='list'||!data)return
    let pending=false,watching=true
    const timer=setInterval(async()=>{
      if(pending||lock.current||!active()||document.visibilityState!=='visible')return
      pending=true
      try{
        if(pendingPrompt){await load(true);return}
        const usage=await api('usage')
        if(watching&&active()&&!lock.current)setData(old=>old&&JSON.stringify(old.usage)!==JSON.stringify(usage)?{...old,usage}:old)
      }catch{}finally{pending=false}
    },1600)
    return()=>{watching=false;clearInterval(timer)}
  },[sid,local,page.name,!!data,pendingPrompt])
  const selectScope=next=>{
    if(scope===next||busy)return
    if(next==='project')targetWorkspace.current=data?.workspace||''
    request.current++
    setData(null)
    search('')
    switchScope(next)
    show(next==='session'?'settings':'list')
  }
  const headerBack=()=>{
    if(page.name==='preview'&&page.backPage?.name===page.item.spec.type)show(page.backPage.name,{...page.backPage,draft:page.draft})
    else if(page.backPage)show(page.backPage.name,page.backPage)
    else if(page.name==='list'&&!local)selectScope('session')
    else back()
  }
  const mutate=async(method,params,notice)=>{
    if(!active())throw Error('当前会话已切换，未修改上下文')
    const updated=await api(method,params)
    if(live.current){
      request.current++
      setData(updated)
      back()
    }
    await index.refresh()
    bridge.toast(notice+(updated.paused&&method!=='pause'?' · 当前会话已暂停':''))
  }
  const save=async(item,mode,ack,metadata)=>{
    const existing=page.editRow
    const sameKey=existing?.key===(item.key||contextKey(item.spec))
    const original=existing&&sameKey?existing:item.previous
    const draft=page.draft||draftFor(original||item,item.policy)
    const replace=existing&&!sameKey&&(!existing.scope||existing.scope===scope)&&['project','skill'].includes(item.spec.type)?ref(existing):undefined
    const policy=item.kind==='prompt'&&mode==='auto'?(metadata?.policy??draft.policy):undefined
    const rearm=policy==='once'&&local&&metadata?.rearm===true
    await mutate('save',{spec:item.spec,digest:item.digest,rev:original?.rev,mode,ack,
      ...(policy?{policy}:{}),...(rearm?{rearm:true}:{}),
      aliases:metadata?.aliases??aliasValues(draft.aliasText),scene:metadata?.scene??draft.scene.trim(),...(replace?{replace}:{})},
      rearm?'已安排下次再发':original||replace?'已更新上下文':local?'已加入会话':'已加入'+SCOPES[scope])
    if(item.saveFavorite&&item.spec.type==='prompt'){
      try{
        await bridge.call('save',{item:typedResource('prompt',item.title,item.body)})
        bridge.refreshed()
        bridge.toast('提示词也已保存到快捷收藏')
      }catch(err){bridge.toast('上下文已更新，另存收藏失败 · '+err.message,true)}
    }
  }
  const disable=(row,notice)=>run(()=>mutate('mode',{items:[ref(row)],mode:'linked'},notice))
  const choose=(source,prev,draft)=>forward('extract',{source,prev,draft})
  const preview=(spec,options={})=>run(async()=>{
    const item=await api('preview',{spec})
    if(spec.type==='prompt'&&spec.saveFavorite)item.saveFavorite=true
    const editRow=options.editRow===undefined?page.editRow:options.editRow
    const draft=options.draft??page.draft??draftFor(editRow||item.previous||item,item.policy)
    const fromEditor=editable(spec)&&page.name===spec.type
    const backPage=options.backPage??(fromEditor?{...page,spec,draft}:page)
    show('preview',{item,editRow,draft,backPage})
  })
  const openLibrary=kind=>forward('library',{kind})
  const fromLibrary=row=>row.kind==='doc'?run(async()=>forward('doc',{doc:await bridge.call('read',{id:row.id})})):preview({type:'library',id:row.id})
  const add=kind=>kind==='chat'?forward('chats'):kind==='doc'?openLibrary('doc'):forward(kind)
  const labelFor=row=>row.spec.type==='chat'&&index.list()[row.spec.id]?index.title(row.spec.id):row.title
  const render=row=><LinkedItem key={row.key} row={row} label={labelFor(row)} busy={busy} scope={scope}
    view={()=>preview(row.spec,{editRow:row})} edit={()=>forward(row.spec.type,{spec:row.spec,editRow:row,draft:draftFor(row)})}
    remove={()=>run(()=>mutate('drop',ref(row),row.overrides?'已恢复默认':'已移除上下文'))}
    hide={()=>disable(row,'已在会话中隐藏')} disable={()=>disable(row,'已停用')}/>
  const common={api,bridge,sid,run,working:busy,fail,save,preview,openLibrary,scope,data,mutate}
  const Editor={prompt:PromptEditor,project:ProjectEditor,skill:SkillEditor}[page.name]
  const newDoc=()=>run(async()=>forward('newDoc',{editorView:await bridge.call('query',{kind:'doc',sessionId:sid,limit:1})}))
  const saveDoc=async(item,bundle)=>{
    if(!active())throw Error('会话已切换，未保存文档')
    const result=await bridge.call('save',{item,bundle})
    bridge.refreshed()
    show('doc',{doc:await bridge.call('read',{id:result.id}),backPage:page.backPage})
    bridge.toast('已保存到快捷收藏')
  }
  const refresh=()=>run(async()=>{await index.refresh();await load()})
  const terms=normalized(query).split(' ').filter(Boolean)
  const rows=data?.items||[]
  const visible=terms.length?rows.filter(row=>{
    const text=normalized([labelFor(row),row.title,sourceText(row),SCOPES[row.scope],kindOf(row),row.spec.id,
      ...(row.aliases||[]),row.scene,row.summary,row.spec.note].filter(Boolean).join(' '))
    return terms.every(term=>text.includes(term))
  }):rows
  const extra=visible.filter(row=>!groups.some(([id])=>id===row.kind))
  const activeCount=rows.filter(enabled).length
  const panelTitle=page.name==='list'?(local?'会话上下文':SCOPES[scope]):page.name==='prompt'&&page.spec?'编辑提示词':
    page.name==='library'&&page.kind==='doc'?'关联文档':pages[page.name]

  return <div className="ql-lib sl-panel cx-pane" data-session-page="context" data-context-scope={scope}>
    {page.name==='newDoc'?<>
      {error&&<div className="ql-alert" role="alert">{error}</div>}
      <ItemEditor {...common} initial={blankItem('doc')} view={page.editorView} cache={()=>{}} back={headerBack} save={saveDoc}/>
    </>:<>
      <div className="sl-title">
        <div className="sl-row">
          {(page.name!=='list'||!local)&&<Button tone="ghost tiny" label="返回" icon={ArrowLeft} onClick={headerBack} disabled={busy}/>}
          <h2 className="sl-wide">{panelTitle}</h2>
          {page.name==='list'&&local&&<Button tone="ghost tiny" label="会话设置" icon={Settings} disabled={busy} onClick={()=>forward('settings')}/>}
        </div>
        <small>{local?shortened(index.title(sid),54):scope==='project'?data?.workspaceName||'当前工作区':'所有工作区'}</small>
      </div>
      {error&&<div className="ql-alert" role="alert">{error}</div>}
      <div className="ql-scroll sl-content" ref={scroll}>
        {!data&&!error&&<small role="status">正在加载上下文…</small>}
        {page.name==='settings'&&<SettingsPage data={data} enter={selectScope} working={busy} refresh={refresh}/>}
        {!data&&error&&page.name==='list'&&<Button tone="plain" icon={RefreshCw} disabled={busy} onClick={refresh}>重试</Button>}
        {data&&page.name==='list'&&<>
          {local?<div className={'cx-banner '+(data.paused?'paused':'')}>
            <div className="sl-row"><div className="sl-wide"><b>{data.paused?'会话上下文已暂停':activeCount?'已启用 '+activeCount+' 项上下文':rows.length?'当前无待用上下文':'为这次会话添加上下文'}</b>
              <small>{data.paused?'恢复后可继续使用已启用的资料。':'提示词按所选方式发送，其他资料按需使用。'}</small></div>
              <Button tone="plain mini" disabled={busy||!activeCount&&!data.paused} icon={data.paused?Play:Pause}
                onClick={()=>run(()=>mutate('pause',{paused:!data.paused},data.paused?'已恢复会话上下文':'已暂停会话上下文'))}>{data.paused?'恢复':'暂停'}</Button>
            </div>
          </div>:<p className="ql-muted">{scope==='project'?'适用于这个工作区的会话。':'适用于所有工作区的会话。'}各会话可单独隐藏继承项。</p>}
          {data.overLimit&&<div className="ql-alert" role="alert">{data.overLimit}</div>}
          <SearchBox value={query} set={search} placeholder="搜索已加入的上下文"/>
          {local&&<div className="cx-actions cx-set-tools">
            <Button tone="plain mini" icon={Boxes} disabled={busy} onClick={()=>forward('sets')}>常用组合</Button>
            <Button tone="plain mini" icon={BookmarkPlus} disabled={busy||!rows.length} onClick={()=>forward('saveSet')}>保存组合</Button>
          </div>}
          {!!terms.length&&!visible.length&&<Empty icon={Layers3} title="没有匹配的上下文"/>}
          <div className="cx-groups">{groups.map(group=>{
            const id=group[0]
            if(!local&&id==='chat')return null
            const matches=visible.filter(row=>row.kind===id).sort((a,b)=>b.used-a.used)
            return <SourceGroup key={scope+id} group={group} rows={matches} add={()=>add(id)} render={render} busy={busy} searching={!!terms.length}/>
          })}</div>
          <details className="cx-fold" data-context-group="other" open={extra.length>0||undefined}>
            <summary><b>更多来源</b>{!!extra.length&&<small>{extra.length} 项</small>}</summary>
            <div className="cx-fold-body">
              {extra.map(render)}
              <div className="cx-actions">
                <Button tone="plain mini" icon={LibraryBig} disabled={busy} onClick={()=>openLibrary('all')}>选收藏</Button>
                {local&&<Button tone="plain mini" icon={Workflow} disabled={busy} onClick={()=>forward('flow')}>选编排</Button>}
              </div>
            </div>
          </details>
          {local&&<UsageRecord usage={data.usage}/>}
        </>}
        {Editor&&<Editor key={sid+'|'+page.name} {...common} initial={page.spec}/>}
        {['sets','saveSet'].includes(page.name)&&<ContextSets {...common} create={page.name==='saveSet'} mutate={mutate} back={back}/>}
        {page.name==='chats'&&<ChatPicker {...common} choose={choose}/>}
        {page.name==='extract'&&<ExtractPicker {...common} source={page.source} prev={page.prev}/>}
        {page.name==='library'&&<>{page.kind==='doc'&&<Button tone="soft" icon={Plus} disabled={busy} onClick={newDoc}>新建或导入文档</Button>}
          <LibraryPicker {...common} initialKind={page.kind} choose={fromLibrary}/></>}
        {page.name==='doc'&&<DocumentPicker doc={page.doc} choose={section=>preview({type:'library',id:page.doc.id,section})}/>}
        {page.name==='flow'&&<FlowPicker {...common} choose={preview}/>}
        {page.name==='preview'&&<Preview key={page.item.digest} {...common} item={page.item}
          draft={page.draft} legacy={!!(page.item.previous||page.editRow)&&(page.item.previous||page.editRow).mode!=='auto'}
          changeDraft={patch=>view(old=>({...old,draft:{...old.draft,...patch}}))}
          edit={()=>show(page.item.spec.type,{spec:{...page.item.spec,saveFavorite:page.item.saveFavorite},
            editRow:page.editRow||page.item.previous,draft:page.draft,backPage:page.backPage?.backPage||rootPage})}
          reselect={()=>choose({type:'chat',id:page.item.spec.id,title:page.item.title},page.item.previous,page.draft)}
          fill={spec=>preview(spec,{draft:page.item.spec.type!=='prompt'&&page.draft.policy==='lazy'?{...page.draft,policy:'once'}:page.draft,
            backPage:page.backPage,editRow:page.item.spec.type==='prompt'?page.editRow:null})}/>}
      </div>
    </>}
  </div>
}
