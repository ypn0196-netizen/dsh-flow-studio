import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile,mkdir,mkdtemp} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath,pathToFileURL} from 'node:url'
import path from 'node:path'
import {createService} from '../host/service.mjs'
import {typedResource} from '../shared/library.mjs'

const dir=fileURLToPath(new URL('../release/1.2.0/',import.meta.url))
const archive=path.join(dir,'dsh-flow-studio-1.2.0.tgz')
test('从真实 1.2 安装包升级，旧关联默认不注入，新配置与旧版可双向打开',{
  skip:existsSync(archive)?false:'缺少历史安装包 release/1.2.0/dsh-flow-studio-1.2.0.tgz'
},async t=>{
  await mkdir('.dev',{recursive:true})
  const folder=await mkdtemp(path.resolve('.dev/migration-'))
  const checksum=createHash('sha256').update(await readFile(archive)).digest('hex')
  assert((await readFile(path.join(dir,'SHA256SUMS.txt'),'utf8')).startsWith(checksum+'  '))
  const unpack=spawnSync('tar',['-xzf',archive,'-C',folder],{encoding:'utf8',windowsHide:true})
  assert.equal(unpack.status,0,unpack.stderr)
  const previous=await import(pathToFileURL(path.join(folder,'package/host/service.mjs')))
  const root=path.join(folder,'data')
  const ctx={workspaceRegistry:{list:()=>[{id:'workspace',path:process.cwd(),sessionIds:['order','payments']}]}}
  const original=previous.createService({root,ctx})
  t.after(()=>original.close())
  const note=await original.call('library.save',{item:typedResource('doc','退款约定','首段\n\n只带入这一段',{category:'接口文档/退款'})})
  await original.call('links.bind',{sid:'order',flow:'coupon-flow'})
  await original.call('links.used',{sid:'order',items:[{id:note.id,section:1,stamp:note.stamp}],mode:'quote'})
  const old=await original.call('links.session',{sid:'order'})
  const body=await original.call('library.read',{id:note.id})
  await original.close()
  const current=createService({root,ctx})
  t.after(()=>current.close())
  const {contexts,...upgraded}=await current.call('links.session',{sid:'order'})
  assert.deepEqual(contexts,[])
  assert.deepEqual(upgraded,old)
  assert.deepEqual(await current.call('library.read',{id:note.id}),body)
  const preview=await current.call('context.preview',{sid:'order',spec:{type:'library',id:note.id,section:1}})
  assert.equal(preview.body,'只带入这一段')
  await current.call('context.save',{sid:'order',spec:preview.spec,digest:preview.digest,mode:'always'})
  await current.close()
  const rollback=previous.createService({root,ctx})
  t.after(()=>rollback.close())
  assert.deepEqual(await rollback.call('links.session',{sid:'order'}),old)
  assert.deepEqual(await rollback.call('library.read',{id:note.id}),body)
  await rollback.close()
  const again=createService({root,ctx})
  t.after(()=>again.close())
  assert.equal((await again.call('context.list',{sid:'order'})).active,1)
  assert.equal((await again.call('context.list',{sid:'payments'})).active,0)
})
