import {posix} from 'node:path'
import {isSensitive} from '../shared/library.mjs'

const MAX_TEXT=360000,MAX_BODY=360000,MAX_ITEMS=128
const docExtension=/\.(?:md|mdx|markdown|txt|rst|pdf|docx|csv)$/i
const controls=/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u
const protectedName=/(?:^|[\\/])(?:\.git|\.ssh|\.dsh|\.env(?:\.[^\\/]*)?|node_modules)(?:[\\/]|$)/i
const urlToken=/https?:\/\/[^\s<>"'\x60，。！？；：、…（）「」『』【】《》]+/giu
const pathToken=/[^\s<>"'\x60()[\]{}，。！？；：、…（）「」『』【】《》]+/gu
const secretKey=/(?:password|passwd|token|apikey|signature|credential|authorization|secret|sessionid|cookie|privatekey)|^(?:pwd|pass|sig|auth|key|code|authcode|oobcode|resetcode|verificationcode|jwt|ticket|sso|session|sessionkey|nonce|state|otp|mfa|magiclink)$/i
const shorten=(text,max)=>text.length>max?text.slice(0,max-1).toWellFormed()+'…':text
const basename=value=>value.split(/[\\/]/).at(-1)
const numbered=value=>Number.isSafeInteger(value)&&value>=0
const identifier=value=>typeof value==='string'&&!!value.trim()&&value.length<=512&&!controls.test(value)

export function sensitiveKnowledge(text){
  return isSensitive(text)||/(?:密码|口令|密钥|访问令牌)\s*[:：=]\s*\S+|\bbearer\s+[\w.-]{8,}/i.test(text)||
    [...String(text).matchAll(urlToken)].some(link=>!normalizeWebLink(link[0]))
}
function safeLabel(text,fallback){
  if(typeof text!=='string'||controls.test(text)||isSensitive(text)||[...text.matchAll(urlToken)].some(link=>!normalizeWebLink(link[0])))return shorten(fallback,160)
  const label=text.replace(/\[([^\]]+)\]\([^)]*\)/gu,'$1').replace(/<[^>]*>/gu,'')
    .replace(/(\*{1,2}|_{1,2}|~~|\x60+)(.+?)\1/gu,'$2').replace(/^[ \t]*#+[ \t]+|[ \t]+#+$/gu,'').trim()
  return shorten(sensitiveKnowledge(label)?fallback:label||fallback,160)
}

function decoded(text){
  let result=text
  for(let i=0;i<3;i++){
    try{
      const next=decodeURIComponent(result)
      if(next===result)break
      result=next
    }catch{break}
  }
  return result
}

function trailingPunctuation(text){
  let end=text.replace(/[,.!?;:，。！？；：、…）】》」』]+$/u,'')
  const pairs={'(':')','[':']','{':'}'}
  const balance={')':0,']':0,'}':0}
  for(const char of end){
    if(Object.hasOwn(pairs,char))balance[pairs[char]]++
    if(Object.hasOwn(balance,char))balance[char]--
  }
  while(balance[end.at(-1)]<0){
    balance[end.at(-1)]++
    end=end.slice(0,-1)
  }
  return end.replace(/[,.!?;:，。！？；：、…]+$/u,'')
}

export function normalizeWebLink(text){
  if(typeof text!=='string'||text.length>4096)return ''
  let value=trailingPunctuation(text.trim())
  if(value.startsWith('<')&&value.endsWith('>'))value=trailingPunctuation(value.slice(1,-1))
  const authority=value.match(/^https?:\/\/([^/?#]+)/i)?.[1]
  if(!authority||authority.includes('@')||/[\s\\<>"'\x60]/u.test(value)||controls.test(value))return ''
  try{
    const url=new URL(value)
    const checked=decoded(url.href)
    if(url.username||url.password||controls.test(checked)||isSensitive(checked))return ''
    for(const parameter of checked.matchAll(/[?&#;]([^=&#;?]{1,100})=/gu)){
      if(secretKey.test(parameter[1].replace(/[^a-z0-9]/gi,'')))return ''
    }
    return url.href
  }catch{return ''}
}

function documentPath(value){
  if(typeof value!=='string'||value.length>1024||controls.test(value))return ''
  let text=trailingPunctuation(value.trim())
  if(/^file:\/\//i.test(text)){
    try{
      const url=new URL(text)
      if(url.hostname&&url.hostname!=='localhost'||url.search)return ''
      text=decoded(url.pathname).replace(/^\/(?=[a-z]:\/)/i,'')
    }catch{return ''}
  }else{
    text=decoded(text.split('#',1)[0])
  }
  if(!docExtension.test(text)||protectedName.test(text)||controls.test(text)||isSensitive(text)||
    /[<>|?*"\x60]/u.test(text)||text.replace(/^[a-z]:[\\/]/i,'').includes(':'))return ''
  return text
}

function fileArtifact(value,title){
  const path=documentPath(value)
  return path?{type:'file',title:safeLabel(title,basename(path)),detail:path,path}:null
}

function linkArtifact(value,title){
  const url=normalizeWebLink(value)
  return url?{type:'link',title:safeLabel(title,new URL(url).hostname),detail:url,url}:null
}

function attachmentArtifact(block){
  if(block?.type!=='file')return null
  const {attachmentId,name,bytes}=block.attachment||{}
  if(!identifier(attachmentId)||typeof name!=='string'||!name||name.length>255||name!==basename(name)||
    !documentPath(name)||!numbered(bytes))return null
  return {type:'attachment',title:name,detail:bytes.toLocaleString('zh-CN')+' 字节',attachment:{attachmentId,name,bytes}}
}

function documentArtifact(body,title,detail){
  const text=body.trim()
  if(!text)return null
  return {type:'document',title:safeLabel(title,'Markdown 文档'),
    detail:detail+(text.length>MAX_BODY?' · 正文已截取':''),body:text.slice(0,MAX_BODY).toWellFormed()}
}

// Keep the fenced examples out of link/path extraction. Only an explicit
// Markdown fence may itself become a document card.
function fenceBlocks(text){
  const fences=[]
  let open=null,offset=0
  for(const line of text.split(/(?<=\n)/)){
    const match=line.match(/^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)/u)
    if(!open&&match)open={start:offset,content:offset+line.length,marker:match[1],info:match[2].trim()}
    else if(open&&match&&match[1][0]===open.marker[0]&&match[1].length>=open.marker.length&&!match[2].trim()){
      fences.push({...open,close:offset,end:offset+line.length})
      open=null
    }else if(!open&&/^(?: {4}|\t)/u.test(line))fences.push({start:offset,end:offset+line.length})
    offset+=line.length
  }
  if(open)fences.push({...open,end:text.length})
  return fences
}

const heading=/(?:^|\n)[ \t]{0,3}#{1,6}[ \t]+([^\r\n]+?)[ \t]*#*[ \t]*(?=\r?$)/gm

function inlineDocument(text,visible){
  const headings=[...visible.matchAll(heading)]
  const first=headings[0]
  if(!first)return null
  const start=first.index+(first[0].startsWith('\n')?1:0)
  const structure=visible.slice(start).trim()
  const paragraphs=structure.split(/\r?\n\s*\r?\n/).filter(part=>part.trim())
  const listItems=structure.match(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/gm)||[]
  const length=structure.split(/\r?\n/).filter(line=>line.trim()&&!/^[ \t]*#/.test(line)).join(' ').trim().length
  const sections=headings.length>=2&&(length>=35||listItems.length>=2&&length>=14)
  if(!sections&&!(length>=70&&(listItems.length>=3||paragraphs.length>=3)))return null
  return {offset:start,item:documentArtifact(text.slice(start),first[1],'内联 Markdown 文档')}
}

function markdownLinks(text){
  const spans=[]
  const start=/(!?)\[([^\]\r\n]{0,180})\]\(/gu
  let match
  for(let checked=0;checked<MAX_ITEMS*4&&(match=start.exec(text));checked++){
    const content=match.index+match[0].length
    const limit=Math.min(content+4096,text.length)
    let depth=1,stop=content
    for(;stop<limit;stop++){
      if(/[\r\n]/.test(text[stop]))break
      if(text[stop]==='\\'&&/[()<>\\]/.test(text[stop+1]||'')){stop++;continue}
      if(text[stop]==='(')depth++
      if(text[stop]===')'&&!--depth)break
    }
    if(depth!==0)continue
    const inside=text.slice(content,stop).trim()
    const destination=inside.match(/^<([^>]+)>/)?.[1]||inside.match(/^\S+/)?.[0]||''
    const value=destination.replace(/\\([()<>])/g,'$1')
    const item=!match[1]&&(linkArtifact(value,match[2])||fileArtifact(value,match[2]))
    spans.push({start:match.index,end:stop+1,item})
    start.lastIndex=stop+1
  }
  return spans
}

function inlineCode(text){
  const spans=[],runs=/\x60+|\r?\n/gu
  let opener
  for(const run of text.matchAll(runs)){
    if(run[0][0]!=='\x60')opener=undefined
    else if(!opener)opener=run
    else if(opener[0].length===run[0].length){
      const start=opener.index,end=run.index+run[0].length
      spans.push({start,end,value:text.slice(start+opener[0].length,run.index)})
      opener=undefined
    }
  }
  return spans
}

function inlinePath(value){
  // A named file in backticks is a location hint; a shell example is not.
  if(/^(?:cat|type|echo|head|tail|less|more|open|vim|nano|code|cp|mv|rm|touch|ls|git|python3?|node|Get-Content)\s/iu.test(value.trim()))return null
  return fileArtifact(value)
}

function mask(text,spans){
  let result='',offset=0
  for(const span of spans){
    if(span.start<offset)continue
    result+=text.slice(offset,span.start)+text.slice(span.start,span.end).replace(/[^\r\n]/g,' ')
    offset=span.end
  }
  return result+text.slice(offset)
}

function extractText(value){
  const text=value.slice(0,MAX_TEXT).toWellFormed()
  const fences=fenceBlocks(text)
  const visible=mask(text,fences)
  const found=[]
  const add=(offset,item)=>{if(item&&found.length<MAX_ITEMS)found.push({offset,item})}
  for(const block of fences){
    if(block.close!==undefined&&/^(?:md|mdx|markdown)(?:[ \t]|$)/i.test(block.info)){
      const body=text.slice(block.content,block.close)
      add(block.start,documentArtifact(body,body.match(heading)?.[0]?.trim().replace(/^#+\s*/,''),'Markdown 文档代码块'))
    }
  }
  const doc=inlineDocument(text,visible)
  if(doc)add(doc.offset,doc.item)

  const inline=inlineCode(visible)
  const prose=mask(visible,inline)
  const links=markdownLinks(prose)
  for(const span of links)add(span.start,span.item)
  let linkIndex=0
  for(const code of inline){
    while(links[linkIndex]?.end<=code.start)linkIndex++
    if(!(links[linkIndex]?.start<=code.start&&code.end<=links[linkIndex]?.end))add(code.start,inlinePath(code.value))
  }
  const plain=mask(prose,links)
  const web=[...plain.matchAll(urlToken)].map(match=>({start:match.index,end:match.index+match[0].length,value:match[0]}))
  for(const match of web)add(match.start,linkArtifact(match.value))
  const paths=mask(plain,web)
  for(const match of paths.matchAll(pathToken))add(match.index,fileArtifact(match[0]))
  return found.sort((a,b)=>a.offset-b.offset).map(entry=>entry.item)
}

function visibleText(blocks){
  const parts=[]
  let remaining=MAX_TEXT
  for(const block of blocks){
    if(block?.type!=='text'||typeof block.text!=='string'||!block.text)continue
    const part=block.text.slice(0,remaining)
    parts.push(part)
    remaining-=part.length+1
    if(remaining<=0)break
  }
  return parts.join('\n')
}

function writtenPaths(call){
  if(!['write','edit','apply_patch'].includes(call?.name)||typeof call.arguments!=='string'||call.arguments.length>2097152)return []
  try{
    const args=JSON.parse(call.arguments)
    if(call.name!=='apply_patch')return [args?.file_path]
    if(typeof args?.input!=='string')return []
    const paths=[]
    let update=false
    for(const line of args.input.split(/\r?\n/)){
      const item=line.match(/^\*\*\* (Add File|Update File|Move to|Delete File): (.+)$/u)
      if(!item)continue
      const [,action,path]=item
      if(action==='Move to'&&update)paths[paths.length-1]=path
      else if(action==='Add File'||action==='Update File')paths.push(path)
      update=action==='Update File'
    }
    return paths
  }catch{return []}
}

function owned(message){
  const source=message?.source
  return source?.kind==='user'&&identifier(source.rpcId)&&
    (source.principal===undefined||source.principal?.kind==='owner')
}

function artifactKey(item){
  if(item.type==='attachment')return 'attachment:'+item.attachment.attachmentId
  if(item.type==='file'){
    const normalized=posix.normalize(item.path.replaceAll('\\','/'))
    return 'file:'+(/^(?:[a-z]:[\\/]|\\\\)/i.test(item.path)?normalized.toLowerCase():normalized)
  }
  return item.type+':'+(item.url??item.body)
}

export function extractTurnArtifacts(events,{turns,includeUser=false,allowOpen=false}={}){
  if(!Array.isArray(events))return []
  const selection=Array.isArray(turns)?new Set(turns.filter(numbered)):null
  const states=new Map(),calls=new Map(),items=[],superseded=new WeakSet()
  let current
  for(const [ordinal,event] of events.entries()){
    const data=event?.data
    if(!data||typeof data!=='object')continue
    if(event.type==='turn/start'&&numbered(data.turn)){
      current=data.turn
      calls.clear()
      states.set(current,{state:'open',seen:new Map()})
      continue
    }
    if(event.type==='turn/end'&&numbered(data.turn)){
      const state=states.get(data.turn)
      if(state)state.state=data.reason?.kind==='completed'?'completed':'discarded'
      if(current===data.turn){current=undefined;calls.clear()}
      continue
    }
    const turn=numbered(data.turn)?data.turn:current
    const state=states.get(turn)
    if(turn!==current||state?.state!=='open'||selection&&!selection.has(turn))continue
    if(event.surfaceOp&&event.surfaceOp!=='append')continue
    const seq=numbered(event.seq)?event.seq:ordinal
    const callKey=id=>JSON.stringify([turn,data.step??null,id])
    let message,role,candidates=[]
    if(event.type==='tool/call'){
      if(identifier(data.callId)&&['write','edit','apply_patch'].includes(data.name))calls.set(callKey(data.callId),data)
      continue
    }
    if(event.type==='tool/result'){
      message=data.message
      if(!message)continue
      const key=callKey(message.toolCallId)
      const call=calls.get(key)
      calls.delete(key)
      if(data.error||message.isError)continue
      candidates=writtenPaths(call).map(path=>fileArtifact(path)).filter(Boolean).map(item=>({...item,generated:true}))
      role='assistant'
    }else if(event.type==='assistant/message'){
      message=data.message
      if(!message||data.interrupted||message.source&&message.source.kind!=='model')continue
      role='assistant'
    }else if(event.type==='user/message'&&owned(data)){
      message=data
      role='user'
    }else continue
    if(!identifier(message.id))continue
    const blocks=Array.isArray(message.content)?message.content:[]
    candidates.push(...blocks.map(attachmentArtifact).filter(Boolean))
    if(event.type!=='tool/result'&&(role==='assistant'||includeUser)){
      candidates.push(...extractText(visibleText(blocks)))
    }
    for(const [index,item] of candidates.slice(0,MAX_ITEMS).entries()){
      const key=artifactKey(item)
      const previous=state.seen.get(key)
      if(previous){
        if(!item.generated||previous.generated)continue
        superseded.add(previous)
      }
      const artifact={turn,seq,messageId:message.id,role,...item,index}
      state.seen.set(key,artifact)
      items.push(artifact)
    }
  }
  return items.filter(item=>!superseded.has(item)&&(states.get(item.turn)?.state==='completed'||
    allowOpen&&item.turn===current&&states.get(item.turn)?.state==='open'))
}
