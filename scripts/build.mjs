import {build,transform} from 'esbuild'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {readdir} from 'node:fs/promises'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
await mkdir('dist',{recursive:true})
const notices=[]
for(const name of ['ajv','diff','esbuild','fast-deep-equal','fast-uri','fflate','json-schema-traverse','lucide-react','react','react-dom','require-from-string','scheduler']){
  const base=path.join('node_modules',name)
  const file=(await readdir(base)).find(f=>/^license(\.md)?$/i.test(f))
  if(!file)throw Error('缺少依赖许可 '+name)
  notices.push(name+'\n'+(await readFile(path.join(base,file),'utf8')).trim())
}
await writeFile('dist/ThirdPartyNotices.txt',notices.join('\n\n=========================\n\n'))
await build({stdin:{contents:"import Ajv from 'ajv';export {Ajv};export {zipSync,unzipSync} from 'fflate';",resolveDir:process.cwd()},platform:'node',format:'esm',target:'node22',bundle:true,minify:true,legalComments:'inline',outfile:'dist/vendor.mjs'})
if(!process.argv.includes('--vendor')){
  const pkg=JSON.parse(await readFile('package.json','utf8'))
  const bundle=await build({entryPoints:['client/index.jsx'],platform:'browser',format:'cjs',target:'es2022',jsx:'automatic',bundle:true,write:false,minify:true,legalComments:'inline',external:['react','react-dom','react-dom/client','react/jsx-runtime'],define:{'process.env.NODE_ENV':'"production"'}})
  const css=(await transform((await Promise.all(['style','library','links','context','context-editors','context-sets','turn-resources'].map(name=>readFile('client/'+name+'.css','utf8')))).join('\n'),{loader:'css',minify:true})).code
  const js=bundle.outputFiles[0].text
  const entry='window.__ModuleLoader__.load({id:'+JSON.stringify(pkg.name)+',factory(require){const module={exports:{}};const exports=module.exports;'+js+'\nreturn module.exports},meta:()=>({stylesheets:{"flow-studio.css":{text:()=>'+JSON.stringify(css)+'}}})});\n'
  await writeFile('dist/client.js',entry)
  await mkdir('.dev/web',{recursive:true})
  await build({entryPoints:['client/preview.jsx'],bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},outfile:path.resolve('.dev/web/app.js')})
  await writeFile('.dev/web/style.css',css)
  console.log('已生成 DSH 客户端和本地预览 · '+Math.ceil(Buffer.byteLength(entry)/1024)+' KB')
}
