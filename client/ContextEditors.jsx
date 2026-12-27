import React,{useEffect,useRef,useState} from 'react'
import {ArrowDown,ArrowDownToLine,ArrowUp,ChevronRight,Eye,FolderGit2,Layers3,LibraryBig,Plus,X} from 'lucide-react'
import {Button,CheckBox,Empty,Glyph,Highlight,SearchBox,Select} from './library-ui.jsx'
import {Sensitive} from './ContextPickers.jsx'
import {CONTEXT_LIMIT} from '../shared/context.mjs'
import {autoTitle,normalized} from '../shared/library.mjs'

const titleLimit=80
const noteLimit=1200
const viaLimit=5
const firstPage=12
const relations=[
  ['related','相关项目'],
  ['depends','起点依赖目标（上游）'],
  ['consumer','目标依赖起点（下游）'],
  ['peer','同级项目']
]

// Lookup is independent of the pane's mutation lock so a new scope can load
// while the request for the old scope is still in flight.
function useLookup(api,sid,method,workspace,visit=0){
  const [attempt,retry]=useState(0)
  const [result,setResult]=useState(null)
  const enabled=method!=='skills'||workspace!==undefined
  const key=JSON.stringify([sid,method,workspace,visit,attempt])
  useEffect(()=>{
    if(!enabled)return
    let active=true
    async function load(){
      try{
        const value=await api(method,method==='skills'?{workspace}:undefined)
        if(active)setResult({key,value})
      }catch(error){
        if(active)setResult({key,error:error?.message||'加载失败，请重试'})
      }
    }
    void load()
    return()=>{active=false}
  },[key,enabled])
  return {...(result?.key===key?result:null),retry:()=>retry(n=>n+1)}
}

function LookupStatus({lookup,loading,working}){
  if(lookup.error)return <div className="cxe-status">
    <div className="ql-alert" role="alert">{lookup.error}</div>
    <Button tone="plain mini" onClick={lookup.retry} disabled={working}>重试</Button>
  </div>
  return <small role="status">{loading}</small>
}

function LibraryButton({kind,openLibrary,working}){
  return <Button tone="plain" icon={LibraryBig} disabled={working} onClick={()=>openLibrary(kind)}>从收藏选</Button>
}

const search=(rows,q,text)=>{
  const terms=normalized(q).split(' ').filter(Boolean)
  return terms.length?rows.filter(row=>{
    const haystack=normalized(text(row))
    return terms.every(term=>haystack.includes(term))
  }):rows
}
const currentWorkspace=catalog=>catalog.current||catalog.items.find(row=>row.current)?.id||''

function WorkspaceInfo({row,query='',detail}){
  return <span className="cxe-option-text">
    <b><Highlight text={row.name||row.id} query={query}/></b>
    {row.path&&<small title={row.path}><Highlight text={row.path} query={query}/></small>}
    {detail&&<small>{detail}</small>}
  </span>
}

function WorkspaceChoices({rows,current,label,choose,working,data}){
  const [query,setQuery]=useState('')
  const [limit,setLimit]=useState(firstPage)
  const visible=search(rows,query,row=>[row.name,row.path,row.id].join(' '))
  return <div className="cxe-choice-list">
    <SearchBox value={query} set={value=>{setQuery(value);setLimit(firstPage)}} placeholder={label}/>
    {visible.slice(0,limit).map(row=>{
      const count=data?.items?.filter(item=>item.spec.type==='project'&&item.spec.id===row.id).length
      const detail=[row.id===current?'当前工作区':'',count?'已有 '+count+' 条关联':''].filter(Boolean).join(' · ')
      return <button key={row.id} className="sl-flow-row cxe-option" type="button" disabled={working} onClick={()=>choose(row.id)}>
        <Glyph kind="project" small/><WorkspaceInfo row={row} query={query} detail={detail}/><ChevronRight size={14} aria-hidden="true"/>
      </button>
    })}
    {!visible.length&&<small role="status">没有符合条件的工作区</small>}
    {visible.length>limit&&<Button tone="plain mini" disabled={working} onClick={()=>setLimit(n=>n+firstPage)}>显示更多工作区</Button>}
  </div>
}

