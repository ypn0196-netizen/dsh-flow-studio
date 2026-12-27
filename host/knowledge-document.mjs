import {constants} from 'node:fs'
import {lstat,open,realpath,stat} from 'node:fs/promises'
import path from 'node:path'
import {MAX_BODY} from '../shared/library.mjs'

const maxBytes=6*1024*1024
const chunkSize=64*1024
const formats=new Set(['.md','.mdx','.markdown','.txt','.rst','.csv','.docx','.pdf'])
const unsafeChars=/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const credentials=/^(?:\.env|credentials?|secrets?|passwords?|passphrases?|private[-_ ]?keys?|api[-_ ]?keys?|access[-_ ]?tokens?|cookies?|id_rsa|id_ed25519|authorized_keys)(?:[.\-_ ]|$)|\.(?:key|pem|pfx|p12|kdbx)(?:\.|$)/i
const device=/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
const pathError=()=>new Error('文档路径超出当前工作区，或包含隐藏、敏感及不支持的路径')
const sizeError=()=>new Error('文档超过 6 MB')

function safePart(part){
  return !!part&&part.isWellFormed()&&!part.startsWith('.')&&!credentials.test(part)&&!device.test(part)&&
    !/[:<>"|?*]/u.test(part)&&!/[ .]$/u.test(part)&&!unsafeChars.test(part)
}

function localPath(value){
  if(typeof value!=='string'||!value||value.length>4096||!value.isWellFormed()||unsafeChars.test(value)||
     /^[\\/]{2}|^\\(?!\\)/u.test(value))throw pathError()
  const reading=value.replace(/[\\/]/g,path.sep)
  const drive=/^[a-z]:/i.test(reading)
  if(drive&&(process.platform!=='win32'||!path.isAbsolute(reading)))throw pathError()
  if(process.platform==='win32'&&path.isAbsolute(reading)&&!drive)throw pathError()
  const rest=drive?reading.slice(2):reading
  if(rest.includes(':')||rest.split(path.sep).includes('..'))throw pathError()
  return reading
}

function inRoot(root,target){
  const relative=path.relative(root,target)
  return !!relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)
}

function checkInside(root,target){
  if(!inRoot(root,target)||!path.relative(root,target).split(path.sep).every(safePart))throw pathError()
}

function extension(name){
  const ext=path.extname(name).toLowerCase()
  if(!formats.has(ext))throw new Error('只支持 Markdown、文本、CSV、DOCX 和 PDF 文档')
  return ext
}

function inspectSize(size){
  if(!Number.isSafeInteger(size)||size<0||size>maxBytes)throw sizeError()
}

async function onDisk(operation,signal){
  try{return await operation()}
  catch(error){
    signal.throwIfAborted()
    if(error.code)throw new Error('文档或工作区无法读取，请重新选择')
    throw error
  }
}

function sameFile(a,b){
  return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs
}

async function scanFile(target,before,signal){
  const flags=constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0)
  const handle=await open(target,flags)
  try{
    const initial=await handle.stat()
    if(!initial.isFile()||!sameFile(initial,before)||path.relative(target,await realpath(target))||
       !sameFile(initial,await lstat(target)))throw pathError()
    const data=Buffer.alloc(initial.size+1)
    let length=0
    while(length<data.length){
      signal.throwIfAborted()
      const {bytesRead}=await handle.read(data,length,Math.min(chunkSize,data.length-length),length)
      if(!bytesRead)break
      length+=bytesRead
    }
    if(length>maxBytes)throw sizeError()
    if(length!==initial.size||!sameFile(initial,await handle.stat()))throw new Error('文档已变化，请重新选择')
    signal.throwIfAborted()
    return data.subarray(0,length)
  }finally{await handle.close()}
}

