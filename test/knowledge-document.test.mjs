import test from 'node:test'
import assert from 'node:assert/strict'
import {link,mkdir,mkdtemp,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {readKnowledgeDocument} from '../host/knowledge-document.mjs'
import {docxSample,pdfSample} from './library-helpers.mjs'

const local=path=>({type:'file',path,title:'已选文档'})
const attachment=(name,bytes)=>({type:'attachment',title:'已选附件',attachment:{name,bytes,attachmentId:'provider-attachment'}})

async function fixture(t){
  const base=await mkdtemp(path.join(tmpdir(),'dsh-knowledge-doc-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=path.join(base,'project')
  const external=path.join(base,'project-other')
  const nested=path.join(root,'other-workspace')
  await Promise.all([mkdir(external),mkdir(nested,{recursive:true})])
  let sessionProject='project'
  const roots=[{id:'project',path:root},{id:'external',path:external},{id:'nested',path:nested}]
  const links={library:{workspaces:()=>roots,sessionProject:()=>sessionProject},ctx:{}}
  return {root,external,nested,links,move:id=>{sessionProject=id},read:(artifact,signal)=>readKnowledgeDocument(links,'chat',artifact,signal)}
}

test('reads only explicitly named local documents using relative and absolute workspace paths',async t=>{
  const {root,read}=await fixture(t)
  const docs=path.join(root,'文档')
  await mkdir(docs)
  for(const ext of ['md','mdx','markdown','txt','rst','csv']){
    const file='退款说明.'+ext
    const body='退款，支付\r\n说明，校验\r\n'
    await writeFile(path.join(docs,file),body)
    assert.equal(await read(local('文档/'+file)),body)
    assert.equal(await read(local(path.join(docs,file))),body)
  }
  const unicode='保留 UTF-16 文档正文 🐱'
  await writeFile(path.join(docs,'wordpad.TXT'),Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(unicode,'utf16le')]))
  assert.equal(await read(local('文档/wordpad.TXT')),unicode)
})

test('rejects missing, external or nested project files and unsafe path syntax',async t=>{
  const {root,external,nested,read,move}=await fixture(t)
  await writeFile(path.join(external,'outside.md'),'外部目录')
  await writeFile(path.join(nested,'nested.md'),'嵌套工作区')
  await mkdir(path.join(root,'folder.md'))
  await writeFile(path.join(root,'ready.md'),'仍在工作区的文档')
  await mkdir(path.join(root,'.hidden'))
  await writeFile(path.join(root,'.hidden','private.md'),'隐藏文档')
  await writeFile(path.join(root,'secrets.md'),'敏感路径')
  for(const candidate of [path.join(external,'outside.md'),path.join(nested,'nested.md'),'../project-other/outside.md',
    'any/../ready.md','.hidden/private.md','secrets.md','.env.txt','some.md:content','C:ready.md',
    String.raw`\\host\share\other.md`,String.raw`\\?\C:\other.md`,'//host/share/other.md']){
    await assert.rejects(read(local(candidate)),/路径/,candidate)
  }
  await assert.rejects(read(local('folder.md')),/普通文档/)
  await assert.rejects(read(local('missing.md')),/无法读取/)
  await assert.rejects(read({type:'url',url:'https://example.test/document.md'}),/已经找到/)
  move('external')
  await assert.rejects(read(local(path.join(root,'ready.md'))),/路径/)
  assert.equal(await read(local('outside.md')),'外部目录')
  move('missing')
  await assert.rejects(read(local('outside.md')),/没有可读取/)
})

test('a directory link cannot escape the root or enter a hidden directory',async t=>{
  const {root,external,read}=await fixture(t)
  const hidden=path.join(root,'.hidden')
  const normal=path.join(root,'normal')
  await Promise.all([mkdir(hidden),mkdir(normal)])
  await Promise.all([writeFile(path.join(external,'out.md'),'根外正文'),writeFile(path.join(hidden,'hidden.md'),'隐藏正文'),
    writeFile(path.join(normal,'inside.md'),'正常正文')])
  await symlink(external,path.join(root,'escape'),'junction')
  await symlink(hidden,path.join(root,'private-alias'),'junction')
  await symlink(normal,path.join(root,'ordinary-alias'),'junction')
  await link(path.join(external,'out.md'),path.join(root,'hard-alias.md'))
  await assert.rejects(read(local('escape/out.md')),/路径/)
  await assert.rejects(read(local('private-alias/hidden.md')),/路径/)
  await assert.rejects(read(local('hard-alias.md')),/硬链接/)
  assert.equal(await read(local('ordinary-alias/inside.md')),'正常正文')
})

test('checks allowed formats, binary content, and byte and text limits before saving',async t=>{
  const {root,read}=await fixture(t)
  const documents={
    'image.png':'不是支持的扩展名',
    'disguised-pdf.txt':pdfSample(1),
    'disguised-zip.md':docxSample(),
    'disguised-text.pdf':'这不是 PDF',
    'disguised-text.docx':'这不是 DOCX',
    'binary.csv':Buffer.from([0x2f,0x61,0,0x62]),
    'bad-encoding.rst':Buffer.from([0xc0,0xae]),
    'empty.md':' \t\n',
    'oversize.md':Buffer.alloc(6*1024*1024+1,0x61),
    'too-many-characters.txt':'字'.repeat(360001),
    'character-limit.txt':'字'.repeat(360000)
  }
  await Promise.all(Object.entries(documents).map(([name,body])=>writeFile(path.join(root,name),body)))
  for(const [name,error] of Object.entries({'image.png':/只支持/,'disguised-pdf.txt':/扩展名/,'disguised-zip.md':/扩展名/,
    'disguised-text.pdf':/扩展名/,'disguised-text.docx':/扩展名/,'binary.csv':/二进制/,'bad-encoding.rst':/UTF-8/,
    'empty.md':/没有可保存/,'oversize.md':/超过 6 MB/,'too-many-characters.txt':/36 万/})){
    await assert.rejects(read(local(name)),error,name)
  }
  assert.equal((await read(local('character-limit.txt'))).length,360000)
})

test('reuses the existing DOCX and PDF import decoder for workspace files and attachments',async t=>{
  const {root,links,read}=await fixture(t)
  const docx=docxSample()
  const pdf=pdfSample(1)
  await writeFile(path.join(root,'规则.docx'),docx)
  await writeFile(path.join(root,'规则.pdf'),pdf)
  const wordText=await read(local('规则.docx'))
  assert.match(wordText,/网关 & 订单/)
  assert.match(await read(local('规则.pdf')),/Sample 1\b/)
  links.ctx.attachments={async *readFileStream(){yield docx.subarray(0,10);yield docx.subarray(10)}}
  assert.equal(await read(attachment('规则.docx',docx.length)),wordText)
})

test('requires a completed verified attachment stream and enforces sizes, cancellation and provider availability',async t=>{
  const {links,read}=await fixture(t)
  const body=Buffer.from('会话上传的文档 🐱')
  const ref=attachment('上传.md',body.length)
  let seen=0
  const signal=new AbortController().signal
  links.ctx.attachments={async *readFileStream(actual,abort){
    seen++
    assert.deepEqual(actual,ref.attachment)
    assert.equal(abort,signal)
    yield body.subarray(0,5)
    yield body.subarray(5)
  }}
  assert.equal(await read(ref,signal),'会话上传的文档 🐱')
  await assert.rejects(read(attachment('上传.md',6*1024*1024+1),signal),/超过 6 MB/)
  await assert.rejects(read(attachment('../上传.md',body.length),signal),/无效/)
  await assert.rejects(read(ref,AbortSignal.abort()),{name:'AbortError'})
  assert.equal(seen,1)

  links.ctx.attachments={async *readFileStream(){yield body;throw Error('simulated host integrity failure')}}
  await assert.rejects(read(ref),/校验失败/)
  links.ctx.attachments={async *readFileStream(){yield body.subarray(0,-1)}}
  await assert.rejects(read(ref),/校验失败/)
  links.ctx.attachments={async *readFileStream(){yield body;yield Uint8Array.of(1)}}
  await assert.rejects(read(ref),/校验失败/)
  const abort=new AbortController()
  links.ctx.attachments={async *readFileStream(){yield body.subarray(0,3);abort.abort();yield body.subarray(3)}}
  await assert.rejects(read(ref,abort.signal),{name:'AbortError'})
  links.ctx.attachments={}
  await assert.rejects(read(ref),/不支持读取/)
})