export function PromptEditor({initial,preview,working,openLibrary}){
  const id=useRef(initial?.id)
  const [title,setTitle]=useState(initial?.title||'')
  const [body,setBody]=useState(initial?.body||'')
  const [saveFavorite,setSaveFavorite]=useState(!!initial?.saveFavorite)
  const canPreview=!working&&body.trim()&&body.length<=CONTEXT_LIMIT&&title.length<=titleLimit
  function submit(event){
    event.preventDefault()
    if(!canPreview)return
    id.current??=crypto.randomUUID()
    preview({type:'prompt',id:id.current,title:title.trim()||autoTitle(body),body,...(saveFavorite?{saveFavorite:true}:{})})
  }
  return <form className="cxe-editor" onSubmit={submit}>
    <label className="ql-field"><span>名称 <small>（可选）</small></span>
      <input aria-label="名称" value={title} maxLength={titleLimit} disabled={working} onChange={event=>setTitle(event.target.value)} placeholder="留空时使用正文首行"/>
    </label>
    <label className="ql-field"><span className="cxe-field-head">提示词正文 <small>{body.length.toLocaleString()} / 16,000</small></span>
      <textarea aria-label="提示词正文" rows={8} value={body} maxLength={CONTEXT_LIMIT} disabled={working} onChange={event=>setBody(event.target.value)} required placeholder="输入或粘贴提示词"/>
    </label>
    <CheckBox checked={saveFavorite} onChange={setSaveFavorite} disabled={working}>同时保存到快捷收藏</CheckBox>
    <div className="cxe-actions">
      <Button type="submit" tone="primary" icon={Eye} disabled={!canPreview}>预览提示词</Button>
      <LibraryButton kind="prompt" openLibrary={openLibrary} working={working}/>
    </div>
  </form>
}

function ProjectChain({start,target,projects,via,update,working}){
  function move(from,to){
    const reordered=[...via]
    reordered.splice(to,0,reordered.splice(from,1)[0])
    update(reordered)
  }
  return <ol className="cxe-chain" role="list" aria-label="从起点到目标的项目顺序">
    <li><Glyph kind="project" small/><WorkspaceInfo row={start||{name:'未登记起点'}} detail="起点工作区"/></li>
    {via.map((id,index)=>{
      const row=projects.get(id)
      return <li key={id} className="cxe-chain-step">
        <ArrowDown size={15} aria-hidden="true"/><WorkspaceInfo row={row||{name:id}} detail={row?'':'工作区不可用'}/>
        <div className="cxe-chain-controls">
          <Button tone="ghost tiny" icon={ArrowUp} label={'上移 '+(row?.name||id)} disabled={working||index===0} onClick={()=>move(index,index-1)}/>
          <Button tone="ghost tiny" icon={ArrowDown} label={'下移 '+(row?.name||id)} disabled={working||index===via.length-1} onClick={()=>move(index,index+1)}/>
          <Button tone="ghost tiny" icon={X} label={'移除 '+(row?.name||id)} disabled={working} onClick={()=>update(via.filter(v=>v!==id))}/>
        </div>
      </li>
    })}
    <li><ArrowDownToLine size={15} aria-hidden="true"/><WorkspaceInfo row={target} detail="目标工作区"/></li>
  </ol>
}

function ProjectSuggestions({result,projects,working,preview}){
  if(!result)return null
  const name=id=>projects.get(id)?.name||id
  return <div className="cxe-project-suggestions">
    <small>已检查 {result.scanned} 个工作区的 package.json{result.total>result.scanned?'，共登记 '+result.total+' 个工作区':''}。</small>
    {!result.items.length&&<small role="status">没有找到能用清单确认的项目依赖。</small>}
    {result.items.map(({spec,evidence})=>{
      const caption=[spec.start,...spec.via,spec.id].map(name).join(spec.relation==='depends'?' → ':' ← ')
      return <details key={JSON.stringify(spec)} className="cxe-project-suggestion">
        <summary>{spec.relation==='depends'?'上游':'下游'} · {caption}</summary>
        <ul>{evidence.map((line,index)=><li key={index}>{line}</li>)}</ul>
        <Button tone="plain mini" icon={Eye} disabled={working} onClick={()=>preview(spec)}>预览此链路</Button>
      </details>
    })}
  </div>
}

