import {realpath,stat,readFile} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import path from 'node:path'
import {cleanText,plain} from '../shared/template.mjs'
const run=promisify(execFile)
const git=async(cwd,args)=> (await run('git',['--no-optional-locks','-c','core.fsmonitor=false','-c','color.ui=false',...args],{cwd,encoding:'utf8',windowsHide:true,timeout:6000,maxBuffer:2*1024*1024})).stdout.trim()
export function nativeRoots(ctx){
  const values=[]
  for(const w of ctx?.workspaceRegistry?.list?.()??[]){
    const registry=ctx.workspaceRegistry.environments
    const env=w.defaultEnvironmentId&&registry?.get?.(w.defaultEnvironmentId)
    const main=env?registry.mainDirectory(w.defaultEnvironmentId):w.path
    const folders=env?.resources?.filter(x=>x.kind==='dir')||w.folders||w.paths||w.directories||[]
    const paths=[main,...folders.map(p=>typeof p==='string'?p:p.path)]
    for(const root of paths)if(typeof root==='string'&&path.isAbsolute(root)&&!values.some(v=>v.id===w.id&&v.path===root)){
      values.push({id:w.id,title:(w.title||path.basename(root))+(root===main?'':' / '+path.basename(root)),path:root,primary:root===main})
    }
  }
  return values
}
export async function resolveRoot(project,roots) {
  const root=roots.find(r=>r.path===project?.root)
  if(!root)throw Error('请选择宿主已登记的本机工作区')
  const absolute=await realpath(root.path)
  if(!(await stat(absolute)).isDirectory())throw Error('工作区目录不可用')
  return absolute
}
const forbidden=/(^|[\\/])(?:\.git|\.env(?:\..*)?|\.ssh|\.npmrc|\.credentials.*|\.dsh|id_rsa|id_ed25519|.*\.(?:key|pem|pfx|p12|kdbx))([\\/]|$)/i
export async function readProjectFile(root,name){
  if(!name||typeof name!=='string'||path.isAbsolute(name)||name.includes(':')||forbidden.test(name)||name.split(/[\\/]/).includes('..'))throw Error('不允许读取这个文件 '+name)
  const target=await realpath(path.resolve(root,name))
  const relative=path.relative(root,target)
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||forbidden.test(relative))throw Error('文件不在可读取的项目范围内')
  const info=await stat(target)
  if(!info.isFile()||info.size>128000)throw Error('仅支持 128 KB 以内的文本文件')
  const text=await readFile(target,'utf8')
  if(text.includes('\0'))throw Error('不支持二进制内容')
  return cleanText(text,24000)
}
export async function inspectProject(project,roots,{material=false}={}){
  const cwd=await resolveRoot(project,roots)
  const gitInfo={branch:'',commit:'',changed:[],isGit:false}
  try{
    await git(cwd,['rev-parse','--is-inside-work-tree'])
    const [branch,commit,status]=await Promise.all([
      git(cwd,['branch','--show-current']).catch(()=>''),
      git(cwd,['rev-parse','--verify','HEAD']).catch(()=>''),
      git(cwd,['-c','core.quotepath=false','status','--porcelain','--untracked-files=normal','--','.'])
    ])
    Object.assign(gitInfo,{isGit:true,branch:branch||'HEAD',commit,changed:status?status.split(/\r?\n/).filter(l=>!forbidden.test(l.slice(3))).slice(0,80):[]})
  }catch(e){gitInfo.note='未检测到可用 Git 仓库'}
  if(material&&project.diff){
    if(!gitInfo.isGit)throw Error('读取差异需要有效的 Git 仓库')
    const raw=await git(cwd,['diff','--no-ext-diff','--no-textconv','--relative',...(gitInfo.commit?['HEAD']:[]),'--','.'])
    gitInfo.diff=cleanText(raw.split(/(?=^diff --git )/m).filter(section=>!section.split('\n')[0].split(' ').some(p=>forbidden.test(p.replace(/^"|"$/g,'')))).join(''),24000)
  }
  const files=[]
  if(material){
    if((project.files?.length||0)>12)throw Error('每个项目最多可引用 12 个文件')
    for(const name of project.files||[])files.push(name.trim()?{name,text:await readProjectFile(cwd,name.trim())}:null)
  }
  return {git:gitInfo,files}
}
export async function projectInputs(doc,node,keys,roots){
  const project=doc.projects.find(p=>p.id===node.project)
  const output={projects:Object.create(null)}
  const refs=keys||[]
  if(refs.some(k=>/^(git|files)\./.test(k)))Object.assign(output,await inspectProject(project,roots,{material:true}))
  for(const id of project.depends){
    const relevant=refs.filter(k=>k.startsWith('projects.'+id+'.'))
    if(!relevant.length)continue
    const p=doc.projects.find(item=>item.id===id)
    const data={name:p.name,id:p.id,rule:p.rule}
    if(relevant.some(k=>['git','files'].includes(k.split('.')[2])))Object.assign(data,await inspectProject(p,roots,{material:true}))
    output.projects[id]=data
  }
  return output
}
export async function detectLinks(doc,roots){
  const infos=[],warnings=[],suggestions=[]
  for(const project of doc.projects.filter(p=>p.root)){
    const cwd=await resolveRoot(project,roots)
    const info={id:project.id,name:'',deps:[],sources:[],paths:[]}
    try{
      const pkg=JSON.parse(await readProjectFile(cwd,'package.json'))
      if(typeof pkg.name==='string')info.name=pkg.name
      info.deps=Object.keys({...pkg.dependencies,...pkg.devDependencies,...pkg.peerDependencies,...pkg.optionalDependencies})
    }catch(e){if(e.code!=='ENOENT')warnings.push(project.name+' · package.json 无法解析')}
    for(const name of project.files.filter(k=>k.trim())){
      try{
        const text=await readProjectFile(cwd,name)
        if(/\.json$/i.test(name)){
          let spec
          try{spec=JSON.parse(text)}catch{}
          if(plain(spec?.paths)&&(spec.openapi||spec.swagger)){
            info.paths.push(...Object.keys(spec.paths).filter(p=>p.startsWith('/')&&p.length>3&&!p.includes('{')))
            continue
          }
        }
        info.sources.push({name,text})
      }catch{warnings.push(project.name+' · '+name+' 无法读取')}
    }
    infos.push(info)
  }
  for(const consumer of infos)for(const provider of infos){
    if(consumer.id===provider.id||doc.projects.find(p=>p.id===consumer.id).depends.includes(provider.id))continue
    const evidence=[]
    if(provider.name&&consumer.deps.includes(provider.name))evidence.push('package.json 引用了 '+provider.name)
    for(const {name,text} of consumer.sources)for(const endpoint of provider.paths)if(text.includes(endpoint))evidence.push(name+' 使用了 '+endpoint)
    if(evidence.length)suggestions.push({consumer:consumer.id,provider:provider.id,evidence:evidence.slice(0,8)})
  }
  return {suggestions,warnings,scanned:infos.length}
}
