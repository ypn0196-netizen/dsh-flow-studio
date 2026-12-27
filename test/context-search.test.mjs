import test from 'node:test'
import assert from 'node:assert/strict'
import {deriveSummary,rankContext,readContextPart} from '../shared/context-search.mjs'

const entries=[
  {id:'B1',kind:'doc',title:'接口联调',summary:'退款状态变更和重试',aliases:['refund-events-v2'],scene:'支付回调',source:'支付',recent:4},
  {id:'B2',kind:'project',title:'支付 → 网关 → 账务',summary:'下游依赖',aliases:['billing-core'],scene:'退款联调',source:'支付',recent:1},
  {id:'B3',kind:'skill',title:'reconcileLedger',summary:'对账与状态校验',aliases:['Refund', 'refund_api.v2'],scene:'差异调查',source:'账务',recent:2},
  {id:'B4',kind:'doc',title:'前端埋点',summary:'登录事件收集',aliases:[],scene:'数据分析',source:'退款',recent:8},
  {id:'B5',kind:'prompt',title:'repayment',summary:'贷款还款模板',aliases:[],scene:'还款提醒',source:'借贷',recent:12},
  {id:'B6',kind:'chat',title:'支付复盘',summary:'验收通过',aliases:[],scene:'复盘',source:'支付',recent:0}
]
const ids=items=>items.map(item=>item.id)

test('rank matches Chinese question terms across indexed fields and ranks weak source matches last',()=>{
  assert.deepEqual(ids(rankContext(entries,'怎么处理退款？')),['B2','B1','B4'])
  assert.deepEqual(ids(rankContext(entries,'退款联调')),['B2','B1'])
  assert.deepEqual(ids(rankContext(entries,'退款文档')),['B1','B4'])
  assert.deepEqual(rankContext(entries,'退款 数据迁移'),[])
  assert.strictEqual(rankContext(entries,'退款')[0],entries[1])
})

test('rank preserves technical identifiers, aliases and camel-case components',()=>{
  for(const query of ['REFUND_API.V2','reconcileLedger','Ledger','refund','How do I use reconcileLedger?']){
    assert.equal(rankContext(entries,query)[0]?.id,'B3',query)
  }
  assert.deepEqual(ids(rankContext(entries,'ledger')),['B3'])
  assert.deepEqual(rankContext(entries,'pay'),[])
  assert.deepEqual(ids(rankContext(entries,'billing-core')),['B2'])
})

test('rank applies filters, limits and pagination while keeping recency as a tie-breaker',()=>{
  assert.deepEqual(ids(rankContext(entries,' ',{offset:1,limit:2})),['B4','B1'])
  assert.deepEqual(ids(rankContext(entries,'退款',{kind:'doc'})),['B1','B4'])
  assert.deepEqual(rankContext(entries,'退款',{limit:0}),[])
  assert.deepEqual(rankContext(entries,'',{offset:999}),[])
  assert.deepEqual(ids(rankContext(entries,'支付',{limit:1})),['B2'])
  assert.deepEqual(ids(rankContext(entries.slice(0,2).map(entry=>({...entry,title:'共同名称'})),'共同名称')),['B1','B2'])
})

test('summary prioritizes headings, purpose and decisions and discards sensitive lines',()=>{
  const body=['无关的开场说明','## 退款审批','Authorization: Bearer abc123','```ini','内部详情=只在代码示例里','```',
    '密码：123','邮箱：reader@example.com','-----BEGIN PRIVATE KEY-----','base64-secret-line','-----END PRIVATE KEY-----',
    '决定：超过两千元的退款必须二次审批。','验收：失败后不重复扣款。'].join('\n')
  const summary=deriveSummary('chat',body)
  assert.match(summary,/超过两千元的退款必须二次审批/)
  assert.match(summary,/验收：失败后不重复扣款/)
  assert.doesNotMatch(summary,/开场|abc123|123|只在代码示例里|reader@example|base64/)
  assert.equal(deriveSummary('doc','## 退款审批\n无关的开场说明。\n用途：用于审批退款。',{limit:8}).length,8)
  assert.match(deriveSummary('doc','## 退款审批\n暂无补充。'),/退款审批/)
  assert.equal(deriveSummary('prompt','PASSWORD=weak'), '')
  assert.equal(deriveSummary('prompt','Password：123'), '')
  assert.match(deriveSummary('doc','用途：调用 `refund__retry`。'),/refund__retry/)
  assert.equal(deriveSummary('doc','泛用描述第一行。\n泛用描述第二行。'),'泛用描述第一行。')
  assert.notEqual(deriveSummary('prompt','每次退款都要记录审批人姓名与结果。'),'每次退款都要记录审批人姓名与结果。')
  assert.equal(deriveSummary('skill','核对退款与账务情况。'),'核对退款与账务情况。')
})