export function ProjectEditor({api,sid,run,working,preview,initial,data,openLibrary}){
  const catalog=useLookup(api,sid,'catalog')
  const [origin,setOrigin]=useState(initial?.start)
  const [id,setId]=useState(initial?.id||'')
  const [relation,setRelation]=useState(relations.some(([key])=>key===initial?.relation)?initial.relation:'related')
  const [via,setVia]=useState(initial?.via||[])
  const [note,setNote]=useState(initial?.note||'')
  const [choosingTarget,setChoosingTarget]=useState(!initial?.id)
  const [choosingVia,setChoosingVia]=useState(false)
  const [analysis,setAnalysis]=useState(null)
  const rows=catalog.value?.items||[]
  const projects=new Map(rows.map(row=>[row.id,row]))
  const current=catalog.value?currentWorkspace(catalog.value):''
  const start=origin??current
  const startProject=projects.get(start)
  const validStart=!start||!!startProject
  const target=projects.get(id)
  const sameProject=!!target&&id===start
  const candidates=rows.filter(row=>row.id!==start&&row.id!==id&&!via.includes(row.id))
  const validChain=via.length<=viaLimit&&via.every(project=>projects.has(project)&&project!==start&&project!==id)
  const canPreview=!working&&target&&validStart&&!choosingTarget&&!choosingVia&&(sameProject||validChain)&&note.length<=noteLimit

  function chooseTarget(project){
    if(project===start)setVia([])
    else setVia(via.filter(id=>id!==project))
    setId(project)
    setChoosingTarget(false)
    setChoosingVia(false)
  }

  return <div className="cxe-editor">
    {!catalog.value?<LookupStatus lookup={catalog} loading="正在加载工作区…" working={working}/>:
      !rows.length?<Empty icon={FolderGit2} title="暂无已登记的工作区"/>:<>
        <div className="cxe-group">
          <label className="ql-field"><span>起点工作区</span>
            <Select label="起点工作区" value={start} disabled={working}
              placeholder={!current||start===''?'未登记起点':undefined}
              options={[...(!validStart?[[start,start+'（已失效）']]:[]),...rows.map(row=>[row.id,row.name+(row.id===current?'（当前）':'')])]}
              onChange={project=>{
                setOrigin(project)
                setVia(project===id?[]:via.filter(id=>id!==project))
                setChoosingVia(false)
                setAnalysis(null)
              }}/>
            {startProject&&<small className="cxe-path" title={startProject.path}>{startProject.path}</small>}
          </label>
          {!validStart&&<small role="status">所选起点已不在工作区列表中，请重新选择。</small>}
          <Button className="cxe-project-analyze" tone="plain mini" disabled={working||!startProject} onClick={()=>run(async()=>{
            setAnalysis(await api('projectSuggestions',{start}))
          })}>分析依赖</Button>
          <ProjectSuggestions result={analysis} projects={projects} working={working} preview={preview}/>
        </div>
        {!target&&!choosingTarget&&id&&<small role="status">之前选的项目已不在工作区列表中，请重新选择。</small>}
        {choosingTarget||!target?<div className="cxe-group">
          <div className="cxe-field-head"><b>目标工作区</b>{target&&<Button tone="ghost mini" disabled={working} onClick={()=>setChoosingTarget(false)}>取消更换</Button>}</div>
          <WorkspaceChoices rows={rows} current={current} label="搜索工作区名称或路径" choose={chooseTarget} working={working} data={data}/>
        </div>:<>
          <div className="cxe-selected">
            <Glyph kind="project" small/><WorkspaceInfo row={target} detail={sameProject?'起点与目标相同 · 项目说明':'目标工作区'}/>
            <Button tone="ghost link mini" disabled={working} onClick={()=>{setChoosingTarget(true);setChoosingVia(false)}}>更换</Button>
          </div>
          {!sameProject&&<>
            <label className="ql-field"><span>项目关系</span>
              <Select label="项目关系" options={relations} value={relation} onChange={setRelation} disabled={working}/>
            </label>
            <div className="cxe-group">
              <div className="cxe-field-head"><b>中间项目 <small>（可选）</small></b>
                {candidates.length>0&&via.length<viaLimit&&<Button tone="plain mini" icon={choosingVia?undefined:Plus} disabled={working} onClick={()=>setChoosingVia(!choosingVia)}>{choosingVia?'取消添加':'添加项目'}</Button>}
              </div>
              <ProjectChain start={startProject||(!validStart?{name:start+'（已失效）'}:null)} target={target} projects={projects} via={via} update={setVia} working={working}/>
              {!validChain&&<small role="status">请移除链中不可用的项目。</small>}
              {choosingVia&&<WorkspaceChoices rows={candidates} current={current} label="搜索中间项目名称或路径" working={working} choose={project=>{
                if(via.length>=viaLimit||!candidates.some(row=>row.id===project))return
                setVia([...via,project])
                setChoosingVia(false)
              }}/>}
            </div>
          </>}
          <label className="ql-field"><span className="cxe-field-head">补充说明 <small>{note.length.toLocaleString()} / 1,200</small></span>
            <textarea aria-label="补充说明" rows={3} value={note} maxLength={noteLimit} disabled={working} onChange={event=>setNote(event.target.value)} placeholder="选填，例如调用方式或联调约定"/>
          </label>
        </>}
      </>}
    <div className="cxe-actions">
      <Button tone="primary" icon={Eye} disabled={!canPreview} onClick={()=>{
        if(canPreview)preview({type:'project',start,id,relation:sameProject?'current':relation,via:sameProject?[]:via,note:note.trim()})
      }}>预览项目关系</Button>
      <LibraryButton kind="project" openLibrary={openLibrary} working={working}/>
    </div>
  </div>
}

