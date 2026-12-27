import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {BookmarkPlus,Check,ChevronDown,Copy,Eye,File,FileText,FolderPlus,Link2,MoreHorizontal,Paperclip,X} from 'lucide-react'
import {Button,CheckBox,Select} from './library-ui.jsx'
import {TITLE_LIMIT,cleanCategory,cleanTags} from '../shared/library.mjs'

const initialCount=3
const batchSize=60
const labels={link:'链接',document:'文档',file:'文件',attachment:'附件'}
const icons={link:Link2,document:FileText,file:File,attachment:Paperclip}
const savedSignature=value=>value?.items.map(item=>item.id+'|'+item.title+'|'+item.type).join('\n')||''
const scopeKey=(sid,turn)=>JSON.stringify([sid,turn])

function copyableLink(...values){
  for(const value of values){
    if(typeof value!=='string'||!/^https?:\/\/\S+$/i.test(value.trim()))continue
    try{
      const url=new URL(value.trim())
      if(url.hostname)return value.trim()
    }catch{}
  }
  throw Error('此产出没有可复制的链接')
}

function Menu({anchor,options,close}){
  const node=useRef(null)
  useLayoutEffect(()=>{
    const element=node.current
    function position(){
      const box=element.getBoundingClientRect()
      const width=document.documentElement.clientWidth
      const height=document.documentElement.clientHeight
      const left=anchor.pointer?anchor.x:anchor.right-box.width
      const bottom=anchor.pointer?anchor.y:anchor.bottom+4
      const top=bottom+box.height<=height-8?bottom:(anchor.pointer?anchor.y:anchor.top)-box.height-4
      element.style.left=Math.max(8,Math.min(width-box.width-8,left))+'px'
      element.style.top=Math.max(8,Math.min(height-box.height-8,top))+'px'
    }
    position()
    element.querySelector('button')?.focus()
    const outside=event=>{if(!element.contains(event.target))close(false)}
    const scroll=event=>{if(!element.contains(event.target))close(false)}
    window.addEventListener('resize',position)
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('scroll',scroll,true)
    return()=>{
      window.removeEventListener('resize',position)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('scroll',scroll,true)
    }
  },[anchor,close])
  function keyDown(event){
    if(event.nativeEvent.isComposing)return
    if(event.key==='Tab'){close();return}
    if(!['ArrowDown','ArrowUp','Home','End','Escape'].includes(event.key))return
    event.stopPropagation()
    event.preventDefault()
    if(event.key==='Escape'){close();return}
    const items=[...node.current.querySelectorAll('button')]
    const index=items.indexOf(document.activeElement)
    const next=event.key==='Home'?0:event.key==='End'?items.length-1:
      (index+items.length+(event.key==='ArrowDown'?1:-1))%items.length
    items[next]?.focus()
  }
  return <div className="ql-lib tr-menu" role="menu" aria-label="产出操作" ref={node} onKeyDown={keyDown}
    onContextMenu={event=>{event.preventDefault();event.stopPropagation()}}>
    {options.map(([title,Icon,act])=><button key={title} type="button" role="menuitem" tabIndex={-1} onClick={act}>
      <Icon size={15} aria-hidden="true"/>{title}
    </button>)}
  </div>
}

