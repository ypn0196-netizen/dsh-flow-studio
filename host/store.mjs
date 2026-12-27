import {mkdir,open,rename,readFile,writeFile,readdir,stat,unlink,realpath} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import path from 'node:path'
import {demo,inputId} from '../shared/defaults.mjs'
import {checkDocument} from '../shared/plan.mjs'
import {scrub} from '../shared/template.mjs'
import {zipSync} from '../dist/vendor.mjs'
import {reportHtml,junit} from './report.mjs'
export const safeId=id=>{
  if(typeof id!=='string'||!inputId.test(id)||/^(con|aux|prn|nul|com\d|lpt\d)$/i.test(id))throw Error('无效标识')
  return id
}
async function json(file,fallback) {
  for(let i=0;;i++){
    try{return JSON.parse(await readFile(file,'utf8'))}catch(e){
      if(e.code==='ENOENT')return fallback
      if(i>=6||!['EBUSY','EPERM','EACCES'].includes(e.code))throw e
      await sleep(12*2**i)
    }
  }
}
// Virus scanners and simultaneous readers may hold a short-lived Windows file handle.
// Never truncate the previous file as a fallback.
export async function replaceAtomic(tmp,file,move=rename){
  for(let attempt=0;;attempt++){
    try{return await move(tmp,file)}catch(e){
      if(attempt>=8||!['EPERM','EBUSY','EACCES'].includes(e.code))throw e
      await sleep(Math.min(400,12*2**attempt))
    }
  }
}
export async function atomic(file,value){
  const tmp=file+'.'+randomUUID()+'.tmp'
  await writeFile(tmp,JSON.stringify(value,null,2),{mode:0o600,flag:'wx'})
  try{await replaceAtomic(tmp,file)}catch(e){await unlink(tmp).catch(()=>{});throw e}
}
export class Store{
  constructor(root){
    this.root=path.resolve(root)
    this.library=path.join(this.root,'flows')
    this.runs=path.join(this.root,'runs')
    this.ready=this.init()
  }
  async init(){
    await mkdir(this.library,{recursive:true,mode:0o700})
    await mkdir(this.runs,{recursive:true,mode:0o700})
    if(!(await readdir(this.library)).some(f=>f.endsWith('.json'))){
      const document=demo()
      await this.lock(document.id,async()=>{
        if(!await json(this.file(document.id)))await atomic(this.file(document.id),{version:1,updated:Date.now(),document,history:[]})
      })
    }
  }
  file(id){return path.join(this.library,'flow-'+safeId(id)+'.json')}
  runDir(id){return path.join(this.runs,safeId(id))}
  async lock(id,fn){
    const file=this.file(id)+'.lock'
    for(let i=0;i<80;i++){
      let handle
      try{handle=await open(file,'wx',0o600)}
      catch(e){
        if(e.code!=='EEXIST')throw e
        if(Date.now()-(await stat(file).catch(()=>({mtimeMs:Date.now()}))).mtimeMs>90000)await unlink(file).catch(()=>{})
        await sleep(30);continue
      }
      try{return await fn()}finally{await handle.close();await unlink(file).catch(()=>{})}
    }
    throw Error('工作流正在由其他窗口写入，请稍后重试')
  }
  async list(){
    await this.ready
    const files=(await readdir(this.library)).filter(f=>/^flow-.*\.json$/.test(f))
    const items=await Promise.all(files.map(async f=>{
      const x=await json(path.join(this.library,f))
      return x&&{id:x.document.id,title:x.document.title,version:x.version,updated:x.updated,archived:!!x.archived}
    }))
    return items.filter(Boolean).sort((a,b)=>b.updated-a.updated)
  }
  async get(id,version){
    await this.ready
    const f=await json(this.file(id))
    if(!f)throw Error('未找到工作流')
    const target=version&&version!==f.version?f.history.find(v=>v.version===version):f
    if(!target)throw Error('未找到该版本')
    return {document:target.document,updated:target.updated,version:target.version,latest:f.version,archived:!!f.archived,
      versions:[f,...f.history].map(v=>({version:v.version,updated:v.updated,title:v.document.title}))}
  }
  async save(document,expected=0){
    await this.ready
    checkDocument(document)
    return await this.lock(document.id,async()=>{
      const file=this.file(document.id)
      const old=await json(file)
      if((old?.version||0)!==expected)throw Error('内容已被其他窗口更新。请另存为副本或重新载入，避免覆盖更新')
      if(old&&JSON.stringify(document)===JSON.stringify(old.document))return this.get(document.id)
      const history=old?[{document:old.document,updated:old.updated,version:old.version},...old.history].slice(0,19):[]
      await atomic(file,{version:expected+1,updated:Date.now(),document,history})
      return this.get(document.id)
    })
  }
  async archive(id,archived){
    await this.ready
    return this.lock(id,async()=>{
      const x=await json(this.file(id))
      if(!x)throw Error('工作流不存在')
      if(archived&&(await this.list()).filter(f=>!f.archived&&f.id!==id).length===0)throw Error('至少保留一条工作流')
      await atomic(this.file(id),{...x,archived:!!archived})
      return true
    })
  }
  async putRun(record){
    await this.ready
    const dir=this.runDir(record.id)
    await mkdir(dir,{recursive:true,mode:0o700})
    await atomic(path.join(dir,'run.json'),record)
    const {id,flow,title,status,started,ended,version,mode,error}=record
    const summary={id,flow,title,status,started,ended,version,mode,error,originSessionId:record.originSessionId,steps:record.nodes.map(n=>n.status)}
    await atomic(path.join(dir,'summary.json'),summary)
  }
  async getRun(id){
    const saved=await json(path.join(this.runDir(id),'run.json'))
    if(!saved)throw Error('找不到此运行')
    return saved
  }
  async history(flow){
    await this.ready
    const result=[]
    const all=(await readdir(this.runs,{withFileTypes:true})).filter(f=>f.isDirectory()&&f.name.startsWith('run-')).sort((a,b)=>b.name.localeCompare(a.name))
    for(const f of all){
      const item=await json(path.join(this.runDir(f.name),'summary.json'))
      if(item&&(!flow||item.flow===flow))result.push(item)
      if(result.length>=120)break
    }
    return result.sort((a,b)=>b.started-a.started)
  }
  async artifact(id,node,relative,offset=0){
    const run=await this.getRun(id)
    const item=run.nodes.find(n=>n.id===node)
    const base=await realpath(this.runDir(id))
    let ref,target
    if(node==='$report'&&relative==='evidence.zip'){
      if(!run.ended)throw Error('请等待运行结束')
      if(offset===0)await this.bundle(base,run)
      target=await realpath(path.join(base,'evidence.zip'))
      ref={bytes:(await stat(target)).size,type:'application/zip'}
    }else{
      ref=item?.report?.cases.flatMap(c=>c.artifacts).find(a=>a.file===relative)
      if(!ref||!/^case-\d+\/[A-Za-z0-9_-]+\.(png|json|zip)$/.test(relative))throw Error('附件未登记')
      target=await realpath(path.join(base,safeId(node),relative))
    }
    if(!target.startsWith(base+path.sep))throw Error('附件路径无效')
    if(!Number.isSafeInteger(offset)||offset<0||offset>=ref.bytes)throw Error('无效的文件位置')
    const fh=await open(target,'r')
    try{
      const buf=Buffer.alloc(Math.min(120*1024,ref.bytes-offset))
      const {bytesRead}=await fh.read(buf,0,buf.length,offset)
      if(!bytesRead)throw Error('附件已变化')
      return {data:buf.subarray(0,bytesRead).toString('base64'),offset:offset+bytesRead,total:ref.bytes,type:ref.type}
    }finally{await fh.close()}
  }
  async bundle(base,run){
    const record=scrub(run,48000)
    const files={'run.json':Buffer.from(JSON.stringify(record,null,2)),'junit.xml':Buffer.from(junit(record)),'report.html':Buffer.from(reportHtml(record))}
    let size=Object.values(files).reduce((sum,v)=>sum+v.length,0)
    for(const n of run.nodes)for(const a of n.report?.cases?.flatMap(c=>c.artifacts)||[]){
      if(!/^case-\d+\/[A-Za-z0-9_-]+\.(png|json|zip)$/.test(a.file))throw Error('附件名无效')
      const file=await realpath(path.join(base,safeId(n.id),a.file))
      if(!file.startsWith(base+path.sep))throw Error('附件路径无效')
      size+=(await stat(file)).size
      if(size>64*1024*1024)throw Error('证据超过 64 MB，请在宿主数据目录中查看原始报告')
      files[n.id+'/'+a.file]=await readFile(file)
    }
    const temp=path.join(base,randomUUID()+'.tmp')
    await writeFile(temp,zipSync(files,{level:1}),{mode:0o600,flag:'wx'})
    try{await replaceAtomic(temp,path.join(base,'evidence.zip'))}catch(e){await unlink(temp).catch(()=>{});throw e}
  }
}
