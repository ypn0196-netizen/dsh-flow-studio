import {readFile,writeFile,mkdir,mkdtemp,readdir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import os from 'node:os'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const latest=JSON.parse(await readFile('package.json','utf8'))
const release=path.resolve('release',latest.version)
const testHome=await mkdtemp(path.resolve('.dev/desktop-test-'))
const real=path.join(os.homedir(),'.dsh/profiles/desktop/package.json')
const fingerprint=async()=>existsSync(real)?createHash('sha256').update(await readFile(real)).digest('hex'):''
const previous=await fingerprint()
const target=path.join(testHome,'profiles/desktop')
await mkdir(target,{recursive:true})
const bundles=['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@deepseek-ai/dsh-desktop-host']
await writeFile(path.join(target,'package.json'),JSON.stringify({name:'dsh-profile-desktop',private:true,dependencies:{},dsh:{profile:{bundles}}},null,2))
await writeFile(path.join(target,'pnpm-workspace.yaml'),'nodeLinker: hoisted\n')
await writeFile(path.join(target,'cordis.patch.yml'),'[]\n')
console.log('临时桌面配置',testHome)
for(const oldVersion of ['1.0.0','1.1.0','1.2.0','1.3.0','1.4.0','1.4.1']){
  if(!existsSync(path.resolve('release',oldVersion,'install-desktop.mjs'))||latest.version===oldVersion)continue
  const prior=spawnSync(process.execPath,[path.resolve('release',oldVersion,'install-desktop.mjs'),'--test-home',testHome],{encoding:'utf8',windowsHide:true,timeout:255000})
  assert.equal(prior.status,0,prior.stderr)
  assert.equal(JSON.parse(await readFile(path.join(target,'node_modules',latest.name,'package.json'),'utf8')).version,oldVersion)
  console.log('临时配置已预装 '+oldVersion)
}
for(let pass=0;pass<2;pass++){
  const backups=()=>readdir(path.join(testHome,'backups')).catch(()=>[])
  const before=await backups()
  const exec=spawnSync(process.execPath,[path.join(release,'install-desktop.mjs'),'--test-home',testHome,'--no-backup'],{encoding:'utf8',windowsHide:true,timeout:255000})
  assert.deepEqual(await backups(),before,'直接安装不应新增配置备份')
  console.log(exec.stdout,exec.stderr)
  assert.equal(await fingerprint(),previous,'日常桌面配置不应改变')
  assert.equal(exec.status,0,'桌面安装命令异常')
  const manifest=JSON.parse(await readFile(path.join(target,'package.json'),'utf8'))
  assert.deepEqual(manifest.dsh.profile.bundles,[...bundles,latest.name])
}
const pkg=path.join(target,'node_modules',latest.name)
const runtime=createRequire(path.join(pkg,'package.json')).resolve('playwright-core')
assert(runtime.toLowerCase().startsWith(target.toLowerCase()),'Playwright 必须从安装目标解析')
const plugin=await import(pathToFileURL(path.join(pkg,'host/index.mjs')))
assert.equal(plugin.name,latest.name)
assert.equal(JSON.parse(await readFile(path.join(pkg,'package.json'),'utf8')).version,latest.version)
const {pdfSample}=await import('./library-helpers.mjs')
const {pdfText}=await import(pathToFileURL(path.join(pkg,'host/library-import.mjs')))
assert.match(await pdfText(pdfSample(),new AbortController().signal),/Sample 11/)
const check=spawnSync(process.execPath,[path.join(pkg,'bin/flow.mjs'),'demo','--case','boundary','--out',path.join(testHome,'smoke')],{encoding:'utf8',cwd:target,windowsHide:true,timeout:60000})
console.log(check.stdout,check.stderr)
assert.equal(check.status,0)
console.log('官方桌面 CLI 安装、重复安装、独立执行和日常配置隔离通过')
