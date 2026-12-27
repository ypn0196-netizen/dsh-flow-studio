import React,{useState,useEffect,useRef,useMemo} from 'react'
import {Braces,Bot,Plug,FlaskConical,Hand,Plus,Minus,Maximize2,Network,Trash2,Play,StepForward,Settings2,ChevronRight,ArrowUpRight,FileJson,X,Link2,GripVertical,ArrowDown,Copy,Eye,RotateCcw,PanelRightClose,PanelRightOpen,Check,Unplug,SlidersHorizontal,Layers3,CornerDownRight,TriangleAlert,MapPin,Workflow,GitBranch} from 'lucide-react'
import {kinds,makeNode,uid} from '../shared/defaults.mjs'
import {requirements,asText,plain} from '../shared/template.mjs'
import {layers,downstream} from '../shared/plan.mjs'
import {Field,Label,Select,Multi,Btn,Toggle,Move,shift,Empty,JsonButton,Notice,Modal,Status} from './ui.jsx'
const icons={compose:Braces,agent:Bot,mcp:Plug,e2e:FlaskConical,gate:Hand}
const w=194,h=90,dx=251,dy=138
export function graphLayout(nodes){
  let rows
  try{rows=layers(nodes)}catch{rows=nodes.map(n=>[n.id])}
  const max=Math.max(1,...rows.map(r=>r.length)),coords=new Map()
  rows.forEach((row,a)=>row.forEach((id,b)=>{
    const item=nodes.find(n=>n.id===id)
    const x=Number.isFinite(item?.x)?Math.max(0,Math.min(item.x,12000)):a*dx
    const y=Number.isFinite(item?.y)?Math.max(0,Math.min(item.y,12000)):(max-row.length)*dy/2+b*dy
    coords.set(id,{x,y})
  }))
  return {coords,width:Math.max(0,...[...coords.values()].map(n=>n.x))+w,height:Math.max(0,...[...coords.values()].map(n=>n.y))+h}
}
function Graph({studio}){
  const {doc,edit,select,selected,notify,summary}=studio
  const ref=useRef(),drag=useRef(null)
  const [size,resize]=useState([680,360]),[zoom,zoomTo]=useState(1),[pan,panTo]=useState({x:0,y:0}),[moving,setMoving]=useState(null),[link,setLink]=useState('')
  const {coords,width,height}=useMemo(()=>graphLayout(doc.nodes),[doc.nodes])
  const base=Math.max(.5,Math.min((size[0]-68)/width,(size[1]-72)/height,1.1))
  const scale=base*zoom, tx=(size[0]-width*scale)/2+pan.x,ty=(size[1]-height*scale)/2+pan.y
  useEffect(()=>{
    const obs=new ResizeObserver(entries=>{const b=entries[0].contentRect;resize([b.width,b.height])})
    obs.observe(ref.current);return()=>obs.disconnect()
  },[])
  useEffect(()=>{setLink('')},[doc.id,doc.nodes.length])
  const position=id=>moving?.id===id?moving:coords.get(id)
  function start(e,id){
    if(e.button!==0||e.target.closest('.fs-port,.fs-zoom, .fs-link-tip'))return
    e.stopPropagation()
    if(link&&id&&id!==link){connect(id);return}
    if(id)select(id)
    else if(link){setLink('');return}
    const pos=id?coords.get(id):pan
    drag.current={id,pointer:e.pointerId,fromX:e.clientX,fromY:e.clientY,pos}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e){
    const d=drag.current
    if(!d||e.pointerId!==d.pointer)return
    const x=e.clientX-d.fromX,y=e.clientY-d.fromY
    if(Math.abs(x)+Math.abs(y)<4&&!d.didMove)return
    d.didMove=true
    if(d.id){
      d.next={id:d.id,x:Math.round(Math.max(0,d.pos.x+x/scale)/4)*4,y:Math.round(Math.max(0,d.pos.y+y/scale)/4)*4}
      setMoving(d.next)
    }else panTo({x:d.pos.x+x,y:d.pos.y+y})
  }
  function finish(){
    const d=drag.current;drag.current=null;setMoving(null)
    if(d?.next)edit(a=>Object.assign(a.nodes.find(n=>n.id===d.id),d.next))
  }
  function connect(to){
    if(!link){notify('请先点击上游节点右侧的连接点');return}
    const target=doc.nodes.find(n=>n.id===to)
    if(link===to||downstream(doc.nodes,[to]).includes(link)){notify('此连线会形成循环依赖',true);setLink('');return}
    if(!target.needs.includes(link))edit(d=>d.nodes.find(n=>n.id===to).needs.push(link))
    select(to);setLink('')
  }
  const center=()=>{zoomTo(1);panTo({x:0,y:0})}
  const selectedId=selected?.id
  if(!doc.nodes.length)return <Empty title="从第一个节点开始" description="使用上方的添加节点按钮，开始编排。"/>
  return <div className="fs-graph" ref={ref} onPointerDown={e=>start(e,null)} onPointerMove={move} onPointerUp={finish} onPointerCancel={()=>{drag.current=null;setMoving(null)}}>
    <div className="fs-stage" style={{transform:'translate('+tx+'px,'+ty+'px) scale('+scale+')',width,height}}>
      <svg width={width} height={height} className="fs-wires" aria-hidden="true">
        <defs><marker id="fs-edge-end" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="currentColor" strokeWidth="1.6"/></marker></defs>
        {doc.nodes.flatMap(to=>(to.needs||[]).map(from=>{
          const a=position(from),b=position(to.id);if(!a||!b)return null
          const x=a.x+w+4,y=a.y+h/2,x2=b.x-7,y2=b.y+h/2,c=Math.max(27,(x2-x)*.5)
          const active=to.id===selectedId||from===selectedId
          return <path key={from+':'+to.id} className={active?'on':''} markerEnd="url(#fs-edge-end)" d={'M'+x+' '+y+' C'+(x+c)+' '+y+','+(x2-c)+' '+y2+','+x2+' '+y2}/>
        }))}
      </svg>
      {doc.nodes.map((n,i)=>{
        const p=position(n.id),Icon=icons[n.kind],bad=summary.errors.some(e=>e.node===n.id)
        const active=selectedId===n.id,project=doc.projects.find(k=>k.id===n.project)
        return <div key={n.id} className={'fs-node kind-'+n.kind+(active?' active':'')+(link===n.id?' connecting':'')+(bad?' invalid':'')} style={{width:w,height:h,left:p.x,top:p.y}} onPointerDown={e=>start(e,n.id)}>
          <button className="fs-port inlet" type="button" aria-label={'连接到'+n.title} title="输入端" onClick={()=>connect(n.id)}/>
          <button type="button" className="fs-node-inside" aria-pressed={active} aria-label={'节点 '+n.title} onClick={()=>{if(link&&link!==n.id)connect(n.id);else select(n.id)}}>
            <span className="fs-node-top"><span className="fs-type-icon"><Icon size={17}/></span><span>{kinds[n.kind]}</span><span className="fs-spacer"/>{bad?<TriangleAlert size={14}/>:<span className="fs-nindex">{String(i+1).padStart(2,'0')}</span>}</span>
            <b>{n.title||n.id}</b><small>{project?.id||'未绑定项目'}{n.kind==='e2e'?' · '+(doc.suites.find(s=>s.id===n.suite)?.cases.length||0)+' 用例':''}</small>
          </button>
          <button className="fs-port outlet" type="button" aria-label={'从'+n.title+'连接'} title="点击后选择下游节点" onClick={()=>setLink(link===n.id?'':n.id)}/>
        </div>
      })}
    </div>
    {link&&<div className="fs-link-tip"><Link2 size={14}/>选择下游节点<Btn label="取消连线" icon={X} tone="ghost" onClick={()=>setLink('')}/></div>}
    <div className="fs-zoom">
      <Btn tone="ghost" icon={Minus} label="缩小" onClick={()=>zoomTo(Math.max(.45,zoom*.85))}/>
      <button className="fs-zoom-value" onClick={center} title="适应画布">{Math.round(scale*100)}%</button>
      <Btn tone="ghost" icon={Plus} label="放大" onClick={()=>zoomTo(Math.min(2.8,zoom*1.2))}/>
      <span className="fs-divider"/><Btn tone="ghost" icon={Maximize2} label="适应画布" onClick={center}/>
      <Btn tone="ghost" icon={Network} label="自动排列节点" onClick={()=>{edit(d=>d.nodes.forEach(n=>{delete n.x;delete n.y}));center()}}/>
    </div>
  </div>
}
function Inputs({studio}){
  const {doc,edit,ask,summary,go}=studio
  const [mode,setMode]=useState('vars')
  return <div className="fs-inputs">
    <div className="fs-between"><div className="fs-pills">
      <button aria-pressed={mode==='vars'} onClick={()=>setMode('vars')}>运行参数 <span>{Object.keys(doc.inputs).length}</span></button>
      <button aria-pressed={mode==='issues'} onClick={()=>setMode('issues')}>检查结果 {summary.errors.length?<span className="fs-red">{summary.errors.length}</span>:<Check size={14}/>}</button>
    </div><JsonButton studio={studio} title="运行参数" value={doc.inputs} onChange={inputs=>edit(d=>d.inputs=inputs)} label="编辑参数" description="参数可用 {{input.名称}} 引用。数字、布尔值和数组将保留类型。"/></div>
    {mode==='vars'?<div className="fs-vargrid">
      <Select title="环境" options={{local:'本地',dev:'开发',test:'测试',stage:'预发布',production:'生产'}} value={doc.environment} onChange={env=>edit(d=>d.environment=env)}/>
      {Object.entries(doc.inputs).map(([k,v])=>typeof v==='boolean'?<Toggle key={k} checked={v} onChange={b=>edit(d=>d.inputs[k]=b)}>{k}</Toggle>:v!==null&&typeof v==='object'?
        <JsonButton key={k} studio={studio} value={v} kind={Array.isArray(v)?'array':'object'} title={k} label={k} onChange={val=>edit(d=>d.inputs[k]=val)}/>
        :<Field key={k} title={k} type={typeof v==='number'?'number':'text'} value={v} onChange={s=>edit(d=>d.inputs[k]=s)}/>)}
    </div>:<div className="fs-stack">{[...summary.errors,...summary.warnings].map((e,i)=><button key={i} className="fs-issue" onClick={()=>studio.select(e.node)}>{e.node}　{e.message}</button>)}
      {!summary.errors.length&&!summary.warnings.length&&<p className="fs-muted">依赖与输入检查通过。运行前会再次核对当前宿主能力。</p>}</div>}
  </div>
}
function Inspector({studio}){
  const {selected:n,edit,doc,summary,inventory,ask,confirm,task,copyText,notify,go}=studio
  const [view,setView]=useState('config'),[actual,showActual]=useState(null)
  const preview=actual||summary.previews[n.id],Icon=icons[n.kind]
  useEffect(()=>{showActual(null)},[doc,n.id])
  const set=(key,v)=>edit(d=>{d.nodes.find(x=>x.id===n.id)[key]=v})
  const mutate=fn=>edit(d=>fn(d.nodes.find(x=>x.id===n.id)))
  const forbidden=downstream(doc.nodes,[n.id])
  const availableSkills=[...doc.skills,...inventory.skills.filter(s=>!s.project||s.project===n.project).map(s=>({...s,name:s.name+' · DSH',disabled:!s.available}))]
  const errors=summary.errors.filter(e=>e.node===n.id)
  const req=requirements(doc,n)
  async function remove(){
    if(!await confirm('移除节点？','将同时移除指向“'+n.title+'”的连线。其他节点中的变量引用需重新核对。','移除',true))return
    edit(d=>{d.nodes=d.nodes.filter(x=>x.id!==n.id);d.nodes.forEach(x=>x.needs=x.needs.filter(k=>k!==n.id))})
    studio.select('')
  }
  return <aside className={'fs-inspector kind-'+n.kind}>
    <div className="fs-inspector-head">
      <div className="fs-between"><div className="fs-row"><span className="fs-type-icon"><Icon size={17}/></span><h3>{n.title||n.id}</h3></div>
      <div className="fs-row smallgap"><Btn icon={Copy} tone="ghost" label="复制节点" onClick={()=>{const clone={...structuredClone(n),id:uid('node'),title:n.title+' 副本'};delete clone.x;delete clone.y;edit(d=>d.nodes.push(clone));studio.select(clone.id)}}/><Btn icon={Trash2} label="移除节点" tone="ghost danger" onClick={remove}/></div></div>
      <div className="fs-pills wide">{[['config','配置'],['capabilities','技能与工具'],['preview','预览']].map(([id,label])=><button key={id} aria-pressed={view===id} onClick={()=>setView(id)}>{label}</button>)}</div>
    </div>
    <div className="fs-inspector-body fs-stack">
      {errors.map((e,i)=><Notice key={i} error>{e.message}</Notice>)}
      {view==='config'?<>
        <Field title="节点名称" value={n.title} onChange={v=>set('title',v)}/>
        <div className="fs-cols">
          <Select title="执行方式" value={n.kind} options={kinds} onChange={v=>mutate(x=>{x.kind=v;if(v==='e2e')x.suite??=doc.suites[0]?.id;if(v==='agent'&&x.timeout===120)x.timeout=600})}/>
          <Select title="目标项目" value={n.project} options={doc.projects} placeholder="请选择项目" onChange={v=>set('project',v)}/>
        </div>
        {n.kind==='e2e'?<>
          <Select title="测试场景" value={n.suite} options={doc.suites} placeholder="请选择场景" onChange={v=>set('suite',v)}/>
          <Btn icon={FlaskConical} onClick={()=>go('tests')}>编辑 E2E 场景</Btn>
        </>:n.kind==='mcp'?<>
          <Select title="MCP 工具" value={n.tool} placeholder="请选择工具" options={[...new Set([...inventory.tools.map(t=>t.name),...Object.keys(doc.replays||{})])]} onChange={v=>mutate(x=>{x.tool=v;x.replay=false;x.args=structuredClone(doc.samples?.[v]||{})})}/>
          {(n.replay||doc.replays?.[n.tool])&&<Toggle checked={n.replay} onChange={v=>set('replay',v)}>使用已保存的响应，不连接真实工具</Toggle>}
          {n.replay&&<Notice>离线回放不会根据参数重新计算结果。</Notice>}
          <JsonButton studio={studio} value={n.args||{}} title="工具参数" label="编辑工具参数" onChange={v=>set('args',v)}/>
          <pre className="fs-code">{asText(n.args||{})}</pre>
        </>:<>
          {n.kind==='agent'&&<>
            <Select title="文件权限" options={{read:'只读工具',write:'允许编辑，遵循 DSH 审批'}} value={n.mode||'read'} onChange={v=>set('mode',v)}/>
            <details className="fs-section"><summary>模型与预设</summary><div className="fs-stack">
              <Field title="提供方" value={n.provider} placeholder={inventory.model?.provider||'使用 DSH 默认'} onChange={v=>set('provider',v)}/>
              <Field title="模型" value={n.model} placeholder={inventory.model?.model||'使用 DSH 默认'} onChange={v=>set('model',v)}/>
              <Field title="Agent 预设 ID" value={n.agentPreset} placeholder="使用默认预设" onChange={v=>set('agentPreset',v)}/>
            </div></details>
          </>}
          <Label title="提示词片段" action={<Btn icon={ArrowUpRight} tone="ghost ink tiny" onClick={()=>go('prompts')}>管理</Btn>}>
            <div className="fs-parts">{n.blocks.map((k,i)=><div className="fs-part" key={k+'-'+i} draggable onDragStart={e=>e.dataTransfer.setData('text/flow-block',String(i))} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const data=e.dataTransfer.getData('text/flow-block');if(data!=='')mutate(x=>shift(x.blocks,Number(data),i))}}>
              <GripVertical size={14} className="fs-drag"/><span>{doc.blocks.find(b=>b.id===k)?.title||k}</span><Move index={i} length={n.blocks.length} what="片段" onMove={(a,b)=>mutate(x=>shift(x.blocks,a,b))} onRemove={()=>mutate(x=>x.blocks.splice(i,1))}/>
            </div>)}</div>
            <Select aria-label="添加提示词片段" value="" options={doc.blocks.filter(b=>!n.blocks.includes(b.id))} placeholder="＋ 添加片段" onChange={v=>{if(v)mutate(x=>x.blocks.push(v))}}/>
          </Label>
          <Field title={n.kind==='gate'?'确认内容':'本步说明'} multi={3} value={n.instruction} onChange={v=>set('instruction',v)} placeholder="可使用 {{input.task}} 等变量"/>
        </>}
        <Multi title="上游依赖" options={doc.nodes.filter(x=>!forbidden.includes(x.id)||n.needs.includes(x.id))} value={n.needs} onChange={v=>set('needs',v)} empty="首个节点，无需依赖"/>
        <details className="fs-section"><summary>条件、超时与输出格式</summary><div className="fs-stack">
          <Field title="节点标识" value={n.id} readOnly hint={'下游可引用 {{steps.'+n.id+'.text}}'}/>
          <Field title="运行条件" value={n.when} onChange={v=>set('when',v)} placeholder="input.limit >= 2"/>
          <Field title="超时秒数" type="number" min="1" max="3600" value={n.timeout} onChange={v=>set('timeout',v)}/>
          {['agent','compose','mcp'].includes(n.kind)&&<><JsonButton studio={studio} title="输出 JSON Schema" value={n.schema||{type:'object'}} label={n.schema?'修改 Schema':'添加 Schema'} onChange={v=>set('schema',v)}/>
            {n.schema&&<Btn tone="ghost danger" onClick={()=>mutate(x=>delete x.schema)}>取消结构校验</Btn>}</>}
        </div></details>
      </>:view==='capabilities'?<>
        <Select title="能力组合" placeholder="按节点单独选择" value={n.preset} options={doc.presets} onChange={v=>set('preset',v)}/>
        {req.preset&&<div className="fs-note">组合带入 {[...req.preset.skills,...req.preset.tools].join('、')||'空'}</div>}
        {req.automatic.length>0&&<div className="fs-note">自动匹配 {req.automatic.map(k=>doc.skills.find(s=>s.id===k)?.name).join('、')}</div>}
        <Multi title="追加技能" value={n.skills} options={availableSkills} onChange={v=>set('skills',v)} empty="请在技能库中添加技能"/>
        {doc.skills.some(s=>s.autoMatch)&&<Multi title="排除自动匹配" options={doc.skills.filter(s=>s.autoMatch)} value={n.excludeSkills} onChange={v=>set('excludeSkills',v)}/>}
        <Multi title="允许的 MCP 工具" value={n.tools} options={inventory.tools.map(t=>t.name)} onChange={v=>set('tools',v)} empty="未发现已连接的 MCP 工具"/>
        <Btn icon={Layers3} onClick={()=>go('skills')}>管理技能与组合</Btn>
        <Btn icon={Plug} onClick={()=>go('mcp')}>查看 MCP 连接</Btn>
        <p className="fs-muted">每步只向模型提供选中的技能正文。MCP 工具授权以当前节点和组合的并集为准。</p>
      </>:<>
        <div className="fs-between"><h3>{n.kind==='e2e'?'执行步骤':'组装结果'}</h3>{preview?.text&&<Btn icon={Copy} label="复制提示词" tone="ghost" onClick={()=>copyText(preview.text)}/>}</div>
        {n.kind==='e2e'?doc.suites.find(s=>s.id===n.suite)?.steps.map((s,i)=><div className="fs-part" key={s.id}>{i+1} · {s.title||s.op}　{s.selector||s.path||s.flow}</div>):n.kind==='mcp'?<pre className="fs-code">{asText({tool:n.tool,args:n.args||{}})}</pre>:<>
          {preview?.pending?.length>0&&<Notice>待解析 {preview.pending.join('、')}</Notice>}
          {preview?.skipped?<p>条件不满足，本步会跳过。</p>:<>
            <div className="fs-row fs-muted">{preview?.text?.length||0} 字符　约 {preview?.tokens||0} tokens</div>
            <pre className="fs-code fs-preview-text">{preview?.text||'暂无内容'}</pre>
            {preview?.parts?.map((p,i)=><div className="fs-between fs-muted" key={i}><span>{p.title}</span><span>{p.text.length} 字符</span></div>)}
            <Btn icon={Eye} onClick={()=>task(async()=>showActual(await studio.rpc('resolve',{document:doc,node:n.id})))}>载入项目与技能正文</Btn>
            {studio.host&&<Btn icon={ArrowUpRight} disabled={studio.busy} onClick={()=>task(async()=>{
              const resolved=await studio.rpc('resolve',{document:doc,node:n.id})
              const folder=inventory.roots.find(r=>r.path===doc.projects.find(p=>p.id===n.project)?.root)
              if(!resolved.text||resolved.pending?.length)throw Error('请先完成上游执行或补齐变量')
              const decision=await ask({kind:'text',title:'放入 DSH 会话草稿',description:'目标工作区 · '+(folder?.title||'当前工作区')+'。只追加草稿，不会自动发送。',value:resolved.text,action:'追加到草稿'})
              if(decision?.value?.trim())studio.host.draft(folder?.id,decision.value)
            })}>放入 DSH 草稿</Btn>}
          </>}
        </>}
      </>}
    </div>
    <div className="fs-inspector-foot"><Btn icon={Play} disabled={studio.busy||studio.isLive} onClick={()=>studio.execute({target:n.id})}>运行至此节点</Btn></div>
  </aside>
}
export function Workspace({studio}){
  const {doc,edit,selected,select,execute,busy,summary}=studio
  const [adding,add]=useState(false),[open,setOpen]=useState(true)
  const [follow,link]=useState(true)
  function create(kind){
    const node=makeNode(kind,selected?.project||doc.projects[0]?.id||'')
    if(follow&&selected)node.needs=[selected.id]
    if(kind==='e2e')node.suite=doc.suites[0]?.id||''
    if(['compose','agent'].includes(kind))node.blocks=doc.blocks.slice(0,1).map(b=>b.id)
    edit(d=>d.nodes.push(node));select(node.id);add(false);setOpen(true)
  }
  return <div className={'fs-work '+(open&&selected?'':'closed')}>
    <div className="fs-work-main">
      <div className="fs-canvas-head"><div className="fs-row"><h3>编排画布</h3><span className="fs-muted">{doc.nodes.length} 节点 · {summary.rows.length} 阶段</span></div>
        <div className="fs-row"><Btn tone="ghost" icon={StepForward} disabled={busy||studio.isLive} onClick={()=>execute({step:true})}>单步运行</Btn>
          <Btn icon={Plus} tone="subtle" onClick={()=>add(true)}>添加节点</Btn>
          <Btn label={open?'收起配置':'打开配置'} icon={open?PanelRightClose:PanelRightOpen} tone="ghost" onClick={()=>setOpen(!open)}/>
        </div></div>
      <Graph studio={studio}/>
      <Inputs studio={studio}/>
    </div>
    {open&&selected&&<Inspector key={selected.id} studio={studio}/>}
    {adding&&<Modal title="插入节点" close={()=>add(false)}>
      {selected&&<Toggle checked={follow} onChange={link}>连接在「{selected.title}」之后</Toggle>}
      <div className="fs-node-choices">{Object.entries(kinds).map(([id,title])=>{
        const Icon=icons[id]
        return <button className={'fs-choice kind-'+id} key={id} onClick={()=>create(id)}><span className="fs-type-icon"><Icon size={18}/></span>
          <div><b>{title}</b><small>{{compose:'组合片段与技能，不调用模型',agent:'在目标工作区启动独立 DSH 会话',mcp:'用结构化参数调用已授权工具',e2e:'运行多角色浏览器与 API 场景',gate:'停在此处，等待你的决定'}[id]}</small></div><ChevronRight size={16}/></button>
      })}</div></Modal>}
  </div>
}
