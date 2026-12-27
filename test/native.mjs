import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {startHarness} from '../scripts/harness.mjs'
import {openBrowser} from '../host/browser.mjs'
const fixture=!!process.env.FLOW_FIXTURE
const h=await startHarness({fixture,packageDir:process.env.FLOW_PACKAGE,desktop:process.env.FLOW_DESKTOP==='1'})
let browser,page
const errors=[]
try{
  await mkdir('.dev/checks',{recursive:true})
  browser=await openBrowser()
  page=await browser.newPage({viewport:{width:1500,height:953},locale:'zh-CN'})
  page.setDefaultTimeout(20000)
  await page.route('**/*',r=>{const u=new URL(r.request().url());return /^https?:$/.test(u.protocol)&&!['127.0.0.1','localhost'].includes(u.hostname)?r.abort():r.continue()})
  page.on('pageerror',e=>{errors.push(e.message);console.error('page:',e.message.slice(0,450))})
  page.on('console',m=>{if(['error','warning'].includes(m.type()))console.log('client:',m.text().replace(/token=[^&\s]+/g,'token=***').slice(0,500))})
  await page.goto(h.url,{waitUntil:'domcontentloaded'})
  const panel=page.getByText('开发编排',{exact:true}).first()
  await panel.waitFor()
  const onboarding=page.getByText('继续',{exact:true}).last()
  try{await onboarding.waitFor({timeout:4000});await onboarding.click()}catch{ /* May be absent on later builds. */ }
  const welcome=page.getByText('开始使用',{exact:true}).last()
  try{await welcome.waitFor({timeout:2500});await page.keyboard.press('Escape');await welcome.waitFor({state:'hidden',timeout:1100})}
  catch{if(await welcome.isVisible())await page.getByRole('button',{name:/关闭|Close/}).last().click({timeout:3500})}
  await panel.click()
  await page.locator('.fs-root .fs-node').first().waitFor()
  if(process.env.FLOW_COHOST==='1'){
    const workroom=page.getByText('协作工作台',{exact:true}).first()
    await workroom.waitFor()
    await workroom.click()
    await page.locator('.ds-workroom').first().waitFor({timeout:10000})
    await panel.click()
    await page.locator('.fs-root .fs-node').first().waitFor()
    console.log('Existing Workroom panel and Flow Studio active in the same profile')
  }
  await page.screenshot({path:'.dev/checks/native.png'})
  assert.equal(await page.locator('.fs-node').count(),4)
  await page.locator('.fs-root').getByRole('button',{name:'预检',exact:true}).click()
  await page.getByRole('dialog',{name:'预检通过'}).waitFor()
  await page.keyboard.press('Escape')
  console.log('DSH native UI, owner RPC, document and plan OK')
  await page.locator('.fs-root').getByRole('button',{name:'运行',exact:true}).click()
  await page.locator('.fs-heading .fs-status.passed').waitFor({timeout:27000})
  assert.equal(await page.locator('.fs-case').count(),2)
  await page.locator('.fs-root').getByRole('button',{name:'工作流',exact:true}).click()
  console.log('Two real Playwright scenarios completed in the DSH host')
  if(fixture&&process.env.FLOW_KNOWLEDGE==='1'){
    const {testKnowledge}=await import('./knowledge-native.mjs')
    await testKnowledge(page,h)
  }else if(fixture&&process.env.FLOW_PROMPTS==='1'){
    const {testPromptPolicies}=await import('./prompt-native.mjs')
    await testPromptPolicies(page,h)
  }else if(fixture&&process.env.FLOW_COMPOSER==='1'){
    const {testComposer}=await import('./composer-native.mjs')
    await testComposer(page,h)
  }else if(fixture&&process.env.FLOW_CONTEXT==='1'){
    const {testContext}=await import('./context-native.mjs')
    await testContext(page,h)
  }else if(fixture&&process.env.FLOW_SESSION_LINKS==='1'){
    const {testSessionLinks}=await import('./links-native.mjs')
    await testSessionLinks(page,h)
  }else if(fixture&&process.env.FLOW_LIBRARY==='1'){
    const {checkLibrary}=await import('./library-native.mjs')
    await checkLibrary(page,h,{desktop:process.env.FLOW_DESKTOP==='1'})
  }else if(fixture){const {checkFixture}=await import('./fixture-check.mjs');await checkFixture(page,h)}
  assert.deepEqual(errors,[])
}catch(e){
  console.error('Host',h.logs.join('').slice(-3800))
  if(page){
    console.error('UI', (await page.locator('body').innerText().catch(()=>'' )).slice(0,1200))
    await page.screenshot({path:'.dev/checks/native-error.png'}).catch(()=>{})
  }
  throw e
}finally{await browser?.close();await h.stop()}
