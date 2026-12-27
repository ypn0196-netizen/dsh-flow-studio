import React,{useState,useRef,useEffect} from 'react'
import {X,Braces,FileText,Layers3,FolderGit2,MessagesSquare,Boxes,Check,ChevronDown,ArrowLeft,Search,Plus,Bookmark,Pin,ArrowUp,ArrowDown,FolderOpen,LoaderCircle,ArrowRight,Trash2,SquarePen,Upload,FolderPlus,ChevronRight} from 'lucide-react'
import {LIB_KINDS,cleanCategory,shortened,sourceLabel,MAX_BODY,MAX_PICKS,autoTitle,typedResource,isSensitive} from '../shared/library.mjs'
import {chooseFile,fromFile} from './library-files.mjs'
export const kindIcons={prompt:Braces,doc:FileText,project:FolderGit2,skill:Layers3,clip:MessagesSquare,bundle:Boxes}
export const kindList=Object.entries(LIB_KINDS)
export const blankItem=(kind='prompt',category='')=>typedResource(kind,'','',{category,title:''})
export function Glyph({kind,small=false}){
  const Icon=kindIcons[kind]||FileText
  return <span className={'ql-glyph ql-'+kind+(small?' small':'')}><Icon size={small?14:17} strokeWidth={1.8}/></span>
}
export function Button({icon:Icon,label,children,tone='',className='',...props}){
  return <button type="button" className={'ql-btn '+tone+' '+className+(!children?' icon':'')} title={label} aria-label={label} {...props}>{Icon&&<Icon size={16} strokeWidth={1.8}/>}{children}</button>
}
export function Select({options,label,value,onChange,placeholder,...props}){
  return <span className="ql-select"><select aria-label={label} value={value??''} onChange={e=>onChange(e.target.value)} {...props}>
    {placeholder!=null&&<option value="">{placeholder}</option>}
    {options.map(o=>{const [id,title]=Array.isArray(o)?o:typeof o==='string'?[o,o]:[o.id,o.name||o.title];return <option value={id} key={id}>{title}</option>})}
  </select><ChevronDown size={14}/></span>
}
export function CheckBox({checked,children,onChange,disabled}){
  return <label className="ql-check"><input type="checkbox" checked={!!checked} onChange={e=>onChange(e.target.checked)} disabled={disabled}/><span>{children}</span></label>
}
export function Back({title,onBack,children}){
  return <div className="ql-back"><Button icon={ArrowLeft} label="返回收藏列表" tone="ghost" onClick={onBack}/><strong>{title}</strong><span className="ql-space"/>{children}</div>
}
export function Empty({icon:Icon=Bookmark,title,subtitle,children}){
  return <div className="ql-empty"><span className="ql-empty-icon"><Icon size={23} strokeWidth={1.7}/></span><strong>{title}</strong>{subtitle&&<p>{subtitle}</p>}{children}</div>
}
export function SearchBox({value,set,placeholder='搜索名称、别名、正文或分类',auto=false,onEnter,onKeyDown}){
  const input=useRef()
  useEffect(()=>{if(auto){const t=setTimeout(()=>input.current?.focus({preventScroll:true}),45);return()=>clearTimeout(t)}},[auto])
  return <div className="ql-search"><Search size={16}/><input type="text" ref={input} value={value} aria-label={placeholder} placeholder={placeholder} onChange={e=>set(e.target.value)}
    onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'&&onEnter){e.preventDefault();onEnter()}else onKeyDown?.(e)}}/>
    {value&&<Button icon={X} label="清空搜索" tone="ghost tiny" onClick={()=>{set('');input.current?.focus()}}/>}</div>
}
export function Highlight({text,query}){
  const tokens=query.trim().split(/\s+/).filter(Boolean).slice(0,10)
  if(!tokens.length||!text)return text
  const re=new RegExp('('+tokens.map(t=>t.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('|')+')','ig')
  return String(text).split(re).map((part,i)=>i%2?<mark key={i}>{part}</mark>:part)
}
export const toPick=(item,section)=>({id:item.id,version:item.version,stamp:item.stamp,kind:item.kind,title:item.title+(section==null?'':' · 第 '+(section+1)+' 段'),...(section==null?{}:{section})})
export function ItemEditor({initial,view,back,bridge,save,working,run,restore,cache}){
  const [data,set]=useState(()=>restore?.data||({...initial,tags:(initial.tags||[]).join('，'),pins:[...(initial.pins??(view.workspace?[view.workspace]:[]))]}))
  const [order,reorder]=useState(()=>restore?.order||initial.members?.map((_,i)=>i)||[])
  const [custom,customize]=useState(restore?.custom||false),[sensitive,allowSensitive]=useState(false)
  const [discard,confirmDiscard]=useState(false)
  const [bundles,setBundles]=useState([]),[destination,setDestination]=useState(''),[filter,setFilter]=useState('')
  const first=useRef({data,order})
  const dirty=!!restore||data!==first.current.data||order!==first.current.order
  const titleRef=useRef(null)
  const editing=!!data.id,isBundle=data.kind==='bundle'
  const put=(key,value)=>set(prev=>({...prev,[key]:value}))
  const projects=view.projects||[]
  const current=projects.find(p=>p.id===view.workspace)
  const folders=view.folders||[]
  function pin(id,on){put('pins',on?[...new Set([...data.pins,id])]:data.pins.filter(k=>k!==id))}
  const hasSecret=isSensitive([data.title,data.tags,data.body].join('\n'))
  useEffect(()=>{
    if(editing||isBundle)return
    let active=true
    const timer=setTimeout(()=>bridge.call('query',{kind:'bundle',filter:'all',limit:100,q:filter}).then(list=>{if(active)setBundles(list.items)}).catch(()=>{}),filter?160:0)
    return()=>{active=false;clearTimeout(timer)}
  },[editing,isBundle,filter])
  useEffect(()=>{if(dirty)cache(hasSecret?null:{initial,data,order,custom})},[data,order,custom,dirty,hasSecret])
  const exit=()=>{if(dirty&&!discard){confirmDiscard(true);return}cache(null);back()}
  useEffect(()=>{if(!editing&&!initial.title)titleRef.current?.focus({preventScroll:true})},[])
  async function submit(){
    const item={...data,title:data.title.trim()||autoTitle(data.body)}
    if(hasSecret&&!sensitive)throw Error('疑似含有凭据，请检查正文后再保存')
    if(!item.body?.trim()&&!isBundle)throw Error('请填写内容')
    if(isBundle&&editing){
      if(!order.length)throw Error('组合至少需要保留一项')
      item.order=order
    }
    delete item.members
    const group=destination&&bundles.find(x=>x.id===destination)
    if(destination&&!group)throw Error('目标组合不在当前筛选中，请重新选择')
    await save(item,group?{id:group.id,version:group.version}:undefined)
  }
  const pinOptions=projects.filter(p=>p.id!==view.workspace)
  const changeOrder=(from,to)=>{const list=[...order];list.splice(to,0,list.splice(from,1)[0]);reorder(list)}
  return <>
    <Back title={editing?'编辑'+LIB_KINDS[data.kind]:'保存'+(isBundle?'组合':'到收藏夹')} onBack={exit}/>
    {discard&&<div className="ql-alert">放弃未保存的内容？<Button tone="plain" onClick={()=>confirmDiscard(false)}>继续编辑</Button><Button tone="danger" onClick={exit}>放弃</Button></div>}
    <div className="ql-scroll ql-form" onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();run(submit)}}}>
      {!editing&&!isBundle&&<div className="ql-field"><span>类型</span><div className="ql-types">
        {kindList.filter(([k])=>k!=='bundle').map(([id,name])=><button type="button" key={id} aria-pressed={data.kind===id} onClick={()=>{put('kind',id);if(id!=='project')put('target','')}}>{name}</button>)}
      </div></div>}
      <label className="ql-field"><span>名称</span><input ref={titleRef} maxLength={90} value={data.title} placeholder="留空时使用正文首行" onChange={e=>put('title',e.target.value)}/></label>
      {data.kind==='project'&&<label className="ql-field"><span>关联的工作区</span>
        <Select label="关联的工作区" value={data.target} options={projects} placeholder="手动填写项目描述" onChange={id=>{
          const project=projects.find(w=>w.id===id)
          set(prev=>({...prev,target:id,title:prev.title&&prev.title!==projects.find(p=>p.id===prev.target)?.name?prev.title:project?.name||'',
            body:prev.body||'',source:id?{type:'workspace',workspace:id}:undefined}))
        }}/>
        <small>只引用你填写的关联说明，不会读取其他项目文件。</small>
      </label>}
      <div className="ql-field">
        <div className="ql-between"><span>分类</span><Button tone="ghost link mini" icon={custom?FolderOpen:FolderPlus} onClick={()=>customize(!custom)}>{custom?'选择已有':'新建分类'}</Button></div>
        {custom?<input aria-label="新分类路径" placeholder="如 开发规范 / 前端" value={data.category} onChange={e=>put('category',e.target.value)}/>:
          <Select label="收藏分类" value={data.category} options={folders} placeholder="未分类" onChange={v=>put('category',v)}/>}
        {custom&&<small>用 / 建立子分类，保存资源时一起创建。</small>}
      </div>
      {!isBundle?<label className="ql-field"><span>{data.kind==='project'?'调用链与联调说明':data.kind==='skill'?'技能说明':'正文'} <small>· {data.body?.length||0} 字符</small></span>
        <textarea aria-label="收藏正文" rows={7} maxLength={MAX_BODY} value={data.body||''} onChange={e=>{put('body',e.target.value);allowSensitive(false)}} placeholder={data.kind==='doc'?'输入或粘贴文档，空行可以分段。':data.kind==='project'?'例如 商城前端 → 网关 → 订单服务，提交订单走 POST /orders。':'输入希望重复使用的内容。可用 {{填入:模块}} 做占位符。'}/>
      </label>:<div className="ql-field"><span>组合内容 · {editing?order.length:data.picks?.length} 项</span>
        <div className="ql-snapshots">{editing?order.map((orig,index)=><div className="ql-line" key={orig}><Glyph kind={initial.members[orig].kind} small/><span className="ql-grow">{initial.members[orig].title}</span>
          <Button icon={ArrowUp} label="上移成员" tone="ghost tiny" disabled={index===0} onClick={()=>changeOrder(index,index-1)}/>
          <Button icon={ArrowDown} label="下移成员" tone="ghost tiny" disabled={index===order.length-1} onClick={()=>changeOrder(index,index+1)}/>
          <Button icon={X} label="移除组合成员" tone="ghost tiny" onClick={()=>reorder(order.filter(k=>k!==orig))}/></div>):data.picks.map((p,i)=><div key={i} className="ql-line"><Glyph kind={p.kind} small/>{p.title}</div>)}</div>
        <small>保存时保留所选内容的快照。原条目修改或删除后仍可使用。</small></div>}
      {data.source&&<small>来源 · {sourceLabel(data.source)} {data.source.name||''}</small>}
      {data.kind==='skill'&&<div className="ql-info">可跨项目复用说明文字。不会安装、执行或复制技能附带的脚本。</div>}
      <label className="ql-field"><span>搜索别名</span><input aria-label="搜索别名" value={data.tags} onChange={e=>put('tags',e.target.value)} placeholder="多个别名用逗号分隔"/></label>
      {current&&<CheckBox checked={data.pins.includes(current.id)} onChange={value=>pin(current.id,value)}>固定到当前项目「{current.name}」</CheckBox>}
      {!editing&&!isBundle&&(bundles.length>0||filter)&&<div className="ql-field">
        <span>同时加入已有组合</span>
        {bundles.length===100||filter?<SearchBox value={filter} set={q=>{setFilter(q);setDestination('')}} placeholder="查找组合名称"/>:null}
        <Select label="同时加入已有组合" placeholder="仅保存当前收藏" options={bundles} value={destination} onChange={setDestination}/>
      </div>}
      {!!pinOptions.length&&<details className="ql-fold"><summary>同时固定到其他项目 · {data.pins.filter(k=>k!==view.workspace).length}</summary><div className="ql-choices">{pinOptions.map(p=><CheckBox key={p.id} checked={data.pins.includes(p.id)} onChange={v=>pin(p.id,v)}>{p.name}</CheckBox>)}</div></details>}
      {hasSecret&&<div className="ql-alert"><CheckBox checked={sensitive} onChange={allowSensitive}>内容疑似包含敏感信息。我已查看并确认保存在本机。</CheckBox></div>}
    </div>
    <div className="ql-foot">
      {!isBundle&&<Button tone="ghost" icon={Upload} disabled={working} onClick={()=>run(async()=>{
        const file=await chooseFile();if(!file)return
        const imported=await fromFile(file,bridge,data.kind)
        set(prev=>({...prev,title:prev.title||imported.title,body:imported.body,source:imported.source}))
        allowSensitive(false)
      })}>导入文件</Button>}
      <span className="ql-space"/>
      <Button tone="ghost" onClick={exit}>取消</Button><Button tone="primary" icon={working?LoaderCircle:Check} disabled={working} onClick={()=>run(submit)}>保存</Button>
    </div>
  </>
}
export function FolderEditor({view,bridge,run,working,back,after}){
  const [original,select]=useState(''),[name,set]=useState('')
  const change=async op=>{
    const result=await bridge.call('category',{op,path:original||cleanCategory(name),to:name,revision:view.rev})
    bridge.refreshed();after(result)
  }
  return <>
    <Back title="分类管理" onBack={back}/>
    <div className="ql-scroll ql-form">
      <label className="ql-field"><span>选择分类</span>
        <Select label="选择要编辑的分类" placeholder="＋ 创建分类" value={original} options={view.folders} onChange={target=>{select(target);set(target)}}/>
      </label>
      <label className="ql-field"><span>{original?'新路径':'分类路径'}</span><input value={name} onChange={e=>set(e.target.value)} placeholder="项目资料 / 订单 / 接口文档"/></label>
      <p className="ql-muted">可使用 / 分隔层级。重命名或移动分类会同时更新其子分类与其中的资源。只能删除空分类。</p>
      <div className="ql-folder-tree">{view.folders.map(f=><button type="button" key={f} style={{paddingInlineStart:10+12*(f.split('/').length-1)}} aria-pressed={f===original} onClick={()=>{select(f);set(f)}}><FolderOpen size={15}/>{f.split('/').at(-1)}</button>)}</div>
    </div>
    <div className="ql-foot">{original&&<Button tone="danger ghost" disabled={working} icon={Trash2} onClick={()=>run(()=>change('remove'))}>删除空分类</Button>}<span className="ql-space"/><Button disabled={working||!name.trim()||name===original} tone="primary" icon={Check} onClick={()=>run(()=>change(original?'rename':'create'))}>{original?'保存变更':'创建分类'}</Button></div>
  </>
}
export function Sources({bridge,view,back,choose,run,working}){
  const [tab,change]=useState('skills'),[project,pick]=useState(view.workspace||view.projects[0]?.id||''),[flow,switchFlow]=useState(''),[flows,setFlows]=useState([]),[resources,load]=useState(null),[q,set]=useState(''),[error,fail]=useState('')
  useEffect(()=>{let live=true;bridge.rpc('list').then(list=>{if(live){const rows=list.filter(x=>!x.archived);setFlows(rows);switchFlow(rows[0]?.id||'')}}).catch(e=>fail(e.message));return()=>{live=false}},[])
  useEffect(()=>{
    let active=true;load(null);fail('')
    const source=tab==='skills'?project:flow
    if(!source){load([]);return}
    bridge.call('resources',tab==='skills'?{workspace:project}:{flow}).then(data=>{
      if(!active)return
      load(tab==='skills'?data:[...data.blocks.map(s=>({...s,kind:'prompt'})),...data.skills.map(s=>({...s,kind:'skill'})),...data.projects.map(s=>({...s,kind:'project'}))])
    }).catch(e=>{if(active){fail(e.message);load([])}})
    return()=>{active=false}
  },[tab,project,flow])
  const hits=(resources||[]).filter(r=>[r.name,r.title,r.description,r.id,r.body].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
  return <>
    <Back title="从已有资源收藏" onBack={back}/>
    <div className="ql-scroll ql-form">
      <div className="ql-types"><button aria-pressed={tab==='skills'} onClick={()=>change('skills')}>DSH 技能</button><button aria-pressed={tab==='flows'} onClick={()=>change('flows')}>已保存的工作流</button></div>
      {tab==='skills'?<Select label="来源项目" value={project} options={view.projects} onChange={pick}/>:<Select label="来源工作流" value={flow} options={flows} onChange={switchFlow}/>}
      <SearchBox value={q} set={set} placeholder="搜索已有资源"/>
      {error&&<div className="ql-alert">{error}</div>}
      {!resources?<p className="ql-muted">正在加载…</p>:!hits.length?<Empty icon={Layers3} title="没有匹配的内容" subtitle={tab==='skills'?'请确认来源工作区和技能调用策略。':'请选择一份已保存的工作流。'}/>:<div className="ql-choices">{hits.map(r=><button type="button" disabled={working} className="ql-source" key={(r.kind||'skill')+r.id} onClick={()=>run(async()=>{
        if(tab==='skills'){
          const data=await bridge.call('skill',{workspace:project,id:r.id})
          choose(typedResource('skill',data.name,data.content,{source:{type:'skill',name:data.name,workspace:project,revision:data.revision,provider:r.provider}}))
        }else choose(typedResource(r.kind,r.title,r.body,{source:{type:'flow',name:r.title,flow}}))
      })}><Glyph kind={r.kind||'skill'}/><div><b>{r.title||r.name}</b><small>{shortened(r.description||r.body,80)}</small></div><ChevronRight size={14}/></button>)}</div>}
    </div>
  </>
}
