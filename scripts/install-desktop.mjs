// Offline bundle installer. Only the official desktop CLI changes the active plugin set.
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile,copyFile,mkdir} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
const dir=path.dirname(fileURLToPath(import.meta.url))
const name='dsh-flow-studio'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const read=async p=>JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''))
function desktopPath(){
  const p=spawnSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','/s','/f','DeepSeek Harness.exe','/d'],{encoding:'utf8',windowsHide:true})
  const match=p.stdout?.match(/([A-Za-z]:\\[^"\n\r]*?\\DeepSeek Harness\.exe)/i)
  const choices=[process.env.DSH_DESKTOP_EXE,match?.[1],...['D:\\Program Files',process.env.ProgramFiles,path.join(os.homedir(),'AppData','Local','Programs')].filter(Boolean).map(base=>path.join(base,'DeepSeek Harness','DeepSeek Harness.exe'))]
  const found=choices.find(p=>p&&path.isAbsolute(p)&&existsSync(p))
  if(!found)throw Error('未定位 DeepSeek Harness。请在插件管理页选择同目录的 .tgz 安装包。')
  return found
}
async function main(){
  if(process.platform!=='win32')throw Error('此助手适用于 Windows。其他系统请在 DSH 插件页导入同目录的 .tgz。')
  const testHome=process.argv[2]==='--test-home'?path.resolve(process.argv[3]||'.'):null
  if(testHome&&!/^desktop-test-[\w-]+$/.test(path.basename(testHome)))throw Error('测试目录标识无效')
  const home=testHome||path.join(os.homedir(),'.dsh')
  const profile=path.join(home,'profiles','desktop')
  const manifest=path.join(profile,'package.json')
  if(!existsSync(manifest))throw Error('请先打开一次 DeepSeek Harness 桌面版并完全退出。')
  const exe=desktopPath(),cli=path.join(path.dirname(exe),'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js')
  if(!testHome){
    const running=spawnSync('tasklist.exe',['/fi','IMAGENAME eq DeepSeek Harness.exe','/fo','csv','/nh'],{windowsHide:true,encoding:'utf8'})
    if(running.status!==0||/DeepSeek Harness\.exe/i.test(running.stdout))throw Error('请从托盘完全退出 DeepSeek Harness，再运行安装助手。助手不会关闭你的程序。')
  }
  const [expected,file]=(await readFile(path.join(dir,'SHA256SUMS.txt'),'utf8')).trim().split(/\s+/)
  if(!/^dsh-flow-studio-\d+\.\d+\.\d+\.tgz$/.test(file))throw Error('安装包名称无效')
  const archive=path.join(dir,file)
  if(hash(await readFile(archive))!==expected)throw Error('安装包校验失败，请重新复制发布目录。')
  const before=await read(manifest)
  if(!before.dsh?.profile?.bundles?.includes('@deepseek-ai/dsh-desktop-host'))throw Error('无法确认这是完整的 DSH 桌面配置')
  const backup=process.argv.includes('--no-backup')?null:path.join(home,'backups',name+'-'+new Date().toISOString().replace(/\D/g,''))
  if(backup){
    await mkdir(backup,{recursive:true})
    for(const filename of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','cordis.patch.yml','cordis.yml']){
      const src=path.join(profile,filename)
      if(existsSync(src))await copyFile(src,path.join(backup,filename))
    }
    console.log('已备份现有配置  '+backup)
  }else{
    console.log('本次按指定选项跳过配置备份。')
  }
  const bundles=path.join(profile,'local-bundles')
  await mkdir(bundles,{recursive:true})
  const target=path.join(bundles,file.replace('.tgz','-'+expected.slice(0,10)+'.tgz'))
  if(!existsSync(target))await copyFile(archive,target)
  if(hash(await readFile(target))!==expected)throw Error('归档副本校验失败')
  const installedManifest=path.join(profile,'node_modules',name,'package.json')
  const spec='file:'+target.replaceAll('\\','/')
  if(before.dependencies?.[name]===spec&&before.dsh.profile.bundles.includes(name)&&existsSync(installedManifest)){
    console.log('同一版本已经安装并启用。');return
  }
  const child=spawnSync(exe,['--expose-internals',cli,'plugin','--profile','desktop','add',spec],{
    env:{...process.env,ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,DSH_TELEMETRY_DISABLED:'1',NO_COLOR:'1'},
    cwd:dir,windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:5*1024*1024
  })
  if(child.status!==0)throw Error('DSH 安装未成功。'+(child.error?.message||child.stderr||child.stdout||'').slice(-1100))
  const after=await read(manifest)
  for(const k of Object.keys(before.dependencies||{}))if(k!==name&&after.dependencies[k]!==before.dependencies[k])throw Error('其他依赖发生变化，请核对 '+(backup||manifest))
  for(const k of before.dsh.profile.bundles)if(k!==name&&!after.dsh.profile.bundles.includes(k))throw Error('原有组合包状态发生变化，请核对 '+(backup||manifest))
  const installed=await read(installedManifest)
  if(installed.name!==name||name+'-'+installed.version+'.tgz'!==file)throw Error('安装后包名或版本不匹配，请检查 DSH 安装日志。')
  if(!after.dsh.profile.bundles.includes(name)){
    console.log('安装完成。请在 DSH 插件页启用「开发编排」。');return
  }
  console.log('安装并启用成功。启动 DSH 后，点输入框下方的叠层图标，或右键旧聊天选「关联到当前会话」。')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
