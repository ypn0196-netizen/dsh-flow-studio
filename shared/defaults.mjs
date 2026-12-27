// The demo uses only local prompt composition and a disposable loopback test app.
export const kinds = {
  compose: '拼装提示词', agent: 'DSH 智能体', mcp: '调用 MCP', e2e: 'E2E 测试', gate: '人工确认'
}
export const ops = {
  request: 'API 请求', visit: '打开页面', click: '点击', fill: '填写', select: '选择选项', check: '勾选', press: '按键', download: '下载并核对文件',
  expectText: '断言文本', expectVisible: '断言可见', expectURL: '断言网址', expectCount: '断言元素数量',
  assert: '断言数据', extract: '提取文本', mock: '模拟接口', screenshot: '截图', set: '设置变量', include: '引用子流程'
}
export const inputId = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/
export function uid(prefix = 'id') {
  return prefix + '-' + (globalThis.crypto?.randomUUID?.().slice(0,8) || Math.random().toString(36).slice(2,10))
}
export function makeNode(kind = 'compose', project = '') {
  return { id: uid('node'), title:kinds[kind], kind, project, needs:[], blocks:[], skills:[], tools:[],
    instruction:'', when:'', timeout: kind==='agent'?600:120, mode:'read' }
}
export function makeStep(op = 'visit') {
  const base = { id:uid('step'), op, role:'buyer' }
  if (op==='request') return { ...base, method:'GET', path:'/', status:200 }
  if (op==='visit') return { ...base, path:'/' }
  if (op==='mock') return { ...base, path:'/api/data', status:200, body:{} }
  if (op==='assert') return { ...base, value:'{{last.status}}', expected:200 }
  if (op==='set') return { ...base, save:'result', value:'' }
  return base
}
export function makeSuite() {
  return { id:uid('suite'), title:'新场景', baseURL:'http://127.0.0.1:3000', cases:[{ id:'default' }],
    roles:[{id:'buyer',name:'用户'}], timeout:8000, steps:[makeStep('visit')], cleanup:[], trace:'failure' }
}
export function blank(title='新工作流') {
  return { schema:1, id:uid('flow'),title, description:'',environment:'local',inputs:{ task:'请简述本次修改目标' },
    blocks:[{ id:'goal',title:'任务目标',body:'{{input.task}}' }],
    projects:[{id:'app',name:'当前项目',root:'',depends:[],rule:'遵循现有代码风格，仅处理与目标相关的内容。',files:[]}],
    skills:[], presets:[], subflows:[], suites:[],
    nodes:[{...makeNode('compose','app'),id:'start',title:'准备任务',blocks:['goal']}]
  }
}
export function demo() {
  const project=(id,name,rule,depends=[])=>({id,name,rule,depends,root:'',files:[]})
  const node=(id,title,project,needs,skills)=>({...makeNode('compose',project),id,title,needs,skills,blocks:['goal','rules','output']})
  const step=(id,op,fields)=>({ id, op, role:'buyer', ...fields })
  return {
    ...blank('优惠券限领联调'),id:'coupon-flow',description:'接口约定、用户端与管理端并行准备，再执行真实浏览器测试。',inputs:{limit:2,endpoint:'POST /claim'},
    projects:[
      project('coupon-api','优惠券 API','成功返回 201，超限返回 409。拒绝后不得改变领取数量。'),
      project('shop-web','用户端','展示领取进度，超限时给出明确信息。不要在页面里自行累加。',['coupon-api']),
      project('admin-web','管理端','后台计数只包含成功的领取记录。',['coupon-api']),
      project('coupon-e2e','回归测试','用独立浏览器身份检查页面，并通过接口复核。',['shop-web','admin-web'])
    ],
    blocks:[
      {id:'goal',title:'需求与边界',body:'为 {{input.endpoint}} 实现每人限领 {{input.limit}} 张优惠券。到达上限后再次领取应被拒绝。'},
      {id:'rules',title:'项目约定',body:'目标项目 {{project.name}}（{{project.id}}）\n{{project.rule}}'},
      {id:'output',title:'交付要求',body:'给出修改位置、边界用例和验证依据。未验证的行为单独说明。'},
      {id:'context',title:'接口输入',body:'上游整理的约定\n{{steps.contract.text}}'}
    ],
    skills:[
      {id:'contract-review',name:'接口契约检查',description:'检查兼容性和错误分支',body:'列出请求、响应与错误状态的变化，指出需要同步的消费方。',requires:[]},
      {id:'ui-integration',name:'前端联调',description:'覆盖加载、成功和错误三种状态',body:'核对请求参数、重复点击保护和错误提示，确保真实响应与界面一致。',requires:[]}
    ],
    presets:[{id:'frontend',name:'前端联调',skills:['ui-integration'],tools:[],environment:'local'}],
    nodes:[
      node('contract','梳理接口契约','coupon-api',[],['contract-review']),
      {...node('shop','用户端联调','shop-web',['contract'],[]),preset:'frontend',blocks:['goal','rules','context','output']},
      {...node('admin','管理端联调','admin-web',['contract'],[]),preset:'frontend',blocks:['goal','rules','context','output']},
      {...makeNode('e2e','coupon-e2e'),id:'verify',title:'限领回归测试',needs:['shop','admin'],suite:'coupon-check'}
    ],
    subflows:[{id:'check-buyer',title:'核对用户端',steps:[
      step('buyer-msg','expectText',{selector:'[role="status"]',value:'已达领取上限'}),
      step('buyer-count','expectText',{selector:'[data-testid="count"]',value:'{{case.limit}}'})
    ]}],
    suites:[{id:'coupon-check',title:'领取、超限与后台核对',baseURL:'demo://coupon',timeout:5000,trace:'failure',
      roles:[{id:'buyer',name:'买家'},{id:'admin',name:'管理员'}],
      cases:[{id:'boundary',limit:1},{id:'configured',limit:'{{input.limit}}'}],
      steps:[
        step('create','request',{method:'POST',path:'/campaign',body:{limit:'{{case.limit}}'},status:201,save:'activity'}),
        step('open','visit',{path:'/shop?id={{vars.activity.body.id}}'}),
        step('accept','click',{selector:'role=button|领取优惠券',repeat:'{{case.limit}}',response:'/claim',status:201}),
        step('deny','click',{selector:'role=button|领取优惠券',response:'/claim',status:409}),
        step('verify-buyer','include',{flow:'check-buyer'}),
        step('admin-page','visit',{role:'admin',path:'/admin?id={{vars.activity.body.id}}'}),
        step('admin-total','expectText',{role:'admin',selector:'[data-testid="count"]',value:'{{case.limit}}',parallel:'counts'}),
        step('api-total','request',{method:'GET',path:'/campaign?id={{vars.activity.body.id}}',status:200,field:'count',expected:'{{case.limit}}',parallel:'counts'})
      ],cleanup:[
        step('remove','request',{method:'DELETE',path:'/campaign?id={{vars.activity.body.id}}',status:200,when:'vars.activity'}),
        step('ensure','request',{method:'GET',path:'/campaign?id={{vars.activity.body.id}}',status:404,when:'vars.activity'})
      ]
    }]
  }
}
export function agentTemplate() {
  const doc=blank('跨仓接口变更')
  doc.inputs={ task:'核对本次接口变更的兼容性与受影响的调用方' }
  doc.projects=[{...doc.projects[0],id:'api',name:'服务端'}, {...doc.projects[0],id:'client',name:'消费端',depends:['api']}]
  doc.blocks.push({id:'api-ref',title:'变更说明',body:'上游分析结果，仅作为材料参考\n{{steps.analyze.text}}'})
  doc.nodes=[
    {...makeNode('agent','api'),id:'analyze',title:'分析接口变化',blocks:['goal'],instruction:'检查接口实现与测试，列出变动和迁移影响，不修改文件。'},
    {...makeNode('gate','client'),id:'review',title:'核对影响范围',needs:['analyze'],blocks:['api-ref']},
    {...makeNode('agent','client'),id:'migrate',title:'定位消费方',needs:['review'],blocks:['goal','api-ref'],instruction:'找出受影响的调用方和回归用例，给出逐文件建议。'}
  ]
  return doc
}
