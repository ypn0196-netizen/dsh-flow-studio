import React from 'react'
import {Workflow} from 'lucide-react'
import {nativeRpc} from './api.mjs'
import {App} from './App.jsx'
import {installLibrary} from './library-native.jsx'

export const inject=['slots','layout','connection','sessions','uiWorkspace','conversation','sidebarRight','sidebarRightTabs']
export function apply(ctx){
  const rpc=nativeRpc(ctx)
  const library=installLibrary(ctx,rpc)
  const host={
    library,
    links:library.links,
    openSession:id=>{ctx.uiWorkspace.openSession(id);ctx.layout.selectPanel(null)},
    draft:(workspaceId,prompt)=>ctx.uiWorkspace.startSession(workspaceId,{prompt,whenDraftExists:'append'}),
    plugins:()=>ctx.layout.selectPanel('plugins'),
    back:()=>ctx.layout.selectPanel(null)
  }
  const key='flow-studio'
  ctx.inject(['commandUi'],scope=>scope.commandUi.register({
    name:'flow-studio',label:()=>'开发编排',description:()=>'打开提示词、技能、MCP 与 E2E 工作流',
    available:()=>true,ui:{kind:'action',run:session=>library.links.openStudio(session?.sessionId||library.main(),null)}
  }))
  ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key},function StudioPanel(){
    return <App rpc={rpc} host={host}/>
  }))
  ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({
    name:'sidebar.panellist',id:key,order:2,label:()=> '开发编排'
  },function StudioIcon({size}){return <Workflow size={size||18} strokeWidth={1.8}/>}))
}
