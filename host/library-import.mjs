import {unzipSync} from '../dist/vendor.mjs'
import {MAX_BODY} from '../shared/library.mjs'
function entities(line){
  return line.replace(/&(amp|quot|apos|lt|gt|#x[\da-f]+|#\d+);/gi,(_,name)=>{
    if(name.startsWith('#'))return String.fromCodePoint(name.startsWith('#x')?parseInt(name.slice(2),16):Number(name.slice(1)))
    return ({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'})[name]||''
  })
}
export function wordText(data){
  let count=0
  const files=unzipSync(data,{filter:f=>{
    if(f.name!=='word/document.xml')return false
    if(++count>1||!f.originalSize||f.originalSize>6*1024*1024)throw Error('Word 正文体积超出限制或格式无效')
    return true
  }})
  const xml=files['word/document.xml']
  if(!xml)throw Error('请选择有效的 DOCX 文档')
  const source=new TextDecoder('utf-8',{fatal:true}).decode(xml)
  if(/<!DOCTYPE|<!ENTITY/i.test(source))throw Error('Word 文档包含不支持的 XML 声明')
  const chunks=[]
  for(const token of source.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(br|cr|tab)\b[^>]*>|<\/w:(p|tc|tr)>/g)){
    if(token[1]!=null)chunks.push(entities(token[1]))
    else if(token[2])chunks.push(token[2]==='tab'?'\t':'\n')
    else chunks.push(token[3]==='tc'?'\t':'\n\n')
  }
  return chunks.join('').replace(/\n{3,}/g,'\n\n').trim()
}
export async function pdfText(bytes,signal){
  const {getDocumentProxy,extractText}=await import('unpdf')
  const pdf=await getDocumentProxy(Uint8Array.from(bytes),{isEvalSupported:false,disableFontFace:true,useWorkerFetch:false,
    useSystemFonts:false,maxImageSize:8000000,disableAutoFetch:true,disableStream:true,disableRange:true})
  try{
    if(pdf.numPages>250)throw Error('PDF 超过 250 页，请拆分后导入')
    const pages=[]
    for(let i=1;i<=pdf.numPages;i+=8){
      signal.throwIfAborted()
      const slice=Array.from({length:Math.min(8,pdf.numPages-i+1)},(_,j)=>i+j)
      const {text}=await extractText(pdf,{pages:slice,mergePages:false})
      for(const part of text)if(part.trim())pages.push(part.trim())
      if(pages.join('\n\n').length>MAX_BODY)throw Error('正文过长，请拆分后导入')
    }
    return pages.join('\n\n')
  }finally{await pdf.loadingTask.destroy()}
}
export async function decodeImport(q,signal){
  if(!['pdf','docx'].includes(q.format)||typeof q.data!=='string'||q.data.length>8500000||!/^[a-zA-Z0-9+/]+={0,2}$/.test(q.data))throw Error('支持 6 MB 以内的 PDF 或 DOCX 文件')
  const bytes=Buffer.from(q.data,'base64')
  if(bytes.length>6*1024*1024)throw Error('文件超过 6 MB')
  const body=q.format==='docx'?wordText(bytes):await pdfText(bytes,signal)
  if(!body.trim())throw Error('没有可提取的文字。扫描件请先使用 OCR 转成文本。')
  if(body.length>MAX_BODY)throw Error('文字超过 36 万字符，请拆分文档')
  return body
}
