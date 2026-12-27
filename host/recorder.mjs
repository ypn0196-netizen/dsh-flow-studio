import {randomUUID} from 'node:crypto'
import {openBrowser,restrictNetwork,sameOrigin} from './browser.mjs'
import {uid} from '../shared/defaults.mjs'
// Executed in a fresh, isolated browser context. No keyboard values from secret fields are kept.
function installRecorder() {
  if(window.top!==window)return
  const selector=el=>{
    const attr=el.getAttribute('data-testid')
    if(attr)return 'testid='+attr
    if(el.id)return '#'+CSS.escape(el.id)
    if(el.getAttribute('aria-label'))return 'label='+el.getAttribute('aria-label')
    const label=el.innerText?.trim()
    if(el.tagName==='BUTTON'&&label&&label.length<80&&document.querySelectorAll('button').length===1)return 'role=button|'+label
    const parts=[]
    while(el&&el!==document.body){
      const position=[...el.parentElement.children].indexOf(el)+1
      parts.unshift(el.localName+':nth-child('+position+')')
      el=el.parentElement
    }
    return 'body > '+parts.join(' > ')
  }
  const send=(op,el,value)=>{void window.__flowRecord({op,selector:selector(el),value}).catch(()=>{})}
  document.addEventListener('click',e=>{
    if(!e.isTrusted)return
    const el=e.target.closest('button, a, [role=button], [data-testid], input[type=submit]')
    if(el&&!el.matches('input:not([type=submit]),textarea,select'))send('click',el)
  },true)
  document.addEventListener('change',e=>{
    const el=e.target
    if(!e.isTrusted||!el.matches('input,textarea,select'))return
    if(el.type==='password'||el.type==='hidden'||el.type==='file'||/pass|secret|token|auth|credit|card|验证码|密码|one-time|cc-/i.test([el.name,el.id,el.autocomplete,el.placeholder].join(' ')))return
    if(el.type==='checkbox'||el.type==='radio')send('check',el,el.checked)
    else send(el.matches('select')?'select':'fill',el,el.value.slice(0,1200))
  },true)
}
export class Recorder{
  async start(url,role='buyer',headless=false){
    if(this.active)throw Error('已有一个录制窗口')
    const base=sameOrigin(url,url)
    const active=this.active={id:randomUUID(),steps:[{id:uid('step'),op:'visit',path:base,role}],closed:false}
    try{
      active.browser=await openBrowser('auto',headless)
      const ctx=await active.browser.newContext({serviceWorkers:'block',acceptDownloads:false})
      await restrictNetwork(ctx,base)
      await ctx.exposeBinding('__flowRecord',({frame},item)=>{
        if(active!==this.active||active.closed||active.steps.length>=160||frame!==active.page?.mainFrame())return
        if(!item||!['click','fill','check','select'].includes(item.op)||typeof item.selector!=='string')return
        const step={id:uid('step'),op:item.op,selector:item.selector.slice(0,450),role}
        if(['boolean','string'].includes(typeof item.value))step.value=typeof item.value==='string'?item.value.slice(0,1200):item.value
        active.steps.push(step)
      })
      await ctx.addInitScript(installRecorder)
      active.page=await ctx.newPage()
      active.page.on('close',()=>{active.closed=true})
      await active.page.goto(base,{waitUntil:'domcontentloaded',timeout:16000})
      active.timer=setTimeout(()=>{active.closed=true;void active.browser?.close().catch(()=>{})},15*60*1000)
      active.timer.unref?.()
      return {id:active.id}
    }catch(e){await this.stop();throw e}
  }
  state(){return this.active?{id:this.active.id,count:this.active.steps.length,closed:this.active.closed}:null}
  async stop(){
    const current=this.active
    if(!current)return []
    this.active=null;clearTimeout(current.timer)
    await current.browser?.close().catch(()=>{})
    return current.steps
  }
}
