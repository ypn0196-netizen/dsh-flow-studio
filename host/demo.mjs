import http from 'node:http'
import {randomUUID} from 'node:crypto'
const shell=(name,body,js)=>'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+name+'</title><style>body{background:#f4f6fb;color:#162841;font:16px/1.8 system-ui;margin:0;padding:12vh 6vw}main{max-width:500px;background:white;border:1px solid #e2e6ef;border-radius:20px;margin:auto;padding:36px}small{color:#496696}button{padding:12px 24px;border-radius:10px;background:#3159cf;color:white;border:none;font:inherit}output{display:block;margin-top:16px}strong{font-size:28px;color:#3159cf}</style><main><small>开发编排 / 本地测试</small><h1>'+name+'</h1>'+body+'</main><script>const id=encodeURIComponent(new URL(location.href).searchParams.get("id"));const count=document.querySelector("strong");'+js+'</script></html>'
const shop=shell('用户端领券','<p>已领取 <strong data-testid="count">0</strong> 张</p><button>领取优惠券</button><output role="status">等待领取</output>',
  'const b=document.querySelector("button");b.onclick=async()=>{b.disabled=true;try{const r=await fetch("/claim?id="+id,{method:"POST"});const data=await r.json();count.textContent=data.count;document.querySelector("output").textContent=data.message}finally{b.disabled=false}}')
const admin=shell('优惠券管理端','<p>已领取总计 <strong data-testid="count">加载中</strong> 张</p>',
  'fetch("/campaign?id="+id).then(r=>r.json()).then(data=>count.textContent=data.count)')
export async function demoService(fault=false){
  const db=new Map()
  const server=http.createServer(async(req,res)=>{
    const reply=(code,value,html=false)=>{
      res.writeHead(code,{'Content-Type':(html?'text/html':'application/json')+'; charset=utf-8','Cache-Control':'no-store'})
      res.end(html?value:JSON.stringify(value))
    }
    try{
      const url=new URL(req.url,'http://localhost')
      const route=req.method+' '+url.pathname,role=req.headers['x-flow-role']
      if(route==='POST /campaign'){
        let body=''
        for await(const chunk of req){body+=chunk;if(body.length>5000)throw Error('body')}
        const {limit}=JSON.parse(body),id=randomUUID()
        if(!Number.isInteger(limit)||limit<1||limit>20)return reply(400,{error:'无效上限'})
        db.set(id,{limit,counts:new Map()});return reply(201,{id,limit})
      }
      const id=url.searchParams.get('id'), row=db.get(id)
      if(!row)return reply(404,{error:'活动不存在'})
      if(route==='GET /shop'&&role==='buyer')return reply(200,shop,true)
      if(route==='GET /admin'&&role==='admin')return reply(200,admin,true)
      if(route==='POST /claim'&&role==='buyer'){
        const count=row.counts.get(role)||0
        if(count>=row.limit)return reply(409,{message:'已达领取上限',count})
        row.counts.set(role,count+1)
        return reply(201,{count:count+1,message:'领取成功'})
      }
      if(route==='GET /campaign'){
        const count=[...row.counts.values()].reduce((a,b)=>a+b,0)
        return reply(200,{id,limit:row.limit,count:count+(fault&&role==='admin'?1:0)})
      }
      if(route==='DELETE /campaign'){db.delete(id);return reply(200,{deleted:true})}
      reply(404,{error:'测试路径不存在'})
    }catch{reply(400,{error:'请求无效'})}
  })
  await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(0,'127.0.0.1',resolve)})
  return {url:'http://127.0.0.1:'+server.address().port,
    close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();db.clear()})}
}
