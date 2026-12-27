import assert from 'node:assert/strict'
import path from 'node:path'
import {readFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'

// Observe what the real DSH model adapter receives *after* the current user
// message, independently of earlier copies still in the model-visible surface.
export async function testPromptPolicies(page,h){
  const dock=page.locator('[data-context-open]:visible').first()
  const pane=page.locator('.sl-side:visible .cx-pane').first()
  const chat=page.locator('[contenteditable="true"]:visible').last()
  const btn=(name,root=pane)=>root.getByRole('button',{name,exact:true}).first()
  const click=(name,root)=>btn(name,root).click({timeout:6000})
  const shot=async label=>{
    const dismiss=btn('关闭收藏提示',page)
    if(await dismiss.isVisible())await dismiss.click().catch(()=>{})
    await page.mouse.move(760,530)
    await wait(240)
    await page.screenshot({path:'.dev/checks/prompt-'+label+'.png'})
  }
  const add=async(body,policy)=>{
    await click('添加提示词')
    await pane.getByLabel('提示词正文',{exact:true}).fill(body)
    await click('预览提示词')
    assert.equal(await btn('只发一次').getAttribute('aria-pressed'),'true')
    if(policy)await click(policy)
    if(policy==='每轮都发')await shot('every')
    await click('加入会话')
    await btn('查看 '+body).waitFor()
  }
  const send=async(n,text,expected)=>{
    await chat.click()
    await page.keyboard.insertText('PROMPT_CASE_'+n+' '+text)
    await page.keyboard.press('Enter')
    await page.getByText('提示词检查完成 '+n,{exact:true}).first().waitFor({timeout:14000})
    const log=(await readFile(path.join(h.home,'prompt-observations.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
    const trace=log.findLast(item=>item.n===n)
    console.log('Prompt policy observation',JSON.stringify(trace))
    assert(trace&&!trace.reminder)
    assert.deepEqual([trace.once,trace.retain,trace.every],expected)
    assert.equal(trace.entries,expected.reduce((a,b)=>a+b,0))
    assert.equal(trace.context,expected.some(Boolean)?1:0)
    if(n!==8)assert(trace.history)
  }
  await click('返回 DSH 会话',page)
  await dock.click()
  await add('开场时请介绍模型名称')
  await send(1,'hi',[1,0,0])
  await pane.getByText('已发送',{exact:true}).waitFor({timeout:7000})
  await send(2,'换个话题，帮我介绍测试流程',[0,0,0])
  await shot('once')
  await click('查看 开场时请介绍模型名称')
  await click('再发一次')
  await btn('添加提示词').waitFor()
  await add('提交前核对规范','长期保留')
  await add('每轮标明验收结果','每轮都发')
  await send(3,'核对订单',[1,1,1])
  await send(4,'核对支付',[0,0,1])
  await shot('list')
  await click('暂停')
  await btn('恢复').waitFor()
  await send(5,'暂停测试',[0,0,0])
  await click('恢复')
  await btn('暂停').waitFor()
  await send(6,'复查',[0,0,1])
  await click('查看 每轮标明验收结果')
  assert.equal(await btn('每轮都发').getAttribute('aria-pressed'),'true')
  await click('只发一次')
  await click('保存修改')
  await btn('添加提示词').waitFor()
  await send(7,'只发最后一次',[0,0,1])
  await send(8,'下一轮不应再有新增提示',[0,0,0])
  console.log('Prompt policies, exact occurrences, no reminders, manual resend, pause and switch OK')
}
