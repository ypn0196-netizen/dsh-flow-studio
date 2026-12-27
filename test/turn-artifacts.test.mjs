import test from 'node:test'
import assert from 'node:assert/strict'
import {extractTurnArtifacts,normalizeWebLink} from '../host/turn-artifacts.mjs'

const start=turn=>({type:'turn/start',data:{turn}})
const end=(turn,kind='completed')=>({type:'turn/end',data:{turn,reason:{kind}}})
const text=value=>({type:'text',text:value})
const assistant=(id,content,options={})=>({type:'assistant/message',data:{
  message:{id,role:'assistant',source:{kind:'model'},content:typeof content==='string'?[text(content)]:content},...options
}})
const file=(attachmentId,name,bytes=1024)=>({type:'file',attachment:{attachmentId,name,bytes,privatePath:'only-native-storage'}})
const user=(id,content,source={kind:'user',principal:{kind:'owner'},rpcId:'rpc-'+id})=>({type:'user/message',data:{
  id,role:'user',source,content
}})
const call=(name,callId,args,turn=0,step=2)=>({type:'tool/call',data:{turn,step,callId,name,arguments:JSON.stringify(args)}})
const result=(id,toolCallId,content=[],options={})=>({type:'tool/result',data:{turn:0,step:2,message:{
  id,role:'tool',toolCallId,content,isError:!!options.error
},...options}})
const sequenced=events=>events.map((event,n)=>({...event,seq:200+n}))

test('reads completed turn zero in event order, ignoring synthetic and uncommitted messages',()=>{
  const events=sequenced([
    assistant('outside','https://outside.test'),
    start(0),
    user('mine',[text('https://user.test'),file('spec-ref','Review Notes.pdf')]),
    user('guest',[text('https://guest.test'),file('guest-ref','guest.pdf')],{kind:'user',rpcId:'r',principal:{kind:'guest'}}),
    user('synthetic',[text('https://injected.test'),file('synthetic-ref','hidden.pdf')],{kind:'skill-invocation'}),
    assistant('reply',[
      {type:'reasoning',text:'https://not-visible.test'},
      text('参见[参考链接](https://example.test/releases)和 docs/交接.md。')
    ],{turn:0}),
    {...assistant('compact','https://compaction.test'),surfaceOp:'replace'},
    assistant('interrupted','https://prefix.test',{interrupted:true}),
    end(0),
    start(1),assistant('failed','https://error.test'),end(1,'error'),
    start(2),assistant('live','https://open.test')
  ])
  assert.deepEqual(extractTurnArtifacts(events).map(({turn,seq,messageId,role,type,index})=>({turn,seq,messageId,role,type,index})),[
    {turn:0,seq:202,messageId:'mine',role:'user',type:'attachment',index:0},
    {turn:0,seq:205,messageId:'reply',role:'assistant',type:'link',index:0},
    {turn:0,seq:205,messageId:'reply',role:'assistant',type:'file',index:1}
  ])
  const withUser=extractTurnArtifacts(events,{includeUser:true,allowOpen:true})
  assert.deepEqual(withUser.filter(item=>item.url).map(item=>item.url),['https://user.test/','https://example.test/releases','https://open.test/'])
  assert.equal(withUser[1].index,1)
  assert.deepEqual(withUser[0].attachment,{attachmentId:'spec-ref',name:'Review Notes.pdf',bytes:1024})
  assert.deepEqual(extractTurnArtifacts(events,{turns:[2]}),[])
  assert.equal(extractTurnArtifacts(events,{turns:[2],allowOpen:true})[0].turn,2)
  assert.equal(extractTurnArtifacts(events,{turns:[0]}).length,3)
})

test('allowOpen sees a real input link on the current round, even before any assistant event',()=>{
  const input=[start(0),user('mine',[text('请收藏 <https://example.test/a(b)> 。')],{kind:'user',rpcId:'r-legacy'})]
  assert.deepEqual(extractTurnArtifacts(input,{includeUser:true}),[])
  assert.equal(extractTurnArtifacts(input,{allowOpen:true,includeUser:true})[0].url,'https://example.test/a(b)')
  assert.deepEqual(extractTurnArtifacts([...input,end(0,'aborted')],{allowOpen:true,includeUser:true}),[])
  assert.deepEqual(extractTurnArtifacts([
    start(0),user('fake',[text('https://fake.test')],{kind:'user',principal:{kind:'owner'}}),end(0)
  ],{includeUser:true}),[])
})

test('card titles cannot expose Chinese credentials even after Markdown cleanup',()=>{
  const events=[start(0),assistant('m','[密码：DEMO_VALUE](https://example.test/a) [**密钥**：DEMO_PRIVATE](https://example.test/b)'),end(0)]
  const rows=extractTurnArtifacts(events)
  assert.equal(rows.length,2)
  assert.doesNotMatch(JSON.stringify(rows),/DEMO_/)
})

test('normalizes web URLs and excludes credentialed, hazardous and token-bearing URLs',()=>{
  assert.equal(normalizeWebLink('https://EXAMPLE.test:443/a(b))。'),'https://example.test/a(b)')
  assert.equal(normalizeWebLink('<https://example.test/a(b)]>。'),'https://example.test/a(b)')
  assert.equal(normalizeWebLink('<http://example.test/?page=1&lang=zh>'),'http://example.test/?page=1&lang=zh')
  for(const url of [
    'javascript:alert(1)','data:text/html,test','file:///tmp/a.md','https://someone:pass@example.test',
    'https://@example.test','https://example.test/?token=x','https://example.test/?%2561pi_key=x',
    'https://example.test/?X-Amz-Signature=abc','https://example.test/#sso?access_token=x','https://example.test/?oobCode=x',
    'https://example.test/?continue=https%3A%2F%2Fother.test%2F%3Fclient_secret%3Dx',
    'https://example.test/%E2%80%AEpath','https://example.test\\@another.test'
  ])assert.equal(normalizeWebLink(url),'',url)
})