async function workspaceDocument(links,sid,artifact,signal){
  const {library}=links
  const project=library.sessionProject(sid)
  const workspaces=library.workspaces()
  const registered=workspaces.find(workspace=>workspace.id===project)
  if(!project||!registered)throw new Error('此会话没有可读取的本地工作区')
  const registrationPath=registered.path
  const registeredRoot=localPath(registrationPath)
  if(!path.isAbsolute(registeredRoot))throw pathError()
  const logical=path.resolve(registeredRoot,localPath(artifact.path))
  checkInside(registeredRoot,logical)
  const format=extension(logical)

  const data=await onDisk(async()=>{
    const root=localPath(await realpath(registeredRoot))
    if(!(await stat(root)).isDirectory())throw pathError()
    const target=localPath(await realpath(logical))
    checkInside(root,target)
    if(extension(target)!==format)throw new Error('文档扩展名与实际来源不一致')
    for(const other of workspaces){
      if(other.id===project||typeof other.path!=='string'||!path.isAbsolute(other.path))continue
      const nestedLogical=inRoot(registeredRoot,other.path)&&inRoot(other.path,logical)
      const nestedPhysical=inRoot(root,other.path)&&inRoot(other.path,target)
      if(nestedLogical||nestedPhysical)throw pathError()
    }
    const before=await lstat(target)
    if(!before.isFile()||before.nlink!==1)throw new Error('请选择可读取的普通文档文件，暂不支持硬链接')
    inspectSize(before.size)
    signal.throwIfAborted()
    return scanFile(target,before,signal)
  },signal)
  const text=await documentText(format,data,signal)
  if(library.sessionProject(sid)!==project||!library.workspaces().some(row=>row.id===project&&row.path===registrationPath)){
    throw new Error('会话工作区已变化，请重新选择文档')
  }
  return text
}

async function attachmentDocument(links,artifact,signal){
  const ref=artifact.attachment
  if(!ref||typeof ref.attachmentId!=='string'||!ref.attachmentId||ref.attachmentId.length>320||unsafeChars.test(ref.attachmentId)||
     typeof ref.name!=='string'||ref.name.length>255||/[\\/]/u.test(ref.name)||!safePart(ref.name))throw new Error('无效的文档附件')
  const format=extension(ref.name)
  inspectSize(ref.bytes)
  const attachments=links.ctx?.get?.('attachments')??links.ctx?.attachments
  if(typeof attachments?.readFileStream!=='function')throw new Error('当前 DSH 不支持读取会话文档附件')
  const data=Buffer.alloc(ref.bytes)
  let length=0
  try{
    for await(const chunk of await attachments.readFileStream(ref,signal)){
      signal.throwIfAborted()
      if(!(chunk instanceof Uint8Array)||chunk.byteLength>data.length-length)throw new Error('附件大小或内容校验失败')
      data.set(chunk,length)
      length+=chunk.byteLength
    }
  }catch{
    signal.throwIfAborted()
    throw new Error('附件已失效或内容校验失败，请重新上传')
  }
  signal.throwIfAborted()
  if(length!==data.length)throw new Error('附件大小或内容校验失败')
  return documentText(format,data,signal)
}

async function documentText(format,data,signal){
  signal.throwIfAborted()
  const pdf=/^%PDF-\d\.\d/u.test(data.toString('ascii',0,8))
  const zip=data.length>=4&&data.readUInt32LE(0)===0x04034b50
  let text
  if(format==='.pdf'||format==='.docx'){
    if(format==='.pdf'?!pdf:!zip)throw new Error('文档内容与扩展名不一致')
    try{
      const {decodeImport}=await import('./library-import.mjs')
      signal.throwIfAborted()
      text=await decodeImport({format:format.slice(1),data:data.toString('base64')},signal)
    }catch(error){
      if(error.code==='ERR_MODULE_NOT_FOUND')throw new Error('当前安装缺少 PDF 或 DOCX 解析组件')
      throw error
    }
  }else{
    if(pdf||zip)throw new Error('文档内容与扩展名不一致')
    try{
      const encoding=data[0]===0xff&&data[1]===0xfe?'utf-16le':data[0]===0xfe&&data[1]===0xff?'utf-16be':'utf-8'
      text=new TextDecoder(encoding,{fatal:true}).decode(data)
    }catch{throw new Error('只支持 UTF-8 或带 BOM 的 UTF-16 文本')}
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text))throw new Error('不支持二进制文档')
  }
  signal.throwIfAborted()
  if(text.length>MAX_BODY)throw new Error('正文超过 36 万字符，请拆分文档')
  if(!text.trim())throw new Error('文档没有可保存的正文')
  return text
}

// Only callers that have located the artifact in this session may supply it.
export async function readKnowledgeDocument(links,sid,artifact,signal=new AbortController().signal){
  signal.throwIfAborted()
  if(artifact?.type==='file')return workspaceDocument(links,sid,artifact,signal)
  if(artifact?.type==='attachment')return attachmentDocument(links,artifact,signal)
  throw new Error('请选择会话中已经找到的文档')
}
