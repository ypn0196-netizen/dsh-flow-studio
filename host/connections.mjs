import path from 'node:path'
import {readFile} from 'node:fs/promises'
import {atomic} from './store.mjs'
import {plain} from '../shared/template.mjs'
// Connection profiles are owner-local. Importing a workflow cannot install, start or edit a server.
const namePattern=/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/
function normalize(d){
  if(!plain(d)||!namePattern.test(d.name)||['constructor','prototype'].includes(d.name))throw Error('服务名称为 1 至 32 位英文、数字、横线或下划线，以字母开头')
  const {name,transport}=d
  const result={name,transport}
  const values=(obj,header=false)=>{
    if(!plain(obj))throw Error('环境或请求头必须为对象')
    for(const [k,v] of Object.entries(obj)){
      if(!/^[\w-]{1,128}$/.test(k)||typeof v!=='string'||/[\r\n]/.test(v)||v.length>2000)throw Error('环境或请求头内含无效值')
      if((header||/secret|token|password|api[-_]?key/i.test(k))&&!/^(?:Bearer )?\$\{credential:[^{}\s]+\}$/.test(v))throw Error('请使用 DSH 凭据引用，不能在此保存明文凭据')
    }
    return obj
  }
  if(transport==='streamable-http'){
    const u=new URL(d.url)
    if(!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))||u.username||u.password||u.search||u.hash)throw Error('请提供不含密钥、参数和片段的 HTTPS 地址或本机 HTTP 地址')
    result.url=u.href;result.headers=values(d.headers||{},true)
  }else if(transport==='stdio'){
    if(typeof d.command!=='string'||!d.command.trim()||d.command.length>500||/[\n\r\0]/.test(d.command))throw Error('请提供可执行文件名或绝对路径')
    if(!Array.isArray(d.args)||d.args.length>64||d.args.some(x=>typeof x!=='string'||x.length>2000||/[\n\r\0]/.test(x)))throw Error('参数须为字符串数组')
    result.command=d.command.trim();result.args=d.args;result.env=values(d.env||{})
    if(d.cwd){if(!path.isAbsolute(d.cwd))throw Error('工作目录须为绝对路径');result.cwd=d.cwd}
  }else throw Error('不支持的连接类型')
  return result
}
export class Connections{
  constructor(store,ctx){
    this.store=store;this.ctx=ctx;this.active=new Map()
    this.file=path.join(store.root,'mcp-connections.json')
  }
  async list(){
    await this.store.ready
    let rows=[]
    try{rows=JSON.parse(await readFile(this.file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    return rows.map(config=>({config,active:this.active.has(config.name)}))
  }
  async update(action,q){
    if(!q.confirmed)throw Error('需要确认连接操作')
    const service=this.ctx?.get?.('mcpManager')
    if(!service?.register)throw Error('此宿主没有可注册的 MCP 管理服务')
    return this.store.lock('connections',async()=>{
      const entries=(await this.list()).map(s=>s.config)
      const name=q.name
      const record=entries.find(x=>x.name===name)
      if(action==='connectionSave'){
        const config=normalize(q.config)
        if(this.active.has(config.name))throw Error('请先断开此连接再编辑')
        if(config.name!==name&&entries.some(c=>c.name===config.name))throw Error('此本地名称已存在')
        if(name&&name!==config.name)throw Error('请新建记录以更改标识')
        if(service.list().some(s=>s.name===config.name&&s.configured))throw Error('DSH 已有同名服务，不允许覆盖')
        await atomic(this.file,[...entries.filter(c=>c.name!==config.name),config])
      }else{
        if(!record)throw Error('未找到本插件保存的连接')
        if(action==='connectionOn'){
          if(this.active.has(name))return true
          const {name:key,...config}=normalize(record)
          if(JSON.stringify(normalize(q.config))!==JSON.stringify(normalize(record)))throw Error('连接定义已变动，请重新检查')
          const dispose=service.register(key,config)
          this.active.set(name,dispose)
        }else if(action==='connectionOff'){
          this.active.get(name)?.();this.active.delete(name)
        }else if(action==='connectionRemove'){
          if(this.active.has(name))throw Error('请先断开该服务')
          await atomic(this.file,entries.filter(x=>x.name!==name))
        }else throw Error('未知连接操作')
      }
      return true
    })
  }
  close(){for(const dispose of this.active.values())dispose();this.active.clear()}
}
