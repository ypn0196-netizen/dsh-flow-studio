const readline=require('node:readline')
const events=readline.createInterface({input:process.stdin})
events.on('line',line=>{
  const req=JSON.parse(line)
  if(req.id==null)return
  let result={}
  if(req.method==='initialize')result={protocolVersion:req.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'flowdemo',version:'1.0.0'}}
  if(req.method==='tools/list')result={tools:[{name:'count',description:'计算测试数量',inputSchema:{type:'object',properties:{quantity:{type:'integer'}},required:['quantity']},annotations:{readOnlyHint:true}}]}
  if(req.method==='tools/call')result={content:[{type:'text',text:'数量为 '+req.params.arguments.quantity}],isError:false}
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:req.id,result})+'\n')
})
