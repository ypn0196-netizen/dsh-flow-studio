import {autoTitle,typedResource,MAX_PICKS,shortened,pickKey} from '../shared/library.mjs'
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export function createLibraryBridge(ctx,rpc,{preview}={}){
  const subscribers=new Set(),inputs=new Map(),selections=new Map(),records=new Map(),multiByChat=new Set()
  const drafts=new Map()
  function keepEditor(session,surface,content){
    const key=session+':'+surface
    if(!content){drafts.delete(key);return}
    drafts.delete(key);drafts.set(key,content)
    while(drafts.size>18)drafts.delete(drafts.keys().next().value)
  }
  let value={rev:0,overlay:null,notice:null,revision:0},timer,dead=false,seq=0
  const emit=patch=>{
    if(dead)return
    value={...value,...patch,rev:value.rev+1}
    for(const fn of subscribers)fn()
  }
  const subscribe=fn=>{subscribers.add(fn);return ()=>subscribers.delete(fn)}
  const snapshot=()=>value
  const toast=(text,error=false)=>{
    clearTimeout(timer);emit({notice:text?{text,error}:null})
    if(text)timer=setTimeout(()=>emit({notice:null}),error?6500:2200)
  }
  const call=(op,input={})=>rpc('library.'+op,input)
  const refreshed=()=>emit({revision:value.revision+1})
  const main=()=>preview?.current?.()||Object.values(ctx?.sessions.list.getSnapshot().byId||{}).find(r=>r.retainedBy?.mainView>0)?.id||''
  const currentInput=sid=>{
    if(preview)return preview.input(sid)
    const binding=ctx.sessions.binding(sid)
    if(!binding)return
    return ctx.conversation.input.for(binding.ctx)
  }
  const readDraft=sid=>currentInput(sid)?.state?.getSnapshot()?.draft??''
  const actions=sid=>[...(inputs.get(sid)||[])].at(-1)||currentInput(sid)?.actions
  const mounted=(sid,api)=>{
    if(!sid||!api)return
    if(!inputs.has(sid))inputs.set(sid,new Set())
    const set=inputs.get(sid);set.add(api)
    return ()=>{set.delete(api);if(!set.size)inputs.delete(sid)}
  }
  const quick=(sid,anchor,extra={})=>{
    const id=sid||main()
    emit({overlay:{key:++seq,sid:id,anchor,...extra}})
  }
  const close=()=>emit({overlay:null})
  let index
  const right=(sid,options={})=>{
    if(preview)return preview.right(sid)
    if(!sid)sid=main()
    if(!sid)throw Error('请先打开一个聊天')
    if(main()&&sid!==main())throw Error('请先切换到目标聊天')
    if(!options.keepPage)index?.visit(sid,'library')
    if(ctx.layout.panelInfo?.getSnapshot().activePanelId)ctx.layout.selectPanel(null)
    ctx.sidebarRight.openTab('flow-studio-library',{params:{sessionId:sid}})
    close()
  }
  const startDraft=async(workspace,text)=>{
    if(!workspace)throw Error('请先选择一个工作区')
    if(preview)return preview.newDraft(workspace,text)
    // Explicitly create an independent session. Reusing a blank can replace an unrelated draft.
    const result=await ctx.sessions.create({workspaceId:workspace})
    const id=typeof result==='string'?result:result?.sessionId||result?.value?.sessionId
    if(!id)throw Error('DSH 未能新建会话')
    ctx.uiWorkspace.openSession(id)
    for(let i=0;i<80;i++){
      const binding=ctx.sessions.binding(id)
      if(binding){
        const applied=ctx.conversation.input.requestDraftInitialization(binding,{prompt:text,whenDraftExists:'append'})
        if(applied==='blocked')throw Error('新会话已建立，但草稿暂不可编辑。请在新会话重试引用。')
        return id
      }
      await sleep(50)
    }
    throw Error('新会话尚未就绪，未覆盖任何草稿')
  }
  const exact=async ref=>{
    const result=await call('message',ref)
    return typedResource('clip',autoTitle(result.text),result.text,{source:result.source})
  }
  const saveMessage=async(ref,anchor)=>{
    try{const item=await exact(ref);quick(ref.sessionId,anchor,{edit:item})}catch(e){toast(e.message,true)}
  }
  const pick=(sid,list)=>{
    if(list.length>MAX_PICKS){toast('一次最多选择 '+MAX_PICKS+' 条',true);return}
    if(list.length)selections.set(sid,list);else selections.delete(sid)
    emit({})
  }
  const picks=sid=>selections.get(sid)||[]
  function multiMode(sid,on){
    if(on)multiByChat.add(sid)
    else {multiByChat.delete(sid);selections.delete(sid)}
    emit({})
  }
  const toggle=(sid,p)=>{
    const current=picks(sid)
    pick(sid,current.some(x=>pickKey(x)===pickKey(p))?current.filter(x=>pickKey(x)!==pickKey(p)):[...current,p])
  }
  const forget=id=>{
    for(const [sid,list] of selections)selections.set(sid,list.filter(x=>x.id!==id))
    for(const [sid,list] of records)records.set(sid,list.filter(x=>x.id!==id))
    emit({})
  }
  const updated=()=>refreshed()
  function remember(sid,items){
    const joined=[...new Map([...(records.get(sid)||[]),...items].map(x=>[pickKey(x),x])).values()]
    records.set(sid,joined.slice(-MAX_PICKS))
    if(records.size>100)records.delete(records.keys().next().value)
    emit({})
  }
  function capture(sid){
    const input=currentInput(sid)
    const state=input?.state?.getSnapshot()
    const api=actions(sid)
    if(!input||!api||!state)throw Error('聊天输入框尚未就绪。请先打开目标会话。')
    return {sid,api,span:api.captureInsertion(),rev:state.draftRev,hadDraft:!!state.draft?.trim()}
  }
  async function put({sid,workspace,mode,prepared,captured}){
    const text=prepared.text
    if(!text?.trim())throw Error('没有可用的文字')
    if(text.length>64000)throw Error('内容超过 64,000 字符，请缩小引用范围')
    let destination=sid
    if(mode==='new'){
      destination=await startDraft(workspace,text)
    }else if(mode==='copy'){
      await navigator.clipboard.writeText(text);toast('已复制到剪贴板');return
    }else{
      const target=captured||capture(sid)
      const state=currentInput(sid)?.state?.getSnapshot()
      if(target.sid!==sid||!state||state.draftRev!==target.rev||state.phase!=='plain'||target.api!==actions(sid))throw Error('草稿或聊天已变化，请重新引用。未覆盖原内容。')
      const mainId=main()
      if(mainId&&mainId!==sid&&!preview)throw Error('当前会话已切换，请重新选择')
      if(target.span?.start!==target.span?.end)throw Error('输入框中有选中文字。请先把光标移到插入位置，以免覆盖。')
      let inserted
      if(mode==='quote'){
        inserted=target.api.insertQuote(text,{label:prepared.title,title:prepared.title,detail:'项目常用库 · '+text.length+' 字符',body:shortened(text,96)})
      }else{
        const span=target.span
        inserted=target.api.insertText((target.hadDraft&&span.start>0?'\n\n':'')+text+(target.hadDraft&&span.start===0?'\n\n':''),span)
      }
      if(!inserted)throw Error('当前无法插入，请在 DSH 输入框可编辑后重试。')
    }
    if(prepared.items?.length){
      remember(destination,prepared.items)
      void call('used',{ids:prepared.items.map(p=>p.id)}).then(refreshed).catch(()=>{})
      if(index)void index.mutate('used',{sid:destination,items:prepared.items,mode}).catch(()=>toast('草稿已写入，未能记录本次资源关联',true))
    }
    const usedKeys=new Set((prepared.items||[]).map(pickKey))
    const original=picks(sid)
    const rest=original.filter(p=>!usedKeys.has(pickKey(p)))
    if(original.length&&!rest.length)multiMode(sid,false)
    else if(original.length!==rest.length)pick(sid,rest)
    close()
    toast(mode==='new'?'已放入新聊天草稿':mode==='quote'?'已引用，发送前可以移除':'已插入原文，可直接编辑')
  }
  return {call,rpc,snapshot,subscribe,toast,refreshed,main,readDraft,mounted,quick,close,right,startDraft,exact,saveMessage,picks,pick,toggle,forget,updated,capture,put,
    connectIndex:controller=>{index=controller},get links(){return index},
    keepEditor,recallEditor:(session,surface)=>drafts.get(session+':'+surface),
    recentSelection:sid=>records.get(sid)||[],multiMode,isMulti:sid=>multiByChat.has(sid)||picks(sid).length>0,
    openOriginal:id=>{if(!ctx)throw Error('请在 DSH 中打开原会话');close();ctx.uiWorkspace.openSession(id)},
    destroy(){dead=true;clearTimeout(timer);subscribers.clear();inputs.clear();selections.clear();records.clear();multiByChat.clear();drafts.clear()}
  }
}