function Dialog({preview,loading,collecting,working,error,folders,title,close,startCollection,save}){
  const node=useRef(null)
  const heading=useRef(null)
  const [category,setCategory]=useState(preview?.category?'folder:'+preview.category:'')
  const [custom,setCustom]=useState(preview?.category||'')
  const [name,setName]=useState(preview?.title||'')
  const [tags,setTags]=useState('')
  const [ack,confirm]=useState(false)
  const [validation,fail]=useState('')
  useEffect(()=>{heading.current?.focus()},[])
  const categories=[...new Set([...(folders||[]),preview?.category].filter(Boolean))].map(folder=>['folder:'+folder,folder])
  const ready=collecting&&!working&&!loading&&!!name.trim()&&(!preview?.sensitive||ack)
  function submit(event){
    event.preventDefault()
    if(!ready)return
    try{
      const target=category==='new'?custom:category.slice('folder:'.length)
      if(category==='new'&&!target.trim())throw Error('请输入新分类名称')
      fail('')
      save({title:name.trim(),category:cleanCategory(target),tags:cleanTags(tags),ack})
    }catch(err){fail(err.message)}
  }
  function keyDown(event){
    if(event.nativeEvent.isComposing)return
    if(event.key==='Escape'){
      event.preventDefault();event.stopPropagation()
      if(!working)close()
    }
    if(event.key!=='Tab')return
    const focusable=[...node.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')]
    const first=focusable[0],last=focusable.at(-1)
    if(!first)return
    if(event.shiftKey&&(document.activeElement===first||document.activeElement===heading.current)){
      event.preventDefault();last.focus()
    }else if(!event.shiftKey&&document.activeElement===last){
      event.preventDefault();first.focus()
    }
  }
  return <div className="tr-backdrop" onPointerDown={e=>{if(e.target===e.currentTarget&&!working)close()}}>
    <form className="ql-lib tr-dialog" aria-label={title} aria-modal="true" role="dialog" ref={node} onSubmit={submit} onKeyDown={keyDown}>
      <header><h2 ref={heading} tabIndex={-1}>{title}</h2>
        <Button tone="ghost tiny" icon={X} label="关闭" disabled={working} onClick={()=>close()}/>
      </header>
      <div className="ql-scroll tr-dialog-body">
        {loading&&<small role="status">正在读取所选产出…</small>}
        {preview&&<>
          <strong>{preview.title}</strong>
          {preview.detail&&preview.detail!==preview.body&&<small>{preview.detail}</small>}
          {preview.body&&<pre>{preview.body}</pre>}
          {preview.sensitive&&<div className="ql-alert">
            {collecting?<CheckBox checked={ack} onChange={confirm} disabled={working}>已核对，允许保存敏感内容</CheckBox>:'这项产出可能含有敏感信息。'}
          </div>}
          {collecting&&<>
            <label className="ql-field">标题<input aria-label="收藏标题" value={name} maxLength={TITLE_LIMIT} disabled={working} onChange={e=>setName(e.target.value)} required/></label>
            <label className="ql-field">分类<Select label="收藏分类" value={category} onChange={setCategory}
              options={[...categories,['new','新建分类…']]} placeholder="未分类" disabled={working}/></label>
            {category==='new'&&<label className="ql-field">新分类名称<input aria-label="新分类名称" value={custom} maxLength={245}
              disabled={working} onChange={e=>setCustom(e.target.value)} placeholder="可用 / 分层" required/></label>}
            <label className="ql-field">别名 <small>（可选）</small><input aria-label="收藏别名" value={tags} maxLength={1240}
              disabled={working} onChange={e=>setTags(e.target.value)} placeholder="用逗号分隔"/></label>
          </>}
        </>}
        {(error||validation)&&<div className="ql-alert" role="alert">{error||validation}</div>}
      </div>
      {preview&&<footer>{collecting?
        <Button tone="primary" type="submit" disabled={!ready}>确认收藏</Button>:
        <Button tone="primary" icon={BookmarkPlus} disabled={working} onClick={startCollection}>分类收藏…</Button>}</footer>}
    </form>
  </div>
}

export function createTurnResources(bridge){
  const cache=new Map(),pending=new Map(),observed=new Map()
  let timer,dead=false,dismissOverlay=null,notifying=false
  let revision=bridge.snapshot?.()?.revision,libraryRev=-1

  function refreshLibrary(){
    if(dead)return
    notifying=true
    try{bridge.refreshed()}finally{notifying=false}
  }
  function publish(record,value){
    record.value=value
    for(const notify of record.listeners)notify(value)
  }
  function prune(){
    if(cache.size<=720)return
    for(const [key,record] of cache){
      if(!record.listeners.size&&!record.inFlight&&!pending.get(record.sid)?.has(record.turn))cache.delete(key)
      if(cache.size<=720)return
    }
  }
  function queue(record,content){
    if(dead)return
    let group=pending.get(record.sid)
    if(!group){group=new Map();pending.set(record.sid,group)}
    const queued=group.get(record.turn)
    if(!content&&record.inFlight&&!queued){record.recheck=true;return}
    group.set(record.turn,{record,content:content||queued?.content===true,generation:++record.generation})
    if(timer===undefined)timer=setTimeout(flush,32)
  }
  async function flush(){
    timer=undefined
    const groups=[...pending]
    pending.clear()
    await Promise.all(groups.map(async([sid,group])=>{
      const before=observed.get(sid)
      const entries=[...group.values()]
      const jobs=[]
      for(let offset=0;offset<entries.length;offset+=batchSize)jobs.push(read(sid,entries.slice(offset,offset+batchSize),before))
      const changed=await Promise.all(jobs)
      if(changed.some(Boolean))refreshLibrary()
    }))
    prune()
  }
  async function read(sid,entries,before){
    let changed=false
    for(const {record} of entries)record.inFlight++
    try{
      const result=await bridge.rpc('knowledge.turns',{sid,turns:entries.map(({record})=>record.turn)})
      if(dead)return false
      if(Number.isSafeInteger(result?.revision)&&result.revision>libraryRev){
        if(libraryRev>=0){
          changed=true
          const requested=new Set(entries.map(row=>row.record))
          for(const record of cache.values())if(record.listeners.size&&record.value&&!requested.has(record))queue(record,false)
        }
        libraryRev=result.revision
      }
      const values=new Map((result?.turns||[]).map(turn=>[turn.turn,turn]))
      for(const {record,content,generation} of entries){
        if(record.generation!==generation)continue
        const value=values.get(record.turn)
        const items=(value?.items||[]).filter(item=>item?.id&&item?.title&&Object.hasOwn(labels,item.type))
        const next=items.length?{items,more:value.more||0}:null
        if(content&&next&&(record.seen?savedSignature(record.value)!==savedSignature(next):before!==undefined&&record.turn>before))changed=true
        record.seen=true
        observed.set(sid,Math.max(record.turn,observed.get(sid)??record.turn))
        if(observed.size>100)observed.delete(observed.keys().next().value)
        publish(record,next)
      }
    }catch{
      if(!dead)for(const {record,generation} of entries)if(record.generation===generation)publish(record,null)
    }finally{
      for(const {record} of entries){
        record.inFlight--
        if(!record.inFlight&&record.recheck){
          record.recheck=false
          if(record.listeners.size)queue(record,false)
        }
      }
    }
    return changed
  }
  function watch(sid,turn,seq,notify){
    if(dead)return
    const key=scopeKey(sid,turn)
    let record=cache.get(key)
    if(!record){
      record={sid,turn,seq:undefined,requested:false,value:null,seen:false,generation:0,inFlight:0,listeners:new Set()}
      cache.set(key,record)
    }
    record.listeners.add(notify)
    notify(record.value)
    if(!record.requested||record.seq!==seq){
      record.requested=true
      record.seq=seq
      queue(record,true)
    }
    return()=>{record.listeners.delete(notify);prune()}
  }
  const unsubscribe=bridge.subscribe?.(()=>{
    const next=bridge.snapshot?.()?.revision
    if(next===revision)return
    revision=next
    if(notifying)return
    for(const record of cache.values())if(record.listeners.size&&(record.value||record.inFlight))queue(record,false)
  })
  function saved(sid,id){
    for(const record of cache.values()){
      const value=record.value
      if(record.sid===sid&&value?.items.some(item=>item.id===id&&!item.saved)){
        publish(record,{...value,items:value.items.map(item=>item.id===id?{...item,saved:true}:item)})
        if(record.inFlight)record.recheck=true
      }
    }
  }
  function guard(sid){
    if(dead)throw Error('产出列表已关闭')
    const current=bridge.main?.()
    if(current&&current!==sid)throw Error('当前会话已切换，请回到原会话操作')
  }
  function TurnView({sid,turn,seq}){
    const [data,setData]=useState(null)
    const [expanded,setExpanded]=useState(false)
    const [screen,setScreen]=useState(null)
    const interaction=useRef({ticket:0,anchor:null})
    const close=useCallback((restore=true)=>{
      interaction.current.ticket++
      if(dismissOverlay===close)dismissOverlay=null
      const anchor=interaction.current.anchor
      setScreen(null)
      if(restore)anchor?.focus({preventScroll:true})
    },[])
    useEffect(()=>watch(sid,turn,seq,setData),[sid,turn,seq])
    useEffect(()=>()=>{interaction.current.ticket++;if(dismissOverlay===close)dismissOverlay=null},[close])
    function claim(anchor){
      if(dismissOverlay&&dismissOverlay!==close)dismissOverlay(false)
      dismissOverlay=close
      if(anchor)interaction.current.anchor=anchor
      return ++interaction.current.ticket
    }
    const relevant=ticket=>!dead&&interaction.current.ticket===ticket
    const request=item=>bridge.rpc('knowledge.preview',{sid,id:item.id})
    async function collect(item,prepared,form,ticket){
      if(!relevant(ticket))return
      guard(sid)
      const result=await bridge.rpc('knowledge.collect',{sid,id:item.id,stamp:prepared.stamp,...form})
      if(dead)return
      if(!result.archived)saved(sid,item.id)
      if(!result.duplicate)bridge.refreshed()
      if(relevant(ticket))close()
      bridge.toast(result.archived?'这项产出已在回收站，可在快捷收藏恢复。':result.duplicate?'这项产出已在快捷收藏':'已加入知识库')
    }
    async function foldersFor(ticket){
      try{
        const result=await bridge.call('query',{sessionId:sid,limit:1})
        if(relevant(ticket))setScreen(old=>({...old,folders:result.folders||[]}))
      }catch{
        if(relevant(ticket))setScreen(old=>({...old,error:'无法加载现有分类，仍可输入新分类。'}))
      }
    }
    async function open(action,item,anchor){
      const ticket=claim(anchor)
      setScreen(action==='view'||action==='classify'?{kind:'dialog',item,loading:true,collecting:action==='classify'}:null)
      try{
        guard(sid)
        if(action==='copy'){
          const result=await request(item)
          if(!relevant(ticket))return
          guard(sid)
          await navigator.clipboard.writeText(copyableLink(result.body,result.detail))
          if(relevant(ticket)){close();bridge.toast('已复制链接')}
          return
        }
        const preview=await request(item)
        if(!relevant(ticket))return
        guard(sid)
        if(action==='collect'&&!preview.sensitive){
          await collect(item,preview,{title:preview.title,category:preview.category||'',tags:[],ack:false},ticket)
        }else{
          const collecting=action!=='view'
          setScreen({kind:'dialog',item,preview,collecting})
          if(collecting)void foldersFor(ticket)
        }
      }catch(err){
        if(!relevant(ticket))return
        if(action==='view'||action==='classify')setScreen(old=>({...old,loading:false,error:err.message}))
        else{close();bridge.toast(err.message,true)}
      }
    }
    function openMenu(event,item,pointer){
      event.preventDefault();event.stopPropagation()
      const target=pointer?event.target.closest('button')||event.currentTarget.querySelector('button'):event.currentTarget
      claim(target)
      const rect=target.getBoundingClientRect()
      setScreen({kind:'menu',item,anchor:{pointer:pointer&&!!(event.clientX||event.clientY),x:event.clientX,y:event.clientY,
        right:rect.right,top:rect.top,bottom:rect.bottom}})
    }
    async function submit(form){
      const {item,preview}=screen
      const ticket=interaction.current.ticket
      setScreen(old=>({...old,working:true,error:''}))
      try{await collect(item,preview,form,ticket)}
      catch(err){if(relevant(ticket))setScreen(old=>({...old,working:false,error:err.message}))}
    }
    const extra=data?data.items.length-initialCount:0
    const shown=data&&(expanded?data.items:data.items.slice(0,initialCount))
    const dark=interaction.current.anchor?.closest('[data-ql-dark]')?true:undefined
    const menuOptions=screen?.kind==='menu'&&[
      ['加入知识库',BookmarkPlus,()=>open('collect',screen.item)],
      ['分类收藏…',FolderPlus,()=>open('classify',screen.item)],
      ...(screen.item.type==='link'?[['复制链接',Copy,()=>open('copy',screen.item)]]:[]),
      ['查看内容',Eye,()=>open('view',screen.item)]
    ]
    return <>
      {shown&&<section className="tr-output" aria-label="本轮产出" data-turn-resources={turn}>
        <small className="tr-heading">本轮产出</small>
        <ul>
          {shown.map(item=>{
            const Icon=icons[item.type]
            return <li key={item.id} data-turn-resource={item.type} onContextMenu={event=>openMenu(event,item,true)}>
              <button className="tr-resource" type="button" aria-label={'查看 '+item.title} title={item.title}
                onClick={event=>{event.stopPropagation();void open('view',item,event.currentTarget)}}>
                <Icon size={15} aria-hidden="true"/><span>{item.title}</span>
                <small>{labels[item.type]}</small>
                {item.saved&&<Check size={14} className="tr-saved" aria-label="已收藏"/>}
              </button>
              <button className="tr-more" type="button" aria-label={'更多操作 '+item.title} aria-haspopup="menu"
                aria-expanded={screen?.kind==='menu'&&screen.item.id===item.id} onClick={event=>openMenu(event,item,false)}>
                <MoreHorizontal size={16} aria-hidden="true"/>
              </button>
            </li>
          })}
        </ul>
        {extra>0&&<button className="tr-toggle" type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          <ChevronDown size={13} aria-hidden="true"/>{expanded?'收起产出':'显示其余 '+extra+' 项'}
        </button>}
        {data.more>0&&(expanded||extra<=0)&&<small className="tr-overflow">另有 {data.more} 项未列出</small>}
      </section>}
      {screen&&createPortal(<div className="tr-portal" data-ql-dark={dark}>
        {screen.kind==='menu'?<Menu anchor={screen.anchor} options={menuOptions} close={close}/>:
          <Dialog key={screen.preview?.stamp||'loading'} {...screen} title={screen.collecting?'核对收藏内容':'查看内容'} close={close}
            startCollection={()=>{
              setScreen(old=>({...old,collecting:true}))
              void foldersFor(interaction.current.ticket)
            }} save={submit}/>}
      </div>,document.body)}
    </>
  }
  function View({sid,turn,seq}){
    if(typeof sid!=='string'||!sid||!Number.isSafeInteger(turn)||turn<0)return null
    return <TurnView key={scopeKey(sid,turn)} sid={sid} turn={turn} seq={seq}/>
  }
  function destroy(){
    if(dead)return
    dead=true
    unsubscribe?.()
    clearTimeout(timer)
    dismissOverlay?.(false)
    dismissOverlay=null
    pending.clear()
    for(const record of cache.values())publish(record,null)
    cache.clear()
    observed.clear()
  }
  return {View,destroy}
}
