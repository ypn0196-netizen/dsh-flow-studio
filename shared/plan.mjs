import {kinds,ops,inputId} from './defaults.mjs'
import {plain,compose,refs,matches,requirements,render,lookup} from './template.mjs'
export const unique=xs=>[...new Set(xs)]
export function checkDocument(doc) {
  if(!plain(doc)||doc.schema!==1||typeof doc.id!=='string'||!inputId.test(doc.id)||typeof doc.title!=='string'||!doc.title.trim())throw Error('需要版本 1 的工作流、有效标识和标题')
  if(!plain(doc.inputs))throw Error('工作流输入必须为 JSON 对象')
  if(doc.environment!==undefined&&typeof doc.environment!=='string')throw Error('环境标识错误')
  for(const value of [doc.samples,doc.promptTrials,doc.replays])if(value!==undefined&&!plain(value))throw Error('样本配置必须是一个对象')
  if(JSON.stringify(doc).length>750000)throw Error('单份工作流上限 75 万字符，请缩小内容')
  for(const key of ['blocks','projects','skills','presets','subflows','suites','nodes']){
    const list=doc[key]
    if(!Array.isArray(list)||list.length>200)throw Error(key+' 必须是最多 200 项的数组')
    const used=new Set()
    for(const item of list) {
      if(!plain(item)||typeof item.id!=='string'||!inputId.test(item.id)||['constructor','prototype'].includes(item.id))throw Error(key+' 中的标识必须以英文字母开头，只能含字母、数字、横线和下划线')
      if(used.has(item.id.toLowerCase()))throw Error('标识重复 '+item.id)
      if(/^(con|aux|prn|nul|com\d|lpt\d)$/i.test(item.id))throw Error('请避开系统保留名称 '+item.id)
      used.add(item.id.toLowerCase())
      for(const k of ['needs','skills','tools','blocks','files','depends','requires','conflicts','references','excludeSkills','origins'])if(item[k]!==undefined&&(!Array.isArray(item[k])||item[k].some(v=>typeof v!=='string')))throw Error(item.id+' 的 '+k+' 必须是字符串列表')
      for(const k of ['name','title','body','rule','root','instruction','when','description'])if(item[k]!==undefined&&typeof item[k]!=='string')throw Error(item.id+' 的 '+k+' 必须是文本')
      if(key==='nodes'&&!Object.hasOwn(kinds,item.kind))throw Error('未知节点类型 '+item.kind)
      if(key==='nodes'&&['project','preset','provider','model','tool','suite','agentPreset'].some(k=>item[k]!==undefined&&typeof item[k]!=='string'))throw Error('节点引用必须是文本')
      if(key==='blocks'&&item.overrides!==undefined&&(!plain(item.overrides)||Object.values(item.overrides).some(v=>typeof v!=='string')))throw Error('片段覆盖必须是项目标识到文本的映射')
      if(key==='suites'&&typeof item.baseURL!=='string')throw Error('场景需要站点地址')
      const required=({nodes:['needs','skills','tools','blocks'],projects:['depends','files'],presets:['tools','skills'],suites:['cases','roles','cleanup']})[key]||[]
      for(const prop of required)if(!Array.isArray(item[prop]))throw Error(item.id+' 缺少列表 '+prop)
      if(key==='nodes'&&item.mode&&!['read','write'].includes(item.mode))throw Error('未知文件权限')
      if(key==='skills'&&item.autoMatch!=null&&typeof item.autoMatch!=='string')throw Error('自动匹配规则需要文本')
      if(key==='projects'&&item.files.filter(f=>f.trim()).length>12)throw Error('项目最多可以绑定 12 个文件')
      if(key==='suites'||key==='subflows') {
        if(!Array.isArray(item.steps)||!Array.isArray(item.cleanup??[])||!Array.isArray(item.cases??[])||!Array.isArray(item.roles??[]))throw Error('场景缺少步骤或用例列表')
        const steps=[...item.steps,...item.cleanup||[]]
        if(steps.some(s=>!plain(s)||['title','role','path','selector','response','save','flow','parallel','when','method','field'].some(k=>s[k]!=null&&typeof s[k]!=='string')))throw Error('测试步骤的名称、定位器、变量及地址必须是文本')
        if(steps.some(s=>!plain(s)||typeof s.id!=='string'||!inputId.test(s.id)||!Object.hasOwn(ops,s.op)))throw Error('无效的测试动作或步骤标识 '+item.id)
        if(unique(steps.map(s=>s.id)).length!==steps.length)throw Error('步骤标识重复 '+item.id)
        if((item.roles||[]).some(r=>!plain(r)||typeof r.id!=='string'||!inputId.test(r.id)||typeof r.name!=='string'||r.baseURL!=null&&typeof r.baseURL!=='string')||(item.cases||[]).some(c=>!plain(c)||typeof c.id!=='string'||c.name!=null&&typeof c.name!=='string'||c.title!=null&&typeof c.title!=='string'))throw Error('角色与用例需要有效的标识和名称')
      }
    }
  }
  return doc
}
export function layers(nodes,field='needs'){
  const ids=new Set(nodes.map(n=>n.id))
  if(ids.size!==nodes.length)throw Error('重复的节点标识')
  for(const n of nodes)for(const d of n[field]||[])if(!ids.has(d))throw Error(n.id+' 引用了不存在的依赖 '+d)
  const result=[],rest=new Set(ids)
  while(rest.size){
    const row=nodes.filter(n=>rest.has(n.id)&&(n[field]||[]).every(d=>!rest.has(d))).map(n=>n.id)
    if(!row.length)throw Error('发现循环依赖 '+[...rest].join('、'))
    result.push(row)
    for(const id of row)rest.delete(id)
  }
  return result
}
export function downstream(nodes,roots,field='needs') {
  const active=new Set(roots)
  for(const id of active)for(const n of nodes)if(n[field]?.includes(id))active.add(n.id)
  return [...active]
}
export function upstream(nodes,roots) {
  const active=new Set(roots)
  for(const id of active)for(const k of nodes.find(n=>n.id===id)?.needs??[])active.add(k)
  return [...active]
}
export function expandSteps(doc,seq,stack=[],out=[]) {
  for(const s of seq){
    if(out.length>=250||stack.length>10)throw Error('子流程展开超过限制')
    if(s.op!=='include'){out.push(s);continue}
    if(stack.includes(s.flow))throw Error('子流程循环引用 '+s.flow)
    const child=doc.subflows.find(f=>f.id===s.flow)
    if(!child)throw Error('缺少子流程 '+(s.flow||s.id))
    if(s.when||s.repeat||s.parallel)throw Error('请在子流程内部设置条件、循环与并行')
    expandSteps(doc,child.steps,[...stack,s.flow],out)
  }
  return out
}
export function parallelStages(steps) {
  const groups=[],seen=new Set()
  for(const s of steps){
    if(s.parallel){
      if(!['expectText','expectCount','expectVisible','expectURL','extract','assert','request','screenshot'].includes(s.op)||(s.op==='request'&&!['GET','HEAD'].includes(s.method||'GET')))throw Error('并行仅支持独立的只读步骤 '+s.id)
      const last=groups.at(-1)
      if(last?.[0].parallel===s.parallel){
        if(s.save&&last.some(t=>t.save===s.save))throw Error('并行步骤写入了相同变量 '+s.save)
        last.push(s);continue
      }
      if(seen.has(s.parallel))throw Error('同一并行组请连续排列 '+s.parallel)
      seen.add(s.parallel)
    }
    groups.push([s])
  }
  return groups
}
export function origins(suite){
  if(suite.baseURL==='demo://coupon'){
    if(suite.origins?.length||suite.roles?.some(r=>r.baseURL))throw Error('内置演示不能连接其他站点')
    return []
  }
  return unique([suite.baseURL,...(suite.origins||[]),...suite.roles.map(r=>r.baseURL).filter(Boolean)].filter(Boolean).map(item=>{
    const url=new URL(item)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('测试站点须使用不含凭据的 HTTP(S) 地址')
    return url.origin
  }))
}
export function checkSuite(doc,suite){
  if(!suite)throw Error('请选择 E2E 场景')
  if(!suite.steps.length)throw Error('场景至少需要一步')
  if(suite.browser&&!['auto','chromium','chrome','msedge','firefox','webkit'].includes(suite.browser))throw Error('不支持该浏览器')
  if(!suite.cases?.length||suite.cases.length>40)throw Error('测试矩阵需要 1 至 40 个用例')
  if(!suite.roles?.length||suite.roles.length>12)throw Error('需要 1 至 12 个测试角色')
  if(unique(suite.roles.map(r=>r.id)).length!==suite.roles.length)throw Error('角色标识不能重复')
  if(unique(suite.cases.map(c=>c.id)).length!==suite.cases.length||suite.cases.some(c=>!inputId.test(c.id)))throw Error('用例标识须以英文字母开头且不可重复')
  if(suite.baseURL!=='demo://coupon'){
    let base
    try{base=new URL(suite.baseURL)}catch{throw Error('请输入有效的测试地址')}
    if(!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Error('测试地址只支持不含凭据的 HTTP(S) 地址')
  }
  const allowed=origins(suite)
  const steps=expandSteps(doc,suite.steps), cleanup=expandSteps(doc,suite.cleanup||[])
  if(!steps.length)throw Error('展开后没有可运行步骤')
  if(!steps.some(s=>s.op.startsWith('expect')||s.op==='assert'||s.op==='request'&&s.status!==undefined||s.op==='click'&&s.response&&s.status!==undefined||s.op==='download'))throw Error('请添加至少一个断言或带状态校验的请求')
  parallelStages(steps);parallelStages(cleanup)
  for(const c of suite.cases){
    const row=render(c,{input:doc.inputs,env:doc.environment})
    if(suite.baseURL==='demo://coupon'&&row.limit!==undefined&&(!Number.isInteger(row.limit)||row.limit<1||row.limit>20))throw Error('示例限领张数必须是 1 到 20 的整数')
    const variables=new Set();let total=0
    for(const s of [...steps,...cleanup]){
      if(s.role&&!suite.roles.some(r=>r.id===s.role))throw Error(s.id+' 找不到角色 '+s.role)
      if(['click','fill','select','press','download','check','expectText','expectCount','expectVisible','extract'].includes(s.op)&&!s.selector?.trim())throw Error(s.id+' 缺少定位器')
      if(s.op==='press'&&!s.value)throw Error(s.id+' 缺少按键')
      if(s.op==='download'&&!s.value)throw Error(s.id+' 需要预期文件名')
      if(s.op==='assert'&&(!Object.hasOwn(s,'expected')||!Object.hasOwn(s,'value')))throw Error(s.id+' 缺少实际值或期望值')
      if(s.op==='request'&&s.field&&!Object.hasOwn(s,'expected'))throw Error(s.id+' 未填写响应字段期望值')
      for(const address of [s.path,s.response])if(address&&/^https?:\/\//i.test(address)&&!address.includes('{{')&&!allowed.includes(new URL(address).origin))throw Error('请先登记测试站点 '+new URL(address).origin)
      if(['visit','request','mock'].includes(s.op)&&!s.path?.trim())throw Error(s.id+' 缺少 URL')
      if(s.op==='request'&&!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(s.method||'GET'))throw Error('无效的请求方法')
      if(s.op==='request'&&s.status==null)throw Error('接口请求必须声明预期状态码')
      if(s.headers&&(!plain(s.headers)||Object.values(s.headers).some(v=>typeof v!=='string')))throw Error(s.id+' 请求头必须是文本键值')
      if(['set','extract'].includes(s.op)&&!s.save)throw Error(s.id+' 需要指定输出变量')
      if(s.save&&!inputId.test(s.save))throw Error('无效的输出变量 '+s.save)
      if(s.when)matches(s.when,{input:doc.inputs,case:row,env:doc.environment},{preview:true})
      for(const path of refs(s)){
        const [prefix,key]=path.split('.')
        if(prefix==='vars'&&!variables.has(key))throw Error(s.id+' 引用了尚未定义的变量 '+path)
        if(!['vars','last','index','steps'].includes(prefix)&&lookup({input:doc.inputs,case:row,env:doc.environment},path)===undefined)throw Error(s.id+' 缺少变量 '+path)
      }
      const n=Number(render(s.repeat??1,{case:row,input:doc.inputs,env:doc.environment}))
      if(!Number.isInteger(n)||n<1||n>50)throw Error(s.id+' 重复次数应为 1 至 50')
      total+=n
      if(s.save)variables.add(s.save)
    }
    if(total>500)throw Error('单个用例不得超过 500 个动作')
  }
  return true
}
export function plan(doc,inventory={},options={}) {
  const errors=[], warnings=[], previews={}, inputs={}, effects=new Set()
  const add=(message,node='')=>errors.push({message,node})
  let rows=[],selected=[]
  try{
    checkDocument(doc)
    layers(doc.projects,'depends')
    rows=layers(doc.nodes)
    if(!doc.nodes.length)throw Error('请先添加一个节点')
    selected=doc.nodes.map(n=>n.id)
    if(options.target){
      if(!selected.includes(options.target))throw Error('找不到目标节点')
      selected=upstream(doc.nodes,[options.target])
    }
    if(options.impact){
      if(!doc.projects.some(p=>p.id===options.impact))throw Error('找不到变更源项目')
      const projects=downstream(doc.projects,[options.impact],'depends')
      const chosen=doc.nodes.filter(n=>projects.includes(n.project)).map(n=>n.id)
      selected=selected.filter(id=>upstream(doc.nodes,chosen).includes(id))
    }
    if(!selected.length)throw Error('当前筛选下没有需要执行的节点')
    rows=rows.map(row=>row.filter(id=>selected.includes(id))).filter(r=>r.length)
  }catch(error){add(error.message);return {rows,errors,warnings,previews,selected,effects:[]}}
  for(const row of rows)for(const id of row) {
    const n=doc.nodes.find(x=>x.id===id)
    try{
      const project=doc.projects.find(x=>x.id===n.project)
      if(!project)throw Error('尚未绑定项目')
      const ctx={input:doc.inputs,project,env:doc.environment,steps:inputs}
      if(!matches(n.when,ctx,{preview:true})){previews[id]={skipped:true};continue}
      if(n.when?.trim()){
        const cond=n.when.trim().match(/^!?(?:{{\s*)?steps\.([\w-]+)/)
        if(cond&&!upstream(doc.nodes,n.needs).includes(cond[1]))throw Error('运行条件需要关联上游节点 '+cond[1])
      }
      const {skills,tools,preset}=requirements(doc,n)
      if(n.preset&&!preset)throw Error('缺少能力组合 '+n.preset)
      if(preset?.environment&&preset.environment!==doc.environment)throw Error('组合环境与当前环境不一致')
      const local=doc.skills.filter(s=>skills.includes(s.id))
      for(const k of skills){
        const s=local.find(s=>s.id===k)
        if(s){
          if(!s.body.trim())throw Error('技能内容为空 '+k)
          for(const t of s.requires||[])if(!tools.includes(t))throw Error(k+' 所需工具未授权 '+t)
          for(const other of s.conflicts||[])if(skills.includes(other))throw Error('技能冲突 '+k+' / '+other)
        }else if(!inventory.skills?.some(s=>s.id===k&&s.available!==false&&(!s.project||s.project===n.project)))throw Error('缺少可调用的技能 '+k)
      }
      const replay=n.kind==='mcp'&&n.replay===true
      if(replay&&!doc.replays?.[n.tool])throw Error('此工具没有保存的回放样本')
      for(const tool of tools)if(!replay&&!inventory.tools?.some(t=>t.name===tool&&t.available!==false))throw Error('未发现可用的 MCP 工具 '+tool)
      if(n.kind==='agent'||(n.kind==='mcp'&&!replay)){
        if(!inventory.native)throw Error('此节点需要在 DSH 中运行')
        if(!project.root||!inventory.roots?.some(r=>r.path===project.root))throw Error('请先绑定 DSH 工作区目录')
        if(n.kind==='agent'){
          if(project.readOnly&&n.mode==='write')throw Error('只读参考项目不可启用写入')
          effects.add('调用 DSH 模型'+(n.mode==='write'?'，允许按宿主策略编辑代码':'（只读工具）'))
          if(tools.length)effects.add('此智能体可调用 MCP 工具 '+tools.join('、'))
        }else{
          if(!n.tool)throw Error('未选择 MCP 工具')
          if(!plain(n.args??{}))throw Error('MCP 参数需要 JSON 对象')
          effects.add('调用 '+n.tool)
        }
      }
      if(n.kind==='e2e'){
        const s=doc.suites.find(x=>x.id===n.suite)
        checkSuite(doc,s)
        for(const origin of origins(s))effects.add('访问测试环境 '+origin)
      }
      if(n.kind==='agent'&&!n.instruction?.trim()&&!n.blocks?.length)throw Error('请提供任务说明或提示词片段')
      const before=upstream(doc.nodes,n.needs||[])
      const p=compose(doc,n,{steps:inputs},{preview:true})
      const nodeRefs=unique([...p.bindings,...refs(n.args||{}),...(n.kind==='e2e'?refs(doc.suites.find(s=>s.id===n.suite)).filter(k=>k.startsWith('steps.')):[])])
      for(const key of nodeRefs) {
        if(key.startsWith('steps.')&&!before.includes(key.split('.')[1]))throw Error('变量 '+key+' 需要对应上游连线')
        if(key.startsWith('input.')&&lookup(ctx,key)===undefined)throw Error('输入不存在 '+key)
        if(key.startsWith('projects.')){
          const [,pid,source,index]=key.split('.')
          const upstreamProject=doc.projects.find(x=>x.id===pid)
          if(!upstreamProject||!project.depends.includes(pid))throw Error('请先在项目关联中添加依赖 '+pid)
          if(!['name','rule','id','git','files'].includes(source))throw Error('不可用的关联资料 '+key)
          if(['files','git'].includes(source)&&!inventory.roots?.some(r=>r.path===upstreamProject.root))throw Error(pid+' 尚未绑定目录')
          if(source==='files'&&!upstreamProject.files[Number(index)]?.trim())throw Error('关联项目未选择文件 '+key)
          if(source==='git'&&index==='diff'&&!upstreamProject.diff)throw Error('关联项目未开启 Git 差异 '+pid)
        }
        if(/^(git|files)\./.test(key)){
          if(!inventory.roots?.some(r=>r.path===project.root))throw Error('读取项目上下文需先绑定目录')
          if(key.startsWith('files.')&&!project.files?.[Number(key.split('.')[1])]?.trim())throw Error('未选择文件 '+key)
          if(key==='git.diff'&&!project.diff)throw Error('请在项目中开启 Git 差异')
        }
      }
      if(n.schema&&!plain(n.schema))throw Error('输出 Schema 应为 JSON 对象')
      if(n.blocks?.length!==unique(n.blocks||[]).length)warnings.push({node:id,message:'提示词片段重复'})
      if(p.tokens>12000)warnings.push({node:id,message:'提示词估算超过 12k tokens'})
      previews[id]={...p,skills,tools,nodeRefs}
      if(n.kind==='compose'&&!p.pending.length)inputs[id]={text:p.text}
    }catch(error){add(error.message,id)}
  }
  return {rows,errors,warnings,previews,selected,effects:[...effects]}
}
