import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {mkdir,writeFile,cp,mkdtemp,symlink,readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {once} from 'node:events'
const root=fileURLToPath(new URL('..',import.meta.url))
export async function startHarness({packageDir=root,fixture=false,port=0,cli,extraPatch='',desktop=false}={}){
  const runtime=process.env.DSH_TEST_RUNTIME||path.join(root,'.dev','runtime')
  const desktopNode=path.join(os.homedir(),'.dsh','dsh-runtimes','dsh-primary-runtime','dependencies','node','bin',process.platform==='win32'?'node.exe':'node')
  const node=process.env.DSH_TEST_NODE||(existsSync(desktopNode)?desktopNode:process.execPath)
  const bin=cli||path.join(runtime,'node_modules','@deepseek-ai','dsh','lib','bin.js')
  if(!desktop&&!existsSync(bin))throw Error('请先执行 npm install --prefix .dev/runtime --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.3.0-rc.1')
  await mkdir(path.join(root,'.dev'),{recursive:true})
  const home=await mkdtemp(path.join(root,'.dev','native-'))
  const profile=path.join(home,'profiles','web')
  const project=path.join(home,'project')
  const nmdir=path.join(profile,'node_modules')
  const stage=path.join(nmdir,'dsh-flow-studio')
  for(const dir of [stage,project,path.join(home,'tmp')])await mkdir(dir,{recursive:true})
  for(const name of ['package.json','cordis.patch.yml','host','dist','shared','locale','icon.svg']){
    await cp(path.join(packageDir,name),path.join(stage,name),{recursive:true})
  }
  let playwright=path.resolve(packageDir,'node_modules/playwright-core')
  if(!existsSync(playwright))playwright=path.join(path.dirname(packageDir),'playwright-core')
  if(!existsSync(playwright))throw Error('安装包缺少 playwright-core，无法独立运行')
  await symlink(playwright,path.join(nmdir,'playwright-core'),process.platform==='win32'?'junction':'dir')
  const reader=path.resolve(packageDir,'node_modules/unpdf')
  await symlink(existsSync(reader)?reader:path.join(path.dirname(packageDir),'unpdf'),path.join(nmdir,'unpdf'),process.platform==='win32'?'junction':'dir')
  const manifest={name:'dsh-profile-web',private:true,dependencies:{'dsh-flow-studio':'file:./node_modules/dsh-flow-studio'},
    dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','dsh-flow-studio']}}}
  if(process.env.FLOW_COHOST==='1'){
    const prior=path.join(os.homedir(),'.dsh','profiles','desktop','node_modules','dsh-workroom')
    await cp(prior,path.join(nmdir,'dsh-workroom'),{recursive:true})
    manifest.dependencies['dsh-workroom']='file:./node_modules/dsh-workroom'
    manifest.dsh.profile.bundles.splice(2,0,'dsh-workroom')
  }
  let yaml="- id: workspace-controller\n  config:\n    documentsDirectory: !!js \"process.getBuiltinModule('node:path').join(process.env.DSH_HOME,'project')\"\n- id: spill-local\n  config:\n    root: !!js \"process.getBuiltinModule('node:path').join(process.env.DSH_HOME,'tmp','spill')\"\n"
  if(fixture){
    await cp(path.join(root,'test/fixture'),path.join(nmdir,'flow-test-provider'),{recursive:true})
    yaml+=await readFile(path.join(root,'test/fixture/patch.yml'),'utf8')
  }
  await writeFile(path.join(profile,'package.json'),JSON.stringify(manifest,null,2))
  await writeFile(path.join(profile,'cordis.patch.yml'),yaml+extraPatch)
  const env={...process.env,DSH_HOME:home,DSH_AGENTS_HOME:path.join(home,'agents'),DSH_TELEMETRY_DISABLED:'1',
    TMP:path.join(home,'tmp'),TEMP:path.join(home,'tmp'),TMPDIR:path.join(home,'tmp'),NO_COLOR:'1'}
  for(const k of Object.keys(env))if(/^(DEEPSEEK|OPENAI|ANTHROPIC|GEMINI|AZURE_OPENAI|DSH_WEB|DSH_SERVER|DSH_CREDENTIAL|DSH_TOKEN|OTEL|.*_API_KEY|.*_AUTH_TOKEN|NODE_OPTIONS|NODE_PATH)/i.test(k))delete env[k]
  if(fixture)env.FLOW_TEST_ONLY='1'
  env.DSH_WORKROOM_HOME=path.join(home,'data','workroom-isolated')
  const exe=process.env.DSH_DESKTOP_EXE||[process.env.ProgramFiles,path.join(os.homedir(),'AppData','Local','Programs'),'D:/Program Files']
    .filter(Boolean).map(dir=>path.join(dir,'DeepSeek Harness','DeepSeek Harness.exe')).find(existsSync)
  if(desktop&&!exe)throw Error('未找到 DSH 桌面程序，请设置 DSH_DESKTOP_EXE')
  if(desktop)env.ELECTRON_RUN_AS_NODE='1'
  const args=desktop?['--expose-internals',path.join(path.dirname(exe),'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js')]:[bin]
  const child=spawn(desktop?exe:node,[...args,'--profile','web','--no-open','--host','127.0.0.1','--port',String(port)],{cwd:project,env,windowsHide:true,stdio:['ignore','pipe','pipe']})
  const logs=[]
  const stop=async()=>{
    if(child.exitCode!==null||child.signalCode)return
    const exit=once(child,'exit')
    child.kill()
    await exit.catch(()=>{})
  }
  const url=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{void stop();reject(Error('DSH 启动超时 '+logs.join('').slice(-2000)))},90000)
    const read=chunk=>{
      const output=String(chunk).replace(/\x1b\[[0-9;]*m/g,'')
      logs.push(output.replace(/(token|key|secret)=[^&\s]+/gi,'$1=***'))
      const match=output.match(/http:\/\/(?:127\.0\.0\.1|localhost):\d+[^ \r\n]*/)
      if(match){clearTimeout(timeout);resolve(match[0])}
    }
    child.stdout.on('data',read);child.stderr.on('data',read)
    child.on('exit',code=>{clearTimeout(timeout);reject(Error('DSH 退出 '+code+' '+logs.join('').slice(-3200)))})
    child.on('error',e=>{clearTimeout(timeout);reject(e)})
  })
  return {url,stop,home,project,logs,child}
}
if(path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
  const app=await startHarness({fixture:process.argv.includes('--fixture')})
  console.log('独立 DSH 测试入口 '+app.url)
  for(const key of ['SIGINT','SIGTERM'])process.once(key,()=>app.stop().then(()=>process.exit(0)))
}
