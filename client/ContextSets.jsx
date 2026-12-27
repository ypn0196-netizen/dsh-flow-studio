import React,{useEffect,useState} from 'react'
import {ArrowLeft,Eye,Layers3,RefreshCw,Save,Trash2} from 'lucide-react'
import {Button,CheckBox,Empty,Glyph,SearchBox} from './library-ui.jsx'
import {Sensitive} from './ContextPickers.jsx'
import {MODES} from '../shared/context.mjs'
import {stamp} from './ui.jsx'

const scopes={session:'本会话',project:'项目默认',global:'全局默认'}
const nameKey=name=>name.trim().normalize('NFKC').toLowerCase()
const modeName=({mode,policy})=>({once:'只发一次',retain:'长期保留',every:'每轮都发',lazy:'按需读取'}[policy]||MODES[mode]||'仅保存')
const glyphKind=kind=>kind==='chat'?'clip':kind
const setRef=({id,rev})=>({id,rev})
const useSelection=(items,eligible)=>{
  const [selected,setSelected]=useState(()=>new Map(items.filter(eligible).map(item=>[item.key,item.rev])))
  const checked=item=>eligible(item)&&selected.has(item.key)&&selected.get(item.key)===item.rev
  const toggle=(item,value)=>setSelected(old=>{
    const next=new Map(old)
    if(value)next.set(item.key,item.rev)
    else next.delete(item.key)
    return next
  })
  return {checked,toggle,rows:items.filter(checked)}
}

function SetEntry({item,checked,choose,disabled,preview=false}){
  const skipped=item.status==='skipped'
  const warning=item.unavailable||(skipped?'来源有变更，请先重新确认。':'')
  return <article className="cx-set-entry">
    <div className="cx-set-entry-head">
      <Glyph kind={glyphKind(item.kind)} small/>
      <CheckBox checked={checked} onChange={choose} disabled={disabled||!!warning}>
        <strong>{item.title}</strong>
        <small>{modeName(item)}{item.scope?' · '+scopes[item.scope]:''}{Number.isFinite(item.chars)?' · '+item.chars.toLocaleString()+' 字符':''}</small>
      </CheckBox>
    </div>
    {warning&&<p className="cx-set-note cx-warning">{warning}</p>}
    {preview&&item.existing&&<p className="cx-set-note">
      已有{scopes[item.existing.scope]||'会话'}设置{item.existing.title!==item.title?'「'+item.existing.title+'」':''}
      为「{modeName(item.existing)}」。选中后会在当前会话应用新的设置。
    </p>}
    {preview&&item.sensitive&&<p className="cx-set-note cx-warning">可能含有敏感信息。</p>}
    {preview&&item.needsInput&&<p className="cx-set-note">此来源仍有待填项，填写后才能加入。</p>}
    {preview&&item.body&&<details className="cx-set-source">
      <summary>核对内容<span className="cx-set-sr"> · {item.title}</span></summary>
      <pre className="cx-body">{item.body}</pre>
    </details>}
  </article>
}

function SaveSet({data,sets,api,bridge,back,run,working}){
  const [name,setName]=useState('')
  const [search,setSearch]=useState('')
  const items=data?.items||[]
  const {checked,toggle,rows}=useSelection(items,item=>item.status!=='skipped')
  const used=sets?.some(set=>nameKey(set.name)===nameKey(name))
  const visible=items.filter(item=>nameKey(item.title).includes(nameKey(search)))
  const ready=!working&&!!name.trim()&&!!rows.length&&!used
  if(!items.length)return <Empty icon={Layers3} title="还没有可保存的资料" subtitle="在本会话关联资料后即可保存为组合。"/>
  return <form className="cx-set-layout" onSubmit={event=>{
    event.preventDefault()
    if(!ready)return
    void run(async()=>{
      await api('setSave',{name:name.trim(),items:rows.map(({key,rev})=>({key,rev}))})
      bridge.toast('已保存上下文组合')
      back()
    })
  }}>
    <label className="ql-field">
      <span>组合名称</span>
      <input value={name} maxLength={60} onChange={event=>setName(event.target.value)} disabled={working} required/>
      {used&&<small className="cx-warning" role="status">已有同名组合，请使用其他名称。</small>}
    </label>
    <p className="ql-muted">选择要复用的资料。组合保留来源、选段和用途，跨项目使用时来源保持固定。</p>
    <SearchBox value={search} set={setSearch} placeholder="搜索当前资料"/>
    {visible.length?visible.map(item=><SetEntry key={item.key} item={item} checked={checked(item)}
      choose={value=>toggle(item,value)} disabled={working}/>):<Empty title="没有匹配的资料"/>}
    <div className="cx-sticky cx-set-footer">
      <small>已选 {rows.length} 项</small>
      <Button tone="primary" type="submit" icon={Save} disabled={!ready}>保存组合</Button>
    </div>
  </form>
}

