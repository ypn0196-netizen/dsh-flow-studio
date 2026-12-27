import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile} from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {runSuite} from '../host/e2e.mjs'
import {createService} from '../host/service.mjs'
import {Recorder} from '../host/recorder.mjs'
import {demo,blank,makeSuite} from '../shared/defaults.mjs'
import {sameOrigin} from '../host/browser.mjs'
await mkdir('.dev',{recursive:true})
const temp=()=>mkdtemp(path.resolve('.dev/test-e2e-'))
async function site(handler){
  const server=http.createServer(handler)
  await new Promise((res,rej)=>{server.on('error',rej);server.listen(0,'127.0.0.1',res)})
  return {url:'http://127.0.0.1:'+server.address().port,close:()=>{server.close();server.closeAllConnections()}}
}
function frontend(req,res){
  if(req.url==='/file.csv'){res.writeHead(200,{'Content-Disposition':'attachment; filename="check.csv"','Content-Type':'text/csv'});res.end('Name,Quantity\nTest,3');return}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
  res.end('<main><h1>用户端</h1><input id="query"><input id="password" type="password"><select id="kind"><option value="one">one</option><option value="two">two</option></select><input type="checkbox" id="agree"><button onclick="document.querySelector(\'output\').textContent=document.querySelector(\'#query\').value">显示</button><output></output><a href="/file.csv">导出</a><button id="mock" onclick="fetch(\'/mock\').then(r=>r.json()).then(v=>document.querySelector(\'output\').textContent=v.label)">读取</button></main>')
}
test('浏览器动作、变量传递、下载、可控模拟和第二站点', {timeout:35000},async()=>{
  const app=await site(frontend),admin=await site((req,res)=>{res.setHeader('content-type','text/html;charset=utf-8');res.end('<h1>管理端</h1>')})
  try{
    const doc=blank(),s=makeSuite()
    s.baseURL=app.url;s.roles.push({id:'manager',name:'管理',baseURL:admin.url})
    const action=(op,settings={})=>({id:'s-'+Math.random().toString(36).slice(2,10),op,role:'buyer',...settings})
    s.steps=[action('visit',{path:'/'}),action('expectURL',{value:'/'}),action('expectVisible',{selector:'h1'}),
      action('fill',{selector:'#query',value:'已录入'}),action('press',{selector:'#query',value:'Tab'}),
      action('select',{selector:'#kind',value:'two'}),action('check',{selector:'#agree'}),
      action('click',{selector:'role=button|显示'}),action('extract',{selector:'output',save:'label'}),
      action('assert',{value:'{{vars.label}}',expected:'已录入'}),action('expectCount',{selector:'button',value:2}),
      action('mock',{path:'/mock',body:{label:'模拟结果'}}),action('click',{selector:'#mock',response:'/mock',status:200}),
      action('expectText',{selector:'output',value:'模拟结果'}),action('download',{selector:'text=导出',value:'check.csv'}),
      action('visit',{path:'/',role:'manager'}),action('expectText',{selector:'h1',value:'管理端',role:'manager'}),action('screenshot',{role:'manager'})]
    doc.suites=[s]
    const report=await runSuite({doc,suite:s,dir:await temp(),signal:AbortSignal.timeout(30000)})
    assert.equal(report.status,'passed',report.cases[0]?.error)
    assert.equal(report.cases[0].steps.length,18)
    assert.ok(report.cases[0].artifacts.some(a=>a.type==='image/png'))
    assert.throws(()=>sameOrigin(app.url,admin.url),/超出/)
  }finally{app.close();admin.close()}
})
test('录制独立浏览器操作并排除密码', {timeout:30000},async()=>{
  const app=await site(frontend),recorder=new Recorder()
  try{
    await recorder.start(app.url,'buyer',true)
    const page=recorder.active.page
    await page.fill('#query','示例关键词');await page.press('#query','Tab')
    await page.fill('#password','test-secret-only');await page.press('#password','Tab')
    await page.selectOption('#kind','two');await page.check('#agree')
    await page.getByRole('button',{name:'显示'}).click()
    await page.waitForTimeout(250)
    const steps=await recorder.stop()
    assert.ok(steps.some(s=>s.op==='click'))
    assert.ok(steps.some(s=>s.value==='示例关键词'))
    assert.doesNotMatch(JSON.stringify(steps),/test-secret-only/)
    assert.equal(recorder.state(),null)
  }finally{await recorder.stop();app.close()}
})
test('断点现场、断点继续和报告附件', {timeout:40000},async()=>{
  const s=createService({root:await temp()}),doc=demo()
  doc.suites[0].steps[2].breakpoint=true
  try{
    const row=await s.runner.start(doc,1,{cases:{verify:['configured']}})
    let current
    for(let i=0;i<250;i++){
      current=await s.runner.status(row.id)
      if(current.status==='waiting')break
      await delay(60)
    }
    assert.equal(current.status,'waiting',current.error)
    assert.equal(current.waiting.kind,'e2e')
    assert.ok(current.waiting.prompt.includes('activity'))
    const img=current.nodes.at(-1).report.cases[0].artifacts.find(x=>x.type==='image/png')
    assert(img)
    const chunk=await s.call('artifact',{id:row.id,node:'verify',file:img.file})
    assert.ok(chunk.data.length>100)
    await assert.rejects(s.call('artifact',{id:row.id,node:'verify',file:'../../report.html'}),/未登记/)
    s.runner.control(row.id,'continue')
    await s.runner.jobs.get(row.id).done
    assert.equal((await s.runner.status(row.id)).status,'passed')
    const xml=await readFile(path.join(s.store.runDir(row.id),'junit.xml'),'utf8')
    assert.match(xml,/failures="0"/)
  }finally{await s.close()}
})
test('真实故障保留并行检查、清理和 Trace，复测不覆盖原证据',{timeout:35000},async()=>{
  const s=createService({root:await temp()}),doc=demo()
  doc.suites[0].timeout=1400
  try{
    const row=await s.runner.start(doc,1,{fault:true,cases:{verify:['configured']}})
    await s.runner.jobs.get(row.id).done
    const failed=await s.runner.status(row.id,true)
    const c=failed.nodes.at(-1).report.cases[0]
    assert.equal(failed.status,'failed')
    assert.equal(c.steps.find(x=>x.id==='api-total').actual,2)
    assert.equal(c.steps.find(x=>x.id==='admin-total').actual,'3')
    assert.equal(c.steps.at(-1).actual,404)
    assert.ok(c.artifacts.some(x=>x.file.endsWith('.zip')))
    const retry=await s.runner.start(doc,1,{retry:row.id})
    await s.runner.jobs.get(retry.id).done
    const result=await s.runner.status(retry.id,true)
    assert.equal(result.status,'passed',result.error)
    assert.equal(result.nodes.at(-1).report.cases.length,1)
    assert.equal((await s.runner.status(row.id)).status,'failed')
    doc.inputs.limit=4
    await assert.rejects(s.runner.start(doc,1,{retry:row.id}),/版本已变动/)
  }finally{await s.close()}
})
