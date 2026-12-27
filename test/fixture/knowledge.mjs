// Local scripted tool client. It can only be reached by the isolated test provider.
const content='# 退款联调手册\n\n先核对商户单号，再查询支付状态。核对后只针对异常退款发起重试。\n\n## 验收步骤\n\n每个支付单最多只能退一次，重复提交要返回原申请号。\n\n参考 [支付平台说明](https://example.test/payments) 和 [接口变更记录](https://example.test/changelog)。'
export function* knowledgeResponse(request){
  const last=request.messages.findLast(m=>m.source?.kind==='user')
  const text=last?.content.filter(b=>b.type==='text').map(b=>b.text).join('')||''
  const suffix=request.messages.slice(request.messages.lastIndexOf(last)+1)
  const results=suffix.filter(m=>m.role==='tool')
  const answer=results.at(-1)
  const raw=answer?.content.map(b=>b.text).join('')||''
  let value={}
  if(raw&&!answer.isError)try{value=JSON.parse(raw)}catch{}
  let body,args
  if(answer?.isError)body='知识库操作被拒绝：'+raw
  else if(text==='请给我写一份退款联调手册，附上参考链接')body=content
  else if(text==='这次不用生成文档，回复收到即可')body='收到。'
  else if(text.includes('请核对这份上传的 Markdown 附件'))body='已收到附件。'
  else if(text==='把刚才的文档加入知识库，放到支付/验收'){
    if(!answer)args={action:'recent'}
    else if(results.length===1)args={action:'save',id:value.items?.find(x=>x.type==='document')?.id,category:'支付/验收'}
    else body=value.result+' · '+value.item?.title
  }else if(text==='请把 https://example.test/faq 存进知识库，命名为常见问题'){
    if(!answer)args={action:'save',url:'https://example.test/faq',title:'常见问题'}
    else body=value.result+' · '+value.item?.title
  }else if(text==='在知识库里查找退款联调手册，读一下验收步骤'){
    if(!answer)args={action:'search',query:'退款联调手册'}
    else if(results.length===1)args={action:'read',id:value.items?.[0]?.id,query:'验收步骤'}
    else body='查到验收要求：'+value.text
  }else if(text.includes('知识库')&&text.includes('常见问题')){
    const action=text.includes('恢复')?'restore':text.includes('移入回收站')?'archive':text.includes('固定')?'pin':'update'
    if(!answer)args={action:'search',query:'常见问题',trash:action==='restore'}
    else if(results.length===1){
      const item=value.items?.[0]
      args={action,id:item?.id,version:item?.version,...action==='update'?{category:'资料/常见问题',tags:['FAQ']}:{}}
    }else body=value.result+' · '+value.item?.title
  }else if(text==='不要改动知识库，列一下我的收藏'){
    if(!answer)args={action:'search',query:'常见问题'}
    else if(results.length===1)args={action:'archive',id:value.items?.[0]?.id,version:value.items?.[0]?.version}
    else body='unexpected'
  }else if(text==='给我一个项目文档链接')body='本地文件 [联调清单](acceptance.md)'
  else body='测试工作区'
  if(args){
    const id='knowledge-'+results.length+'-'+last.id.slice(-6),name='flow_knowledge',json=JSON.stringify(args)
    yield {type:'block-start',index:0,blockType:'tool-call'}
    yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:json}
    yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:json}}
    yield {type:'finish',reason:{kind:'tool-calls'}}
    return
  }
  yield {type:'block-start',index:0,blockType:'text'}
  yield {type:'text-delta',index:0,text:body}
  yield {type:'block-end',index:0,block:{type:'text',text:body}}
  yield {type:'usage',usage:{inputTokens:60,outputTokens:14}}
  yield {type:'finish',reason:{kind:'stop'}}
}
