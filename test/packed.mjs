import {mkdir,readFile,mkdtemp,access} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const {version,name}=JSON.parse(await readFile('package.json','utf8'))
const dir=path.resolve('release',version)
const archive=path.join(dir,name+'-'+version+'.tgz')
const hash=createHash('sha256').update(await readFile(archive)).digest('hex')
assert.ok((await readFile(path.join(dir,'SHA256SUMS.txt'),'utf8')).startsWith(hash+'  '))
await mkdir('.dev',{recursive:true})
const tmp=await mkdtemp(path.resolve('.dev/test-package-'))
const unpack=spawnSync('tar',['-xzf',archive,'-C',tmp],{encoding:'utf8',windowsHide:true})
assert.equal(unpack.status,0,unpack.stderr)
const folder=path.join(tmp,'package')
for(const part of ['dist/client.js','dist/vendor.mjs','host/index.mjs','host/context.mjs','host/context-sources.mjs','shared/context.mjs','host/library.mjs','node_modules/playwright-core/index.js','node_modules/unpdf/dist/index.mjs','NOTICE.md'])await access(path.join(folder,part))
const result=spawnSync(process.execPath,['test/native.mjs'],{windowsHide:true,stdio:'inherit',env:{...process.env,FLOW_PACKAGE:folder,FLOW_FIXTURE:'1'}})
assert.equal(result.status,0,'安装包未通过 DSH 测试')
console.log('分发包校验与 DSH 实际加载通过')
