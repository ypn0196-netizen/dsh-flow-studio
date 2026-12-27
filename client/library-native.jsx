import React,{useEffect,useRef,useState,useSyncExternalStore,useLayoutEffect} from 'react'
import {createPortal} from 'react-dom'
import {LibraryBig,PanelRightOpen,BookmarkPlus,Bookmark,Check,X,AlertCircle,FolderHeart} from 'lucide-react'
import {Library,refMime} from './Library.jsx'
import {createLibraryBridge} from './library-bridge.mjs'
import {typedResource,autoTitle} from '../shared/library.mjs'
import {SessionSide,installSessionLinks} from './SessionLinks.jsx'
import {createTurnResources} from './TurnResources.jsx'
const key='dsh-flow-studio-favorites'
const kind='flow-studio-library'
const pref='dsh.flow-studio.favorites.autoOpen'
function auto(){try{return localStorage.getItem(pref)==='on'}catch{return false}}
function setAuto(on){localStorage.setItem(pref,on?'on':'off')}
const settings={auto,setAuto}
function rectOf(e){
  const b=e.currentTarget.getBoundingClientRect()
  return {x:b.x,y:b.y,right:b.right,bottom:b.bottom}
}
function anchorFor(anchor){
  const width=Math.min(487,window.innerWidth-22),pad=12
  const above=!!anchor&&anchor.y>window.innerHeight*.53
  const space=anchor?(above?anchor.y-20:window.innerHeight-anchor.bottom-20):window.innerHeight-40
  const center=!anchor||space<365
  const maxHeight=Math.min(600,center?window.innerHeight-40:space)
  const left=center?(window.innerWidth-width)/2:Math.max(pad,Math.min(window.innerWidth-pad-width,anchor.x-8))
  return {width,left,maxHeight,height:Math.min(maxHeight,552),...(center?{top:(window.innerHeight-Math.min(maxHeight,552))/2}:above?{bottom:window.innerHeight-anchor.y+8}:{top:anchor.bottom+8})}
}
function Palette({bridge,overlay}){
  const [style,position]=useState(()=>anchorFor(overlay.anchor))
  const node=useRef()
  useEffect(()=>{
    const key=e=>{
      if(e.key==='Escape'&&!e.isComposing){
        e.preventDefault();e.stopPropagation()
        const back=node.current?.querySelector('button[aria-label="返回收藏列表"]')
        if(node.current?.querySelector('.ql-alert')?.textContent?.includes('放弃未保存的内容'))return
        if(back)back.click();else bridge.close()
      }
      if(e.key==='Tab'){
        const focusable=[...node.current.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary')].filter(b=>b.getClientRects().length)
        if(!focusable.length)return
        if(e.shiftKey&&document.activeElement===focusable[0]){e.preventDefault();focusable.at(-1).focus()}
        else if(!e.shiftKey&&document.activeElement===focusable.at(-1)){e.preventDefault();focusable[0].focus()}
      }
    }
    const resize=()=>position(anchorFor(overlay.anchor))
    document.addEventListener('keydown',key,true);window.addEventListener('resize',resize)
    return()=>{document.removeEventListener('keydown',key,true);window.removeEventListener('resize',resize)}
  },[])
  return <div className="ql-layer" onPointerDown={e=>{if(e.target===e.currentTarget&&node.current?.querySelector('.ql-results'))bridge.close()}}>
    <div className="ql-popover" style={style} ref={node} role="dialog" aria-label="项目常用库" aria-modal="true">
      <Library bridge={bridge} sid={overlay.sid} quick initial={overlay} settings={settings}/>
    </div>
  </div>
}
export function Overlay({bridge}){
  const {notice,overlay}=useSyncExternalStore(bridge.subscribe,bridge.snapshot,bridge.snapshot)
  if(!notice&&!overlay)return null
  return createPortal(<>
    {overlay&&<Palette key={overlay.key} bridge={bridge} overlay={overlay}/>}
    {notice&&<div className={'ql-toast'+(notice.error?' error':'')} role={notice.error?'alert':'status'}>
      {notice.error?<AlertCircle size={17}/>:<Check size={17}/>}<span>{notice.text}</span>
      <button type="button" aria-label="关闭收藏提示" onClick={()=>bridge.toast('')}><X size={14}/></button>
    </div>}
  </>,document.body)
}
function useAutoOpen(bridge,sid,last){
  useEffect(()=>{
    if(!sid||last.id===sid)return
    const t=setTimeout(()=>{
      if(bridge.main()!==sid||last.id===sid)return
      last.id=sid
      if(auto()&&bridge.links?.get().nav?.sid!==sid)try{bridge.right(sid,{keepPage:true})}catch{}
    },320)
    return()=>clearTimeout(t)
  },[sid,bridge,last])
}
function DockIcon({bridge,sid,actions,last}){
  useEffect(()=>bridge.mounted(sid,actions),[sid,actions,bridge])
  useAutoOpen(bridge,sid,last)
  return <button className="ql-native" type="button" title="项目常用库 · 点击搜索，右键打开快捷收藏夹" aria-label="项目常用库" onContextMenu={e=>{e.preventDefault();e.stopPropagation();try{bridge.right(sid)}catch(err){bridge.toast(err.message,true)}}} onPointerDown={e=>e.preventDefault()} onClick={e=>bridge.quick(sid,rectOf(e))}>
    <LibraryBig size={17} strokeWidth={1.8}/>
  </button>
}
function HeaderButton({bridge,sid,last}){
  useAutoOpen(bridge,sid,last)
  return <button type="button" className="ql-native" aria-label="打开快捷收藏夹" title="在右侧打开快捷收藏夹" onClick={()=>{try{bridge.right(sid)}catch(e){bridge.toast(e.message,true)}}}>
    <FolderHeart size={17} strokeWidth={1.8}/>
  </button>
}
function MessageAction({bridge,sid,messageId,role}){
  if(!messageId)return null
  const ref={sessionId:sid,messageId,role}
  return <button type="button" className="ql-native ql-message" title="收藏整条消息 · 也可拖到快捷收藏夹" aria-label={role==='user'?'收藏我的消息到快捷收藏夹':'收藏回复到快捷收藏夹'}
    onPointerDown={e=>e.stopPropagation()} draggable onDragStart={e=>{e.stopPropagation();e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData(refMime,JSON.stringify(ref))}}
    onClick={e=>{e.stopPropagation();void bridge.saveMessage(ref,rectOf(e))}}>
    <BookmarkPlus size={15} strokeWidth={1.8}/>
  </button>
}
export function installLibrary(ctx,rpc){
  const bridge=createLibraryBridge(ctx,rpc),last={id:''}
  ctx.effect(()=>()=>bridge.destroy(),'flow-studio: release library state')
  const slot=(name,opts,Component)=>ctx.slots.inject(name,()=>ctx.slots.register({name,...opts},Component))
  installSessionLinks(ctx,bridge,rpc,slot)
  const bind=sessionId=>({librarySession:sessionId})
  const sid=props=>props.sessionId||props.librarySession||bridge.main()
  const common={id:key,order:46,inject:bind}
  const outputs=createTurnResources(bridge)
  ctx.effect(()=>()=>outputs.destroy(),'flow-studio: release turn resources')
  slot('conversation.chat.turnTail',{...common,id:'flow-studio-output-list'},props=>
    <outputs.View sid={sid(props)} turn={props.turn?.turn??props.turn} seq={props.seq} openFile={props.openFile}/>)
  slot('shell.overlay',{id:key,order:64},()=> <Overlay bridge={bridge}/>)
  slot('conversation.input.left',common,props=><DockIcon bridge={bridge} sid={sid(props)} actions={props.inputActions} last={last}/>)
  slot('conversation.session.header.utilities',common,props=><HeaderButton bridge={bridge} sid={sid(props)} last={last}/>)
  for(const role of ['user','assistant'])slot('conversation.chat.'+role+'-actions',common,props=>
    <MessageAction bridge={bridge} sid={sid(props)} messageId={props.messageId} role={role}/>)
  slot('conversation.chat.selection-actions',common,props=>
    <button className="ql-native ql-select-text" type="button" aria-label="收藏选中文字到快捷收藏夹" onPointerDown={e=>e.preventDefault()} onClick={e=>{
      const text=props.readText?.()?.trim(),sessionId=sid(props)
      if(!text)return bridge.toast('选区已改变，请重新选择',true)
      const anchor=rectOf(e);props.clearSelection?.();props.dismiss?.()
      bridge.quick(sessionId,anchor,{edit:typedResource('clip',autoTitle(text),text,{source:{type:'selection',sessionId}})})
    }}><Bookmark size={14}/>收藏</button>)
  ctx.effect(()=>ctx.sidebarRightTabs.register({id:key,kind,priority:'extension',title:()=> '快捷收藏夹',
    guide:[{id:key,order:22,title:()=> '快捷收藏夹',description:()=> '搜索提示词、技能、文档和已存组合',icon:LibraryBig}]}),'flow-studio: resource sidebar')
  slot('sidebar.right.pane.tab',{key,inject:bind},props=><SessionSide key={sid(props)} bridge={bridge} sid={sid(props)} settings={settings}/>)
  slot('sidebar.right.pane.tab.title',{key},()=> <span className="ql-native-title"><LibraryBig size={14}/>会话助手</span>)
  ctx.inject(['commandUi'],scope=>scope.commandUi.register({
    name:'flow-favorites',label:()=>'快捷收藏夹',description:()=>'打开知识库，查找聊天收藏的文档、链接和项目资料',
    available:()=>true,ui:{kind:'action',run:s=>bridge.right(s?.sessionId||bridge.main())}
  }))
  return bridge
}
