import {mkdir,writeFile,stat} from 'node:fs/promises'
import path from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {ops} from '../shared/defaults.mjs'
import {render,asText,lookup,matches,cleanText,scrub} from '../shared/template.mjs'
import {expandSteps,parallelStages,checkSuite,origins} from '../shared/plan.mjs'
import {demoService} from './demo.mjs'
import {openBrowser,locator,sameOrigin,restrictNetwork} from './browser.mjs'

const bound=(n,min,max,d)=>Number.isFinite(Number(n))?Math.min(max,Math.max(min,Number(n))):d
function compare(actual,expected,what='断言'){
  if(!isDeepStrictEqual(actual,expected))throw Error(what+'未通过。期望 '+asText(expected)+'，实际 '+asText(actual))
}
function trackURL(url){
  try{return new URL(url).pathname.slice(0,280)}catch{return '无效网址'}
}
function message(error) {return cleanText(error?.message||error,1100)}
async function waitEqual(get,expected,timeout,signal,contains=false){
  const until=Date.now()+timeout
  let actual
  do{
    signal.throwIfAborted()
    actual=await get()
    if(contains?String(actual).includes(String(expected)):isDeepStrictEqual(actual,expected))return actual
    await sleep(90,null,{signal})
  }while(Date.now()<until)
  compare(actual,expected)
}
async function runCase({suite,doc,browser,signal,dir,flowContext,onChange,fault,debug},data,index){
  const entry={id:data.id,started:Date.now(),status:'running',steps:[],artifacts:[],network:[],console:[]}
  const fixture=suite.baseURL==='demo://coupon'?await demoService(fault):null
  const base=fixture?.url||suite.baseURL
  const allowed=origins(suite)
  const outDir=path.join(dir,'case-'+index)
  const timeout=bound(suite.timeout,500,60000,8000)
  const variables=Object.create(null),roles=new Map()
  let last={},counter=0
  const update=()=>onChange?.(entry)
  const ctx=()=>({...flowContext,input:doc.inputs,env:doc.environment,case:data,vars:variables,last})
  const attach=async(file,label,type)=>{
    const info=await stat(path.join(outDir,file))
    entry.artifacts.push({file:'case-'+index+'/'+file,label,type,bytes:info.size})
  }
  async function screen(role,label){
    const file='screen-'+String(++counter).padStart(3,'0')+'-'+role.id+'.png'
    await role.page.screenshot({path:path.join(outDir,file),timeout:4000,animations:'disabled',mask:[role.page.locator('input[type="password"]')]})
    await attach(file,label,'image/png')
  }
  async function getRole(id,cleanup=false){
    const k=id||suite.roles[0].id
    if(!roles.has(k)){
      const extraHTTPHeaders=fixture?{'x-flow-role':k}:{}
      const context=await browser.newContext({extraHTTPHeaders,serviceWorkers:'block',acceptDownloads:true,
        locale:'zh-CN',viewport:{width:bound(suite.width,320,2400,1280),height:bound(suite.height,320,1600,800)}})
      const role={context,id:k,page:null,base:suite.roles.find(r=>r.id===k)?.baseURL||base};roles.set(k,role)
      await restrictNetwork(context,base,allowed)
      if(suite.trace!=='off'){
        await context.tracing.start({screenshots:true,snapshots:true,sources:false}); role.tracing=true
      }
      role.page=await context.newPage()
      role.page.on('console',msg=>{if(['error','warning'].includes(msg.type())&&entry.console.length<45)entry.console.push({role:k,type:msg.type(),text:cleanText(msg.text(),320)})})
      role.page.on('pageerror',err=>{if(entry.console.length<45)entry.console.push({role:k,type:'exception',text:message(err)})})
      role.page.on('response',r=>{if(entry.network.length<120&&['fetch','xhr','document'].includes(r.request().resourceType()))entry.network.push({role:k,method:r.request().method(),path:trackURL(r.url()),status:r.status()})})
    }
    return roles.get(k)
  }
  async function action(s,role,log,localSignal){
    const {context,page}=role
    const target=url=>sameOrigin(role.base,url,allowed)
    const t=bound(s.timeout,250,60000,timeout)
    const selector=s.selector?locator(page,s.selector):null
    const details={timeout:t}
    function check(expected,actual,name){
      log.expected=scrub(expected,500);log.actual=scrub(actual,500)
      compare(actual,expected,name)
    }
    if(s.op==='set')return s.value
    if(s.op==='assert'){check(s.expected,s.value,'数据');return s.value}
    if(s.op==='request'){
      const url=target(s.path)
      const method=s.method||'GET'
      const r=await context.request.fetch(url,{method,data:s.body,headers:s.headers,timeout:t,maxRedirects:0,failOnStatusCode:false})
      try{
        entry.network.push({role:role.id,method,path:trackURL(url),status:r.status()})
        check(Number(s.status),r.status(),'HTTP 状态码')
        if(Number(r.headers()['content-length'])>2097152)throw Error('响应正文超过 2 MB')
        const text=await r.text()
        if(text.length>2097152)throw Error('响应正文超过 2 MB')
        let body=text
        try{body=JSON.parse(text)}catch{}
        if(s.field||Object.hasOwn(s,'expected'))check(s.expected,s.field?lookup(body,s.field):body,'响应字段 '+(s.field||''))
        return {status:r.status(),body}
      }finally{await r.dispose()}
    }
    if(s.op==='mock'){
      const url=target(s.path)
      await context.route(url,route=>route.fulfill({status:Number(s.status||200),json:s.body??{}}))
      return {mocked:trackURL(url)}
    }
    if(s.op==='visit'){
      const r=await page.goto(target(s.path),{...details,waitUntil:'domcontentloaded'})
      if(s.status)check(Number(s.status),r?.status(),'页面状态码')
      else if(r&&!r.ok())throw Error('页面返回 HTTP '+r.status())
      target(page.url());return {path:trackURL(page.url()),status:r?.status()}
    }
    if(s.op==='click'){
      if(s.response){
        const expectedURL=new URL(target(s.response))
        const [response]=await Promise.all([
          page.waitForResponse(r=>{const url=new URL(r.url());return url.origin===expectedURL.origin&&url.pathname===expectedURL.pathname&&(!expectedURL.search||url.search===expectedURL.search)},details),
          selector.click(details)
        ])
        if(s.status!==undefined)check(Number(s.status),response.status(),'点击后的响应')
        return {status:response.status()}
      }
      await selector.click(details)
    }else if(s.op==='press')await selector.press(String(s.value),details)
    else if(s.op==='download'){
      const [file]=await Promise.all([page.waitForEvent('download',details),selector.click(details)])
      const name=file.suggestedFilename()
      check(String(s.value),name,'下载文件名')
      const filePath=await file.path()
      if(!filePath)throw Error('文件下载失败')
      const {size}=await stat(filePath)
      if(!size)throw Error('下载文件为空')
      return {name,size}
    }else if(s.op==='fill')await selector.fill(String(s.value??''),details)
    else if(s.op==='select')await selector.selectOption(String(s.value),details)
    else if(s.op==='check')await selector.setChecked(s.value!==false,details)
    else if(s.op==='expectVisible')await selector.waitFor({...details,state:s.value===false?'hidden':'visible'})
    else if(s.op==='extract')return (await selector.innerText(details)).trim()
    else if(s.op==='screenshot')await screen(role,s.title||'步骤截图')
    else if(['expectText','expectCount','expectURL'].includes(s.op)){
      const expected=s.op==='expectCount'?Number(s.value):s.op==='expectURL'?(s.contains?String(s.value):target(s.value)):String(s.value??'')
      log.expected=cleanText(expected,360)
      const get=async()=>{
        const actual=s.op==='expectCount'?await selector.count():s.op==='expectURL'?page.url():(await selector.innerText(details)).trim()
        log.actual=cleanText(actual,360)
        return actual
      }
      return waitEqual(get,expected,t,localSignal,!!s.contains)
    }else throw Error('不支持的动作 '+s.op)
    return true
  }
  async function execute(step,cleanup,localSignal){
    const baseLog={id:step.id,op:step.op,title:step.title||ops[step.op],role:step.role||suite.roles[0].id,cleanup}
    if(!matches(step.when,ctx())){
      entry.steps.push({...baseLog,status:'skipped',ms:0});return
    }
    const times=Number(render(step.repeat??1,ctx()))
    if(!Number.isInteger(times)||times<1||times>50)throw Error('循环次数无效')
    let result
    for(let index=1;index<=times;index++){
      localSignal.throwIfAborted()
      const log={...baseLog,iteration:index,total:times,started:Date.now(),status:'running'}
      entry.steps.push(log);update()
      try{
        const s=render(step,{...ctx(),index})
        const role=await getRole(s.role,cleanup)
        result=await action(s,role,log,localSignal)
        if(s.save)variables[s.save]=result
        log.status='passed'
      }catch(e){
        log.status='failed';log.error=message(e);throw Error(baseLog.title+' · '+log.error,{cause:e})
      }finally{log.ms=Date.now()-log.started;update()}
    }
    return result
  }
  const cancel=()=>{for(const r of roles.values())r.page?.close().catch(()=>{})}
  try{
    await mkdir(outDir,{recursive:true})
    signal.addEventListener('abort',cancel,{once:true})
    for(const stage of parallelStages(expandSteps(doc,suite.steps))){
      signal.throwIfAborted()
      if(debug&&(debug.active()||stage.some(s=>s.breakpoint))&&stage.some(s=>matches(s.when,ctx()))){
        if(entry.artifacts.length<30)for(const r of roles.values())if(r.page&&!r.page.isClosed()&&r.page.url()!=='about:blank')await screen(r,r.id+' · 断点现场').catch(()=>{})
        update()
        await debug.pause({case:data.id,next:stage.map(s=>s.title||ops[s.op]).join(' ＋ '),variables:scrub(variables,700),previous:scrub(last,500)},signal)
        signal.throwIfAborted()
      }
      // Seed contexts in order to prevent two first-use checks racing on the same role.
      if(stage.length>1)for(const s of stage)await getRole(s.role)
      const results=await Promise.allSettled(stage.map(s=>execute(s,false,signal)))
      const errors=results.filter(r=>r.status==='rejected')
      if(errors.length)throw Error(errors.map(e=>message(e.reason)).join(' / '))
      last=results.length===1?results[0].value:Object.fromEntries(results.map((r,i)=>[stage[i].id,r.value]))
    }
    if(!entry.steps.some(s=>s.status==='passed'&&(s.op.startsWith('expect')||s.op==='assert'||s.op==='download'||s.expected!==undefined)))throw Error('本用例没有实际执行任何断言')
    entry.status='passed'
  }catch(e){
    entry.status=signal.aborted?'cancelled':'failed';entry.error=message(signal.reason||e)
    for(const role of roles.values())if(role.page&&!role.page.isClosed())await screen(role,role.id+' · 失败现场').catch(()=>{})
  }finally{
    signal.removeEventListener('abort',cancel)
    const cleanupSignal=AbortSignal.timeout(30000)
    for(const s of expandSteps(doc,suite.cleanup||[])){
      try{await execute(s,true,cleanupSignal)}
      catch(e){entry.cleanupError=[entry.cleanupError,message(e)].filter(Boolean).join(' / ');if(entry.status==='passed')entry.status='failed'}
    }
    for(const r of roles.values()){
      if(r.tracing){
        const retain=suite.trace==='always'||entry.status!=='passed'
        const file='trace-'+r.id+'.zip'
        try{
          await r.context.tracing.stop(retain?{path:path.join(outDir,file)}:{})
          if(retain)await attach(file,r.id+' · Trace','application/zip')
        }catch(e){entry.traceWarning=message(e)}
      }
      await r.context.close().catch(()=>{})
    }
    await fixture?.close()
    entry.ms=Date.now()-entry.started
    entry.network=entry.network.slice(-140)
    await writeFile(path.join(outDir,'steps.json'),JSON.stringify(entry,null,2))
    await attach('steps.json','步骤记录','application/json')
    update()
  }
  return entry
}
export async function runSuite({doc,suite,dir,signal,flowContext={},cases=[],onChange, fault=false,browserType,debug}) {
  checkSuite(doc,suite)
  const rows=suite.cases.filter(c=>!cases.length||cases.includes(c.id))
  if(!rows.length)throw Error('没有选中的测试用例')
  const browser=await openBrowser(browserType||suite.browser)
  const report={suite:suite.id,title:suite.title,started:Date.now(),cases:[],fault:!!(fault&&suite.baseURL==='demo://coupon')}
  try{
    for(const [index,c] of rows.entries()){
      signal.throwIfAborted()
      const data=render(c,{input:doc.inputs,env:doc.environment})
      const entry=await runCase({doc,suite,dir,signal,flowContext,browser,debug,fault:report.fault,onChange:row=>{
        report.cases[index]=row;onChange?.(report)
      }},data,index)
      report.cases[index]=entry
    }
  }finally{await browser.close().catch(()=>{})}
  report.ms=Date.now()-report.started
  report.passed=report.cases.filter(c=>c.status==='passed').length
  report.failed=report.cases.length-report.passed
  report.status=report.failed?'failed':'passed'
  return report
}
