import React,{useEffect,useState,useRef} from 'react'
import {FlaskConical,Plus,Play,Trash2,GripVertical,Copy,ChevronDown,ChevronRight,Settings2,Sparkles,CircleDot,Square,FileJson,Link2,RefreshCw,Bug,MousePointerClick,Globe2,Code2,CheckCheck,Camera,Box,ArrowRight,SquarePen,Rows3,Layers,Group,Tags,FolderGit2} from 'lucide-react'
import {Matrix} from './Matrix.jsx'
import {ops,makeStep,makeNode,makeSuite,uid} from '../shared/defaults.mjs'
import {checkSuite,checkDocument} from '../shared/plan.mjs'
import {asText,plain} from '../shared/template.mjs'
import {Btn,Select,Field,Multi,Label,Toggle,Empty,Notice,Heading,Move,shift,JsonButton,Modal,useSelection} from './ui.jsx'
const selectorOps=['click','fill','select','check','press','download','expectText','expectVisible','expectCount','extract']
const valueOps=['fill','select','press','download','expectText','expectURL','expectCount','set','assert']
const parallelOps=['request','expectText','expectCount','expectURL','expectVisible','extract','assert','screenshot']
const icon=op=>op==='request'||op==='mock'?Globe2:op.startsWith('expect')||op==='assert'?CheckCheck:op==='screenshot'?Camera:op==='include'?Layers:op==='set'?Box:MousePointerClick
function typed(s){
  if(s==='')return ''
  try{return JSON.parse(s)}catch{return s}
}
function RowEditor({studio,step:s,change,roles,subflows,onRemove,cleanup}){
  const set=(k,v)=>change(x=>{if(v===undefined)delete x[k];else x[k]=v})
  const op=s.op
  return <div className="fs-step-editor fs-stack">
    <div className="fs-cols"><Field title="步骤名称" value={s.title} placeholder={ops[op]} onChange={v=>set('title',v)}/>
      {op!=='include'&&<Select title="浏览器身份" value={s.role||roles[0]?.id} options={roles} onChange={v=>set('role',v)}/>}</div>
    {op==='include'&&<Select title="引用子流程" options={subflows} placeholder="选择子流程" value={s.flow} onChange={v=>set('flow',v)}/>}
    {['request','visit','mock'].includes(op)&&<Field title="请求地址" mono value={s.path} onChange={v=>set('path',v)} placeholder="/api/items?id={{vars.id}}" hint="相对路径以当前身份的地址为准，也可使用场景中登记的其他站点。"/>}
    {op==='request'&&<Select title="HTTP 方法" value={s.method||'GET'} options={['GET','POST','PUT','PATCH','DELETE','HEAD']} onChange={v=>set('method',v)}/>}
    {selectorOps.includes(op)&&<Field title="定位器" mono value={s.selector} onChange={v=>set('selector',v)} placeholder="role=button|登录" hint="支持 CSS、testid=、text=、label=、placeholder= 和 role=角色|名称。"/>}
    {op==='click'&&<Field title="同时等待响应" mono value={s.response} onChange={v=>set('response',v||undefined)} placeholder="可选，例如 /api/submit"/>}
    {(op==='request'||op==='mock'||op==='visit'||op==='click'&&s.response)&&<Field title={op==='mock'?'响应码':'预期 HTTP 状态码'} value={s.status} type="number" onChange={v=>set('status',v===''?undefined:v)} placeholder="200"/>}
    {['request','mock'].includes(op)&&<div className="fs-stack">
      <div className="fs-row wrap"><JsonButton studio={studio} title="请求或模拟正文" label="编辑正文" value={s.body||{}} kind="any" onChange={v=>set('body',v)}/>
        {op==='request'&&<JsonButton studio={studio} title="请求头" label="编辑请求头" value={s.headers||{}} onChange={v=>set('headers',v)} description="参数保存在工作流中。不要粘贴真实令牌或密码。"/>}
        {s.body!=null&&<Btn tone="ghost danger" onClick={()=>set('body',undefined)}>移除正文</Btn>}</div>
      {s.body!=null&&<pre className="fs-code">{asText(s.body)}</pre>}
    </div>}
    {op==='request'&&<Field title="核对响应字段" value={s.field} placeholder="可选，例如 data.count" onChange={v=>change(x=>{x.field=v;if(!v)delete x.expected})}/>}
    {valueOps.includes(op)&&<Field title={op==='download'?'预期下载文件名':op==='press'?'按键（例如 Enter）':op.startsWith('expect')?'期望值':'输入值'} value={asText(s.value)} onChange={v=>set('value',op==='assert'||op==='set'?typed(v):v)} placeholder="支持 {{case.limit}} 和 {{vars.id}}"/>}
    {(op==='assert'||op==='request'&&s.field)&&<Field title="期望数据" mono value={asText(s.expected)} onChange={v=>set('expected',typed(v))} hint="按 JSON 类型解析，可直接引用变量。"/>}
    {op==='check'&&<Toggle checked={s.value!==false} onChange={v=>set('value',v)}>选中此复选框</Toggle>}
    {op==='expectVisible'&&<Toggle checked={s.value!==false} onChange={v=>set('value',v)}>期望可见，取消后检查隐藏</Toggle>}
    {['expectText','expectURL'].includes(op)&&<Toggle checked={s.contains} onChange={v=>set('contains',v)}>包含匹配</Toggle>}
    {op!=='include'&&<>
      {!cleanup&&<Toggle checked={s.breakpoint} onChange={v=>set('breakpoint',v)}>执行前暂停，检查变量和页面现场</Toggle>}
      <div className="fs-cols"><Field title="保存结果为" value={s.save} onChange={v=>set('save',v||undefined)} placeholder="如 order"/>
        <Field title="循环次数" value={s.repeat} onChange={v=>set('repeat',v?typed(v):undefined)} placeholder="1 或 {{case.n}}"/></div>
      <div className="fs-cols"><Field title="执行条件" value={s.when} onChange={v=>set('when',v||undefined)} placeholder="case.limit >= 1"/>
        <Field title="超时毫秒数" type="number" min="250" max="60000" value={s.timeout} onChange={v=>set('timeout',v||undefined)} placeholder="继承场景"/></div>
      {parallelOps.includes(op)&&<Field title="并行组名" value={s.parallel} onChange={v=>set('parallel',v||undefined)} hint="相邻且同组的只读检查同时执行，全部结束后进入下一步。"/>}
    </>}
    <div className="fs-between"><JsonButton studio={studio} title="步骤配置" value={s} onChange={v=>{
        if(!Object.hasOwn(ops,v.op)||['title','selector','path','role','response','method'].some(k=>v[k]!=null&&typeof v[k]!=='string'))return studio.notify('步骤动作、定位器或角色格式无效',true)
        change(x=>{const id=x.id;for(const k of Object.keys(x))delete x[k];Object.assign(x,v,{id})})
      }}/>
      <Btn tone="ghost danger" icon={Trash2} onClick={onRemove}>删除步骤</Btn></div>
  </div>
}
function StepList({studio,item,field,roles,change,heading}){
  const steps=item[field]||[]
  const [open,setOpen]=useState(''),[op,setOp]=useState('visit')
  const drag=useRef(null)
  function add(){
    const step=makeStep(op);step.role=roles[0]?.id
    if(step.op==='include')step.flow=studio.doc.subflows.find(s=>s.id!==item.id)?.id
    change(group=>{group[field]??=[];group[field].push(step)})
    setOpen(step.id)
  }
  const move=(from,to)=>change(x=>shift(x[field],from,to))
  return <div className="fs-card fs-stack">
    <div className="fs-between wrap"><h3>{heading}<span className="fs-counter">{steps.length}</span></h3>
      <div className="fs-row wrap"><Select aria-label={heading+'动作类型'} options={ops} value={op} onChange={setOp}/>
      <Btn tone="subtle" icon={Plus} onClick={add}>添加动作</Btn></div></div>
    {field==='cleanup'&&<small className="fs-muted">无论运行成功、失败或手动停止，都会尝试执行清理。</small>}
    {!steps.length&&<div className="fs-placeholder">还没有{heading}，选择动作类型后添加。</div>}
    <div className="fs-timeline">{steps.map((s,i)=>{
      const Icon=icon(String(s.op)),expanded=s.id===open
      const remove=()=>change(g=>g[field].splice(i,1))
      return <div key={s.id} className={'fs-action-row '+(expanded?'expanded':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(drag.current!=null)move(drag.current,i);drag.current=null}}>
        <div className="fs-step-title">
          <span className="fs-grip" draggable onDragStart={e=>{drag.current=i;e.dataTransfer.setData('text/plain',String(i))}} onDragEnd={()=>drag.current=null}><GripVertical size={15}/></span>
          <button type="button" aria-expanded={expanded} onClick={()=>setOpen(expanded?'':s.id)}>
            <span className="fs-step-no">{i+1}</span><Icon size={16}/><span><b>{s.breakpoint&&field!=='cleanup'&&<span className="fs-red">● 断点　</span>}{s.title||ops[s.op]||s.op}</b><small>{[s.method,s.path||s.selector||s.flow||asText(s.value),s.status&&'→ '+s.status].filter(Boolean).join(' ')}</small></span>
            <span className="fs-step-badges">{s.parallel&&<small>并行 · {s.parallel}</small>}{s.repeat&&<small>× {asText(s.repeat)}</small>}<small>{roles.find(r=>r.id===s.role)?.name||s.role}</small></span>
            {expanded?<ChevronDown size={15}/>:<ChevronRight size={15}/>}
          </button>
          <Move what="步骤" index={i} length={steps.length} onMove={move} onCopy={()=>{const clone={...structuredClone(s),id:uid('step')};change(g=>g[field].splice(i+1,0,clone));setOpen(clone.id)}} onRemove={remove}/>
        </div>
        {expanded&&<RowEditor studio={studio} cleanup={field==='cleanup'} step={s} roles={roles} change={fn=>change(g=>fn(g[field][i]))} onRemove={remove} subflows={studio.doc.subflows.filter(f=>f.id!==item.id)}/>}
      </div>
    })}</div>
  </div>
}
export function Scenarios({studio}){
  const {doc,edit,inventory,ask,confirm,rpc,task,notify,execute}=studio
  const [field,setField]=useState('suites'),[suite,select]=useSelection(doc[field])
  const [caseId,pick]=useState(''),[recording,setRecording]=useState(null),[matrix,setMatrix]=useState(false)
  const [sheet,openSheet]=useState('')
  const sub=field==='subflows',active=doc.nodes.find(n=>n.kind==='e2e'&&n.suite===suite?.id)
  const roles=sub?(doc.suites[0]?.roles||[{id:'buyer',name:'用户'}]):suite?.roles||[]
  function change(fn){edit(d=>fn(d[field].find(s=>s.id===suite.id)))}
  const set=(key,v)=>change(row=>row[key]=v)
  async function create(){
    const result=await ask({kind:'name',title:sub?'新建子流程':'新建测试场景',placeholder:'例如 登录后提交订单',action:'创建'})
    if(!result)return
    const s=sub?{id:uid('part'),steps:[]}:makeSuite()
    s.title=result.value;edit(d=>d[field].push(s));select(s.id);pick('')
  }
  async function remove(){
    if(active||sub&&[...doc.suites,...doc.subflows].some(x=>[...x.steps,...x.cleanup||[]].some(s=>s.flow===suite.id)))return notify('此资源仍被引用，请先解除绑定',true)
    if(await confirm('删除「'+suite.title+'」？','保存之前可使用撤销恢复。','删除',true))edit(d=>d[field]=d[field].filter(x=>x.id!==suite.id))
  }
  function bind(){
    const n={...makeNode('e2e',studio.selected?.project||doc.projects[0]?.id||''),title:suite.title,suite:suite.id}
    edit(d=>d.nodes.push(n));studio.select(n.id);studio.go('flow')
  }
  function run(fault=false,debugSteps=false){
    const cases=caseId?{[active.id]:[caseId]}:{}
    execute({target:active.id,cases,fault,debugSteps})
  }
  async function ai(){
    const root=doc.projects.find(x=>x.id===(active?.project||studio.selected?.project))?.root||inventory.roots[0]?.path
    if(!root)return notify('请先绑定 DSH 工作区',true)
    const res=await ask({kind:'text',title:'让 DSH 起草步骤',description:'将以下说明发送给宿主的默认模型。生成的步骤需经你核对后才会加入场景。',placeholder:'打开登录页，使用测试账号登录，并验证用户中心的标题。',action:'生成草稿'})
    if(!res)return
    const steps=await rpc('aiDraft',{type:'e2e',description:res.value,role:roles[0]?.id,root,confirmed:true})
    const choice=await ask({kind:'json',title:'检查生成的步骤',value:steps,validate:v=>!Array.isArray(v)||v.some(s=>!plain(s)||!ops[s.op])?'步骤不合法':'',action:'追加到场景'})
    if(choice)change(s=>s.steps.push(...choice.value))
  }
  async function record(){
    if(!recording){
      const choice=await ask({kind:'name',title:'录制浏览器操作',value:suite.baseURL,description:'将打开独立浏览器。仅录制同一站点的点击、输入和选择。请只用测试数据，不要输入真实凭据。结束后在此处停止并审阅。',action:'打开录制窗口'})
      if(!choice)return
      const r=await rpc('recordStart',{url:choice.value,role:roles[0]?.id,confirmed:true})
      setRecording(r)
    }else{
      const data=await rpc('recordStop');setRecording(null)
      const result=await ask({kind:'json',title:'检查录制步骤',value:data,description:'检查定位器、移除敏感输入并补充断言。取消会丢弃录制。',action:'追加到场景',validate:v=>!Array.isArray(v)||v.some(s=>!plain(s)||!ops[s.op])?'步骤不合法':''})
      if(result)change(s=>s.steps.push(...result.value))
    }
  }
  useEffect(()=>{rpc('recordState').then(setRecording).catch(()=>{})},[])
  let warnings=''
  if(suite&&!sub)try{checkSuite(doc,suite)}catch(e){warnings=e.message}
  return <div className="fs-scenarios">
    <div className="fs-subhead">
      <div className="fs-row wrap"><div className="fs-pills">
        <button aria-pressed={!sub} onClick={()=>{setField('suites');select('');pick('')}}>测试场景</button>
        <button aria-pressed={sub} onClick={()=>{setField('subflows');select('')}}>子流程</button>
      </div>
      <Select aria-label="选择测试场景" options={doc[field]} value={suite?.id||''} onChange={v=>{select(v);pick('')}}/>
      <Btn icon={Plus} label={sub?'新建子流程':'新建场景'} onClick={create}/></div>
      {!sub&&suite&&<div className="fs-row wrap">{active?<><Select aria-label="筛选用例" value={caseId} options={suite.cases} placeholder="全部用例" onChange={pick}/>
      {suite.baseURL==='demo://coupon'&&<Btn icon={Bug} disabled={studio.busy||studio.isLive} onClick={()=>run(true)}>故障演示</Btn>}
      <Btn icon={Rows3} disabled={studio.busy||studio.isLive} onClick={()=>run(false,true)}>逐步调试</Btn>
      <Btn tone="primary" disabled={studio.busy||studio.isLive} icon={Play} onClick={()=>run(false)}>运行场景</Btn></>:<Btn icon={Link2} tone="subtle" onClick={bind}>添加到画布</Btn>}</div>}
    </div>
    {!suite?<Empty title={sub?'还没有可复用的子流程':'创建你的第一条场景'} description="把登录、数据准备、跨端核对等步骤组合起来。" icon={Layers}><Btn icon={Plus} onClick={create}>新建</Btn></Empty>:
      <div className="fs-scroll"><div key={suite.id} className="fs-content roomy">
        <Heading title={suite.title} description={sub?'作为可复用动作被其他场景引用':suite.cases.length+' 个用例 · '+roles.length+' 个身份 · '+suite.steps.length+' 个主步骤'}>
          {!sub&&<><Btn icon={recording?Square:CircleDot} tone={recording?'red':''} disabled={studio.busy||(!recording&&suite.baseURL==='demo://coupon')} onClick={()=>task(record)}>{recording?'停止录制':'录制操作'}</Btn>
          {inventory.native&&<Btn icon={Sparkles} disabled={studio.busy} onClick={()=>task(ai)}>DSH 生成</Btn>}</>}
          <Btn icon={Copy} label="复制场景" onClick={()=>{const next={...structuredClone(suite),id:uid(sub?'part':'suite'),title:suite.title+' 副本'};edit(d=>d[field].push(next));select(next.id);pick('')}}/>
          <Btn icon={Trash2} tone="danger" label="删除场景" onClick={remove}/>
        </Heading>
        {warnings&&<Notice error>{warnings}</Notice>}
        <div className="fs-card fs-stack">
          <div className="fs-cols"><Field title="名称" value={suite.title} onChange={v=>set('title',v)}/>
            {!sub&&<Field title="站点地址" mono value={suite.baseURL} onChange={v=>set('baseURL',v)} placeholder="http://127.0.0.1:3000"/>}</div>
          {!sub&&<>
            <div className="fs-row wrap"><Btn icon={Rows3} tone="ghost ink" onClick={()=>openSheet('cases')}>用例矩阵 · {suite.cases.length}</Btn>
            <Btn icon={Layers} tone="ghost ink" onClick={()=>openSheet('roles')}>浏览器身份 · {roles.length}</Btn>
            {suite.baseURL!=='demo://coupon'&&<JsonButton studio={studio} title="额外站点" label="额外站点" kind="array" value={suite.origins||[]} description="登记页面需要的 API、静态资源或登录站点，以 JSON 数组填写完整的源地址。" onChange={v=>set('origins',v)}/>}
            <Btn icon={Rows3} tone="ghost ink" onClick={()=>setMatrix(!matrix)}>{matrix?'收起参数':'查看参数'}</Btn></div>
            {sheet&&<Matrix roles={sheet==='roles'} value={suite[sheet]} close={()=>openSheet('')} onSave={v=>{set(sheet,v);pick('')}}/>}
            {matrix&&<pre className="fs-code">{asText(suite.cases)}</pre>}
            <details className="fs-section"><summary>浏览器、超时与证据</summary><div className="fs-cols">
              <Select title="浏览器" options={{auto:'自动 · Chrome / Edge',chrome:'Chrome',msedge:'Edge',chromium:'Chromium',firefox:'Firefox',webkit:'WebKit'}} value={suite.browser||'auto'} onChange={v=>set('browser',v)}/>
              <Select title="保留 Trace" options={{failure:'仅失败时',always:'每次都保留',off:'关闭'}} value={suite.trace} onChange={v=>set('trace',v)}/>
              <Field title="动作超时 (ms)" type="number" value={suite.timeout} onChange={v=>set('timeout',v)}/>
              <Field title="视口宽度" type="number" value={suite.width||1280} onChange={v=>set('width',v)}/>
            </div><p className="fs-muted">Trace 可能包含测试页面内容和网络数据，仅保存在宿主机。内置场景使用临时站点。录制请使用可直接访问的测试站点。</p></details>
          </>}
        </div>
        <StepList studio={studio} key={suite.id+'steps'} heading={sub?'子流程步骤':'执行步骤'} item={suite} field="steps" change={change} roles={roles}/>
        {!sub&&<StepList studio={studio} key={suite.id+'cleanup'} heading="清理步骤" item={suite} field="cleanup" change={change} roles={roles}/>}
      </div></div>}
  </div>
}
