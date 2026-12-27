import {CONTEXT_LIMIT} from '../shared/context.mjs'

const choices=new Set(['once','retain','every','lazy'])
export function validatePolicy(policy,chars){
  if(policy===undefined)return chars>CONTEXT_LIMIT?'lazy':'once'
  if(!choices.has(policy))throw Error('请选择有效的提示词发送方式')
  if(policy!=='lazy'&&chars>CONTEXT_LIMIT)throw Error('超过 16,000 字符的提示词只能按需读取，请精简后重试')
  return policy
}
export const isPrompt=row=>row.kind==='prompt'&&row.mode==='auto'
export const delivered=row=>row.status==='sent'||row.status==='reused'
export const activeRow=row=>row.mode!=='linked'&&!(isPrompt(row)&&row.policy==='once'&&delivered(row))

// In 1.4.0 only a bounded subset of prompts was sent directly. Keep long
// and overflow entries discoverable without silently sending their bodies.
// Derive this from metadata so listing the sidebar never loads user text.
export function annotate(rows){
  let budget=5000,count=0
  for(const scope of ['session','project','global']){
    for(const row of rows){
      if(!isPrompt(row)||row.scope!==scope)continue
      if(row.policy==null&&row.spec)row.policy=JSON.parse(row.spec)._index?.policy
      if(row.policy!=null)continue
      if(row.chars<=Math.min(2200,budget)&&count<12){
        row.policy='once';budget-=row.chars;count++
      }else row.policy='lazy'
    }
  }
  return rows
}

export function deliveryKey(row){return JSON.parse(row.spec)._index?.delivery||row.rev}
export function wantsPrompt(row,visible){
  if(row.policy==='every')return true
  if(row.policy==='retain')return !delivered(row)||!visible.has(deliveryKey(row))
  return row.policy==='once'&&!delivered(row)
}

export function deliveryInfo(row){
  return isPrompt(row)?{policy:row.policy,delivered:row.policy!=='lazy'&&delivered(row)}:{}
}

// Keep one-shot intent local to the current request, even if this text
// remains in the conversation history. A generated title can equal the
// complete instruction, so never send the title as a reminder.
export function framePrompts(parts){
  const labels={once:'仅本轮执行，后续不要重复',retain:'本会话持续遵循，直至用户更改要求',every:'本轮执行'}
  const data=JSON.stringify(parts.map(({policy,body})=>({范围:labels[policy],原文:body})))
    .replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
  return '用户补充要求，按标明的范围执行。\n<flow-context>\n'+data+'\n</flow-context>'
}
