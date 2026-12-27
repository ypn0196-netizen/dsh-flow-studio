export const plain = x=>x!==null && typeof x==='object' && !Array.isArray(x)
const blocked=new Set(['__proto__','prototype','constructor'])
export function lookup(obj, key) {
  for(const part of key.split('.')) {
    if(blocked.has(part)||obj==null||!Object.hasOwn(Object(obj),part))return undefined
    obj=obj[part]
  }
  return obj
}
export const asText=value=>typeof value==='string'?value:JSON.stringify(value,null,2)??''
export function refs(template){
  return [...asText(template).matchAll(/{{\s*([\w.-]+)\s*}}/g)].map(m=>m[1])
}
// Deliberately non-recursive: untrusted upstream data cannot introduce executable syntax.
export function render(value,ctx,options={}) {
  if(Array.isArray(value)) return value.map(v=>render(v,ctx,options))
  if(plain(value)) return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,render(v,ctx,options)]))
  if(typeof value!=='string') return value
  const get=key=>{
    const resolved=lookup(ctx,key)
    if(resolved!==undefined) return resolved
    if(options.optional?.(key))return '{{'+key+'}}'
    throw Error('未绑定变量 {{'+key+'}}')
  }
  const entire=value.match(/^{{\s*([\w.-]+)\s*}}$/)
  if(entire) return get(entire[1])
  return value.replace(/{{\s*([\w.-]+)\s*}}/g,(_,key)=>asText(get(key)))
}
export function matches(expression,ctx,{preview=false}={}) {
  if(!expression?.trim())return true
  const parts=expression.trim().match(/^(!)?(?:{{\s*)?([\w.-]+)(?:\s*}})?(?:\s*(==|!=|>=|<=|>|<)\s*(.+))?$/)
  if(!parts)throw Error('条件格式无效，可用 input.enabled 或 case.limit >= 2')
  const [,not,key,op,right]=parts
  const actual=lookup(ctx,key)
  if(preview && actual===undefined && /^(steps|vars|last|case|index)\b/.test(key))return true
  if(actual===undefined && !/^(vars|last|steps)\./.test(key))throw Error('条件变量不存在 '+key)
  let test=!!actual
  if(op){
    let target
    try{target=JSON.parse(right)}catch{target=right}
    switch(op){
      case '==': test=actual===target;break
      case '!=': test=actual!==target;break
      case '>': test=actual>target;break
      case '<': test=actual<target;break
      case '>=': test=actual>=target;break
      case '<=': test=actual<=target;break
    }
  }
  return not?!test:test
}
export function requirements(doc,node) {
  const preset=doc.presets.find(p=>p.id===node.preset)
  const unique=xs=>[...new Set(xs.filter(Boolean))]
  const project=doc.projects.find(p=>p.id===node.project)
  const automatic=doc.skills.filter(s=>{
    if(!['compose','agent'].includes(node.kind)||!s.autoMatch?.trim()||node.excludeSkills?.includes(s.id))return false
    const haystack=[project?.id,project?.name,...project?.files||[],node.title,node.instruction,...Object.values(doc.inputs).map(asText)].join('\n').toLowerCase()
    return s.autoMatch.split(/[,，]/).some(k=>k.trim()&&haystack.includes(k.trim().toLowerCase()))
  }).map(s=>s.id)
  const skills=unique([...(preset?.skills||[]),...(node.skills||[]),...automatic])
  const tools=unique([...(preset?.tools||[]),...(node.tools||[]),node.kind==='mcp'?node.tool:null])
  return {skills,tools,preset,automatic}
}
export function compose(doc,node,extra={},options={}) {
  const project=doc.projects.find(p=>p.id===node.project)||{}
  const ctx={ input:doc.inputs, project, env:doc.environment, steps:{}, ...extra }
  const parts=[], pending=new Set(), bindings=new Set()
  const expand=(id,stack=[])=>{
    if(stack.includes(id))throw Error('提示词片段循环引用 '+[...stack,id].join(' → '))
    const b=doc.blocks.find(x=>x.id===id)
    if(!b)throw Error('缺少提示词片段 '+id)
    if(!matches(b.when,ctx,options))return ''
    const body=b.overrides?.[node.project]??b.body
    if(typeof body!=='string')throw Error('片段正文无效 '+id)
    return body.replace(/{{>\s*([\w-]+)\s*}}/g,(_,k)=>expand(k,[...stack,id]))
  }
  function include(id,title,body,source='block') {
    if(!body)return
    if(source!=='skill')for(const key of refs(body))bindings.add(key)
    const text=source==='skill'?body:asText(render(body,ctx,{optional:key=>{
      if(options.preview && /^(steps|files|git|projects|artifacts)\./.test(key)){pending.add(key);return true}
      return false
    }}))
    if(text.trim())parts.push({id,title,text,source})
  }
  for(const id of node.blocks||[])include(id,doc.blocks.find(x=>x.id===id)?.title,expand(id))
  include('instruction','本步说明',node.instruction,'node')
  const loaded=options.skillBodies||{}
  for(const id of requirements(doc,node).skills){
    const skill=doc.skills.find(s=>s.id===id)
    const content=loaded[id]??skill?.body
    if(content)include(id,skill?.name??id,'【技能 · '+(skill?.name??id)+'】\n'+content,'skill')
    else if(options.preview)pending.add('skill:'+id)
    else throw Error('技能内容不可用 '+id)
  }
  if(node.schema&&node.kind==='agent')include('schema','输出结构','仅返回符合以下 JSON Schema 的 JSON 数据。\n'+JSON.stringify(node.schema),'skill')
  const text=parts.map(p=>p.text).join('\n\n')
  if(text.length>120000)throw Error('提示词超过 12 万字符，请缩小材料范围')
  return {parts,text,pending:[...pending],bindings:[...bindings],tokens:Math.ceil((text.replace(/[^\x00-\x7F]/g,'').length/3.7)+(text.match(/[^\x00-\x7F]/g)?.length||0)/1.5)}
}
export function cleanText(value,max=32000){
  return String(value??'').replace(/(Bearer\s+)[^\s"']+/ig,'$1[隐藏]').replace(/((?:api[-_]?key|access[-_]?token|password|secret|cookie|authorization)\s*["']?\s*[:=]\s*["']?)[^"'\s,;&}]+/gi,'$1[隐藏]').replace(/\b(?:sk|ghp|github_pat)[-_][A-Za-z0-9_-]{15,}/g,'[隐藏]').slice(0,max)
}
export function scrub(obj,limit=32000) {
  if(Array.isArray(obj))return obj.map(x=>scrub(x,limit))
  if(plain(obj))return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,/^(?:api[-_]?key|token|access[-_]?token|refresh[-_]?token|password|secret|cookie|authorization|set-cookie)$/i.test(k)?'[隐藏]':scrub(v,limit)]))
  return typeof obj==='string'?cleanText(obj,limit):obj
}
