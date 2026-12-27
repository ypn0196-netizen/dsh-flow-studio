import {writeFile} from 'node:fs/promises'
import path from 'node:path'
import {scrub,cleanText,asText} from '../shared/template.mjs'
const escape=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
export const statuses={passed:'通过',failed:'失败',cancelled:'已取消',pending:'等待',blocked:'被阻塞',skipped:'跳过',interrupted:'中断',reused:'已复用',running:'运行中',waiting:'待确认'}
function cases(row){
  return row.nodes.flatMap(n=>n.report?.cases?.length?n.report.cases.map(c=>({group:n.title,name:c.id,status:c.status,ms:c.ms,error:[c.error,c.cleanupError].filter(Boolean).join('\n')})):
    [{group:row.title,name:n.title,status:n.status,error:n.error,ms:n.ms}])
}
export function junit(row){
  const all=cases(row), failed=all.filter(c=>['failed','cancelled','blocked','interrupted'].includes(c.status))
  if(row.status!=='passed'&&!failed.length){
    const problem={group:row.title,name:'运行检查',status:'failed',error:row.error||row.status}
    all.push(problem);failed.push(problem)
  }
  const skipped=all.filter(c=>['skipped','reused'].includes(c.status))
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="'+escape(row.title)+'" tests="'+all.length+'" failures="'+failed.length+'" skipped="'+skipped.length+'" time="'+((row.ended-row.started)/1000||0)+'">\n'+
    all.map(c=>'  <testcase classname="'+escape(c.group)+'" name="'+escape(c.name)+'" time="'+((c.ms||0)/1000)+'">'+
      (failed.includes(c)?'<failure message="'+escape(c.error||c.status)+'"/>':skipped.includes(c)?'<skipped/>':'')+'</testcase>').join('\n')+'\n</testsuite>\n'
}
export function reportHtml(row){
  const badge=x=>'<span class="badge '+(x==='passed'?'ok':x==='failed'?'bad':'')+'">'+escape(statuses[x]||x)+'</span>'
  const ms=n=>n===undefined?'—':(n/1000).toFixed(2)+' s'
  const nodes=row.nodes.map(n=>{
    const items=(n.report?.cases||[]).map(c=>{
      const log=c.steps.map(s=>'<tr><td>'+escape(s.cleanup?'清理':s.role)+'</td><td>'+escape(s.title)+(s.total>1?' '+s.iteration+'/'+s.total:'')+'</td><td>'+escape(asText(s.expected))+'</td><td>'+escape(asText(s.actual))+'</td><td>'+ms(s.ms)+'</td><td>'+badge(s.status)+'</td></tr>').join('')
      const attachments=(c.artifacts||[]).filter(a=>/^case-\d+\/[A-Za-z0-9_-]+\.(png|json|zip)$/.test(a.file)).map(a=>'<a href="./'+encodeURIComponent(n.id)+'/'+a.file+'">'+escape(a.label)+'</a>').join('　')
      return '<details open><summary>'+escape(c.id)+'　'+badge(c.status)+'</summary><p class="bad">'+escape(c.error||c.cleanupError)+'</p><div class="scroll"><table><thead><tr><th>身份</th><th>动作</th><th>期望</th><th>实际</th><th>耗时</th><th>状态</th></tr></thead><tbody>'+log+'</tbody></table></div><p>'+attachments+'</p></details>'
    }).join('')
    return '<section><h2>'+escape(n.title)+'　'+badge(n.status)+'<small>'+ms(n.ms)+'</small></h2>'+(n.error?'<p class="bad">'+escape(n.error)+'</p>':'')+
      (n.replay?'<p>使用离线回放样本</p>':'')+
      (n.text?'<details><summary>输出</summary><pre>'+escape(n.text)+'</pre></details>':'')+items+'</section>'
  }).join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>'+escape(row.title)+' · 运行报告</title><style>body{margin:0;background:#f6f8fc;color:#18263b;font:14px/1.65 system-ui,"Microsoft YaHei",sans-serif}main{max-width:1020px;margin:32px auto;padding:0 20px}header{border-bottom:2px solid #3458cb;padding-bottom:20px}h1{font-size:24px}h2{font-size:16px;margin:0 0 8px}small{font-weight:400;color:#52627b;float:right}.badge{font-size:12px;padding:3px 8px;background:#eef1f8;border-radius:6px;white-space:nowrap;display:inline-block;color:#394461}.ok{background:#e3f7ee;color:#13624d}.bad{color:#b43633}.badge.bad{background:#ffefef}section{border:1px solid #e0e6ef;border-radius:13px;margin:14px 0;padding:18px;background:white}article,p,td{overflow-wrap:anywhere}summary{cursor:pointer;padding:8px 0;font-weight:500}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f6fa;border-radius:8px;padding:12px}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;min-width:500px}td,th{padding:10px;text-align:left;border-bottom:1px solid #e3e7ef}th{color:#546784}a{color:#244ac2}</style><main><header><div>DSH 开发编排　/　运行报告 '+(row.mode==='fault'?' · 故障注入':'')+'</div><h1>'+escape(row.title)+'　'+badge(row.status)+'</h1>'+escape(new Date(row.started).toLocaleString('zh-CN'))+'　·　'+ms(row.ended-row.started)+'　·　v'+row.version+'</header>'+nodes+'</main></html>'
}
export async function writeReports(dir,row){
  const safe=scrub(row,48000)
  await Promise.all([writeFile(path.join(dir,'junit.xml'),junit(safe)),writeFile(path.join(dir,'report.html'),reportHtml(safe))])
}
