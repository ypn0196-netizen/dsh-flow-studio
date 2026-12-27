import {resolveRoot} from './projects.mjs'
import {shortened} from '../shared/library.mjs'

// Always resolve by the *source* workspace. Identically named skills in the
// destination must not shadow the implementation the owner selected.
const validName=name=>typeof name==='string'&&name.length<=160&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
const allowed=s=>s?.invocation?.modelInvocable===true&&s.invocation.userInvocable===true
async function lookup(links,workspace,signal,sid){
  if(typeof workspace!=='string'||workspace.length>320)throw Error('请选择 Skill 来源工作区')
  const registry=links.ctx?.skills
  if(!registry?.list||!registry?.get)throw Error('DSH 技能服务不可用')
  const scope=links.ctx?.agents?.get?.(sid)
  if(!workspace)return {registry,options:{signal,scope},name:'全局'}
  const w=links.library.workspaces().find(w=>w.id===workspace)
  if(!w)throw Error('Skill 来源工作区已失效')
  const cwd=await resolveRoot({root:w.path},[w]).catch(()=>{throw Error('Skill 来源目录不可用')})
  signal?.throwIfAborted()
  return {registry,options:{cwd,signal,scope},name:w.name}
}
export async function skillCatalog(links,workspace,signal,sid){
  const {registry,options}=await lookup(links,workspace,signal,sid)
  const rows=await registry.list(options)
  signal?.throwIfAborted()
  return rows.filter(s=>validName(s.name)).map(s=>({id:s.name,name:s.name,
    description:shortened(s.description,420),provider:shortened(s.provider,90),source:shortened(s.source,90),available:allowed(s)}))
}
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
// DSH profiles do not necessarily expose the host's JS packages to installed
// plugins. Emit the documented skill-invocation frame with the provider's base.
function resourceHint(skill){
  const base=skill.resourceBase
  if(!base)return '资源由 '+escape(skill.provider)+' 提供，按需加载。'
  if(base.kind==='directory'&&base.path&&!base.host)return '技能资源目录 '+escape(base.path)+'\n相对路径以此目录为准，在 DSH 现有权限内按需加载。'
  if(base.kind==='url'&&base.url)return '技能资源基址 '+escape(base.url)+'\n相对地址以此为准，在 DSH 现有权限内按需加载。'
  if(base.kind==='opaque'&&base.description)return '资源说明 '+escape(base.description)
  throw Error('此 Skill 的资源位置暂不支持跨会话使用')
}
export async function resolveSkill(links,input,signal,sid){
  if(!validName(input.id))throw Error('无效的 Skill 名称')
  const {options,registry,name}=await lookup(links,input.workspace,signal,sid)
  let skill
  try{skill=await registry.get(input.id,options)}catch{throw Object.assign(Error('暂时无法加载 Skill，请重试'),{transient:true})}
  signal?.throwIfAborted()
  if(!skill||skill.name!==input.id||!allowed(skill))throw Error('Skill 已失效或 DSH 不允许在会话中调用')
  if(typeof skill.content!=='string'||!skill.content.trim()||skill.content.length>360000)throw Error('Skill 内容为空或过长')
  const spec={type:'skill',workspace:input.workspace,id:skill.name}
  const body=['<skill_content name="'+skill.name+'">','<skill_resources>',resourceHint(skill),'</skill_resources>',
    '', '<skill_instructions>',skill.content,'</skill_instructions>','</skill_content>'].join('\n')
  return {spec,kind:'skill',title:skill.name,body,summary:shortened(skill.description,150),category:'DSH Skill',origin:name,provider:shortened(skill.provider,90),
    identity:[input.workspace,options.cwd??'',skill.provider,skill.source,skill.path??'']}
}
