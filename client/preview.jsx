import React from 'react'
import {createRoot} from 'react-dom/client'
import {App} from './App.jsx'
import {Preview} from './library-preview.jsx'
const token=document.querySelector('meta[name="flow-token"]').content
async function rpc(method,input={},signal=AbortSignal.timeout(210000)){
  const res=await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json','x-flow-token':token},
    body:JSON.stringify({method,input}),signal})
  const data=await res.json()
  if(!data.ok)throw Error(data.error||'本地服务不可用')
  return data.value
}
createRoot(document.getElementById('root')).render(location.hash==='#library'?<Preview rpc={rpc}/>:<App rpc={rpc}/>)
