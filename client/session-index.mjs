// One batched index for all visible sidebar rows. Never retain a session from a row decoration.
export function createSessionIndex(ctx,rpc,bridge){
  const listeners=new Set()
  let snapshot={byId:new Map(),rev:0,nav:null},sequence=0,closed=false,route=null,loading=false,queued=false
  const update=patch=>{
    if(closed)return
    snapshot={...snapshot,...patch,rev:snapshot.rev+1}
    for(const callback of listeners)callback()
  }
  const subscribe=callback=>{listeners.add(callback);return()=>listeners.delete(callback)}
  const get=()=>snapshot
  const list=()=>ctx.sessions.list.getSnapshot().byId||{}
  const title=sid=>{
    const entry=list()[sid]
    const raw=entry?.title
    const name=typeof raw==='string'?raw:raw?.title
    return name?.trim()||(!sid?'未选择会话':entry?'新会话':'会话 '+String(sid).slice(-6))
  }
  const current=()=>ctx.sidebarRight.mounted?.getSnapshot?.()||bridge.main()
  const call=(op,params={})=>rpc('links.'+op,params)
  const refresh=async()=>{
    if(closed)return
    if(loading){queued=true;return}
    loading=true
    try{
      const rows=await call('counts')
      update({byId:new Map(rows.map(item=>[item.id,item]))})
    }catch(e){
      // Restricted peers never receive the owner's index.
      if(snapshot.byId.size)update({byId:new Map()})
    }finally{loading=false;if(queued){queued=false;void refresh()}}
  }
  const mutate=async(op,params)=>{
    const outcome=await call(op,params)
    await refresh()
    return outcome
  }
  const visit=(sid,page,source)=>{
    if(!sid)throw Error('请先选择一个会话')
    const nonce=++sequence
    update({nav:{sid,page,nonce,source}})
    return nonce
  }
  const open=async(sid,page='flows',source)=>{
    if(!sid)throw Error('尚未选择聊天')
    const token=visit(sid,page,source)
    if(current()!==sid||ctx.layout.panelInfo?.getSnapshot().activePanelId)ctx.uiWorkspace.openSession(sid)
    for(let i=0;i<75;i++){
      if(token!==sequence||closed)return false
      if(i>2&&current()&&current()!==sid)return false
      if(current()===sid){
        try{
          ctx.sidebarRight.openTab('flow-studio-library',{params:{sessionId:sid}})
          bridge.close()
          return true
        }catch(e){if(!/mounted|surface|adopt/i.test(e.message))throw e}
      }
      await new Promise(done=>setTimeout(done,35))
    }
    throw Error('当前聊天尚未就绪，请重新打开关联编排')
  }
  const reveal=(sid,page,source)=>open(sid,page,source).catch(e=>bridge.toast(e.message,true))
  const openStudio=(sid,flow,runId=null,tab='flow')=>{
    route={sid,flow,runId,tab:runId?'runs':tab}
    ctx.layout.selectPanel('flow-studio')
  }
  const takeRoute=()=>{const next=route;route=null;return next}
  const newSession=async workspace=>{
    if(!workspace)throw Error('请先选择一个有效的工作区')
    const result=await ctx.sessions.create({workspaceId:workspace})
    const id=typeof result==='string'?result:result?.sessionId||result?.value?.sessionId
    if(!id)throw Error('无法新建聊天，请检查 DSH 工作区')
    return id
  }
  const chats=()=>Object.values(list()).filter(row=>row?.id&&row.origin!=='subagent'&&!row.removed)
    .sort((a,b)=>Number(b.updatedAt||0)-Number(a.updatedAt||0))
    .map(row=>({id:row.id,title:title(row.id),blank:!!row.blank,updatedAt:row.updatedAt}))
  const focus=()=>{void refresh()}
  // A background node may create a separate conversation after the initiating request settles.
  // Refresh once for a new ID set, not on every streamed message or row mount.
  let known=Object.keys(list()).sort().join('\n'),timer,lastChatChange=''
  const detach=ctx.sessions.list.subscribe(()=>{
    clearTimeout(timer)
    timer=setTimeout(()=>{
      if(closed)return
      const next=Object.keys(list()).sort().join('\n')
      const sid=current(),info=snapshot.byId.get(sid)
      const change=sid+':'+list()[sid]?.updatedAt
      if(next!==known||change!==lastChatChange&&(info?.auto||info?.once||info?.always)){known=next;void refresh()}
      lastChatChange=change
    },350)
  })
  window.addEventListener('focus',focus)
  void refresh()
  return {subscribe,get,current,list,title,call,refresh,mutate,open,reveal,visit,openStudio,takeRoute,newSession,chats,
    destroy(){closed=true;sequence++;clearTimeout(timer);detach?.();listeners.clear();window.removeEventListener('focus',focus)}}
}