test('queried reads return matching source excerpts without unrelated sections',()=>{
  const body=['# 登录','这个章节讨论密码和账户。','','# 退款','超过两千元需经二次审批。','审批结果通知客户。','',
    '# 日志','日志训练是独立任务。','','# 退款异常','异步返回失败时重试一次。'].join('\r\n')
  const first=readContextPart(body,{query:'怎么处理退款？'})
  assert.equal(first.text,'# 退款\r\n超过两千元需经二次审批。')
  assert.equal(first.offset,body.indexOf('# 退款'))
  assert.equal(first.next,body.indexOf('# 退款异常'))
  assert.equal(first.total,body.length)
  const second=readContextPart(body,{query:'退款',offset:first.next})
  assert.equal(second.text,'# 退款异常\r\n异步返回失败时重试一次。')
  assert.equal(second.next,null)
  assert.deepEqual(readContextPart(body,{query:'迁移',offset:3}),{text:'',offset:3,next:null,total:body.length,matched:false})
  const inline=readContextPart('先介绍其他主题。下一步使用 RefundService.retry() 触发退款。最后讲数据同步。',{query:'refundservice.retry'})
  assert.equal(inline.text,'下一步使用 RefundService.retry() 触发退款。')
})

test('query locates terms in long lines and bounds the returned snippet',()=>{
  const body='填'.repeat(1400)+'退款审批规则：审批负责人复核。'+'无'.repeat(1600)
  const match=readContextPart(body,{query:'退款审批',limit:32})
  assert.ok(match.matched)
  assert.match(match.text,/退款审批/)
  assert.ok(match.text.length<=32)
  assert.equal(match.text,body.slice(match.offset,match.offset+match.text.length))
  assert.equal(match.next,null)
})

test('query uses parent headings when the matching detail is under a nested section',()=>{
  const body='# 登录\n审批金额按订阅套餐确定。\n# 退款\n## 审批\n审批金额超过两千时需复核。\n## 客服\n处理异常时登记工单。'
  assert.equal(readContextPart(body,{query:'退款 审批金额'}).text,'审批金额超过两千时需复核。')
  assert.equal(readContextPart(body,{query:'退款 订阅套餐'}).matched,false)
})

test('sequential pages preserve Unicode clusters and exact original offsets',()=>{
  const body='A🐱e\u0301文👩‍👩‍👦\r\n末尾'
  for(const limit of [1,2,3,8]){
    const pages=[]
    let offset=0
    do{
      const page=readContextPart(body,{offset,limit})
      assert.equal(page.offset,offset)
      assert.equal(page.text,body.slice(page.offset,page.next??body.length))
      assert.ok(page.text.isWellFormed())
      assert.doesNotMatch(page.text,/^\p{M}|^\u200d|\u200d$/u)
      assert.ok(page.next===null||page.next>offset)
      pages.push(page.text)
      offset=page.next
    }while(offset!==null)
    assert.equal(pages.join(''),body)
  }
  assert.equal(readContextPart(body,{offset:2,limit:2}).text,'🐱')
  assert.deepEqual(readContextPart(body,{offset:1000}),{text:'',offset:body.length,next:null,total:body.length,matched:false})
  assert.equal(readContextPart(body,{limit:0}).next,null)
})
