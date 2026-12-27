import {readFile,readdir,lstat,stat,realpath} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const base=path.join(os.homedir(),'.dsh')
const expected=JSON.parse(await readFile('package.json','utf8'))
const backupRoot=(await readFile('.dev/before-desktop.txt','utf8')).trim()
const backup=path.join(backupRoot,'desktop'),desktop=path.join(base,'profiles','desktop')
const read=async filename=>JSON.parse(await readFile(filename,'utf8'))
const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex')
const before=await read(path.join(backup,'package.json'))
const after=await read(path.join(desktop,'package.json'))
for(const [k,spec] of Object.entries(before.dependencies)){
  if(k===expected.name)continue
  assert.equal(after.dependencies[k],spec,'原依赖定义变化 '+k)
  const x=path.join(desktop,'node_modules',k,'package.json'),prev=path.join(backup,'node_modules',k,'package.json')
  assert.equal((await read(x)).version,(await read(prev)).version)
  console.log('原插件保留',k,(await read(x)).version)
}
for(const key of ['cordis.patch.yml','cordis.yml','pnpm-workspace.yaml']){
  assert.equal(await hash(path.join(backup,key)),await hash(path.join(desktop,key)),'原有配置内容变化 '+key)
}
assert.deepEqual(after.dsh.profile.bundles,[...new Set([...before.dsh.profile.bundles,expected.name])])
const installed=path.join(desktop,'node_modules',expected.name)
const data=await read(path.join(installed,'package.json'))
assert.equal(data.version,expected.version)
for(const name of ['host/index.mjs','host/service.mjs','host/links.mjs','host/context.mjs','host/context-sources.mjs','shared/context.mjs','host/library.mjs','host/library-import.mjs','host/runner.mjs','host/harness.mjs','shared/library.mjs','shared/plan.mjs','dist/client.js','dist/vendor.mjs','cordis.patch.yml','bin/flow.mjs','docs/使用手册.md']){
  assert.equal(await hash(path.join(installed,name)),await hash(name),'与发布源码不同 '+name)
}
const module=await import(pathToFileURL(path.join(installed,'host/index.mjs')))
assert.equal(module.name,expected.name)
const require=createRequire(path.join(installed,'package.json'))
const resolved=require.resolve('playwright-core')
assert.ok(resolved.toLowerCase().startsWith(desktop.toLowerCase()))
assert.ok(require.resolve('unpdf').toLowerCase().startsWith(desktop.toLowerCase()))
const spec=after.dependencies[expected.name]
assert(spec.startsWith('file:'))
assert.equal(await hash(spec.slice(5)),await hash(path.resolve('release',expected.version,expected.name+'-'+expected.version+'.tgz')))
const files=(await readFile(path.join(backupRoot,'SHA256SUMS.txt'),'utf8')).trim().split(/\r?\n/)
let unchanged=0
for(const row of files){
  const name=row.slice(66)
  assert.equal(await hash(path.join(backup,name)),row.slice(0,64).toLowerCase(),'备份校验失败 '+name)
  if(!name.startsWith('node_modules\\')||name.startsWith('node_modules\\dsh-')){
    const current=path.join(desktop,name)
    if(['package.json','pnpm-lock.yaml'].includes(name)||name.startsWith('.plugin-manager\\')||name.startsWith('node_modules\\'+expected.name+'\\'))continue
    assert.equal(await hash(current),row.slice(0,64).toLowerCase(),'原有文件发生变化 '+name)
    unchanged++
  }
}
console.log('核验通过 · 已启用',expected.name,expected.version,'· 备份文件',files.length,'· 原插件与配置相同文件',unchanged)
console.log('已安装目录',installed)
console.log('浏览器依赖',resolved)
console.log('原配置备份',backupRoot)
const d=path.join(backupRoot,'data-SHA256SUMS.txt')
for(const row of (await readFile(d,'utf8')).trim().split(/\r?\n/).filter(Boolean)){
  const name=row.slice(66)
  const expectedHash=row.slice(0,64).toLowerCase()
  assert.equal(await hash(path.join(backupRoot,'data',name)),expectedHash)
  assert.equal(await hash(path.join(base,'data',expected.name,name)),expectedHash,'原有工作流数据变化 '+name)
}
console.log('已核对升级前的工作流及运行记录')