test('extracts ordered web and document links, deduplicating Markdown, bare and local variants',()=>{
  const inline='参见[**版本**](https://example.test/docs/v(1))，https://example.test/docs/v(1)。另有 '+
    '[项目文档](./docs/Plan.md#介绍) docs/Plan.md [报告](<file:///C:/Local/My%20Report.pdf>) '+
    '会前核对 review.csv。 ![截图](https://assets.test/example.png) '+
    '[无效](javascript:go.md) [敏感](https://example.test?secret=a) .env.notes.md main.js image.jpg table.tsv unsupported.doc'
  const items=extractTurnArtifacts([start(0),assistant('a',inline),end(0)])
  assert.deepEqual(items.map(item=>[item.type,item.title,item.url||item.path]),[
    ['link','版本','https://example.test/docs/v(1)'],
    ['file','项目文档','./docs/Plan.md'],
    ['file','报告','C:/Local/My Report.pdf'],
    ['file','review.csv','review.csv']
  ])
})

test('emits fenced Markdown and structured inline documents while excluding examples and short replies',()=>{
  const fence=String.fromCharCode(96).repeat(3)
  const markdown=['前言',fence+'markdown','# 发布说明','请查看 https://embedded.test','', '## 回归记录','前三项验证通过。',fence,
    fence+'js','const example = "https://code-only.test";',fence,'    curl https://indented-code.test','另见 https://public.test。'].join('\n')
  const structured='# 接口迁移方案\n\n## 范围\n确认商户端和移动端均使用新的字段，同时保留上一版本兼容逻辑，直到所有灰度实例完成切换。\n\n'+
    '## 验收\n在独立测试环境中提交两个真实格式的订单，逐项比对状态变更、接口返回和审计日志，记录回归证据。'
  const compact='# 发布回滚方案\n\n## 步骤\n- 停止自动部署任务\n- 应用上一版本的迁移脚本'
  const items=extractTurnArtifacts([start(0),assistant('md',markdown),assistant('outline',structured),
    assistant('brief','## 结果\n已完成。'),assistant('compact',compact),end(0)])
  assert.deepEqual(items.map(item=>[item.type,item.title]),[
    ['document','发布说明'],['link','public.test'],['document','接口迁移方案'],['document','发布回滚方案']
  ])
  assert.match(items[0].body,/回归记录/)
  assert.match(items[2].body,/独立测试环境/)
  assert.doesNotMatch(JSON.stringify(items),/code-only|indented-code|已完成/)
})

test('only successful matching tool calls yield known document paths, and attachments stay metadata-only',()=>{
  const patch=['*** Begin Patch','*** Add File: docs/fresh.md','+title','*** Update File: docs/old.rst',
    '*** Move to: docs/new.rst','@@','+new','*** Delete File: docs/deleted.md','*** End Patch'].join('\n')
  const events=[
    start(0),
    assistant('planned','准备写入 docs/result.md。'),
    call('write','write-success',{file_path:'docs/result.md',content:'PRIVATE TOOL INPUT'}),
    result('r1','write-success',[text('https://raw-tool-text.test private.md'),file('report-ref','tool report.docx',250)]),
    call('write','write-failure',{file_path:'docs/failed.md'}),
    result('r2','write-failure',[file('bad-ref','failed.pdf')],{error:{code:'FAILED'}}),
    call('apply_patch','patch',{input:patch}),result('r3','patch'),
    call('bash','other',{file_path:'docs/unsupported.md'}),result('r4','other'),
    call('edit','wrong-step',{file_path:'docs/incorrect-step.md'},0,1),
    result('r5','wrong-step'),
    assistant('mentions','现有 ./docs/result.md 和 docs/new.rst，另见 docs/final.txt。'),
    end(0)
  ]
  const entries=extractTurnArtifacts(events)
  assert.deepEqual(entries.map(item=>[item.messageId,item.index,item.path||item.attachment.name]),[
    ['r1',0,'docs/result.md'],['r1',1,'tool report.docx'],
    ['r3',0,'docs/fresh.md'],['r3',1,'docs/new.rst'],
    ['mentions',2,'docs/final.txt']
  ])
  assert.deepEqual(entries.map(item=>item.generated),[true,undefined,true,true,undefined])
  assert.doesNotMatch(JSON.stringify(entries),/PRIVATE|raw-tool-text|privatePath|deleted|failed|unsupported|incorrect/)
})

test('inline file references skip shell snippets and genuine non-document attachments',()=>{
  const tick=String.fromCharCode(96)
  const excerpt='可查看 '+tick+'docs/Final Notes.md'+tick+'。示例 '+tick+'cat private.md'+tick
  const events=[start(0),user('u',[file('csv','data.csv'),file('tsv','data.tsv'),
    {type:'image',attachment:{attachmentId:'image',name:'diagram.png',bytes:1}}]),assistant('a',excerpt),end(0)]
  assert.deepEqual(extractTurnArtifacts(events).map(item=>item.title),['data.csv','Final Notes.md'])
})
