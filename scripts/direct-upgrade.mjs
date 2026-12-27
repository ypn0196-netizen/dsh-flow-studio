// User-requested direct desktop upgrade. No backup or copy of existing files is made.
// Keep only checksums in memory until the installer returns.
import {createHash} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const workspace=fileURLToPath(new URL('../',import.meta.url))
const json=async name=>JSON.parse(await readFile(name,'utf8'))
const manifest=await json(path.join(workspace,'package.json'))
const {name,version}=manifest
const base=path.join(os.homedir(),'.dsh'),profile=path.join(base,'profiles','desktop')
const config=path.join(profile,'package.json'),installed=path.join(profile,'node_modules',name)
const release=path.join(workspace,'release',version)
const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex')
const folderDigest=async(base,skip=[])=>{
  const items=[]
  async function scan(dir){
    for(const entry of await readdir(path.join(base,dir),{withFileTypes:true})){
      const rel=path.join(dir,entry.name)
      if(skip.includes(rel))continue
      if(entry.isDirectory())await scan(rel)
      else if(entry.isFile())items.push([rel,await digest(path.join(base,rel))])
    }
  }
  if(existsSync(base))await scan('')
  return items.sort((a,b)=>a[0].localeCompare(b[0]))
}
const app=spawnSync('tasklist.exe',['/fi','IMAGENAME eq DeepSeek Harness.exe','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true})
assert(app.status===0&&!/DeepSeek Harness\.exe/i.test(app.stdout),'DSH 仍在运行，未修改依赖')
const old=await json(config)
const dataDir=path.join(base,'data',name)
const original=await folderDigest(dataDir)
const identicalFiles=['cordis.patch.yml','cordis.yml','pnpm-workspace.yaml'].map(f=>path.join(profile,f)).filter(f=>existsSync(f))
const checks=await Promise.all(identicalFiles.map(digest))
const others=Object.keys(old.dependencies).filter(x=>x!==name)
const peers=await Promise.all(others.map(x=>folderDigest(path.join(profile,'node_modules',x))))
const {stdout,stderr,error,status}=spawnSync(process.execPath,[path.join(release,'install-desktop.mjs'),'--no-backup'],{
  windowsHide:true,encoding:'utf8',timeout:260000,cwd:workspace
})
console.log(stdout.trim())
if(error||status!==0)throw error||Error(stderr||'安装器未能完成')
const next=await json(config)
assert.deepEqual(next.dsh.profile.bundles,old.dsh.profile.bundles)
assert(next.dsh.profile.bundles.includes(name),'插件未启用')
assert.equal((await json(path.join(installed,'package.json'))).version,version)
assert.equal(await digest(next.dependencies[name].slice(5)),await digest(path.join(release,name+'-'+version+'.tgz')))
for(const [i,x] of others.entries()){
  assert.equal(old.dependencies[x],next.dependencies[x])
  assert.deepEqual(await folderDigest(path.join(profile,'node_modules',x)),peers[i],x+' 原有文件变动')
  console.log('其他插件文件未变',x)
}
assert.deepEqual(await Promise.all(identicalFiles.map(digest)),checks)
assert.deepEqual(await folderDigest(dataDir),original,'插件数据发生变化')
for(const dir of ['host','shared','docs','dist','bin','locale']){
  assert.deepEqual(await folderDigest(path.join(installed,dir)),await folderDigest(path.join(workspace,dir)),'安装内容与项目不一致 '+dir)
}
assert.equal((await import(pathToFileURL(path.join(installed,'host/index.mjs')))).name,name)
const require=createRequire(path.join(installed,'package.json'))
for(const dep of ['playwright-core','unpdf'])assert(require.resolve(dep).toLowerCase().startsWith(profile.toLowerCase()))
console.log('已核对程序、配置和原有 '+original.length+' 个数据文件')
console.log('已安装并启用 '+name+' '+version)
console.log('已验证 '+installed)
