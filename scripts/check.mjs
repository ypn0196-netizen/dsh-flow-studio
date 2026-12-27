import {readdir,readFile,access} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {build} from 'esbuild'
import {checkDocument,plan} from '../shared/plan.mjs'
import {agentTemplate,demo,blank} from '../shared/defaults.mjs'
import assert from 'node:assert/strict'
for(const dir of ['host','shared','bin','client','scripts','test']){
  for(const file of await readdir(dir)){
    const src=dir+'/'+file
    if(file.endsWith('.mjs')||file.endsWith('.cjs')){
      const r=spawnSync(process.execPath,['--check',src],{windowsHide:true,encoding:'utf8'})
      if(r.status)throw Error(r.stderr)
    }
  }
}
for(const f of ['dist/vendor.mjs','dist/client.js','icon.svg','locale/en.json','locale/zh.json'])await access(f)
await build({entryPoints:['client/index.jsx'],bundle:true,platform:'browser',write:false,jsx:'automatic',logLevel:'error'})
for(const template of [demo(),blank(),agentTemplate()])checkDocument(template)
assert.deepEqual(plan(demo()).errors,[])
console.log('源码语法、客户端依赖、插件元信息和内置模板检查通过')
