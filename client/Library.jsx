import React,{useEffect,useState,useSyncExternalStore,useRef,useMemo,useCallback} from 'react'
import {LibraryBig,PanelRightOpen,PanelRightClose,Plus,Search,SquareCheck,Check,Quote,Pin,PinOff,FileText,FolderOpen,RotateCcw,Trash2,FileDown,Copy,ArrowUpRight,ArrowUp,ArrowDown,X,Star,Clock3,Layers3,FolderGit2,MessagesSquare,Boxes,ChevronRight,ChevronDown,Eye,CheckCheck,ClipboardPaste,Braces,BookmarkPlus,Archive,SquarePen,Bookmark,FileUp,RefreshCw,Settings2,ArrowLeft,CornerDownLeft,MoreHorizontal,Undo2,TextSelect,BookOpen,ArrowRight,FolderTree} from 'lucide-react'
import {LIB_KINDS,MAX_PICKS,MAX_QUOTE,pickKey,autoTitle,typedResource,fieldsOf,fillFields,paragraphs,shortened,sourceLabel,isSensitive} from '../shared/library.mjs'
import {Button,Back,CheckBox,Glyph,Select,SearchBox,Highlight,Empty,ItemEditor,Sources,FolderEditor,kindList,toPick,blankItem} from './library-ui.jsx'
import {chooseFile,fromFile,exportResource} from './library-files.mjs'
const initialView={items:[],projects:[],folders:[],counts:{},total:0,workspace:'',active:'',rev:-1}
const filters=[['all','全部'],['prompt','提示词'],['skill','Skill'],['project','关联项目'],['doc','文档'],['clip','片段'],['bundle','组合']]
const sortOptions=[['home','项目常用'],['all','全部收藏'],['knowledge','聊天收藏'],['recent','最近使用'],['trash','回收站']]
const date=x=>new Date(x).toLocaleDateString('zh-CN',{month:'short',day:'numeric'})
const modeLabels={quote:'引用到当前聊天',insert:'插入可编辑原文',new:'放入新聊天',copy:'复制内容'}
const refMime='application/x-dsh-flow-message'
const defaultScreen={type:'list'}
function PromptConfirm({prepared,mode,workspace,back,approve,working}){
  const [draft,write]=useState(prepared.text),[values,fill]=useState({}),[dest,choose]=useState(workspace.workspace)
  const fields=fieldsOf(draft)
  const [allow,accept]=useState(false)
  let filled=''
  try{filled=fillFields(draft,values)}catch{}
  const secret=isSensitive(filled||draft)||Object.values(values).some(v=>isSensitive(v))
  return <>
    <Back title={modeLabels[mode]} onBack={back}/>
    <div className="ql-scroll ql-form">
      {mode==='new'&&<div className="ql-field"><span>目标工作区</span><Select label="目标工作区" placeholder="选择新聊天所在项目" options={workspace.projects} value={dest} onChange={choose}/></div>}
      {fields.map(k=><label key={k} className="ql-field"><span>{k}</span><input placeholder={'填写'+k} value={Object.hasOwn(values,k)?values[k]:''} onChange={e=>{fill(v=>({...v,[k]:e.target.value}));accept(false)}}/></label>)}
      <label className="ql-field"><span>本次内容 <small>· {draft.length.toLocaleString()} 字符</small></span>
        <textarea aria-label="本次内容" rows={10} value={draft} onChange={e=>{write(e.target.value);accept(false)}}/></label>
      <small>修改只对这次草稿生效，不会改动收藏。{mode!=='copy'?'需由你在聊天中发送。':''}</small>
      {filled.length>MAX_QUOTE&&<div role="alert" className="ql-alert">内容超过 64,000 字符，请精简后重试。</div>}
      {secret&&<div className="ql-alert"><CheckBox checked={allow} onChange={accept}>内容可能含有敏感信息，已确认可以使用。</CheckBox></div>}
    </div>
    <div className="ql-foot"><Button tone="ghost" onClick={back}>取消</Button><span className="ql-space"/><Button icon={CornerDownLeft} tone="primary" disabled={working||!filled.trim()||filled.length>MAX_QUOTE||secret&&!allow||mode==='new'&&!dest} onClick={()=>approve(draft,values,dest)}>{modeLabels[mode]}</Button></div>
  </>
}
function Detail({row,studio,back,query,reference}){
  const {bridge,view,go,use,toggle,pinned,picks,run,working,archive}=studio
  const matching=reference?.id===row.id&&reference.stamp===row.stamp
  const point=matching&&Number.isInteger(reference.section)?reference.section:null
  const [page,more]=useState(Math.max(18,(point||0)+1)),[term,search]=useState('')
  const focus=useRef(null)
  useEffect(()=>{if(focus.current)focus.current.scrollIntoView({block:'nearest'})},[point])
  const [selected,mark]=useState([])
  const blocks=useMemo(()=>paragraphs(row.body),[row])
  const parts=blocks.map((text,i)=>({text,i})).filter(v=>v.text.toLowerCase().includes(term.trim().toLowerCase()))
  const ref=toPick(row)
  const chooseText=e=>{
    const text=window.getSelection()?.toString()?.trim()
    const range=window.getSelection()
    if(text&&range?.anchorNode&&e.currentTarget.contains(range.anchorNode)&&e.currentTarget.contains(range.focusNode))mark([text])
  }
  const isDoc=row.kind==='doc'
  const start=()=>go({type:'edit',item:row})
  return <>
    <Back title={LIB_KINDS[row.kind]+'详情'} onBack={back}>
      {!row.archived&&bridge.links&&<Button tone="ghost link mini" icon={Layers3} label="添加到会话上下文" onClick={()=>bridge.links.reveal(studio.sid,'context',{type:'library',id:row.id,section:point})}>会话上下文</Button>}
      {!row.archived&&<Button tone="ghost tiny" icon={SquarePen} label="编辑收藏" onClick={start}/>}
      <Button tone="ghost tiny" icon={FileDown} label="导出 Markdown" onClick={()=>exportResource(row)}/>
    </Back>
    <div className="ql-scroll ql-detail">
      <div className="ql-line"><Glyph kind={row.kind}/><strong className="ql-grow">{row.title}</strong>
        {!row.archived&&view.workspace&&<Button tone={row.pins.includes(view.workspace)?'ghost link':'ghost'} icon={row.pins.includes(view.workspace)?PinOff:Pin} label={row.pins.includes(view.workspace)?'从此项目取消固定':'固定到此项目'} onClick={()=>pinned(row,true)}/>}</div>
      <div className="ql-meta">{[row.category||'未分类',...row.tags,row.chars.toLocaleString()+' 字符',date(row.updated)].join(' · ')}</div>
      {reference&&reference.id===row.id&&!matching&&<div className="ql-alert">此收藏已经变更。请核对当前版本并重新选择需要的内容。</div>}
      {row.source&&<div className="ql-source-line"><span>{[sourceLabel(row.source),row.source.name,view.projects.find(p=>p.id===row.source.workspace)?.name].filter(Boolean).join(' · ')}</span>
        {row.source.sessionId&&<Button tone="ghost link mini" icon={ArrowUpRight} onClick={()=>run(()=>bridge.openOriginal(row.source.sessionId))}>原会话</Button>}</div>}
      {row.source?.format==='link'&&/^https?:\/\/[^\s]+$/i.test(row.body)&&<div className="ql-line">
        <Button tone="plain mini" icon={Copy} onClick={()=>run(async()=>{await navigator.clipboard.writeText(row.body);bridge.toast('已复制链接')})}>复制链接</Button>
        <small>已保存网址，未抓取网页正文。</small>
      </div>}
      {row.members&&<div className="ql-snapshots">{row.members.map((m,i)=><div key={i} className="ql-line"><Glyph kind={m.kind} small/><span>{m.title}</span></div>)}<small>保存时的内容快照</small></div>}
      {isDoc&&<SearchBox value={term} set={t=>{search(t);more(18)}} placeholder="查找文档段落"/>}
      {selected.length>0&&!row.archived&&<div className="ql-between ql-sticky"><span className="ql-muted">已选 {selected[0].length} 字符</span><Button icon={Quote} tone="soft" onClick={()=>studio.literal(row.title,selected[0])}>引用选中文字</Button></div>}
      {isDoc?<div onMouseUp={chooseText}>{parts.slice(0,page).map(({text,i})=>{
        const p=toPick(row,i),active=picks.some(x=>pickKey(x)===pickKey(p))
        return <div key={i} className={'ql-part'+(point===i?' sl-original':'')} ref={point===i?focus:null}><div className="ql-between"><small>第 {i+1} 段{point===i?' · 此会话曾引用':''}</small>
          {!row.archived&&<span className="ql-line"><Button tone={'mini ghost '+(active?'link':'')} icon={active?Check:Plus} onClick={()=>toggle(p)}>{active?'已选':'多选'}</Button>
            {bridge.links&&<Button tone="mini ghost link" label={'设置第 '+(i+1)+' 段会话上下文'} icon={Layers3} onClick={()=>bridge.links.reveal(studio.sid,'context',{type:'library',id:row.id,section:i})}/>}
            <Button tone="mini soft" onClick={()=>use([p],'quote')}>引用此段</Button></span>}</div>
          <pre><Highlight text={text} query={term||query}/></pre></div>})}
        {parts.length>page&&<Button tone="ghost link" onClick={()=>more(v=>v+30)}>加载后续段落</Button>}
        {!parts.length&&<p className="ql-muted">未找到匹配的段落。</p>}</div>:<pre className="ql-text" onMouseUp={chooseText}><Highlight text={row.body} query={query}/></pre>}
      {!row.archived&&<div className="ql-row-tools">
        <Button tone="ghost" icon={Copy} onClick={()=>use([ref],'copy')}>复制</Button>
        {row.kind!=='bundle'&&<Button tone="ghost" icon={Boxes} onClick={()=>go({type:'append',picks:[ref]})}>加入组合</Button>}
        <Button tone="ghost danger" icon={Trash2} onClick={()=>archive(row)}>移入回收站</Button>
      </div>}
    </div>
    <div className="ql-foot">
      {row.archived?<><Button tone="danger ghost" onClick={()=>go({type:'purge',item:row})}>彻底删除</Button><span className="ql-space"/><Button tone="primary" icon={RotateCcw} onClick={()=>archive(row)}>恢复</Button></>:<>
        <Button tone="ghost" icon={ArrowUpRight} onClick={()=>use([ref],'new')}>新聊天</Button>
        <span className="ql-space"/><Button tone="plain" onClick={()=>use([ref],'insert')}>插入原文</Button>
        <Button tone="primary" icon={Quote} onClick={()=>use([ref],'quote')}>{isDoc?'引用全文':'引用'}</Button></>}
    </div>
  </>
}
function AddMenu({bridge,studio,back,sid,choose}){
  const {go,run,view}=studio
  const current=bridge.readDraft(sid)
  const items=[
    [Braces,'新建提示词','保存常用指令，支持可填占位符',()=>choose(blankItem())],
    [FileText,'新建文档','手动编写、粘贴正文或添加分类',()=>choose(blankItem('doc'))],
    [FileUp,'导入本地文档','Markdown、文本、DOCX、PDF 等',()=>run(async()=>{const f=await chooseFile();if(f)choose(await fromFile(f,bridge))})],
    [Layers3,'从 Skill 或工作流收藏','从任一工作区选择技能或复用已有提示词',()=>go({type:'sources'})],
    [FolderGit2,'关联项目','记录项目关系、接口、调用链或联调注意事项',()=>choose(blankItem('project'))],
    [ClipboardPaste,'保存当前草稿',current.trim()?shortened(current,60):'先在当前输入框填写内容',()=>choose(typedResource('prompt',autoTitle(current),current,{source:{type:'draft',sessionId:sid,workspace:view.active}})),!current.trim()],
    [Boxes,'新建上下文组合','一次保存多个资源，以后整组取用',()=>studio.beginCombo()],
    [FolderTree,'管理分类','新建、重命名、移动或删除空分类',()=>go({type:'folders'})]
  ]
  return <><Back title="新增收藏" onBack={back}/><div className="ql-scroll ql-menu-list">
    {items.map(([Icon,title,desc,action,disabled])=><button key={title} type="button" className="ql-source" onClick={action} disabled={disabled}>
      <span className="ql-glyph ql-prompt"><Icon size={16}/></span><span className="ql-grow"><b>{title}</b><small>{desc}</small></span><ChevronRight size={14}/>
    </button>)}
  </div></>
}
function Append({studio,selected,back}){
  const [data,load]=useState([]),[term,search]=useState(''),[failed,fail]=useState(null)
  const [replace,askReplace]=useState(null)
  const {bridge,run,working}=studio
  useEffect(()=>{let live=true;bridge.call('query',{kind:'bundle',filter:'all',limit:100,q:term}).then(v=>{if(live)load(v.items)}).catch(e=>fail(e.message));return()=>{live=false}},[term])
  return <><Back title="加入已有组合" onBack={back}/><div className="ql-scroll ql-form"><SearchBox value={term} set={search} placeholder="搜索组合"/>
    {failed&&<div className="ql-alert">{failed}</div>}
    {replace&&<div className="ql-info"><div>「{replace.title}」已有部分旧版内容，要更新其中的对应快照吗？<div className="ql-row-tools">
      <Button tone="plain" onClick={()=>askReplace(null)}>取消</Button>
      <Button tone="primary" onClick={()=>run(()=>studio.save({...replace,appendPicks:selected,updateSnapshot:true}))}>更新快照并加入</Button></div></div></div>}
    {data.map(r=><button type="button" disabled={working} className="ql-source" key={r.id} onClick={()=>run(async()=>{
      const x=await bridge.call('read',{id:r.id})
      if(x.members.some(m=>selected.some(s=>s.id===m.id&&s.section===m.section&&s.stamp!==m.stamp))){askReplace(x);return}
      await studio.save({...x,appendPicks:selected})
    })}><Glyph kind="bundle"/><span className="ql-grow"><b>{r.title}</b><small>{r.category||'未分类'} · {r.chars} 字符</small></span><Plus size={16}/></button>)}
    {!data.length&&<p className="ql-muted">没有匹配的组合，可以直接保存为新组合。</p>}
    <Button tone="soft" icon={Plus} onClick={()=>studio.bundle(selected)}>另存为新组合</Button>
  </div></>
}
function PickTray({studio,expand=false}){
  const {picks,bridge,sid,toggle,use,bundle,go}=studio
  const [show,open]=useState(expand)
  if(!picks.length)return null
  const allowBundle=!picks.some(p=>p.kind==='bundle')
  function shift(i,to){
    const list=picks.slice();list.splice(to,0,list.splice(i,1)[0]);bridge.pick(sid,list)
  }
  return <div className="ql-tray">
    <div className="ql-between"><button type="button" className="ql-tray-title" onClick={()=>open(!show)}><ChevronDown size={14} style={{transform:show?'rotate(180deg)':''}}/>已选 {picks.length} 项</button>
      <div className="ql-line"><Button icon={X} tone="mini ghost" onClick={()=>bridge.pick(sid,[])}>清空</Button></div></div>
    {show&&<div className="ql-tray-list">{picks.map((p,i)=><div key={pickKey(p)} className="ql-line"><Glyph kind={p.kind} small/><span className="ql-grow">{p.title}</span>
      <Button label="上移选择" icon={ArrowUp} disabled={!i} tone="tiny ghost" onClick={()=>shift(i,i-1)}/>
      <Button label="下移选择" icon={ArrowDown} disabled={i===picks.length-1} tone="tiny ghost" onClick={()=>shift(i,i+1)}/>
      <Button label={'取消选择 '+p.title} icon={X} tone="tiny ghost" onClick={()=>toggle(p)}/></div>)}</div>}
    <div className="ql-row-tools">
      {allowBundle&&<Button icon={Boxes} tone="soft" onClick={()=>bundle(picks)}>保存组合</Button>}
      {allowBundle&&<Button icon={Plus} tone="ghost" label="加入已有组合" onClick={()=>go({type:'append',picks})}/>}
      <Button icon={ArrowUpRight} label="多选内容带入新聊天" tone="ghost" onClick={()=>use(picks,'new')}/>
      <span className="ql-space"/><Button tone="plain" onClick={()=>use(picks,'insert')}>插入</Button>
      <Button tone="primary" onClick={()=>use(picks,'quote')}>引用所选</Button>
    </div>
  </div>
}
function List({studio,quick,query,search,filter,filterBy,kind,chooseKind,category,categorize,multi,multiMode,limit,more,refresh,keyboard,setKeyboard}){
  const {bridge,sid,go,view,working,run,use,toggle,pinned,picks,archive}=studio
  const recent=bridge.recentSelection(sid).filter(p=>p.kind!=='bundle')
  const workspace=view.projects.find(w=>w.id===view.workspace)
  const trash=filter==='trash',active=filter==='home'&&!query&&view.total>0
  const clickRow=item=>trash?studio.inspect(item):multi?toggle(toPick(item)):item.chars>63000?studio.inspect(item):use([toPick(item)],'quote')
  const list=useRef(),pendingEnter=useRef(null)
  useEffect(()=>{
    if(!studio.loading&&pendingEnter.current!==null){
      const requested=pendingEnter.current;pendingEnter.current=null
      if(requested===query&&view.items.length&&!working)clickRow(view.items[Math.max(0,keyboard)]||view.items[0])
    }
  },[studio.loading,view])
  function keydown(e){
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      const i=Math.max(0,Math.min(view.items.length-1,keyboard+(e.key==='ArrowDown'?1:-1)))
      setKeyboard(i);list.current?.querySelectorAll('.ql-result')?.[i]?.scrollIntoView({block:'nearest'})
    }
  }
  return <>
    <div className="ql-top">
      <div className="ql-between">
        <div className="ql-line"><LibraryBig size={18} className="ql-accent"/><h2>{quick?'项目常用库':'快捷收藏夹'}</h2></div>
        <div className="ql-line">
          <Button tone="ghost tiny" icon={RefreshCw} label="刷新收藏" disabled={working} onClick={refresh}/>
          {quick&&<Button tone="ghost tiny" icon={PanelRightOpen} label="在右侧打开收藏夹" onClick={()=>run(()=>bridge.right(sid))}/>}
          {quick&&bridge.links&&<Button tone="ghost tiny" icon={Layers3} label="查看关联编排" onClick={()=>bridge.links.reveal(sid,'flows')}/>}
          <Button tone="soft" icon={Plus} onClick={()=>go({type:'add'})}>新增</Button>
          {quick&&<Button icon={X} label="关闭常用库" tone="ghost tiny" onClick={bridge.close}/>}
        </div>
      </div>
      <div className="ql-search-row">
        <SearchBox value={query} set={q=>{pendingEnter.current=null;search(q)}} auto={quick} onKeyDown={keydown} onEnter={()=>{
          if(studio.loading){pendingEnter.current=query;return}
          const row=view.items[Math.max(keyboard,0)];if(row&&!working)clickRow(row)
        }}/>
        <Button tone={'plain '+(multi?'picked':'')} label={multi?'结束多选':'多选资源'} icon={SquareCheck} aria-pressed={multi} onClick={()=>multiMode(!multi)}/>
      </div>
      <div className="ql-tabs">{filters.map(([k,t])=><button key={k} type="button" aria-pressed={kind===k} onClick={()=>chooseKind(k)}>{t}</button>)}</div>
    </div>
    <div className="ql-sub">
      <div className="ql-line ql-filter">
        <Select label="收藏范围" value={filter} onChange={filterBy} options={sortOptions}/>
        <Select label="按分类筛选" placeholder="所有分类" options={[['@none','未分类'],...view.folders.map(f=>[f,f])]} value={category} onChange={categorize}/>
        <Button icon={FolderTree} label="管理分类" tone="ghost tiny" onClick={()=>go({type:'folders'})}/>
      </div>
      {view.projects.length>0&&<div className="ql-project">
        <FolderGit2 size={14}/><Select label="切换项目常用列表" placeholder={view.workspace?undefined:'请选择项目'} value={view.workspace} options={view.projects} onChange={studio.switchProject}/>
        <span>{view.workspace!==view.active?'浏览其他项目':!view.active?'未绑定':'当前项目'}</span>
      </div>}
      {view.workspace&&view.active!==view.workspace&&<small>引用仍将写入当前聊天，不会自动切换项目。</small>}
    </div>
    <div ref={list} className="ql-scroll ql-results" aria-busy={studio.loading}>
      {studio.loading&&view.rev<0?<p className="ql-muted">正在打开收藏夹…</p>:<>
      {!quick&&bridge.links&&<details className="ql-kb-hint">
        <summary>用聊天管理知识库</summary>
        <p>对 DSH 说「把刚才的文档存到知识库，分类为技术方案」，或右键每轮回复下方的文档和链接。</p>
        <p>也可以说「查找知识库里的退款资料」或「把知识库的《退款流程》移到接口文档」。链接只保存网址。</p>
        <Button tone="ghost mini link" onClick={()=>{search('');chooseKind('all');categorize('');filterBy('knowledge')}}>查看聊天收藏</Button>
      </details>}
      <div className="ql-heading"><span>{trash?'回收站':filter==='knowledge'?'聊天收藏':filter==='recent'?'最近使用':query?'搜索结果':active?'已固定到项目':filter==='home'?'项目常用':'全部收藏'} · {view.total}</span>
        {query&&filter==='home'?<small>全库搜索，项目常用优先</small>:!trash&&<small>{multi?'点选多项，再统一引用':'点标题引用 · 眼睛预览'}</small>}</div>
      {!view.items.length&&<Empty icon={query?Search:trash?Trash2:filter==='recent'?Clock3:Bookmark} title={query?'没有匹配的收藏':trash?'回收站为空':filter==='recent'?'还没有使用记录':filter==='home'?'这里还没有固定内容':'这里还没有收藏'} subtitle={query?'换个关键词，或给常用资源加一个好记的别名。':trash?'移除的收藏可在这里恢复。':filter==='home'?'把常用的提示词、文档或 Skill 固定到项目，新聊天里就能直接用。':'从对话中收藏，或手动添加。'}>
        {!trash&&<div className="ql-row-tools"><Button tone="soft" icon={Plus} onClick={()=>studio.newItem(kind)}>手动添加</Button>
          {filter!=='all'&&<Button tone="plain" onClick={()=>filterBy('all')}>看全部收藏</Button>}</div>}
      </Empty>}
      {view.items.map((item,i)=>{
        const p=toPick(item),checked=picks.some(x=>pickKey(x)===pickKey(p))
        return <div className={'ql-result '+(keyboard===i?'focus ':'')+(checked?'is-picked':'')} key={item.id}>
          <button type="button" className="ql-entry" aria-label={(trash?'查看已删除 ':multi?'选择 ':'引用 ')+item.title} aria-pressed={multi?checked:undefined} onClick={()=>clickRow(item)}>
            {multi&&!trash?<span className={'ql-box '+(checked?'on':'')}>{checked&&<Check size={14}/>}</span>:<Glyph kind={item.kind}/>}
            <span className="ql-grow">
              <span className="ql-item-name"><Highlight text={item.title} query={query}/></span>
              <small><Highlight text={[item.source?.format==='link'?'链接':'',item.category||LIB_KINDS[item.kind],item.preview].filter(Boolean).join(' · ')} query={query}/></small>
            </span>
          </button>
          <div className="ql-line ql-item-actions">
            {trash?<Button icon={RotateCcw} tone="ghost tiny" label={'恢复 '+item.title} onClick={()=>archive(item)}/>:<>
              {view.workspace&&<Button icon={item.pinned?PinOff:Pin} tone={'ghost tiny '+(item.pinned?'link':'')} aria-pressed={item.pinned} label={(item.pinned?'取消固定 ':'固定到项目 ')+item.title} onClick={()=>pinned(item)}/>}
              <Button tone="ghost tiny" icon={ClipboardPaste} label={'插入原文 '+item.title} onClick={()=>use([p],'insert')}/>
            </>}
            <Button icon={Eye} tone="ghost tiny" label={'预览 '+item.title} onClick={()=>studio.inspect(item)}/>
          </div>
        </div>
      })}
      {view.total>view.items.length&&<Button tone="ghost link" className="ql-load" onClick={()=>more(Math.min(limit+25,view.total))}>再看 {Math.min(25,view.total-view.items.length)} 条</Button>}
      {!trash&&!multi&&recent.length>0&&!picks.length&&<button type="button" className="ql-recent" onClick={()=>{bridge.pick(sid,recent);multiMode(true)}}><Boxes size={15}/>回选本会话用过的 {recent.length} 项，整理为组合<ChevronRight size={14}/></button>}
      </>}
    </div>
    {picks.length>0&&!trash?<PickTray studio={studio}/>:<div className="ql-foot ql-library-foot">
      {trash?<small>移入回收站不影响已经保存的组合快照。</small>:<>
        <Button icon={Braces} tone="ghost link" onClick={()=>studio.newItem('prompt')}>写提示词</Button>
        <Button icon={FileUp} tone="ghost" onClick={()=>studio.importFile()}>导入文档</Button>
        <span className="ql-space"/>{quick?<small>只放入草稿</small>:<Button icon={Settings2} tone="ghost tiny" label="收藏夹选项" onClick={()=>go({type:'settings'})}/>}
      </>}
    </div>}
  </>
}
export function Library({bridge,sid,quick=false,initial=null,settings}){
  const shared=useSyncExternalStore(bridge.subscribe,bridge.snapshot,bridge.snapshot)
  const surface=quick?'quick':'side'
  const cache=data=>bridge.keepEditor(sid,surface,data)
  const [screen,go]=useState(()=>{
    const restore=bridge.recallEditor(sid,surface)
    if(initial?.edit)return {type:'edit',item:initial.edit}
    if(restore)return {type:'edit',item:restore.initial,restore}
    return defaultScreen
  })
  useEffect(()=>{
    if(!initial?.resource)return
    let live=true
    bridge.call('read',{id:initial.resource.id}).then(row=>{
      if(live)go({type:'detail',item:row})
    }).catch(e=>{if(live)fail(e.message)})
    return()=>{live=false}
  },[initial?.resource?.id])
  const [view,show]=useState(initialView),[query,search]=useState(''),[filter,filterBy]=useState(!quick&&bridge.links?'all':'home')
  const [workspace,switchProject]=useState(''),[kind,chooseKind]=useState('all'),[category,categorize]=useState('')
  const multi=bridge.isMulti(sid),multiMode=on=>bridge.multiMode(sid,on)
  const [drag,dragging]=useState(false),[limit,more]=useState(25)
  const [keyboard,setKeyboard]=useState(-1),[loading,load]=useState(true),[working,work]=useState(false),[error,fail]=useState('')
  const busy=useRef(false),alive=useRef(true),ticket=useRef(0)
  const libraryRoot=useRef(null)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const picks=bridge.picks(sid)
  const back=()=>{go(defaultScreen);fail('')}
  const run=async fn=>{
    if(busy.current)return
    busy.current=true;work(true);fail('')
    try{return await fn()}catch(e){if(alive.current)fail(e?.message||String(e));else bridge.toast(e?.message||String(e),true)}
    finally{busy.current=false;if(alive.current)work(false)}
  }
  useEffect(()=>{setKeyboard(-1);more(25)},[filter,kind,query,category,workspace])
  useEffect(()=>{
    const seq=++ticket.current;load(true)
    const fetch=async()=>{
      try{
        const scope=filter==='home'?(query.trim()?'all':'pinned'):filter
        const opts={sessionId:sid,workspace,filter:scope,kind,category,q:query,limit:Math.min(limit,100)}
        const data=await bridge.call('query',opts)
        for(let offset=100;offset<Math.min(limit,data.total);offset+=100){
          if(ticket.current!==seq)return
          const next=await bridge.call('query',{...opts,offset,limit:Math.min(100,limit-offset)})
          if(next.rev!==data.rev){bridge.refreshed();return}
          data.items.push(...next.items)
        }
        if(seq===ticket.current&&alive.current){show(data);load(false)}
      }catch(e){if(alive.current&&seq===ticket.current){fail(e.message);load(false)}}
    }
    const t=setTimeout(fetch,query?110:0)
    return()=>{clearTimeout(t);if(ticket.current===seq)ticket.current++}
  },[query,filter,kind,category,workspace,shared.revision,limit,sid])
  useEffect(()=>{
    if(screen.type!=='list'||view.rev<0)return
    let live=true,reading=false
    const timer=setInterval(async()=>{
      if(reading||busy.current||document.visibilityState!=='visible'||!libraryRoot.current?.getClientRects().length)return
      reading=true
      try{
        const rev=await bridge.call('revision')
        if(live&&rev!==view.rev)bridge.refreshed()
      }catch{}finally{reading=false}
    },2000)
    return()=>{live=false;clearInterval(timer)}
  },[screen.type,view.rev,bridge])
  useEffect(()=>{
    const onFocus=()=>{if(document.visibilityState!=='hidden')bridge.refreshed()}
    window.addEventListener('focus',onFocus)
    return()=>window.removeEventListener('focus',onFocus)
  },[])
  const inspect=row=>run(async()=>go({type:'detail',item:await bridge.call('read',{id:row.id,archived:row.archived})}))
  const choose=item=>{
    const preset=category==='@none'?'':category
    if(!item.id&&preset&&!item.category)item={...item,category:preset}
    go({type:'edit',item});fail('')
  }
  const toggle=p=>{bridge.toggle(sid,p);multiMode(true)}
  const bundle=selected=>{
    if(!selected.length)throw Error('请先选择资源')
    choose(typedResource('bundle',shortened(selected.map(s=>s.title).join(' + '),52),'',{picks:selected}))
  }
  const beginCombo=()=>{back();multiMode(true);filterBy('all');chooseKind('all');search('');categorize('');bridge.toast('选择要保存的资源，再点「保存组合」')}
  function newItem(key){
    if(key==='bundle')beginCombo()
    else choose(blankItem(key==='all'?'prompt':key))
  }
  const save=async(item,destination)=>{
    const result=await bridge.call('save',{item,bundle:destination})
    if(screen.type==='edit')cache(null)
    if(result.kind==='bundle')multiMode(false)
    bridge.updated(result)
    search('');chooseKind('all');categorize('')
    filterBy(result.pins.includes(view.workspace)?'home':'all')
    back();bridge.toast('已保存「'+shortened(result.title,30)+'」'+(destination?'并加入组合':''))
  }
  const pinned=(item,details=false)=>run(async()=>{
    const on=!item.pins.includes(view.workspace)
    const next=await bridge.call('pin',{id:item.id,version:item.version,workspace:view.workspace,on})
    bridge.updated({...item,...next})
    if(details)go({type:'detail',item:{...item,...next}})
    bridge.toast(on?'已固定到项目，新聊天可用':'已取消固定，原内容保留在全部收藏')
  })
  const archive=item=>run(async()=>{
    await bridge.call(item.archived?'restore':'archive',{id:item.id,version:item.version})
    bridge.forget(item.id);bridge.refreshed();back()
    if(item.archived)filterBy('all')
    bridge.toast(item.archived?'已恢复收藏':'已移入回收站，可以恢复')
  })
  const perform=async(prepared,mode,review=false,captured=null)=>{
    if(!captured&&['quote','insert'].includes(mode))captured=bridge.capture(sid)
    const options={prepared,mode,sid,captured,workspace:view.active||view.workspace}
    if(review||fieldsOf(prepared.text).length||isSensitive(prepared.text)||prepared.text.length>9000||mode==='new'){
      go({type:'confirm',options});return
    }
    await bridge.put(options)
    if(!quick)back()
  }
  const use=(list,mode)=>run(async()=>{
    if(!list.length)return
    const target=['quote','insert'].includes(mode)?bridge.capture(sid):null
    const overlay=bridge.snapshot().overlay
    const resolved=await bridge.call('prepare',{picks:list,raw:mode==='insert'||mode==='copy'})
    if(!alive.current||quick&&bridge.snapshot().overlay!==overlay)return
    await perform(resolved,mode,false,target)
  })
  const literal=(title,text)=>run(()=>perform({title,text,items:[]},'quote',true))
  const importFile=file=>run(async()=>{const f=file||await chooseFile();if(f)choose(await fromFile(f,bridge))})
  const drop=e=>{
    const dt=e.dataTransfer
    e.preventDefault();e.stopPropagation();dragging(false)
    if(dt.files?.length){
      if(dt.files.length!==1)return fail('请一次导入一个文档，确认名称和分类。')
      return importFile(dt.files[0])
    }
    const ref=dt.getData(refMime)
    if(ref)return run(async()=>choose(await bridge.exact(JSON.parse(ref))))
    const text=dt.getData('text/plain').trim()
    if(text)choose(typedResource('clip',autoTitle(text),text,{source:{type:'selection',sessionId:sid}}))
  }
  const studio={bridge,sid,go,use,toggle,pinned,picks,run,working,view,loading,inspect,save,archive,bundle,beginCombo,newItem,importFile,literal,
    switchProject:id=>{switchProject(id);filterBy('home');search('');chooseKind('all');categorize('')}}
  const allowDrop=screen.type==='list'
  const controls={
    query,search,filter,filterBy:x=>{filterBy(x);search('');categorize('');chooseKind('all')},kind,chooseKind:k=>{chooseKind(k);if(filter==='home'&&k!=='all')filterBy('all');if(k==='all'&&filter!=='trash')categorize('')},
    category,categorize:v=>{categorize(v);if(v&&filter==='home')filterBy('all')},multi,multiMode,
    limit,more,refresh:bridge.refreshed,keyboard,setKeyboard
  }
  return <div ref={libraryRoot} className={'ql-lib '+(quick?'quick':'side')} data-library-session={sid}
    onDragOver={e=>{if(allowDrop&&[...e.dataTransfer.types].some(t=>['Files','text/plain',refMime].includes(t))){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';dragging(true)}}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))dragging(false)}} onDrop={allowDrop?drop:undefined}>
    {error&&<div className="ql-alert" role="alert">{error}<Button label="清除错误" tone="tiny ghost" icon={X} onClick={()=>fail('')}/></div>}
    {screen.type==='list'&&<List studio={studio} quick={quick} {...controls}/>}
    {screen.type==='add'&&<AddMenu studio={studio} bridge={bridge} sid={sid} back={back} choose={choose}/>}
    {screen.type==='edit'&&(view.rev>=0?<ItemEditor initial={screen.item} view={view} back={back} bridge={bridge} save={save} working={working} run={run} cache={cache} restore={screen.restore}/>:<Empty title="正在加载收藏库"/> )}
    {screen.type==='sources'&&<Sources bridge={bridge} view={view} back={back} choose={choose} run={run} working={working}/>}
    {screen.type==='folders'&&<FolderEditor view={view} bridge={bridge} run={run} working={working} back={back} after={v=>{back();categorize(v);filterBy('all');search('');chooseKind('all');bridge.toast('分类已更新')}}/>}
    {screen.type==='detail'&&<Detail row={screen.item} studio={studio} back={back} query={query} reference={initial?.resource}/>}
    {screen.type==='append'&&<Append studio={studio} selected={screen.picks} back={back}/>}
    {screen.type==='confirm'&&<PromptConfirm prepared={screen.options.prepared} mode={screen.options.mode} workspace={{...view,workspace:screen.options.workspace}} working={working} back={back} approve={(draft,values,dest)=>run(async()=>{
      const prepared={...screen.options.prepared,text:fillFields(draft,values)}
      await bridge.put({...screen.options,workspace:dest,prepared});back()
    })}/>}
    {screen.type==='settings'&&<><Back title="收藏夹选项" onBack={back}/><div className="ql-scroll ql-form">
      {settings&&<CheckBox checked={settings.auto()} onChange={v=>{settings.setAuto(v);bridge.refreshed()}}>切换聊天时自动打开右侧收藏夹</CheckBox>}
      <p>固定只影响项目常用列表。引用或插入后，内容才会进入草稿。</p>
      <Button icon={FolderTree} tone="plain" onClick={()=>go({type:'folders'})}>管理分类</Button>
      <Button icon={Trash2} tone="plain" onClick={()=>{back();controls.filterBy('trash')}}>打开回收站</Button>
      <small>收藏保存在本机。不会自动扫描、上传聊天记录。跨项目引用前请检查相关内容。</small>
    </div></>}
    {screen.type==='purge'&&<><Back title="彻底删除收藏" onBack={back}/><div className="ql-scroll ql-form">
      <p>确认彻底删除「{screen.item.title}」？此操作无法撤销。已保存组合中的独立快照仍保留。</p><div className="ql-line">
        <Button tone="plain" onClick={back}>取消</Button><Button tone="danger" onClick={()=>run(async()=>{
          await bridge.call('purge',{id:screen.item.id,version:screen.item.version,confirmTitle:screen.item.title});bridge.refreshed();back();bridge.toast('已彻底删除')
        })}>确认彻底删除</Button></div></div></>}
    {drag&&<div className="ql-drop"><FileUp size={22}/>放开以收藏，保存前可编辑</div>}
  </div>
}
export {refMime}
