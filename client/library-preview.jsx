import React,{useEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {LibraryBig,PanelRightOpen,Plus} from 'lucide-react'
import {createLibraryBridge} from './library-bridge.mjs'
import {Library} from './Library.jsx'
import {Overlay} from './library-native.jsx'
export function Preview({rpc}){
  const [messages,setMessages]=useState([{sid:'preview-1',draft:''}])
  const [index,pick]=useState(0),[visible,show]=useState(true)
  const latest=useRef(),input=useRef()
  latest.current={messages,index}
  const bridge=useMemo(()=>{
    const cache=new Map()
    function update(sid,next){
      setMessages(old=>old.map(m=>m.sid===sid?{...m,draft:next}:m))
    }
    function get(sid){
      if(cache.has(sid))return cache.get(sid)
      const draft=()=>latest.current.messages.find(m=>m.sid===sid)?.draft??''
      const target={state:{getSnapshot:()=>({draft:draft(),draftRev:draft(),phase:'plain'})},actions:{
        captureInsertion(){return {start:draft().length,end:draft().length,draftRev:draft()}},
        insertText(text,span){if(span.draftRev!==draft())return false;update(sid,draft()+text);return true},
        insertQuote(text){update(sid,[draft(),text.split('\n').map(s=>'> '+s).join('\n')].filter(Boolean).join('\n\n'));return true}
      }}
      cache.set(sid,target);return target
    }
    return createLibraryBridge(null,rpc,{preview:{
      current:()=>latest.current.messages[latest.current.index].sid,input:get,
      right:()=>{show(true);bridge.close()},
      newDraft:(_,text)=>{
        const next=latest.current.messages.length
        const sid='preview-'+(next+1)
        setMessages(prev=>[...prev,{sid,draft:text}]);pick(next);return sid
      }
    }})
  },[rpc])
  useEffect(()=>()=>bridge.destroy(),[])
  const current=messages[index]
  return <div className="ql-preview">
    <div className="ql-preview-chat">
      <div className="ql-preview-bar"><strong>快捷收藏夹 · 本地预览</strong>
        <select aria-label="预览会话" value={index} onChange={e=>pick(Number(e.target.value))}>{messages.map((m,i)=><option value={i} key={i}>聊天 {i+1}</option>)}</select>
        <button type="button" aria-label="新建聊天" onClick={()=>{const next=messages.length;setMessages([...messages,{sid:'preview-'+(next+1),draft:''}]);pick(next)}}><Plus size={17}/></button>
        <button type="button" aria-label="右侧快捷收藏夹" onClick={()=>show(!visible)}><PanelRightOpen size={17}/></button>
      </div>
      <div className="ql-preview-empty"><LibraryBig size={30}/><h2>从收藏夹取用资料</h2><p>选择右侧条目或点击下方书签图标。预览只操作本地草稿，不会发送消息。</p></div>
      <div className="ql-preview-input"><textarea placeholder="试着输入一段提示词，收藏后换一个聊天复用" aria-label="草稿" ref={input} value={current.draft} onChange={e=>setMessages(messages.map((v,i)=>i===index?{...v,draft:e.target.value}:v))}/>
        <button type="button" aria-label="项目常用库" onClick={e=>bridge.quick(current.sid,e.currentTarget.getBoundingClientRect())}><LibraryBig size={18}/> 项目常用库</button>
      </div>
    </div>
    {visible&&<div className="ql-preview-side"><Library key={current.sid} bridge={bridge} sid={current.sid}/></div>}
    <Overlay bridge={bridge}/>
  </div>
}
