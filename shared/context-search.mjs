import {isSensitive,normalized} from './library.mjs'

const words=new Intl.Segmenter('zh-CN',{granularity:'word'})
const graphemes=new Intl.Segmenter('zh-CN',{granularity:'grapheme'})
const han=/\p{Script=Han}/u
const lexical=/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}_+#!:/@.\-])+/gu
const stop=new Set(('的 了 吗 呢 是 和 与 及 在 对 这个 那个 哪个 一下 我们 我 请 帮我 帮忙 怎么 怎样 如何 什么 哪些 有关 关于 查找 搜索 找到 处理 查看 使用 需要 对应 相关 能否 可以 the a an to of in for on is are and or how what which where please find show search use using configure handle me i can do does').split(' '))
const labels={skill:'技能 skill',prompt:'提示词 prompt',doc:'文档 document doc',project:'项目 工作区 project workspace',chat:'会话 聊天 对话 chat conversation',clip:'选段 摘录 clip',bundle:'组合 bundle set'}
const queryMax=240,fragmentMax=480

function budget(value,fallback,max){
  return Number.isSafeInteger(value)&&value>=0?Math.min(value,max):fallback
}
function firstBoundary(text,index){
  if(index<=0||index>=text.length)return Math.max(0,Math.min(index,text.length))
  return graphemes.segment(text).containing(index).index
}
function afterBoundary(text,index){
  if(index<=0||index>=text.length)return firstBoundary(text,index)
  const item=graphemes.segment(text).containing(index)
  return item.index===index?index:item.index+item.segment.length
}
function simpleTokens(text){
  return (text.match(lexical)||[]).map(word=>word.replace(/^[.:!-]+|[.:!\-/]+$/g,'')).filter(Boolean)
}
function searchTerms(text){
  return simpleTokens(text).flatMap(term=>han.test(term)?[...words.segment(term)].filter(item=>item.isWordLike).map(item=>item.segment):[term])
}
function queryOf(value){
  const text=normalized(String(value??'').slice(0,queryMax).toWellFormed())
  const terms=[...new Set(searchTerms(text))]
  const useful=terms.filter(term=>!stop.has(term))
  return {text,terms:useful.length?useful:terms}
}
function indexText(value){
  return {text:normalized(value),value:String(value??'')}
}
function identifierTokens(field){
  const splitCase=field.value.replace(/([\p{Ll}\d])(\p{Lu})/gu,'$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu,'$1 $2')
  const identifiers=simpleTokens(field.text+' '+normalized(splitCase)).filter(term=>!han.test(term))
  return new Set(identifiers.flatMap(term=>[term,...term.split(/[:/@._-]+/u).filter(Boolean)]))
}
function contains(field,term){
  if(!field.text.includes(term))return false
  if(han.test(term)||term.includes(' '))return true
  field.identifiers??=identifierTokens(field)
  return field.identifiers.has(term)
}
function positionOf(field,term){
  const first=field.text.indexOf(term)
  if(first<0||han.test(term)||term.includes(' '))return first
  const alnum=char=>!!char&&!han.test(char)&&/[\p{L}\p{N}]/u.test(char)
  for(let index=first;index>=0;index=field.text.indexOf(term,index+term.length)){
    if(!alnum(field.text[index-1])&&!alnum(field.text[index+term.length]))return index
  }
  return first
}
function entryScore(entry,query){
  const aliases=Array.isArray(entry.aliases)?entry.aliases:[]
  const fields=[...aliases.map(value=>[value,15]),[entry.title,14],[entry.id,13],[entry.scene,9],[entry.summary,7],[labels[entry.kind],5],[entry.source,3]]
    .map(([value,weight])=>({...indexText(value),weight})).filter(field=>field.text)
  const phrase=Math.max(0,...fields.map(field=>field.text===query.text?field.weight*5:contains(field,query.text)?field.weight*3:0))
  const weights=query.terms.map(term=>Math.max(0,...fields.map(field=>contains(field,term)?field.weight:0)))
  if(!phrase&&(!weights.length||weights.some(weight=>!weight)))return 0
  return phrase+(weights.length?weights.reduce((sum,weight)=>sum+weight,0)/weights.length:0)
}

export function rankContext(entries,query,{limit=12,offset=0,kind}={}){
  const plan=queryOf(query)
  const start=budget(offset,0,entries.length)
  const count=budget(limit,12,entries.length)
  if(!count)return []
  return entries.filter(entry=>!kind||entry.kind===kind)
    .map(entry=>({entry,score:plan.text?entryScore(entry,plan):1}))
    .filter(item=>item.score>0)
    .sort((a,b)=>b.score-a.score||(b.entry.recent||0)-(a.entry.recent||0))
    .slice(start,start+count).map(item=>item.entry)
}

// Natural-language chat includes verbs and incidental words that need not
// occur in a resource description. Keep tool search precise, but rank hints
// by useful partial matches over the owner's small, local metadata index.
export function hintContext(entries,query){
  const plan=queryOf(query)
  if(!plan.text)return []
  const terms=plan.terms.filter(t=>t.length>=2).slice(0,18)
  return entries.map(entry=>{
    const termsForEntry=[entry.title,...entry.aliases||[]].map(normalized)
    const index=normalized([entry.scene,entry.summary,entry.source,...termsForEntry].join(' '))
    const named=termsForEntry.some(k=>k.length>1&&plan.text.includes(k))
    const score=(named?30:0)+terms.reduce((n,t)=>n+(index.includes(t)?termsForEntry.some(k=>k.includes(t))?6:2:0),0)
    return {entry,score}
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||(b.entry.recent||0)-(a.entry.recent||0)).slice(0,6).map(r=>r.entry)
}

const headingPattern=/^\s{0,3}(?:#{1,6}\s+|第[一二三四五六七八九十\d]+[章节]\s*)/u
const purpose=/^(?:用途|适用(?:场景)?|目标|作用|项目关系|关系|路径|purpose|use cases?|intent|overview|scope)\s*[:：]/iu
const decision=/^(?:决定|已确认|结论|关键(?:决策|约定)|验收(?:标准)?|最终(?:方案|决定)|必须|decision|agreed|acceptance criteria|requirements?)\s*[:：]?/iu
const credential=/(?:\b(?:authorization|password|passphrase|passwd|api[-_ ]?key|access[-_ ]?token|secret|cookie)\s*["']?\s*[:=]|(?:密码|口令|密钥|访问令牌)\s*[:：=]|\bbearer\s+[\w.+\-/=]+|(?<![\w.+-])[\w.+-]+@[\w.-]{1,255}\.[a-z]{2,}|(?:^|\D)1[3-9]\d{9}(?:\D|$))/i

function clipped(text,limit){
  if(text.length<=limit)return text
  return text.slice(0,firstBoundary(text,limit-1)).trimEnd()+'…'
}
function tidy(line){
  return line.replace(/^\s*(?:(?:#{1,6}|>|[-+*]|\d+[.)])\s+)+/u,'')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]+\)/gu,'$1')
    .replace(/(\*\*|__|~~)(.*?)\1/gu,'$2').replace(/`/g,'')
    .replace(/[\p{Cc}\p{Cf}]+/gu,' ').replace(/\s+/g,' ').trim()
}
function sensitive(line){
  const folded=line.normalize('NFKC')
  return isSensitive(folded)||credential.test(folded)
}

export function deriveSummary(kind,body,{limit=150}={}){
  const cap=budget(limit,150,360)
  if(!cap||typeof body!=='string')return ''
  let fence='',privateKey=false
  const candidates=[]
  for(const raw of body.split(/\r\n?|\n/)){
    if(/-----BEGIN [^-]*PRIVATE KEY-----/i.test(raw))privateKey=true
    if(privateKey){
      if(/-----END [^-]*PRIVATE KEY-----/i.test(raw))privateKey=false
      continue
    }
    const marker=raw.match(/^\s*(`{3,}|~{3,})/u)?.[1]
    if(marker){
      if(!fence)fence=marker
      else if(marker[0]===fence[0]&&marker.length>=fence.length)fence=''
      continue
    }
    if(fence||sensitive(raw))continue
    const text=tidy(raw.length>1500?raw.slice(0,1500).toWellFormed():raw)
    if(!text||!/[\p{L}\p{N}]/u.test(text)||sensitive(text)||/^(?:用户|助手)\s*[·:：]\s*(?:第\s*\d+\s*条)?(?:\s*·\s*选段)?\s*$/u.test(text))continue
    const score=decision.test(text)?(kind==='chat'||kind==='clip'?6:4):purpose.test(text)?5:headingPattern.test(raw)?3:1
    const prior=candidates.findIndex(item=>item.text===text)
    if(prior>=0)continue
    candidates.push({text,score})
    // Only the best two safe lines can contribute to the excerpt.
    candidates.sort((a,b)=>b.score-a.score)
    candidates.length=Math.min(candidates.length,2)
  }
  if(!candidates.length)return ''
  const [best,second]=candidates
  if(kind==='skill')return clipped(best.text,cap)
  if(best.score===1){
    const excerpt=best.text===body.trim()?Math.ceil(best.text.length*0.66):92
    return clipped(best.text,Math.min(cap,excerpt))
  }
  const chosen=second?.score>1?[best,second]:[best]
  return clipped(chosen.map(item=>clipped(item.text,Math.min(cap,92))).join(' · '),cap)
}

function fragmentRanges(body){
  const ranges=[]
  let section=0
  let context=indexText('')
  const hierarchy=[]
  for(const line of body.matchAll(/[^\r\n]+/gu)){
    const raw=line[0],value=raw.trim()
    if(!value)continue
    const start=line.index+raw.indexOf(value)
    const heading=headingPattern.test(raw)||/^[^:：\s][^:：。!?！？]{0,42}[:：]$/u.test(value)
    if(heading){
      section++
      const level=value.match(/^#{1,6}(?=\s)/u)?.[0].length??1
      hierarchy.length=Math.min(hierarchy.length,level-1)
      hierarchy[level-1]=value.slice(0,firstBoundary(value,queryMax))
      context=indexText(hierarchy.join(' '))
    }
    // Split on sentence breaks, preserving untouched spans of the original text.
    const stops=[...value.matchAll(/[。！？；!?;]+|\.(?=\s)/gu)].map(mark=>mark.index+mark[0].length)
    let cursor=0
    for(const end of [...stops,value.length]){
      if(end<=cursor)continue
      const sentence=value.slice(cursor,end)
      const left=start+cursor+sentence.length-sentence.trimStart().length
      const right=start+cursor+sentence.trimEnd().length
      cursor=end
      if(right<=left)continue
      let part=left
      while(right-part>fragmentMax){
        const boundary=endAt(body,part,fragmentMax)
        ranges.push({start:part,end:boundary,heading,section,context})
        const overlap=afterBoundary(body,boundary-64)
        part=overlap>part?overlap:boundary
        if(part>=right)break
      }
      if(part<right)ranges.push({start:part,end:right,heading,section,context})
    }
  }
  return ranges
}

function matchPart(body,range,plan){
  const field=indexText(body.slice(range.start,range.end))
  const phrase=contains(field,plan.text)
  const matching=plan.terms.filter(term=>contains(field,term))
  if(!phrase&&matching.length===0)return null
  const direct=matching.length===plan.terms.length
  if(!phrase&&!direct){
    if(!plan.terms.every(term=>matching.includes(term)||contains(range.context,term)))return null
  }
  const positions=(phrase?[plan.text]:matching).map(term=>positionOf(field,term)).filter(index=>index>=0)
  const position=positions.length?Math.min(...positions):0
  const score=(phrase?8:direct?4:0)+Math.min(5,matching.length)+(range.heading?2:0)
  return {...range,score,position}
}

function originalPosition(text,index){
  let count=0,spacing=false
  for(const {index:offset,segment} of graphemes.segment(text)){
    if(!segment.trim()){
      if(count)spacing=true
      continue
    }
    if(spacing)count++
    count+=segment.normalize('NFKC').toLowerCase().length
    if(count>index)return offset
    spacing=false
  }
  return 0
}
function endAt(body,offset,count){
  const boundary=firstBoundary(body,offset+count)
  return boundary>offset?boundary:afterBoundary(body,offset+count)
}

export function readContextPart(body,{query='',offset=0,limit=2800}={}){
  const source=typeof body==='string'?body:''
  const total=source.length
  // Offsets address the original string, even when normalization changes a match.
  const start=firstBoundary(source,budget(offset,0,total))
  const count=budget(limit,2800,16000)
  const empty={text:'',offset:start,next:null,total,matched:false}
  if(start>=total||!count)return empty
  const plan=queryOf(query)
  if(!plan.text){
    const end=endAt(source,start,count)
    return {text:source.slice(start,end),offset:start,next:end<total?end:null,total,matched:true}
  }

  const ranges=fragmentRanges(source)
  const matches=[]
  for(const [index,range] of ranges.entries()){
    if(range.end<=start)continue
    const match=matchPart(source,{...range,start:Math.max(start,range.start)},plan)
    if(match)matches.push({...match,index})
  }
  if(!matches.length)return empty
  const best=matches.reduce((a,b)=>a.score>=b.score?a:b)
  const follow=ranges[best.index+1]
  const append=best.heading&&follow&&!follow.heading&&follow.section===best.section
  const end=append?follow.end:best.end
  let from=best.start
  if(best.end-from>count){
    const hit=from+originalPosition(source.slice(from,best.end),best.position)
    from=Math.max(from,firstBoundary(source,hit-Math.floor(count/4)))
  }
  const to=Math.min(end,endAt(source,from,count))
  const next=matches.find(item=>item.start>=to&&item.index>best.index)?.start??null
  return {text:source.slice(from,to),offset:from,next,total,matched:true}
}
