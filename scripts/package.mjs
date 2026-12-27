import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,writeFile,readFile,copyFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
const root=fileURLToPath(new URL('..',import.meta.url))
process.chdir(root)
const pkg=JSON.parse(await readFile('package.json','utf8'))
const dest=path.resolve('release',pkg.version)
await mkdir(dest,{recursive:true})
function run(args){
  const r=spawnSync(process.execPath,args,{cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:1024*1024*10})
  if(r.status!==0)throw Error(r.stderr||r.stdout||String(r.error))
  return r.stdout
}
if(!process.env.npm_execpath)throw Error('请使用 npm run package')
console.log(run(['scripts/build.mjs']).trim())
const pack=JSON.parse(run([process.env.npm_execpath,'pack','--ignore-scripts','--pack-destination',dest,'--json']))[0]
const paths=pack.files.map(item=>item.path)
for(const f of ['LICENSE','NOTICE.md','dist/ThirdPartyNotices.txt'])assert(paths.includes(f),'发布包缺少许可声明 '+f)
assert(paths.includes('host/prompt-policy.mjs'),'发布包缺少提示词发送策略')
for(const f of ['host/knowledge.mjs','host/knowledge-chat.mjs','host/knowledge-document.mjs','host/turn-artifacts.mjs'])assert(paths.includes(f),'发布包缺少知识库模块 '+f)
for(const f of ['host/index.mjs','host/context.mjs','host/context-sources.mjs','shared/context-search.mjs','host/context-discovery.mjs','host/context-projects.mjs','host/context-layers.mjs','host/context-sets.mjs','host/context-skill.mjs','shared/context.mjs','host/links.mjs','host/library.mjs','dist/client.js','dist/vendor.mjs','shared/plan.mjs','cordis.patch.yml','bin/flow.mjs','node_modules/playwright-core/package.json','node_modules/unpdf/package.json'])assert(paths.includes(f),'包内容缺少 '+f)
assert(!paths.some(f=>/^(\.dev|test|scripts|release|示例|\.env)\//.test(f)))
const hash=createHash('sha256').update(await readFile(path.join(dest,pack.filename))).digest('hex')
await writeFile(path.join(dest,'SHA256SUMS.txt'),hash+'  '+pack.filename+'\n')
await copyFile('scripts/install-desktop.mjs',path.join(dest,'install-desktop.mjs'))
await copyFile('scripts/install.cmd',path.join(dest,'install.cmd'))
await copyFile('scripts/install-no-backup.cmd',path.join(dest,'install-no-backup.cmd'))
await copyFile('README.md',path.join(dest,'README.md'))
for(const name of ['LICENSE','NOTICE.md'])await copyFile(name,path.join(dest,name))
await mkdir(path.join(dest,'docs'),{recursive:true})
await copyFile('docs/使用手册.md',path.join(dest,'docs','使用手册.md'))
console.log('安装包 '+path.join(dest,pack.filename)+' · '+pack.files.length+' 文件，'+(pack.size/1024/1024).toFixed(2)+' MB')
