import {MAX_BODY,autoTitle,typedResource} from '../shared/library.mjs'
export const fileTypes='.txt,.md,.mdx,.markdown,.json,.yaml,.yml,.log,.csv,.sql,.xml,.toml,.rst,.js,.ts,.py,.java,.vue,.html,.css,.docx,.pdf'
const textExt=new Set(fileTypes.split(',').map(x=>x.substring(1)))
export function chooseFile(){
  return new Promise(resolve=>{
    const el=document.createElement('input')
    el.type='file';el.accept=fileTypes;el.oncancel=()=>resolve(null)
    el.onchange=()=>resolve(el.files?.[0]||null)
    el.click()
  })
}
function base64(raw){
  const input=new Uint8Array(raw);let s=''
  for(let i=0;i<input.length;i+=16000)s+=String.fromCharCode(...input.subarray(i,i+16000))
  return btoa(s)
}
export async function fromFile(file,bridge,kind='doc'){
  const ext=file.name.split('.').at(-1).toLowerCase()
  if(!textExt.has(ext))throw Error('请选择 Markdown、纯文本、代码、DOCX 或 PDF 文档')
  if(file.size>6*1024*1024)throw Error('单个文件上限 6 MB，请分拆后再添加')
  const bytes=await file.arrayBuffer()
  let body
  if(['docx','pdf'].includes(ext))body=await bridge.call('decode',{format:ext,data:base64(bytes)})
  else {
    const u8=new Uint8Array(bytes)
    if(u8[0]===255&&u8[1]===254)body=new TextDecoder('utf-16le').decode(u8)
    else if(u8[0]===254&&u8[1]===255)body=new TextDecoder('utf-16be').decode(u8)
    else try{body=new TextDecoder('utf-8',{fatal:true}).decode(u8)}
    catch{body=new TextDecoder('gb18030',{fatal:true}).decode(u8)}
  }
  if(!body.trim()||body.includes('\0'))throw Error('没有可用的文本，请检查文件内容')
  if(body.length>MAX_BODY)throw Error('正文超过 36 万字符，请拆分后导入')
  let title=file.name.replace(/\.[^.]+$/,'')
  if(kind==='skill'||/^skill\.md$/i.test(file.name)){
    const front=body.match(/^---\r?\n([\s\S]*?)\r?\n---\s*/)
    if(front&&/^disable-model-invocation:\s*true/im.test(front[1]))throw Error('技能声明禁止模型调用，未导入')
    kind='skill'
    title=front?.[1].match(/^name:\s*(.+)$/m)?.[1]||title
    if(front)body=body.slice(front[0].length)
  }
  return typedResource(kind,title.slice(0,90)||autoTitle(body),body,{source:{type:'file',name:file.name}})
}
export function exportResource(item){
  const file=new Blob([item.body],{type:'text/markdown;charset=utf-8'})
  const link=document.createElement('a')
  link.href=URL.createObjectURL(file);link.download=item.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.md'
  document.body.appendChild(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),10000)
}
