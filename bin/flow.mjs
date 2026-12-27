#!/usr/bin/env node
import {readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {demo} from '../shared/defaults.mjs'
import {inputId} from '../shared/defaults.mjs'
import {checkDocument,origins} from '../shared/plan.mjs'
import {cleanText} from '../shared/template.mjs'
import {Runner} from '../host/runner.mjs'
import {Store} from '../host/store.mjs'
import {harnessAdapter} from '../host/harness.mjs'
const help=[
  'DSH 开发编排 CLI',
  '  dsh-flow demo [--input limit=3] [--fault] [--case configured]',
  '  dsh-flow init <file.json>          写入可编辑的示例，不覆盖已有文件',
  '  dsh-flow check <file.json>         预检本地流程',
  '  dsh-flow preview <file.json>       输出各节点提示词和依赖',
  '  dsh-flow run <file.json> [--target node] [--case id] [--out dir]',
  '  --allow-origin http://127.0.0.1:3000   明确允许的测试站点，可重复',
  '  --workspace id=path                    明确挂载的项目目录，可重复',
  '  --input key=value                      运行参数，自动解析 JSON 值',
  '  退出码 0 通过，1 测试失败，2 配置或运行环境错误。实时模型和 MCP 需要 DSH 宿主。'
].join('\n')
async function main(){
  const {values:args,positionals:[command,file]}=parseArgs({allowPositionals:true,options:{
    input:{type:'string',multiple:true},workspace:{type:'string',multiple:true},'allow-origin':{type:'string',multiple:true},
    target:{type:'string'},case:{type:'string',multiple:true},fault:{type:'boolean'},out:{type:'string'},help:{type:'boolean'}
  }})
  if(args.help||!command){console.log(help);return}
  if(command==='init'){
    if(!file)throw Error('请指定保存位置')
    await writeFile(file,JSON.stringify(demo(),null,2)+'\n',{flag:'wx'})
    console.log('已写入 '+path.resolve(file));return
  }
  if(!['demo','check','preview','run'].includes(command))throw Error(help)
  if(command!=='demo'&&!file)throw Error('请选择工作流 JSON')
  const doc=command==='demo'?demo():checkDocument(JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')))
  for(const pair of args.input||[]){
    const eq=pair.indexOf('='),key=pair.slice(0,eq),value=pair.slice(eq+1)
    if(eq<1||!inputId.test(key)||!Object.hasOwn(doc.inputs,key))throw Error('输入名称无效 '+key)
    try{doc.inputs[key]=JSON.parse(value)}catch{doc.inputs[key]=value}
  }
  const roots=[]
  for(const p of doc.projects)p.root=''
  for(const pair of args.workspace||[]){
    const eq=pair.indexOf('='),id=pair.slice(0,eq),p=doc.projects.find(x=>x.id===id)
    if(eq<1||!p||!pair.slice(eq+1))throw Error('工作区绑定无效 '+pair)
    p.root=path.resolve(pair.slice(eq+1));roots.push({path:p.root,id,title:p.name})
  }
  const adapter=harnessAdapter(null,{roots})
  const runner=new Runner(null,adapter,{cli:true})
  const options={target:args.target,confirmed:true,fault:!!args.fault,cases:{}}
  const {summary}=await runner.inspect(doc,options)
  if(summary.errors.length)throw Error(summary.errors.map(x=>[x.node,x.message].filter(Boolean).join(' · ')).join('\n'))
  if(command==='check'||command==='preview'){
    console.log('预检通过  '+summary.rows.map(r=>r.join(' + ')).join(' → '))
    if(command==='preview')for(const id of summary.rows.flat())console.log('\n['+id+'] '+(summary.previews[id]?.text||''))
    return
  }
  const hosts=new Set((args['allow-origin']||[]).map(x=>new URL(x).origin))
  for(const n of doc.nodes.filter(n=>summary.selected.includes(n.id))){
    if(n.kind==='gate')throw Error('人工确认节点请在 DSH 中运行')
    if(n.kind!=='e2e')continue
    const suite=doc.suites.find(s=>s.id===n.suite)
    for(const origin of origins(suite))if(!hosts.has(origin))throw Error('请通过 --allow-origin 显式允许 '+origin)
    if(args.case?.length){
      if(args.case.some(id=>!suite.cases.some(c=>c.id===id)))throw Error('选择了不存在的用例')
      options.cases[n.id]=args.case
    }
  }
  if(args.case?.length&&!Object.keys(options.cases).length)throw Error('当前流程不包含可筛选的用例')
  runner.store=new Store(path.resolve(args.out||'.flow-studio'))
  const record=await runner.start(doc,1,options)
  const stop=()=>{if(runner.jobs.has(record.id))runner.control(record.id,'cancel')}
  process.once('SIGINT',stop);process.once('SIGTERM',stop)
  await runner.jobs.get(record.id)?.done
  const result=await runner.status(record.id,true)
  for(const n of result.nodes){
    console.log(n.status+'  '+n.title+'  '+(n.ms??0)+' ms')
    for(const c of n.report?.cases||[])console.log('  '+c.status+'  '+c.id+'  '+(c.error||''))
  }
  const target=runner.store.runDir(record.id)
  console.log('报告 '+path.join(target,'report.html'))
  console.log('JUnit '+path.join(target,'junit.xml'))
  if(result.status!=='passed'){console.error(result.error||result.status);process.exitCode=1}
}
main().catch(e=>{console.error(cleanText(e.message,2500));process.exitCode=2})