const skillBatchLimit=80

function SkillBatchReview({review,linked,names,run,mutate,working,back}){
  const heading=useRef(null)
  const blocked=row=>row.unavailable||(linked.has(row.spec.id)?'已关联':row.sensitive&&!row.body?'敏感正文不可用':'')
  const [checked,setChecked]=useState(()=>new Set(review.items.filter(row=>!blocked(row)&&!row.sensitive).map(row=>row.spec.id)))
  const [ack,confirm]=useState(false)
  const selected=review.items.filter(row=>checked.has(row.spec.id)&&!blocked(row))
  const sensitive=selected.some(row=>row.sensitive)
  const ready=selected.length>0&&(!sensitive||ack)&&!working
  useEffect(()=>{heading.current?.focus()},[])
  function choose(row,on){
    if(row.sensitive)confirm(false)
    setChecked(previous=>{
      const next=new Set(previous)
      if(on)next.add(row.spec.id)
      else next.delete(row.spec.id)
      return next
    })
  }
  return <section className="cxe-editor" aria-label="核对所选技能">
    <h3 ref={heading} tabIndex={-1}>核对所选技能</h3>
    <small>{review.name}</small>
    <div className="cxe-choice-list">
      {review.items.map(row=>{
        const id=row.spec.id
        const unavailable=blocked(row)
        const description=row.summary||names.get(id)?.description
        return <article key={id} className="cxe-skill-review">
          <CheckBox checked={checked.has(id)&&!unavailable} onChange={on=>choose(row,on)} disabled={working||!!unavailable}>
            <b>{row.title||names.get(id)?.name||id}</b>
          </CheckBox>
          {unavailable?<small role="status">{unavailable}</small>:<>
            {row.source&&<small>{row.source}</small>}
            {row.sensitive?<details className="cx-fold">
              <summary><b>核对敏感内容</b></summary>
              <div className="cx-fold-body"><pre className="cx-body">{row.body}</pre></div>
            </details>:description&&<small>{description}</small>}
          </>}
        </article>
      })}
    </div>
    {sensitive&&<Sensitive value={ack} change={confirm}/>}
    <div className="cxe-skill-tools">
      <Button tone="plain" disabled={working} onClick={back}>返回技能列表</Button>
      <Button tone="primary" disabled={!ready} onClick={()=>{
        if(ready)run(()=>mutate('skillBatchAdd',{workspace:review.workspace,
          items:selected.map(row=>({id:row.spec.id,digest:row.digest})),ack:sensitive&&ack},'已加入所选技能'))
      }}>加入所选技能</Button>
    </div>
  </section>
}

