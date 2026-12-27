import React,{useState,useEffect,useRef} from 'react'
import {MessagesSquare,ChevronRight,Workflow,LibraryBig,FileText,Check,ArrowUpRight,ChevronLeft,ShieldAlert} from 'lucide-react'
import {Button,Empty,SearchBox,Glyph,Select,Highlight,CheckBox,kindList} from './library-ui.jsx'
import {stamp} from './ui.jsx'
import {normalized,shortened,LIB_KINDS,paragraphs,isSensitive} from '../shared/library.mjs'
import {MAX_MESSAGES,CONTEXT_LIMIT,chatBody,clipMessage} from '../shared/context.mjs'

function usePage(load,params,report){
  const [info,set]=useState(null)
  useEffect(()=>{
    let valid=true
    const timer=setTimeout(()=>load().then(value=>{if(valid)set(value)}).catch(e=>{if(valid)report(e.message)}),100)
    return ()=>{valid=false;clearTimeout(timer)}
  },params)
  return info
}
function Paging({offset,total,go,pageSize=24}){
  if(total<=pageSize)return null
  return <div className="ql-between">
    <Button tone="plain mini" icon={ChevronLeft} disabled={!offset} onClick={()=>go(Math.max(0,offset-pageSize))}>上一页</Button>
    <small>{offset+1}–{Math.min(total,offset+pageSize)} / {total}</small>
    <Button tone="plain mini" disabled={offset+pageSize>=total} onClick={()=>go(offset+pageSize)}>下一页</Button>
  </div>
}
const matches=(q,s)=>normalized(q).split(' ').every(term=>normalized(s).includes(term))
export function ChatPicker({bridge,sid,data,choose,api,fail}){
  const [q,set]=useState(''),[limit,more]=useState(45),[scope,filter]=useState('')
  const groups=usePage(()=>api('projects'),[sid],fail)||[]
  const project=new Map(groups.flatMap(w=>w.ids.map(id=>[id,w])))
  const index=bridge.links
  const available=index.chats().filter(c=>c.id!==sid&&!c.blank&&(!scope||scope===project.get(c.id)?.id)&&matches(q,[c.title,c.id,project.get(c.id)?.name].join(' ')))
  return <>
    <div className="sl-row"><SearchBox auto value={q} set={v=>{set(v);more(45)}} placeholder="搜会话标题、项目或 ID"/>
      {groups.length>1&&<Select label="筛选来源工作区" value={scope} placeholder="所有工作区" options={groups} onChange={v=>{filter(v);more(45)}}/>}</div>
    <small>按最近活动排序。只读取你选中的聊天，可跨工作区。</small>
    <div className="cx-options">
      {available.slice(0,limit).map(row=>{
        const prev=data.items.find(item=>item.spec.type==='chat'&&item.spec.id===row.id)
        return <button type="button" className="sl-flow-row" key={row.id} onClick={()=>choose({type:'chat',id:row.id,title:row.title},prev)}>
          <Glyph kind="clip" small/><div className="sl-wide"><b><Highlight text={row.title} query={q}/></b><small>{project.get(row.id)?.name||'其他工作区'} · {stamp(row.updatedAt)} · {row.id.slice(-6)}{prev?' · 已关联':''}</small></div><ChevronRight size={15}/>
        </button>
      })}
    </div>
    {available.length>limit&&<Button tone="ghost link" onClick={()=>more(limit+45)}>更多会话 · 余 {available.length-limit} 条</Button>}
    {!available.length&&<Empty icon={MessagesSquare} title={q?'没有匹配的会话':'暂无其他聊天'} subtitle="当前聊天和空白聊天已排除。"/>}
  </>
}
function TextRange({row,prior,query,back,apply}){
  const [from,start]=useState(prior?.from??0),[to,end]=useState(prior?.to??0)
  const field=useRef(null)
  const set=(a,b)=>{start(a);end(b)}
  const select=(a,b)=>{
    const el=field.current
    el.focus();el.setSelectionRange(a,b);set(a,b)
    const lines=row.text.slice(0,a).split('\n').length-1
    el.scrollTop=Math.max(0,(lines/Math.max(1,row.text.split('\n').length-1))*el.scrollHeight-el.clientHeight*.33)
  }
  useEffect(()=>{
    const at=query?row.text.toLowerCase().indexOf(query.toLowerCase()):-1
    if(prior)select(prior.from,prior.to)
    else if(at>=0)select(at,at+query.length)
  },[])
  const text=row.text.slice(from,to)
  const edited={...row,text,clipped:false,range:{id:row.id,from,to},sensitive:isSensitive(text)}
  const normal=clipMessage(row.text)
  return <>
    <div className="ql-between"><b>第 {row.number} 条 · 摘取原文</b><Button tone="ghost mini" onClick={back}>返回消息</Button></div>
    <small>用鼠标或键盘选中需要的文字。每条消息保留一处连续选区。</small>
    <textarea ref={field} className="cx-original" aria-label="可摘录的消息原文" readOnly value={row.text}
      onSelect={e=>set(e.currentTarget.selectionStart,e.currentTarget.selectionEnd)}/>
    <small>已选 {to-from} / {row.text.length} 字符</small>
    {to>from&&<pre className="cx-body">{text}</pre>}
    <div className="sl-bottom">
      <Button tone="plain" onClick={()=>apply({...row,text:normal,clipped:normal!==row.text,sensitive:isSensitive(normal)})}>{normal===row.text?'使用整条':'使用首尾'}</Button>
      <Button tone="primary" disabled={!text.trim()||text.length>CONTEXT_LIMIT} onClick={()=>apply(edited)}>只取选中文字</Button>
    </div>
  </>
}
export function ExtractPicker({api,bridge,source,prev,run,save,working,fail,preview}){
  const [q,search]=useState(''),[offset,go]=useState(0),[chosen,select]=useState(null),[ack,accept]=useState(false)
  const [only,setOnly]=useState(true)
  const [original,read]=useState(null)
  const seed=useRef(prev?.spec?.ids)
  const info=usePage(async()=>{
    const info=await api('messages',{id:source.id,q,offset})
    return info
  },[source.id,q,offset],fail)
  useEffect(()=>{
    if(!info||chosen)return
    if(!seed.current){select(info.chosen);if(!info.chosen.length)setOnly(false);return}
    let live=true
    api('messages',{id:source.id,ids:seed.current,ranges:prev.spec.ranges}).then(data=>{if(live)select(data.chosen)}).catch(()=>{
      if(live){select([]);setOnly(false);fail('原来勾选的消息已失效，请重新选择。')}
    })
    return ()=>{live=false}
  },[info,!!chosen])
  if(!info||!chosen)return <small>正在读取所选会话的文字…</small>
  const selected=new Set(chosen.map(m=>m.id)),text=chatBody(chosen)
  const shown=only?chosen:info.items
  const sensitive=chosen.some(m=>m.sensitive)||isSensitive(source.title)
  const update=items=>{select(items.slice().sort((a,b)=>a.number-b.number));accept(false);fail('')}
  function pick(row,on){
    if(on&&chosen.length>=MAX_MESSAGES)return fail('一次最多选 '+MAX_MESSAGES+' 条')
    update(on?[...chosen,row]:chosen.filter(m=>m.id!==row.id))
  }
  const apply=mode=>run(async()=>{
    const item=await api('preview',{spec:{type:'chat',id:source.id,title:source.title,ids:chosen.map(m=>m.id),ranges:chosen.flatMap(m=>m.range?[m.range]:[])}})
    if(item.body!==text)throw Error('来源消息发生变化，请返回后重新选择')
    if((item.previous?.rev??null)!==(prev?.rev??null))throw Error('关联已在另一处变化，请刷新后重试')
    await save(item,mode,ack)
  })
  const disabled=working||!chosen.length
  const noSend=disabled||sensitive&&!ack
  if(original)return <TextRange row={original} prior={chosen.find(r=>r.id===original.id)?.range} query={only?'':q}
    back={()=>read(null)} apply={row=>{
      if(!selected.has(row.id)&&chosen.length>=MAX_MESSAGES)return fail('一次最多选 '+MAX_MESSAGES+' 条')
      update([...chosen.filter(r=>r.id!==row.id),row]);read(null);setOnly(true)
    }}/>
  return <>
    <div className="sl-row"><Glyph kind="clip"/><div className="sl-wide"><b>{source.title}</b><small>{info.total} 条文字消息 · 选中 {chosen.length} 条</small></div>
      <Button tone="ghost tiny" icon={ArrowUpRight} label="打开来源会话" onClick={()=>bridge.openOriginal(source.id)}/></div>
    <div className="cx-callout">默认只开放勾选的文字。也可让 AI 按需查阅截至现在的全部对话，不包含后续新消息、工具输出和思考过程。</div>
    <Button tone="plain" disabled={working||!info.total} onClick={()=>preview({type:'chat',id:source.id,title:source.title,whole:true})}>预览整段会话 · {info.total} 条</Button>
    <div className="ql-between"><div className="ql-types">
      <button type="button" aria-pressed={only} onClick={()=>setOnly(true)}>已选 {chosen.length}</button>
      <button type="button" aria-pressed={!only} onClick={()=>setOnly(false)}>全部消息</button>
    </div><div className="ql-line"><Button tone="ghost mini link" onClick={()=>{update(info.chosen);setOnly(true)}}>恢复推荐</Button>
      <Button tone="ghost mini" onClick={()=>{update([]);setOnly(false)}}>清空</Button></div></div>
    {!only&&<SearchBox value={q} set={v=>{go(0);search(v)}} placeholder="查找这次聊天里的内容"/>}
    <div className="cx-options">
      {shown.map(row=><div key={row.id} className={'cx-excerpt '+(selected.has(row.id)?'chosen':'')}>
        <div className="ql-between">
          <CheckBox checked={selected.has(row.id)} onChange={v=>pick(row,v)}>
            {row.role==='user'?'我':'助手'} · 第 {row.number} 条{row.range?' · 选段':row.clipped?' · 长消息仅保留首尾':''}{row.sensitive?' · 疑似敏感内容':''}
          </CheckBox>
          <Button tone="ghost mini link" label={'摘录第 '+row.number+' 条'} disabled={working} onClick={()=>run(async()=>read(await api('original',{id:source.id,message:row.id})))}>摘录</Button>
        </div>
        <pre><Highlight text={row.text} query={only?'':q}/></pre>
      </div>)}
      {!shown.length&&<p className="ql-muted">{only?'从全部消息中勾选希望带入的内容。':'没有符合条件的文字消息。'}</p>}
    </div>
    {!only&&<Paging offset={offset} total={info.matched} go={go}/>}
    {sensitive&&<Sensitive value={ack} change={accept}/>}
    <div className="cx-sticky">
      <small>已选 {chosen.length} 条 · {text.length.toLocaleString()} 字符 · 按需读取</small>
      <div className="cx-actions"><Button tone="primary" disabled={noSend} onClick={()=>apply('auto')}>加入会话</Button></div>
    </div>
  </>
}
export function Sensitive({value,change}){
  return <div className="ql-alert"><ShieldAlert size={15}/> 可能含有敏感信息。<CheckBox checked={value} onChange={change}>已核对，允许将这些内容发给当前会话使用的模型</CheckBox></div>
}
export function LibraryPicker({bridge,sid,choose,fail,initialKind}){
  const [q,search]=useState(''),[kind,filter]=useState(initialKind||'all'),[offset,go]=useState(0)
  const info=usePage(()=>bridge.call('query',{sessionId:sid,q,kind,limit:24,offset}),[q,kind,offset],fail)
  return <>
    <div className="sl-row"><SearchBox value={q} set={v=>{go(0);search(v)}} auto placeholder="搜收藏名称或正文"/>
      <Select value={kind} label="关联资料类型" options={[[ 'all','全部类型'],...kindList]} onChange={v=>{go(0);filter(v)}}/></div>
    <small>可以跨工作区选用。文档支持只带一个段落。</small>
    <div className="cx-options">{info?.items.map(r=><button type="button" key={r.id} className="sl-flow-row" onClick={()=>choose(r)}>
      <Glyph kind={r.kind} small/><div className="sl-wide"><b>{r.title}</b><small>{LIB_KINDS[r.kind]} · {r.chars} 字符{r.pinned?' · 本项目常用':''}</small>
        <small>{shortened(r.preview,68)}</small></div><ChevronRight size={15}/></button>)}</div>
    {info?.total===0&&<Empty icon={LibraryBig} title="没有匹配的收藏" subtitle="可以在「快捷收藏」中保存提示词、技能、文档和项目说明。"/>}
    {!!info?.total&&<Paging offset={offset} total={info.total} go={go}/>}
  </>
}
export function DocumentPicker({doc,choose}){
  const [q,search]=useState(''),[limit,more]=useState(24)
  const rows=paragraphs(doc.body).map((s,i)=>({s,i})).filter(r=>matches(q,r.s))
  return <>
    <div className="sl-row"><FileText size={17}/><b className="sl-wide">{doc.title}</b><Button tone="soft mini" onClick={()=>choose(null)}>整篇文档</Button></div>
    <SearchBox value={q} set={v=>{search(v);more(24)}} placeholder="搜文档段落"/>
    <div className="cx-options">{rows.slice(0,limit).map(({i,s})=><button type="button" key={i} className="sl-flow-row" onClick={()=>choose(i)}>
      <span className="sl-num">{i+1}</span><div className="sl-wide"><b>第 {i+1} 段</b><small><Highlight text={shortened(s,116)} query={q}/></small></div><ChevronRight size={15}/></button>)}</div>
    {rows.length>limit&&<Button tone="ghost link" onClick={()=>more(limit+24)}>查看更多段落</Button>}
  </>
}
export function FlowPicker({bridge,sid,api,fail,choose}){
  const [flow,set]=useState('')
  const flows=usePage(async()=>(await bridge.links.call('session',{sid})).flows.filter(f=>!f.archived),[sid],fail)
  const selected=flow||flows?.[0]?.id
  const parts=usePage(async()=>selected?await api('flowParts',{flow:selected}):[],[selected],fail)
  return <>
    {!flows?.length?<Empty icon={Workflow} title="当前聊天还没有可用编排" subtitle="在「关联编排」中选择已有编排后，可以从这里带入它的资料。"/>:<>
      <Select options={flows} label="选取编排" value={selected} onChange={set}/>
      <small>只带入选中的配置文字，不执行节点，不读取项目文件。模板变量按原文保留。</small>
      <div className="cx-options">{parts?.filter(row=>row.spec.flow===selected).map(row=><button type="button" key={row.kind+row.spec.id} className="sl-flow-row" onClick={()=>choose(row.spec)}>
        <Glyph kind={row.kind} small/><div className="sl-wide"><b>{row.title}</b><small>{LIB_KINDS[row.kind]} · {row.chars} 字符</small></div><ChevronRight size={15}/></button>)}</div>
    </>}
  </>
}