function ApplySet({set,mutate,run,working,returnToList}){
  const [selected,setSelected]=useState(()=>new Set(set.items.filter(item=>!item.unavailable&&!item.sensitive&&!item.existing).map(item=>item.key)))
  const [ack,confirm]=useState(false)
  const rows=set.items.filter(item=>selected.has(item.key)&&!item.unavailable)
  const inject=rows
  const needsAck=inject.some(item=>item.sensitive)
  const confirmRequired=needsAck&&!ack
  const hasUnfilled=inject.some(item=>item.needsInput)
  const apply=linkedOnly=>run(()=>mutate('setApply',{
    ...setRef(set),items:rows.map(item=>({key:item.key,previous:item.existing?.rev??null})),
    linkedOnly,ack:!linkedOnly&&needsAck&&ack
  },'已应用组合'))
  return <section className="cx-set-layout">
    <div className="cx-set-heading">
      <Button tone="ghost tiny" icon={ArrowLeft} label="返回组合列表" onClick={returnToList} disabled={working}/>
      <h3>{set.name}</h3>
    </div>
    <p className="ql-info">所选资料仅加入当前会话，保留提示词发送方式、原工作区和选段。每个聊天单独记录是否已发。</p>
    {!set.items.length&&<Empty title="组合中没有资料"/>}
    {set.items.map(item=><SetEntry key={item.key} item={item} preview checked={selected.has(item.key)}
      disabled={working} choose={value=>{
        if(item.sensitive)confirm(false)
        setSelected(old=>{
          const next=new Set(old)
          if(value)next.add(item.key)
          else next.delete(item.key)
          return next
        })
      }}/>)}
    {needsAck&&<fieldset className="cx-set-consent" disabled={working}><Sensitive value={ack} change={confirm}/></fieldset>}
    {!!set.items.length&&<div className="cx-sticky cx-set-footer">
      <small>已选 {rows.length} 项{rows.some(item=>item.existing)?' · 将覆盖已选来源的现有设置':''}</small>
      <div className="cx-set-actions">
        <Button tone="primary" disabled={working||!rows.length||hasUnfilled||confirmRequired} onClick={()=>apply(false)}>加入会话</Button>
      </div>
    </div>}
  </section>
}

function SetList({sets,setSets,failed,api,bridge,mutate,run,working,fail}){
  const [search,setSearch]=useState('')
  const [preview,showPreview]=useState(null)
  const [removing,confirmDelete]=useState(null)
  const closeDetail=()=>{
    fail('')
    showPreview(null)
    confirmDelete(null)
  }
  const refresh=()=>run(async()=>setSets(await api('setList')))
  if(preview)return <ApplySet set={preview} mutate={mutate} run={run} working={working} returnToList={closeDetail}/>
  if(removing)return <section className="cx-set-layout">
    <p className="sl-notice">删除组合「{removing.name}」？</p>
    <div className="cx-set-actions">
      <Button tone="plain" onClick={closeDetail} disabled={working}>取消</Button>
      <Button tone="danger plain" icon={Trash2} disabled={working} onClick={()=>run(async()=>{
        await api('setDelete',setRef(removing))
        setSets(sets.filter(item=>item.id!==removing.id))
        closeDetail()
        bridge.toast('已删除组合')
      })}>确认删除</Button>
    </div>
  </section>

  const visible=sets?.filter(set=>[set.name,...set.titles].some(title=>nameKey(title).includes(nameKey(search))))
  return <section className="cx-set-layout">
    <div className="sl-row cx-set-search">
      <SearchBox value={search} set={setSearch} placeholder="搜索组合名称或资料"/>
      <Button tone="ghost tiny" icon={RefreshCw} label="刷新组合" onClick={refresh} disabled={working||!sets&&!failed}/>
    </div>
    {!sets
      ?failed?<Empty icon={Layers3} title="组合列表加载失败"/>:<small role="status">正在加载组合…</small>
      :!sets.length?<Empty icon={Layers3} title="还没有上下文组合" subtitle="可以在已有资料的会话中选择「保存组合」。"/>
      :!visible.length?<Empty icon={Layers3} title="没有匹配的组合"/>
      :visible.map(set=><article className="cx-set-entry" key={set.id} data-context-set={set.id}>
        <div className="sl-row">
          <Glyph kind="bundle" small/>
          <div className="sl-wide">
            <b>{set.name}</b>
            <small>{set.count} 项{set.updated?' · '+stamp(set.updated):''}</small>
          </div>
          <Button tone="ghost tiny" icon={Trash2} label={'删除组合 '+set.name} disabled={working} onClick={()=>confirmDelete(set)}/>
        </div>
        {!!set.titles.length&&<small className="cx-set-titles">{set.titles.join('、')}</small>}
        <Button tone="plain mini" icon={Eye} disabled={working}
          onClick={()=>run(async()=>showPreview(await api('setPreview',setRef(set))))}>预览并应用</Button>
      </article>)}
  </section>
}

function SetsPage(props){
  const {api,create,fail}=props
  const [sets,setSets]=useState(null)
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let active=true
    api('setList').then(items=>{
      if(active)setSets(items)
    }).catch(error=>{
      if(active){
        setFailed(true)
        fail(error.message)
      }
    })
    return ()=>{active=false}
  },[])
  return create?<SaveSet {...props} sets={sets}/>:<SetList {...props} sets={sets} setSets={setSets} failed={failed}/>
}

export function ContextSets(props){
  return <SetsPage key={props.sid+'|'+props.create} {...props}/>
}
