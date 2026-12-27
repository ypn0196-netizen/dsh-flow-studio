import React,{useEffect,useRef,useState} from 'react'
import {AlertTriangle,Check,ChevronDown,ChevronUp,Copy,Download,FileJson,Plus,Trash2,X,ArrowRight,GripVertical,Search,LoaderCircle} from 'lucide-react'
import {asText,plain} from '../shared/template.mjs'

export const statusLabels={passed:'通过',running:'运行中',failed:'失败',waiting:'等待确认',cancelled:'已停止',skipped:'已跳过',blocked:'被阻塞',stopping:'停止中',pending:'排队中',reused:'沿用结果',interrupted:'已中断',connected:'已连接',disabled:'已停用',connecting:'连接中',closed:'已关闭',reconnecting:'重连中','waiting-credentials':'缺少凭据','waiting-authorization':'待授权'}
export const stamp=ms=>ms?new Date(ms).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'—'
export const elapsed=ms=>ms==null?'—':ms<1000?ms+' ms':ms<60000?(ms/1000).toFixed(1)+' 秒':Math.floor(ms/60000)+' 分 '+Math.floor(ms%60000/1000)+' 秒'
export function Btn({icon:Icon,children,tone='',className='',label, ...props}){
  return <button type="button" className={'fs-btn '+tone+' '+className+(!children?' icon':'')} aria-label={label} title={label} {...props}>{Icon&&<Icon size={16} strokeWidth={1.8}/>} {children}</button>
}
export function Status({value}){
  return <span className={'fs-status '+value}>{value==='running'?<LoaderCircle className="spin" size={13}/>:<i/>}{statusLabels[value]||value}</span>
}
export function Label({title,children,hint,action}){
  return <div className="fs-field"><div className="fs-label"><span>{title}</span>{action}</div>{children}{hint&&<small className="fs-muted">{hint}</small>}</div>
}
export function Field({value,onChange,multi=false,type='text',title,hint,action,mono=false,...rest}){
  const Tag=multi?'textarea':'input'
  const input=<Tag className={'fs-input '+(mono?'mono':'')} {...(multi?{rows:typeof multi==='number'?multi:4}:{type})} value={value??''}
    aria-label={typeof title==='string'?title:rest.placeholder} onChange={e=>onChange(type==='number'&&e.target.value!==''?Number(e.target.value):e.target.value)} {...rest}/>
  return title?<Label title={title} hint={hint} action={action}>{input}</Label>:input
}
export function Select({value,options,onChange,title,placeholder,hint,...rest}){
  const pairs=Array.isArray(options)?options.map(v=>typeof v==='string'?[v,v]:Array.isArray(v)?v:[v.id,v.title||v.name||v.id]):Object.entries(options)
  const missing=value&&!pairs.some(([key])=>String(key)===String(value))
  const control=<div className="fs-select"><select className="fs-input" aria-label={title||placeholder} value={value??''} onChange={e=>onChange(e.target.value)} {...rest}>
    {placeholder!==undefined&&<option value="">{placeholder}</option>}{missing&&<option value={value}>{value}（不可用）</option>}
    {pairs.map(([k,v])=><option value={k} key={k}>{v}</option>)}
  </select><ChevronDown size={14}/></div>
  return title?<Label title={title} hint={hint}>{control}</Label>:control
}
export function Toggle({checked,onChange,children,disabled=false}){
  return <label className={'fs-check '+(disabled?'disabled':'')}><input type="checkbox" checked={!!checked} onChange={e=>onChange(e.target.checked)} disabled={disabled}/><span>{children}</span></label>
}
export function Multi({title,value=[],options,onChange,hint,empty='暂无可选项'}){
  const items=options.map(o=>typeof o==='string'?{id:o,name:o}:o)
  const all=[...items,...value.filter(id=>!items.some(o=>o.id===id)).map(id=>({id,name:id+' · 缺失'}))]
  return <Label title={title} hint={hint}><div className="fs-options">{all.length===0&&<span className="fs-muted">{empty}</span>}
    {all.map(o=><Toggle key={o.id} checked={value.includes(o.id)} disabled={o.disabled&&!value.includes(o.id)}
      onChange={b=>onChange(b?[...value,o.id]:value.filter(k=>k!==o.id))}>{o.name||o.title||o.id}</Toggle>)}
  </div></Label>
}
export function Move({index,length,onMove,onRemove,what='项目',onCopy}){
  return <span className="fs-row smallgap">
    <Btn tone="ghost" label={'上移'+what} disabled={!index} icon={ChevronUp} onClick={()=>onMove(index,index-1)}/>
    <Btn tone="ghost" label={'下移'+what} disabled={index===length-1} icon={ChevronDown} onClick={()=>onMove(index,index+1)}/>
    {onCopy&&<Btn tone="ghost" label={'复制'+what} icon={Copy} onClick={onCopy}/>}
    {onRemove&&<Btn tone="ghost danger" label={'移除'+what} icon={X} onClick={onRemove}/>}
  </span>
}
export function shift(a,from,to){if(from!==to&&from>=0&&to>=0&&from<a.length&&to<a.length)a.splice(to,0,a.splice(from,1)[0])}
export function Heading({title,description,children}){
  return <div className="fs-heading"><div><h2>{title}</h2>{description&&<p className="fs-muted">{description}</p>}</div><div className="fs-row wrap">{children}</div></div>
}
export function Empty({title,description,icon:Icon=FileJson,children}){
  return <div className="fs-empty"><Icon size={29} strokeWidth={1.5}/><h3>{title}</h3>{description&&<p>{description}</p>}{children}</div>
}
export function Modal({title,children,close,footer,wide=false}){
  const box=useRef(null)
  useEffect(()=>{
    const before=document.activeElement
    const handler=e=>{
      if(e.key==='Escape'){e.stopPropagation();close()}
      if(e.key==='Tab'){
        const all=box.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea,select')
        if(!all?.length)return
        const first=all[0],last=all[all.length-1]
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
      }
    }
    const current=box.current
    current?.querySelector('[data-focus]')?.focus()
    if(!current?.contains(document.activeElement))current?.querySelector('button')?.focus()
    current?.addEventListener('keydown',handler)
    return ()=>{current?.removeEventListener('keydown',handler);before?.focus?.({preventScroll:true})}
  },[])
  return <div className="fs-overlay"><div ref={box} className={'fs-modal '+(wide?'wide':'')} role="dialog" aria-modal="true" aria-label={title}>
    <div className="fs-modal-head"><h2>{title}</h2><Btn tone="ghost" label="关闭对话框" icon={X} onClick={close}/></div>
    <div className="fs-modal-body">{children}</div>{footer&&<div className="fs-modal-foot">{footer}</div>}
  </div></div>
}
export function ValueDialog({config,close}){
  const {title,value,kind,description,action='确定',placeholder,validate,wide,extra,danger}=config
  const [draft,set]=useState(kind==='json'?JSON.stringify(value,null,2):value??'')
  const [error,show]=useState('')
  const submit=()=>{
    try{
      const result=kind==='json'?JSON.parse(draft):kind==='name'?draft.trim():kind==='confirm'?true:draft
      if(kind==='name'&&!result)throw Error('请填写名称')
      const warning=validate?.(result)
      if(warning)throw Error(warning)
      close({value:result})
    }catch(e){show(e.message)}
  }
  const input=kind!=='confirm'&&kind!=='show'
  return <Modal title={title} wide={wide||kind==='json'||kind==='show'} close={()=>close(null)} footer={<>
    <Btn onClick={()=>close(null)}>{kind==='show'?'关闭':'取消'}</Btn>
    {kind!=='show'&&<Btn tone={danger?'red':'primary'} onClick={submit}>{action}</Btn>}</>}>
    {description&&<div className="fs-info">{description}</div>}{extra}
    {input&&<Field data-focus="" aria-label={title} mono={kind==='json'} value={draft} placeholder={placeholder} onChange={set} multi={kind==='name'?false:kind==='json'?14:7} onKeyDown={e=>{if(e.key==='Enter'&&(kind==='name'||e.ctrlKey)&&!e.nativeEvent.isComposing){e.preventDefault();submit()}}}/>}
    {kind==='show'&&<pre className="fs-code">{asText(value)}</pre>}
    {error&&<div className="fs-error" role="alert">{error}</div>}
  </Modal>
}
export function ListEditor({title,items,selected,onPick,create,extra,renderRow,children,empty='还没有内容',action='新建'}){
  const [query,setQuery]=useState('')
  const rows=items.filter(x=>[x.name,x.title,x.id,x.description,x.body].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="fs-split"><aside className="fs-list">
    <div className="fs-pad fs-stack"><div className="fs-between"><h3>{title}<span className="fs-counter">{items.length}</span></h3>{create&&<Btn icon={Plus} onClick={create} tone="subtle">{action}</Btn>}</div>
    <div className="fs-search"><Search size={15}/><Field placeholder="搜索名称或内容" value={query} onChange={setQuery}/></div>
    {extra}</div>
    <div className="fs-list-scroll">{!rows.length&&<p className="fs-pad fs-muted">{query?'没有匹配结果':empty}</p>}
    {rows.map(item=><button type="button" key={item.id} className={'fs-list-item '+(selected===item.id?'active':'')} aria-pressed={selected===item.id} onClick={()=>onPick(item.id)}>
      {renderRow?renderRow(item):<><b>{item.title||item.name}</b><small>{item.description||item.id}</small></>}
    </button>)}</div></aside>
    <div className="fs-details">{children}</div></div>
}
export function JsonButton({studio,title,value,onChange,kind='object',label='编辑 JSON',description}){
  return <Btn tone="ghost ink" icon={FileJson} onClick={async()=>{
    const result=await studio.ask({title,kind:'json',value,description,validate:v=>kind==='object'&&!plain(v)?'需要一个对象':kind==='array'&&!Array.isArray(v)?'需要一个数组':''})
    if(result)onChange(result.value)
  }}>{label}</Btn>
}
export function download(data,name,type='application/json'){
  const href=URL.createObjectURL(data instanceof Blob?data:new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type}))
  const a=document.createElement('a');a.href=href;a.download=name;document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(href),15000)
}
export function Notice({children,error=false}){
  return <div className={'fs-notice '+(error?'error':'')}><AlertTriangle size={15}/><div>{children}</div></div>
}
export function useSelection(items){
  const [key,select]=useState('')
  const item=items.find(x=>x.id===key)||items[0]
  return [item,select]
}
export function fileText(accept='.json'){
  return new Promise(resolve=>{
    const input=document.createElement('input')
    input.type='file';input.accept=accept
    input.oncancel=()=>resolve(null)
    input.onchange=async()=>{const file=input.files?.[0];resolve(file?{name:file.name,text:await file.text()}:null)}
    input.click()
  })
}
