import http from 'node:http'
import {randomBytes} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {createService} from '../host/service.mjs'
const root=fileURLToPath(new URL('..',import.meta.url))
export async function preview({port=0,dir=path.join(root,'.dev','preview-data')}={}){
  const service=createService({root:dir,roots:[{id:'preview',path:path.resolve(root),title:'本地项目'}],localOnly:true})
  const token=randomBytes(28).toString('hex')
  const index='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="flow-token" content="'+token+'"><title>开发编排 · Flow Studio</title><link rel="stylesheet" href="/style.css"><style>html,body,#root{width:100%;height:100%;margin:0}body{color-scheme:light dark}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>'
  const server=http.createServer(async(req,res)=>{
    const reply=(code,type,data)=>{res.writeHead(code,{'content-type':type+'; charset=utf-8','cache-control':'no-store','x-frame-options':'DENY','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});res.end(data)}
    const send=(code,obj)=>reply(code,'application/json',JSON.stringify(obj))
    try{
      if(req.headers.host!==new URL(url).host)return send(403,{ok:false,error:'Host 不匹配'})
      if(req.method==='GET'&&req.url==='/')return reply(200,'text/html',index)
      if(req.method==='GET'&&['/style.css','/app.js'].includes(req.url))return reply(200,req.url.endsWith('.js')?'application/javascript':'text/css',await readFile(path.join(root,'.dev/web',req.url.slice(1))))
      if(req.method==='GET'&&req.url==='/favicon.ico')return reply(204,'text/plain','')
      if(req.url!=='/rpc'||req.method!=='POST'||req.headers.origin!==url||req.headers['x-flow-token']!==token)return send(403,{ok:false,error:'请求来源无效'})
      let body=''
      req.setEncoding('utf8')
      for await(const chunk of req){body+=chunk;if(body.length>8600000)throw Error('请求过大')}
      const {method,input}=JSON.parse(body)
      const value=await service.call(method,input)
      send(200,{ok:true,value})
    }catch(e){send(400,{ok:false,error:e.message})}
  })
  await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(port,'127.0.0.1',resolve)})
  const url='http://127.0.0.1:'+server.address().port
  return {service,url,close:async()=>{await service.close();server.closeAllConnections();await new Promise(r=>server.close(r))}}
}
if(path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
  const app=await preview({port:Number(process.env.FLOW_PORT||0)})
  console.log('本地编排预览 '+app.url)
  console.log('快捷收藏夹预览 '+app.url+'/#library')
  for(const key of ['SIGINT','SIGTERM'])process.once(key,()=>app.close().then(()=>process.exit(0)))
}
