import { chromium, firefox, webkit } from 'playwright-core'
import {existsSync} from 'node:fs'
import path from 'node:path'
import {homedir} from 'node:os'
import {cleanText} from '../shared/template.mjs'

export async function openBrowser(choice='auto',headless=true){
  if(choice==='firefox'||choice==='webkit')return (choice==='firefox'?firefox:webkit).launch({headless})
  const options={headless,timeout:15000}
  if(choice==='chromium')return chromium.launch(options)
  if(['chrome','msedge'].includes(choice))return chromium.launch({...options,channel:choice})
  const paths=process.platform==='win32'
    ?[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).flatMap(dir=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].map(p=>path.join(dir,p)))
    :process.platform==='darwin'?['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',path.join(homedir(),'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]:['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/microsoft-edge']
  let error
  for(const p of [...new Set([...paths,chromium.executablePath()])].filter(existsSync)){
    try{return await chromium.launch({...options,executablePath:p})}catch(e){error=e}
  }
  throw Error('无法启动浏览器，请安装 Chrome 或 Edge，或配置 Playwright 浏览器。'+cleanText(error?.message,300))
}
export function sameOrigin(base,target,allowed=[]){
  const url=new URL(target,base)
  if((url.origin!==new URL(base).origin&&!allowed.includes(url.origin))||url.username||url.password||!['http:','https:'].includes(url.protocol))throw Error('测试步骤超出已确认的站点范围 '+url.origin)
  return url.href
}
export function locator(page,spec) {
  if(spec.startsWith('role=')){
    const [role,...name]=spec.slice(5).split('|')
    return page.getByRole(role,name.length?{name:name.join('|'),exact:true}:{})
  }
  if(spec.startsWith('text='))return page.getByText(spec.slice(5),{exact:true})
  if(spec.startsWith('testid='))return page.getByTestId(spec.slice(7))
  if(spec.startsWith('label='))return page.getByLabel(spec.slice(6),{exact:true})
  if(spec.startsWith('placeholder='))return page.getByPlaceholder(spec.slice(12),{exact:true})
  return page.locator(spec)
}
export async function restrictNetwork(context,base,allowed=[]) {
  const origins=new Set([new URL(base).origin,...allowed])
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    return origins.has(url.origin)&&['http:','https:'].includes(url.protocol)?route.continue():route.abort('blockedbyclient')
  })
  if(context.routeWebSocket)await context.routeWebSocket('**/*',socket=>{
    const url=new URL(socket.url())
    if(origins.has((url.protocol==='wss:'?'https://':'http://')+url.host))socket.connectToServer()
    else socket.close()
  })
}
