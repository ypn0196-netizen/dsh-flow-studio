import React,{useState,useEffect,useMemo} from 'react'
import {Braces,Plus,ClipboardCopy,Trash2,Copy,Check,ArrowRight,ArrowUpRight,FolderGit2,Folder,Download,Upload,RefreshCw,Play,RotateCw,Plug,Layers3,FileJson,FileText,Link2,Settings2,Search,GitBranch,ChevronRight,BookOpen,Sparkles,Save,History,GitCompareArrows,FlaskConical,Info} from 'lucide-react'
import {diffLines} from 'diff'
import {uid,inputId} from '../shared/defaults.mjs'
import {asText,plain,render,compose,scrub,refs} from '../shared/template.mjs'
import {downstream} from '../shared/plan.mjs'
import {evaluatePrompts} from '../shared/assist.mjs'
import {ListEditor,Field,Label,Select,Toggle,Multi,Btn,Empty,Notice,Status,Heading,JsonButton,useSelection,download,fileText,elapsed} from './ui.jsx'

function update(studio,key,id){return (field,v)=>studio.edit(d=>{d[key].find(i=>i.id===id)[field]=v})}
async function addNamed(studio,key,defaults,label,select){
  const result=await studio.ask({title:'新建'+label,kind:'name',value:'',placeholder:'填写名称',action:'新建'})
  if(!result)return
  const item={...defaults,[['projects','skills','presets'].includes(key)?'name':'title']:result.value}
  studio.edit(d=>d[key].push(item));select(item.id)
}
function Related({studio,title='使用此资源的节点',matches}){
  const nodes=studio.doc.nodes.filter(matches)
  return <Label title={title}><div className="fs-row wrap">{nodes.map(n=><Btn tone="subtle" icon={ArrowUpRight} key={n.id} onClick={()=>{studio.select(n.id);studio.go('flow')}}>{n.title}</Btn>)}{!nodes.length&&<span className="fs-muted">暂无引用</span>}</div></Label>
}
function AddToNode({studio,item,kind}){
  const [pick,set]=useState(studio.selected?.id||'')
  const nodes=studio.doc.nodes.filter(n=>['agent','compose','gate'].includes(n.kind))
  const chosen=nodes.find(n=>n.id===pick)||nodes[0]
  const bound=chosen&&(kind==='preset'?chosen.preset===item.id:chosen[kind].includes(item.id))
  return <div className="fs-row wrap"><Select aria-label="目标节点" value={chosen?.id||''} options={nodes} onChange={set}/>
    <Btn tone="subtle" disabled={!chosen||bound||item.available===false} icon={bound?Check:Plus} onClick={()=>{
      studio.edit(d=>{const n=d.nodes.find(n=>n.id===chosen.id);if(kind==='preset')n.preset=item.id;else n[kind].push(item.id)})
      studio.notify('已应用到 '+chosen.title)
    }}>{bound?'已加入':'加入节点'}</Btn>
  </div>
}
export function PromptTrials({studio,block,project}){
  const {doc,record,edit,ask,task,rpc}=studio
  const [baseline,setBaseline]=useState(record)
  const current=doc.promptTrials?.[block.id]||[{id:'默认参数',inputs:{...doc.inputs},contains:[],excludes:[]}]
  let rows=[],failure
  try{rows=evaluatePrompts(doc,baseline.document,block.id,project?.id,current)}catch(e){failure=e.message}
  const change=async()=>{
    const a=await ask({title:'提示词回归样本',kind:'json',value:current,description:'每组设置 inputs、必须包含的 contains 和禁止出现的 excludes，可添加 steps 作为上游样本。只在本地拼装，不消耗模型额度。',validate:v=>{evaluatePrompts(doc,baseline.document,block.id,project?.id,v)}})
    if(a)edit(d=>{d.promptTrials??={};d.promptTrials[block.id]=a.value})
  }
  return <div className="fs-card fs-stack">
    <div className="fs-between wrap"><h3>提示词回归试验</h3><Btn icon={FileJson} tone="ghost ink" onClick={change}>设置样本</Btn></div>
    <div className="fs-row wrap"><Select aria-label="基准版本" options={record.versions.map(v=>[v.version,'基准 v'+v.version])} value={baseline.version} onChange={version=>task(async()=>setBaseline(await rpc('get',{id:doc.id,version:Number(version)})))}/>
      <ArrowRight size={15}/><span>当前编辑</span><span className="fs-muted">本地拼装检查，不调用模型</span></div>
    {failure&&<Notice error>{failure}</Notice>}
    {rows.map((r,i)=><details key={i} className="fs-section">
      <summary>{r.id}　{r.before.missing?'无基准':r.before.passed?'原版通过':'原版失败'} → <Status value={r.after.passed?'passed':'failed'}/>　{r.after.tokens??0} tokens</summary>
      {r.after.errors?.length>0&&<Notice error>{r.after.errors.join(' · ')}</Notice>}
      <pre className="fs-code">{diffLines(r.before.text||'',r.after.text||'').map((s,i)=><span key={i} className={s.added?'fs-add':s.removed?'fs-remove':''}>{s.value}</span>)}</pre>
    </details>)}
  </div>
}
export function Prompts({studio}){
  const {doc,edit,ask,notify,confirm,copyText}=studio
  const [b,select]=useSelection(doc.blocks)
  const [projectId,setProject]=useState(doc.projects[0]?.id||'')
  const [compare,setCompare]=useState(false)
  const [override,setOverride]=useState(false)
  const create=()=>addNamed(studio,'blocks',{id:uid('part'),body:''},'提示词片段',select)
  const p=doc.projects.find(p=>p.id===projectId)||doc.projects[0]
  const set=update(studio,'blocks',b?.id)
  const body=(override?b?.overrides?.[p?.id]:undefined)??b?.body??''
  const put=v=>override?set('overrides',{...b.overrides,[p.id]:v}):set('body',v)
  let preview,error
  if(b)try{
    preview=compose(doc,{project:p?.id,blocks:[b.id],skills:[],tools:[]},{},{preview:true})
  }catch(e){error=e.message}
  const last=studio.record.document.blocks.find(x=>x.id===b?.id)
  async function remove(){
    if(!await confirm('删除提示词片段？','节点的直接引用也会移除。其他片段里的嵌套引用会在预检时提示。','删除',true))return
    edit(d=>{d.blocks=d.blocks.filter(x=>x.id!==b.id);d.nodes.forEach(n=>n.blocks=n.blocks.filter(k=>k!==b.id))})
  }
  const linked=doc.projects.filter(x=>p?.depends.includes(x.id)).flatMap(x=>['rule','git.branch',...(x.diff?['git.diff']:[]),...x.files.map((f,i)=>'files.'+i+'.text')].map(key=>'projects.'+x.id+'.'+key))
  const variables=[...Object.keys(doc.inputs).map(k=>'input.'+k),'project.name','project.id','project.rule','git.branch','git.diff',...(p?.files||[]).map((x,i)=>'files.'+i+'.text'),...linked,...doc.nodes.map(n=>'steps.'+n.id+'.text')]
  return <ListEditor title="提示词片段" items={doc.blocks} selected={b?.id} onPick={id=>{select(id);setOverride(false);setCompare(false)}} create={create}
    renderRow={x=><><b>{x.title}</b><small>{x.body?.slice(0,70)||'空白片段'}</small></>}>
    {!b?<Empty icon={Braces} title="创建第一段可复用的提示词"><Btn onClick={create}>新建片段</Btn></Empty>:
    <div className="fs-content">
      <Heading title={b.title} description={'片段标识 '+b.id+' · '+body.length+' 字符'}>
        <Btn label="复制片段" icon={Copy} onClick={()=>{const v={...structuredClone(b),id:uid('part'),title:b.title+' 副本'};edit(d=>d.blocks.push(v));select(v.id)}}/>
        <Btn icon={Trash2} label="删除片段" tone="danger" onClick={remove}/>
      </Heading>
      <div className="fs-card fs-stack">
        <div className="fs-cols"><Field title="片段名称" value={b.title} onChange={v=>set('title',v)}/>
          <Field title="生效条件" placeholder="例如 input.limit >= 2" value={b.when} onChange={v=>set('when',v)}/></div>
        <div className="fs-between wrap">
          <div className="fs-row wrap"><Select aria-label="预览项目" value={p?.id} options={doc.projects} onChange={setProject}/>
          <Toggle disabled={!p} checked={override} onChange={setOverride}>仅编辑此项目的版本</Toggle></div>
          {p&&b.overrides?.[p.id]!=null&&<Btn tone="ghost ink" icon={RotateCw} onClick={()=>{const overrides={...b.overrides};delete overrides[p.id];set('overrides',overrides);setOverride(false)}}>恢复通用版本</Btn>}
        </div>
        <Field title={override?'项目专用内容':'通用内容'} mono multi={7} placeholder="在这里输入任务说明，使用 {{input.task}} 引用变量。" value={body} onChange={put}/>
        <div className="fs-row wrap">
          <Select aria-label="插入变量" placeholder="＋ 插入变量" value="" options={variables} onChange={v=>{if(v)put(body+'{{'+v+'}}')}}/>
          <Select aria-label="嵌套片段" value="" placeholder="＋ 引用其他片段" options={doc.blocks.filter(x=>x.id!==b.id)} onChange={v=>{if(v)put(body+'{{>'+v+'}}')}}/>
          <Btn tone="ghost" icon={GitCompareArrows} onClick={()=>setCompare(!compare)}>{compare?'回到预览':'对比保存版本'}</Btn>
        </div>
        {error&&<Notice error>{error}</Notice>}
        {compare?<pre className="fs-code">{diffLines((override?last?.overrides?.[p?.id]:null)??last?.body??'',body).map((s,i)=><span key={i} className={s.added?'fs-add':s.removed?'fs-remove':''}>{s.value}</span>)}</pre>:
          <><div className="fs-between"><h3>展开预览 <span className="fs-muted">约 {preview?.tokens||0} tokens</span></h3><Btn icon={ClipboardCopy} tone="ghost" onClick={()=>copyText(preview?.text||'')}>复制</Btn></div>
          <pre className="fs-code">{preview?.text||'当前条件下没有内容'}</pre></>}
        <p className="fs-muted">上游结果和文件在节点中解析。用双花括号引用变量，嵌套片段可写成 {'{{>片段标识}}'}。</p>
      </div>
      <div className="fs-card fs-stack"><AddToNode studio={studio} item={b} kind="blocks"/><Related studio={studio} matches={n=>n.blocks.includes(b.id)}/></div>
      <PromptTrials key={b.id+':'+studio.record.version} studio={studio} block={b} project={p}/>
    </div>}
  </ListEditor>
}
export function Skills({studio}){
  const {doc,edit,inventory,ask,confirm,notify,task,rpc}=studio
  const [mode,setMode]=useState('skills')
  const [detail,setDetail]=useState(null)
  const isSet=mode==='presets',isNative=mode==='native'
  const discovered=inventory.skills.map((s,i)=>({...s,token:s.id,id:s.id+'@'+(s.project||'all')}))
  const items=isNative?discovered:doc[mode]
  const [item,select]=useSelection(items)
  const set=update(studio,mode,item?.id)
  const create=()=>addNamed(studio,mode,isSet?{id:uid('bundle'),skills:[],tools:[],environment:doc.environment}:{id:uid('skill'),body:'',description:'',requires:[],conflicts:[]},isSet?'能力组合':'技能',select)
  async function remove(){
    if(!await confirm('移除这个'+(isSet?'组合':'技能')+'？','工作流中对应的绑定也会移除。','移除',true))return
    edit(d=>{
      d[mode]=d[mode].filter(s=>s.id!==item.id)
      if(isSet)d.nodes.forEach(n=>{if(n.preset===item.id)delete n.preset})
      else{
        for(const n of [...d.nodes,...d.presets])n.skills=n.skills.filter(k=>k!==item.id)
        for(const s of d.skills)s.conflicts=s.conflicts?.filter(k=>k!==item.id)
      }
    })
  }
  async function importSkill(){
    const file=await fileText('.md,.txt');if(!file)return
    const front=file.text.match(/^---\r?\n([\s\S]*?)\r?\n---\s*/)
    if(front&&/^disable-model-invocation:\s*true/im.test(front[1]))throw Error('此技能禁止模型调用，未导入')
    const value={id:uid('skill'),name:front?.[1].match(/^name:\s*(.+)$/m)?.[1]||file.name.replace(/\.\w+$/,''),
      description:front?.[1].match(/^description:\s*(.+)$/m)?.[1]||'',body:file.text.slice(front?.[0].length||0).trim(),requires:[],conflicts:[]}
    if(!value.body||value.body.length>60000)throw Error('请选择有正文且不超过 6 万字符的技能文件')
    edit(d=>d.skills.push(value));setMode('skills');select(value.id);notify('已导入为本工作流的可编辑技能')
  }
  const opts=[...doc.skills,...[...new Map(inventory.skills.map(s=>[s.id,{...s,name:s.name+' · DSH',disabled:!s.available}])).values()]]
  return <div className="fs-vertical">
    <div className="fs-subhead"><div className="fs-pills">{[['skills','工作流技能'],['native','DSH 技能'],['presets','能力组合']].map(([key,label])=><button key={key} aria-pressed={mode===key} onClick={()=>{setMode(key);select('');setDetail(null)}}>{label}</button>)}</div>
      <div className="fs-row"><Btn icon={Upload} onClick={()=>task(importSkill)}>导入 SKILL.md</Btn><Btn icon={RefreshCw} label="刷新宿主技能" onClick={studio.refresh}/></div>
    </div>
    <ListEditor key={mode} title={isSet?'组合':isNative?'宿主技能':'本地技能'} items={items} selected={item?.id} onPick={k=>{select(k);setDetail(null)}} create={isNative?null:create}
      renderRow={s=><><b>{s.name}</b><small>{isNative?[s.source,s.project].filter(Boolean).join(' · '):isSet?s.skills.length+' 项技能 · '+s.tools.length+' 个工具':s.description||s.id}</small></>}>
      {!item?<Empty icon={Layers3} title={isNative?'未发现宿主技能':'从一份可复用的能力开始'} description={isNative?'在 DSH 中绑定项目目录后刷新。也可以导入独立的 SKILL.md。':'将常用的规范、方法和依赖组合起来。'}>{!isNative&&<Btn onClick={create}>新建</Btn>}</Empty>:
      <div className="fs-content"><Heading title={item.name} description={isNative?'来源 '+item.source+' · '+item.provider:item.id}>
        {!isSet&&!isNative&&<Btn icon={Download} onClick={()=>download('---\nname: '+item.id+'\ndescription: '+JSON.stringify(item.description||item.name)+'\n---\n\n'+item.body,'SKILL.md','text/markdown')}>导出技能</Btn>}
        {!isNative&&<Btn label="删除" icon={Trash2} tone="danger" onClick={remove}/>}</Heading>
        <div className="fs-card fs-stack">
          {isNative?<><p>{item.description}</p>
            {item.available?<><Btn icon={BookOpen} onClick={()=>task(async()=>setDetail(await rpc('skill',{id:item.token,project:doc.projects.find(p=>p.id===item.project)})))}>读取实际技能正文</Btn>
              {detail&&<><small className="fs-muted">内容指纹 {detail.revision}</small><pre className="fs-code">{detail.content}</pre></>}</>:<Notice>此技能不允许模型调用。</Notice>}</>:
          <><Field title="名称" value={item.name} onChange={v=>set('name',v)}/>
            {isSet?<><Select title="生效环境" placeholder="所有环境" options={{local:'本地',dev:'开发',test:'测试',stage:'预发布',production:'生产'}} value={item.environment} onChange={v=>set('environment',v)}/>
              <Multi title="启用技能" options={opts} value={item.skills} onChange={v=>set('skills',v)}/>
              <Multi title="授权 MCP 工具" value={item.tools} options={inventory.tools.map(t=>t.name)} onChange={v=>set('tools',v)} empty="当前未发现 MCP 工具"/></>:
            <><Field title="适用说明" value={item.description} onChange={v=>set('description',v)}/>
              <Field title="自动匹配关键词" value={item.autoMatch} onChange={v=>set('autoMatch',v)} placeholder="例如 .vue, 前端, shop-web" hint="可选。匹配节点、运行参数、项目名和已选文件；多个词用逗号分隔。可在单个节点排除。"/>
              <Field title="技能正文" mono multi={8} value={item.body} onChange={v=>set('body',v)} placeholder="描述操作方法、约束与验收方式。"/>
              <Multi title="必须授权的 MCP 工具" value={item.requires} options={inventory.tools.map(t=>t.name)} onChange={v=>set('requires',v)} empty="暂无可用工具"/>
              <Multi title="互斥技能" options={opts.filter(o=>o.id!==item.id)} value={item.conflicts} onChange={v=>set('conflicts',v)}/></>}
          </>}
        </div>
        <div className="fs-card fs-stack"><AddToNode studio={studio} item={isNative?{...item,id:item.token}:item} kind={isSet?'preset':'skills'}/>
          <Related studio={studio} matches={n=>isSet?n.preset===item.id:n.skills.includes(item.token||item.id)||doc.presets.find(p=>p.id===n.preset)?.skills.includes(item.token||item.id)}/></div>
      </div>}
    </ListEditor>
  </div>
}
function ConnectionPanel({studio}){
  const {ask,confirm,notify,rpc,task,refresh}=studio
  const [items,update]=useState([])
  const load=()=>rpc('connections').then(update)
  useEffect(()=>{load().catch(e=>notify(e.message,true))},[])
  async function configure(original,transport){
    const fresh=transport==='stdio'?{name:'my_local',transport,command:'node',args:['C:/path/to/server.js'],env:{}}:{name:'my_service',transport:'streamable-http',url:'https://example.com/mcp',headers:{}}
    const a=await ask({title:original?'编辑本地连接':'新增本地连接',kind:'json',value:original||fresh,description:'单独保存在宿主机，保存不会启动。请求头或密钥请使用 DSH 凭据引用，例如 ${credential:REF}。请勿把密钥写进命令参数。',action:'保存定义'})
    if(!a)return
    await rpc('connectionSave',{name:original?.name,config:a.value,confirmed:true})
    await load();notify('已保存本地连接，尚未启动')
  }
  async function modify(entry,action){
    const title={connectionOn:'启动此服务？',connectionOff:'断开此服务？',connectionRemove:'删除此定义？'}[action]
    if(!await confirm(title,action==='connectionOn'?'将注册到当前 DSH 宿主，所有相关会话都可能看到这些工具。仅在信任下列地址或命令时继续。\n'+asText(entry.config):'仅处理本插件创建的连接 '+entry.config.name,'确定',action==='connectionRemove'))return
    await rpc(action,{name:entry.config.name,config:entry.config,confirmed:true})
    await load();refresh()
    if(action==='connectionOn'){setTimeout(refresh,1000);setTimeout(refresh,3000)}
  }
  return <div className="fs-content">
    <Heading title="本地连接定义" description="手动启用后使用 DSH 的 MCP 管理器。重启宿主后需重新连接，导入工作流不会自动启动服务。">
      <Btn icon={Plus} onClick={()=>task(()=>configure(null,'streamable-http'))}>HTTP 服务</Btn>
      <Btn icon={Plus} onClick={()=>task(()=>configure(null,'stdio'))}>Stdio 服务</Btn>
    </Heading>
    {!items.length&&<div className="fs-card"><p>为项目添加本地工具进程或 MCP 地址，也可以直接在“服务与工具”使用宿主已有的服务。</p></div>}
    {items.map(row=><div className="fs-card fs-stack" key={row.config.name}>
      <div className="fs-between"><h3>{row.config.name}</h3><Status value={row.active?(studio.inventory.servers.find(s=>s.name===row.config.name)?.state||'connecting'):'disabled'}/></div>
      <p className="fs-muted">{row.config.transport} · {row.config.command||row.config.url}</p>
      <div className="fs-row wrap">
        <Btn icon={Plug} tone="subtle" onClick={()=>task(()=>modify(row,row.active?'connectionOff':'connectionOn'))}>{row.active?'断开':'启用连接'}</Btn>
        <Btn disabled={row.active} icon={Settings2} onClick={()=>task(()=>configure(row.config))}>编辑定义</Btn>
        <Btn disabled={row.active} icon={Trash2} tone="ghost danger" onClick={()=>task(()=>modify(row,'connectionRemove'))}>删除定义</Btn>
      </div>
    </div>)}
  </div>
}
export function Mcp({studio}){
  const [tab,pick]=useState('tools')
  if(!studio.inventory.manager)return <ToolPanel studio={studio}/>
  return <div className="fs-vertical"><div className="fs-subhead"><div className="fs-pills">
    <button aria-pressed={tab==='tools'} onClick={()=>pick('tools')}>服务与工具</button>
    <button aria-pressed={tab==='config'} onClick={()=>pick('config')}>本地连接</button>
  </div></div>{tab==='tools'?<ToolPanel studio={studio}/>:<div className="fs-scroll"><ConnectionPanel studio={studio}/></div>}</div>
}
function ToolPanel({studio}){
  const {inventory,host,ask,confirm,task,rpc,doc,edit,notify}=studio
  const servers=[...inventory.servers]
  for(const t of inventory.tools)if(!servers.some(s=>s.name===t.server))servers.push({name:t.server,state:'connected',external:true})
  const [selected,pick]=useSelection(servers.map(s=>({...s,id:s.name})))
  const [toolId,selectTool]=useState(''),[values,setValues]=useState('{}'),[result,setResult]=useState(null),[root,setRoot]=useState('')
  const tools=inventory.tools.filter(t=>t.server===selected?.name)
  const tool=tools.find(t=>t.name===toolId)||tools[0]
  const [records,setRecords]=useState([])
  const workspace=root||inventory.roots[0]?.path||''
  useEffect(()=>{setValues(JSON.stringify(doc.samples?.[tool?.name]||{},null,2));setResult(null)},[tool?.name])
  async function call(method){
    const label=method==='restart'?'重连服务':method==='probe'?'探测服务':'调用工具'
    let args
    if(method==='debugTool'){
      args=JSON.parse(values)
      if(!plain(args))throw Error('工具参数必须是 JSON 对象')
      if(!workspace)throw Error('请先在 DSH 添加工作区')
    }
    if(!await confirm(label+'？',method==='debugTool'?'即将真实调用 '+tool.name+'，可能读写外部数据。请确认参数和目标。':method==='probe'?'将测试连接并读取工具列表，不执行工具。':'重连会影响此服务的其他使用者。',label))return
    const started=Date.now()
    let response
    try{
      response=await rpc(method,{name:selected.name,tool:tool?.name,args,root:workspace,confirmed:true})
      setResult(response)
    }finally{
      setRecords(r=>[{label,target:method==='debugTool'?tool.name:selected.name,ok:!!response,ms:Date.now()-started},...r].slice(0,20))
      studio.refresh()
    }
  }
  const actions=<><Btn icon={RefreshCw} onClick={studio.refresh}>刷新服务</Btn>{host&&<Btn icon={Settings2} onClick={host.plugins}>DSH 插件设置</Btn>}</>
  return <ListEditor title="MCP 服务" items={servers.map(s=>({...s,id:s.name}))} selected={selected?.name} onPick={id=>{pick(id);selectTool('');setResult(null)}}
    extra={<div className="fs-row wrap">{actions}</div>} renderRow={s=><><b>{s.name}</b><div className="fs-between"><Status value={s.state}/><small>{inventory.tools.filter(t=>t.server===s.name).length} 个工具</small></div></>}>
    {!selected?<Empty icon={Plug} title={inventory.native?'暂无已登记的 MCP 服务':'本地预览未连接 DSH'} description={inventory.native?'在 DSH 插件设置中添加 MCP 服务并完成授权，然后回来刷新。':'将插件安装到 DeepSeek Harness 后，可读取宿主的 MCP 服务、探测连接并调试工具。'}>{actions}</Empty>:
      <div className="fs-content"><Heading title={selected.name} description="连接与凭据由 DSH 管理。调试只会调用当前选中的工具。">
        {!selected.external&&<><Btn icon={Plug} disabled={studio.busy} onClick={()=>task(()=>call('probe'))}>连接探测</Btn>
          <Btn icon={RotateCw} disabled={studio.busy} onClick={()=>task(()=>call('restart'))}>重连</Btn></>}</Heading>
        {selected.error&&<Notice error>{selected.error}</Notice>}
        <div className="fs-card fs-stack">
          {!tool?<p>服务尚未公布可用工具。</p>:<>
            <Select title="工具" options={tools.map(t=>[t.name,t.name+(t.deferred?' · 按需加载':'')])} value={tool.name} onChange={selectTool}/>
            <p>{tool.description}</p><details className="fs-section"><summary>参数结构</summary><pre className="fs-code">{asText(tool.parameters)}</pre></details>
            <Select title="调试工作区" options={inventory.roots.map(p=>[p.path,p.title])} placeholder="选择工作区" value={workspace} onChange={setRoot}/>
            <Field title="参数 JSON" value={values} onChange={setValues} mono multi={6}/>
            <div className="fs-row wrap">
              <Btn icon={Save} onClick={()=>task(async()=>{const args=JSON.parse(values);if(!plain(args))throw Error('需要 JSON 对象');edit(d=>{d.samples??={};d.samples[tool.name]=scrub(args)});notify('已保存脱敏参数样例')})}>保存样例</Btn>
              <Btn icon={Play} tone="primary" disabled={studio.busy||!workspace} onClick={()=>task(()=>call('debugTool'))}>实际调用</Btn>
            </div>
          </>}
          {result&&<pre className="fs-code">{asText(result)}</pre>}
          {result&&tool&&typeof result.text==='string'&&<Btn icon={Save} onClick={async()=>{
            if(!await confirm('保存回放样本？','将脱敏后的结果写入此工作流。请先核对其中不包含机密信息。','保存样本'))return
            edit(d=>{d.replays??={};d.replays[tool.name]={result:scrub(result,8000),created:Date.now()}})
            notify('已保存，可在 MCP 节点选择离线回放')
          }}>保存为离线回放样本</Btn>}
        </div>
        {!!records.length&&<div className="fs-card fs-stack"><h3>本次调试</h3>{records.map((r,i)=><div key={i} className="fs-between"><span>{r.label} · {r.target}</span><span><Status value={r.ok?'passed':'failed'}/>　{elapsed(r.ms)}</span></div>)}</div>}
      </div>}
  </ListEditor>
}
export function Projects({studio}){
  const {doc,edit,inventory,task,rpc,confirm}=studio
  const [p,select]=useSelection(doc.projects),[snapshot,setSnapshot]=useState(null)
  const [links,setLinks]=useState(null)
  const set=update(studio,'projects',p?.id)
  const create=()=>addNamed(studio,'projects',{id:uid('project'),root:'',depends:[],rule:'',files:[]},'项目',select)
  useEffect(()=>setSnapshot(null),[p?.root,p?.id])
  const affected=downstream(doc.projects,p?[p.id]:[],'depends')
  async function remove(){
    if(doc.nodes.some(n=>n.project===p.id))throw Error('请先将使用此项目的节点改绑至其他项目')
    if(!await confirm('移除项目关联？','只移除此工作流中的绑定，不会改动项目文件。','移除',true))return
    edit(d=>{d.projects=d.projects.filter(x=>x.id!==p.id);for(const x of d.projects)x.depends=x.depends.filter(id=>id!==p.id)})
  }
  return <ListEditor title="关联项目" items={doc.projects} selected={p?.id} onPick={select} create={create} extra={<div className="fs-row wrap"><Btn icon={RefreshCw} onClick={studio.refresh}>刷新工作区</Btn><Btn icon={Search} tone="ghost ink" onClick={()=>task(async()=>setLinks(await rpc('detect',{document:doc})))}>识别依赖</Btn></div>}
    renderRow={x=><><b>{x.name}</b><small>{x.root?x.root:x.id+' · 未绑定目录'}</small></>}>
    {!p?<Empty title="添加一个项目" icon={FolderGit2}><Btn onClick={create}>添加项目</Btn></Empty>:
    <div className="fs-content">
      <Heading title={p.name} description={p.id}><Btn icon={Trash2} label="移除项目" tone="danger" onClick={()=>task(remove)}/></Heading>
      {links&&<div className="fs-card fs-stack"><div className="fs-between"><h3>依赖建议</h3><Btn tone="ghost" onClick={()=>setLinks(null)}>收起</Btn></div>
        <p className="fs-muted">已检查 {links.scanned} 个绑定项目的 package.json 和指定文件中的 OpenAPI 路径。现有关系不重复显示。</p>
        {!links.suggestions.length&&<p>未发现新的明确依赖。</p>}
        {links.suggestions.map((link,i)=>{
          const from=doc.projects.find(x=>x.id===link.consumer),to=doc.projects.find(x=>x.id===link.provider)
          if(!from||!to)return null
          const cycle=downstream(doc.projects,[from.id],'depends').includes(to.id),added=from.depends.includes(to.id)
          return <div className="fs-between wrap" key={i}><div><b>{from.name} 依赖 {to.name}</b><p className="fs-muted">{link.evidence.join(' · ')}</p></div><Btn tone="subtle" disabled={cycle||added} onClick={()=>edit(d=>d.projects.find(x=>x.id===from.id).depends.push(to.id))}>{added?'已关联':cycle?'会产生循环':'确认关联'}</Btn></div>
        })}
        {links.warnings.map((t,i)=><Notice key={i}>{t}</Notice>)}
      </div>}
      <div className="fs-card fs-stack">
        <Field title="显示名称" value={p.name} onChange={v=>set('name',v)}/>
        <Select title="工作区目录" value={p.root} placeholder="未绑定 · 仅使用项目说明" onChange={v=>set('root',v)} options={inventory.roots.map(r=>[r.path,r.title+' · '+r.path])} hint="目录由 DSH 管理。绑定后，智能体才可在该项目运行。"/>
        <Field title="项目约定" value={p.rule} multi={4} onChange={v=>set('rule',v)} placeholder="技术栈、接口约定、开发与测试入口"/>
        <Multi title="依赖哪些项目" options={doc.projects.filter(x=>!affected.includes(x.id)||p.depends.includes(x.id))} value={p.depends} onChange={v=>set('depends',v)} empty="没有上游项目"/>
        <Toggle checked={p.readOnly} onChange={v=>set('readOnly',v)}>只读参考项目，禁止使用写入型智能体节点</Toggle>
        <Toggle checked={p.diff} onChange={v=>set('diff',v)}>允许提示词使用 Git 差异（{'{{git.diff}}'}）</Toggle>
        <Field title="可引用的相对文件路径" multi={3} value={p.files.join('\n')} placeholder={'src/api.ts\nREADME.md'} onChange={v=>set('files',v.split('\n'))} hint={'每行一个文件。本项目用 {{files.0.text}}，依赖此处的项目可用 {{projects.'+p.id+'.files.0.text}}。'}/>
        <Btn icon={GitBranch} disabled={!p.root} onClick={()=>task(async()=>setSnapshot(await rpc('project',{project:p})))}>读取分支和变更列表</Btn>
        {snapshot&&<pre className="fs-code">{snapshot.git.isGit?[snapshot.git.branch+'  '+snapshot.git.commit.slice(0,10),...snapshot.git.changed].join('\n'):snapshot.git.note}</pre>}
      </div>
      <div className="fs-card fs-stack"><h3>变更影响范围</h3>
        {affected.map(id=>{const target=doc.projects.find(x=>x.id===id);return <div key={id} className="fs-impact"><FolderGit2 size={16}/><span>{target.name}</span><small>{id===p.id?'变更来源':'依赖 '+target.depends.filter(d=>affected.includes(d)).map(d=>doc.projects.find(x=>x.id===d)?.name).join('、')}</small></div>})}
        <Related studio={studio} title="涉及节点" matches={n=>affected.includes(n.project)}/>
        <Btn icon={Play} onClick={()=>studio.execute({impact:p.id})} disabled={studio.isLive||studio.busy}>运行受影响节点及前置依赖</Btn>
      </div>
    </div>}
  </ListEditor>
}
