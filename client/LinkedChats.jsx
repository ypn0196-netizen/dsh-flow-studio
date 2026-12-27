import React,{useEffect,useRef,useState} from 'react'
import {MessagesSquare,Link2Off,MessageCircle,ArrowUpRight,Link2,Check,Plus,GitFork,History,Search} from 'lucide-react'
import {Btn,Modal,Field,Status,stamp} from './ui.jsx'
const titles={launch:'来源会话',node:'智能体节点',created:'在此创建',manual:'手动关联',inherited:'继承'}
export function LinkedChats({studio,close}){
  const index=studio.host.links,flow=studio.doc.id
  const [linked,show]=useState([]),[q,search]=useState(''),[busy,setBusy]=useState(false),[error,fail]=useState('')
  const [selected,select]=useState(''),[limit,more]=useState(20)
  const live=useRef(true)
  const load=async()=>{const rows=await index.call('byFlow',{flow});if(live.current)show(rows)}
  useEffect(()=>{live.current=true;load().catch(e=>fail(e.message));return()=>{live.current=false}},[flow])
  const current=index.current()
  const source=studio.originSessionId
  const chats=index.chats().filter(c=>(!c.blank||c.id===current)&&!linked.some(e=>e.sid===c.id)&&[c.title,c.id].join(' ').toLowerCase().includes(q.toLowerCase().trim()))
    .sort((a,b)=>Number(b.id===current)-Number(a.id===current))
  const bind=async(sid,op)=>{
    setBusy(true);fail('')
    try{
      await index.mutate(op,{sid,flow});await load()
      if(op==='unlink'&&sid===source)studio.setOrigin('')
      if(op==='bind'&&sid===current)studio.setOrigin(sid)
      select('')
    }catch(e){fail(e.message)}
    finally{setBusy(false)}
  }
  return <Modal wide title={'关联会话 · '+studio.doc.title} close={close} footer={<Btn onClick={close}>完成</Btn>}>
    <div className="fs-info">从关联会话打开画布时，运行会保留来源。解除只移除关系，不会删除会话、工作流或历史记录。</div>
    {error&&<div role="alert" className="fs-error">{error}</div>}
    <div className="fs-stack">
      <div className="fs-between"><h3>已关联 · {linked.length}</h3>{source&&<Btn tone="ghost" onClick={()=>studio.setOrigin('')}>清除本次运行来源</Btn>}</div>
      {!linked.length&&<p className="fs-muted">暂未关联。选择下方的会话即可建立链接。</p>}
      {linked.map(l=><div className="sl-related" key={l.sid}>
        <div className="sl-wide"><b>{index.title(l.sid)}</b>
          <small>{titles[l.kind]||'已关联'}{l.sid===current?' · 当前聊天':''} · {stamp(l.changed)}{l.last?.node?' · '+l.last.node:''}</small>
        </div>
        {l.last&&<Status value={l.last.status}/>}
        {selected===l.sid?<><Btn tone="ghost" onClick={()=>select('')}>取消</Btn><Btn tone="danger" disabled={busy} onClick={()=>bind(l.sid,'unlink')}>确认解除</Btn></>:
          <div className="fs-row wrap">
            <Btn tone={l.sid===source?'subtle':'ghost'} disabled={!l.available} icon={l.sid===source?Check:GitFork} onClick={()=>studio.setOrigin(l.sid)}>{l.sid===source?'本次来源':'设为来源'}</Btn>
            <Btn tone="ghost ink" disabled={!l.available} icon={ArrowUpRight} onClick={()=>{close();index.reveal(l.sid,'flows')}}>回到聊天</Btn>
            <Btn label={'解除会话 '+index.title(l.sid)} tone="ghost danger" icon={Link2Off} onClick={()=>select(l.sid)}/>
          </div>}
      </div>)}
      <h3>添加会话</h3>
      <Field placeholder="按会话标题搜索" value={q} onChange={v=>{search(v);more(20)}}/>
      {chats.slice(0,limit).map(c=><div className="sl-related" key={c.id}>
        <MessageCircle size={15}/><div className="sl-wide"><b>{c.title}</b><small>{c.id===current?'当前聊天 · ':''}{stamp(c.updatedAt)} · {c.id.slice(-6)}</small></div>
        <Btn disabled={busy} tone="subtle" icon={Plus} label={'关联会话 '+c.title} onClick={()=>bind(c.id,'bind')}>关联</Btn>
      </div>)}
      {chats.length>limit&&<Btn onClick={()=>more(limit+30)}>查看更多</Btn>}
      {!chats.length&&<p className="fs-muted">没有其他匹配的会话。</p>}
    </div>
  </Modal>
}
