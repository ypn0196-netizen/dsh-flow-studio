import {copyFile,stat,readFile,readdir,lstat,mkdir,writeFile,mkdtemp} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const base=path.join(os.homedir(),'.dsh')
const parent=path.join(base,'backups')
await mkdir(parent,{recursive:true})
const out=await mkdtemp(path.join(parent,'desktop-before-flow-studio-'+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'-'))
const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex')
async function backup(from,dir,manifest){
  const inventory=[]
  const copy=async(rel='')=>{
    const folder=path.join(from,rel)
    if((await lstat(folder)).isSymbolicLink())throw Error('含目录联接，请先检查：'+folder)
    const target=path.join(out,dir,rel)
    await mkdir(target,{recursive:true})
    const entries=await readdir(folder,{withFileTypes:true})
    for(const entry of entries){
      const name=path.join(rel,entry.name)
      if(entry.isSymbolicLink())throw Error('含目录联接，请检查：'+name)
      if(entry.isDirectory())await copy(name)
      else if(entry.isFile()){
        const input=path.join(from,name),output=path.join(out,dir,name)
        await copyFile(input,output)
        const a=await digest(input),b=await digest(output)
        assert.equal(a,b,'备份校验失败 '+name)
        inventory.push(a+'  '+name)
      }
    }
  }
  await copy()
  await writeFile(path.join(out,manifest),inventory.join('\n')+'\n')
  console.log('已核验备份 '+dir+' · '+inventory.length+' 个文件')
}
await backup(path.join(base,'profiles','desktop'),'desktop','SHA256SUMS.txt')
await backup(path.join(base,'data','dsh-flow-studio'),'data','data-SHA256SUMS.txt')
const original=JSON.parse(await readFile(path.join(out,'desktop/package.json'),'utf8'))
assert.ok(original.dependencies?.['dsh-flow-studio'])
await writeFile('.dev/before-desktop.txt',out+'\n')
console.log(out)
