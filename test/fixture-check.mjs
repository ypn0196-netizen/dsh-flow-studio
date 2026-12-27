import assert from 'node:assert/strict'
import {blank,makeNode} from '../shared/defaults.mjs'
import {setTimeout as sleep} from 'node:timers/promises'
import path from 'node:path'
export async function checkFixture(page,h){
  const rpc=async(method,input={})=>page.evaluate(async({method,input})=>{
    const rpcId=crypto.randomUUID()
    const res=await fetch('flow-studio/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId,method,payload:input})})
    const {result}=await res.json()
    if(!result?.ok)throw Error(result?.error?.message||'DSH rpc failed '+res.status)
    return result.value
  },{method,input})
  const doc=blank('本地宿主验证')
  let inv=await rpc('inventory',{document:doc})
  console.log('host capabilities',inv.native,inv.roots.map(r=>r.title),inv.model,inv.manager,inv.servers)
  const root=inv.roots[0]?.path
  assert(root)
  doc.projects[0].root=root
  for(let i=0;i<40;i++){
    inv=await rpc('inventory',{document:doc})
    if(inv.tools.some(t=>t.name.includes('flowdemo')))break
    await sleep(200)
  }
  console.log('available tools',inv.tools.map(t=>t.name),'skills',inv.skills.map(s=>s.name).slice(0,12),'servers',inv.servers)
  const tool=inv.tools.find(t=>t.name.includes('flowdemo'))
  assert(tool,'MCP service not available')
  const skill=inv.skills.find(s=>s.name==='studio-native-check')
  assert(skill)
  const loaded=await rpc('skill',{id:skill.id,project:doc.projects[0]})
  assert.match(loaded.content,/FLOW_SCOPE_MARKER/)
  const probe=await rpc('probe',{name:'flowdemo',confirmed:true})
  console.log('Connection probe',JSON.stringify(probe).slice(0,320))
  const node={...makeNode('agent','app'),id:'native',title:'DSH 测试',skills:[skill.id],instruction:'FLOW_STRUCTURED',schema:{type:'object',properties:{quantity:{type:'integer'}},required:['quantity']},timeout:45}
  const second={...makeNode('mcp','app'),id:'lookup',title:'MCP 读取',tool:tool.name,args:{quantity:'{{steps.native.value.quantity}}'},needs:['native'],timeout:35}
  doc.nodes=[node,second]
  const inspect=await rpc('inspect',{document:doc})
  assert.deepEqual(inspect.summary.errors,[])
  const saved=await rpc('save',{document:doc,version:0})
  let state=await rpc('start',{id:doc.id,version:saved.version,options:{confirmed:true}})
  for(let i=0;i<180&&state.status==='running';i++){await sleep(350);state=await rpc('status',{id:state.id,full:true})}
  console.log('Native workflow',JSON.stringify(state).slice(-2000))
  assert.equal(state.status,'passed',state.error)
  assert.match(state.nodes[0].text,/已读取测试技能/)
  assert.match(state.nodes[1].text,/数量为 7/)
  const debug=await rpc('debugTool',{tool:tool.name,root,args:{quantity:5},confirmed:true})
  assert.match(debug.text,/数量为 5/)
  const steps=await rpc('aiDraft',{type:'e2e',description:'验证首页',root,role:'buyer',confirmed:true})
  assert.equal(steps[1].op,'expectVisible')
  const config={name:'flowadded',transport:'stdio',command:process.execPath,args:[path.resolve('test/fixture/mcp.cjs')],env:{}}
  const request={name:config.name,config,confirmed:true}
  await rpc('connectionSave',{config,confirmed:true})
  assert.equal((await rpc('connections'))[0].active,false)
  await rpc('connectionOn',request)
  for(let i=0;i<50;i++){
    inv=await rpc('inventory',{document:doc})
    if(inv.tools.some(t=>t.name==='mcp__flowadded__count'))break
    await sleep(200)
  }
  assert(inv.tools.some(t=>t.name==='mcp__flowadded__count'),'本地 MCP 连接未启用')
  await rpc('connectionOff',request)
  await rpc('connectionRemove',request)
  assert.deepEqual(await rpc('connections'),[])
  const ui=page.locator('.fs-root')
  const click=async name=>ui.getByRole('button',{name,exact:true}).first().click()
  await click('MCP 工具')
  await ui.getByText('flowdemo',{exact:true}).first().waitFor()
  await ui.getByLabel('参数 JSON',{exact:true}).fill('{"quantity":12}')
  await click('实际调用')
  await ui.getByRole('dialog').getByRole('button',{name:'调用工具',exact:true}).click()
  await ui.locator('pre').filter({hasText:'数量为 12'}).first().waitFor()
  await page.screenshot({path:'.dev/checks/native-mcp.png'})
  await click('工作流')
  await click('预览')
  await click('放入 DSH 草稿')
  await ui.getByRole('dialog').getByRole('button',{name:'追加到草稿'}).click()
  await page.locator('.fs-root').waitFor({state:'hidden',timeout:9000})
  await page.waitForFunction(()=>[...document.querySelectorAll('textarea,[contenteditable=true]')].some(el=>(el.value||el.textContent).includes('每人限领')))
  console.log('MCP add/enable/disable/delete, interactive tool call and native draft handoff OK')
  console.log('Offline DSH provider, native skill, model → MCP, MCP debug and AI draft OK')
}