export function SkillEditor({api,sid,working,preview,initial,data,openLibrary,run,mutate}){
  const catalog=useLookup(api,sid,'catalog')
  const [source,setSource]=useState({id:initial?.workspace,visit:0})
  const [query,setQuery]=useState('')
  const [limit,setLimit]=useState(firstPage)
  const [multiple,setMultiple]=useState(false)
  const [picked,setPicked]=useState(()=>new Set())
  const [review,setReview]=useState(null)
  const rows=catalog.value?.items||[]
  const current=catalog.value?currentWorkspace(catalog.value):undefined
  const knownSource=source.id===''||rows.some(row=>row.id===source.id)
  const workspace=catalog.value?(knownSource?source.id:current):undefined
  const scope=rows.find(row=>row.id===workspace)
  const skills=useLookup(api,sid,'skills',workspace,source.visit)
  const skillRows=skills.value||[]
  const linked=new Set((data?.items||[]).filter(item=>item.spec.type==='skill'&&(item.spec.workspace||'')===workspace).map(item=>item.spec.id))
  const names=new Map(skillRows.map(row=>[row.id,row]))
  const visible=search(skillRows,query,row=>[row.name,row.id,row.description,row.provider,row.source].join(' '))
  const ids=[...picked].filter(id=>names.get(id)?.available&&!linked.has(id))
  const limitReached=ids.length>=skillBatchLimit
  function toggle(id,on){
    if(on&&(limitReached||linked.has(id)||!names.get(id)?.available))return
    setPicked(previous=>{
      const next=new Set([...previous].filter(key=>names.get(key)?.available&&!linked.has(key)))
      if(on&&next.size<skillBatchLimit)next.add(id)
      if(!on)next.delete(id)
      return next
    })
  }
  function reviewPicked(){
    if(working||!ids.length)return
    run(async()=>{
      const items=await api('skillBatchPreview',{workspace,ids})
      setReview({items,workspace,visit:source.visit,name:scope?.name||scope?.id||'全局技能'})
    })
  }
  if(review&&review.workspace===workspace&&review.visit===source.visit)return <SkillBatchReview review={review} linked={linked}
    names={names} run={run} mutate={mutate} working={working} back={()=>setReview(null)}/>
  return <div className="cxe-editor">
    <div className="cxe-group">
      <div className="cxe-field-head"><b>原生技能</b><LibraryButton kind="skill" openLibrary={openLibrary} working={working}/></div>
      <small>技能收藏保存的是文字快照。</small>
    </div>
    {!catalog.value?<LookupStatus lookup={catalog} loading="正在加载工作区…" working={working}/>:<>
      <label className="ql-field"><span>来源工作区</span>
        <Select label="技能来源工作区" value={workspace} disabled={working}
          options={rows.map(row=>[row.id,(row.name||row.id)+(row.id===current?'（当前）':'')])}
          placeholder="全局技能"
          onChange={id=>{setSource(previous=>({id,visit:previous.visit+1}));setQuery('');setLimit(firstPage);setPicked(new Set());setReview(null)}}/>
        {scope?.path&&<small className="cxe-path" title={scope.path}>{scope.path}</small>}
      </label>
      <SearchBox value={query} set={value=>{setQuery(value);setLimit(firstPage)}} placeholder="搜索技能名称、来源或说明"/>
      <div className="cxe-skill-tools">
        <Button tone={multiple?'soft mini':'plain mini'} aria-pressed={multiple} disabled={working||!skills.value}
          onClick={()=>{setMultiple(!multiple);setPicked(new Set())}}>{multiple?'退出多选':'多选'}</Button>
        {multiple&&<small role="status">已选 {ids.length} / {skillBatchLimit}</small>}
        {multiple&&<Button tone="primary mini" disabled={working||!ids.length} onClick={reviewPicked}>核对所选</Button>}
      </div>
      {multiple&&<small>切换工作区会清空选择。</small>}
      {!skills.value?<LookupStatus lookup={skills} loading="正在加载技能…" working={working}/>:
        !visible.length?<Empty icon={Layers3} title={query?'未找到匹配的技能':'此来源暂无原生技能'}/>:
        <div className="cxe-choice-list">
          {visible.slice(0,limit).map(row=>{
            const existing=linked.has(row.id)
            const detail=[...new Set([row.provider,row.source]),existing?'已关联':'',row.available?'':'不可用'].filter(Boolean).join(' · ')
            const content=<span className="cxe-option-text">
              <b><Highlight text={row.name||row.id} query={query}/></b>
              {detail&&<small>{detail}</small>}
              {row.description&&<small><Highlight text={row.description} query={query}/></small>}
            </span>
            if(multiple){
              const checked=ids.includes(row.id)
              return <label key={row.id} className="ql-check cxe-skill-pick">
                <input type="checkbox" aria-label={'选择 '+(row.name||row.id)} checked={checked}
                  disabled={working||!row.available||existing||limitReached&&!checked} onChange={event=>toggle(row.id,event.target.checked)}/>
                {content}
              </label>
            }
            return <button key={row.id} className="sl-flow-row cxe-option" type="button" disabled={working||!row.available}
              onClick={()=>{if(!working&&row.available)preview({type:'skill',id:row.id,workspace})}}>
              <Glyph kind="skill" small/>{content}
              {row.available&&<ChevronRight size={14} aria-hidden="true"/>}
            </button>
          })}
          {visible.length>limit&&<Button tone="plain mini" disabled={working} onClick={()=>setLimit(n=>n+firstPage)}>显示更多技能</Button>}
        </div>}
    </>}
  </div>
}
