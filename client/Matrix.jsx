import React,{useState} from 'react'
import {Plus,Trash2,Copy,Code2,Table2,X} from 'lucide-react'
import {Btn,Modal,Notice,Field} from './ui.jsx'
import {inputId} from '../shared/defaults.mjs'
import {plain,asText} from '../shared/template.mjs'

const textOf=v=>typeof v==='string'?(typeof decode(v)==='string'?v:JSON.stringify(v)):JSON.stringify(v)
function decode(raw){
  if(typeof raw!=='string')return raw
  if(/^\s*([{\["]|-?\d|true$|null$|false$)/.test(raw))try{return JSON.parse(raw)}catch{}
  return raw
}
function check(rows,roles){
  if(!Array.isArray(rows)||rows.length<1||rows.length>(roles?12:40))throw Error(roles?'需要 1 至 12 个身份':'需要 1 至 40 个用例')
  const ids=new Set()
  for(const r of rows){
    if(!plain(r)||typeof r.id!=='string'||!inputId.test(r.id))throw Error('每行的 id 应以字母开头，可包含数字、横线和下划线')
    if(ids.has(r.id))throw Error('重复标识 '+r.id)
    ids.add(r.id)
    if(roles){
      if(typeof r.name!=='string'||!r.name.trim())throw Error('请填写身份名称')
      if(r.baseURL){let url;try{url=new URL(r.baseURL)}catch{throw Error('身份的站点地址无效')};if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('站点应为不含凭据的 HTTP(S) 地址')}
    }
  }
}
function copyRows(data,keys){
  return data.map(r=>Object.fromEntries(keys.map(k=>[k,Object.hasOwn(r,k)?textOf(r[k]):''])))
}
export function Matrix({roles=false,value,close,onSave}){
  const initKeys=roles?['id','name','baseURL']:[...new Set(['id',...value.flatMap(Object.keys)])]
  const [keys,setKeys]=useState(initKeys)
  const [rows,setRows]=useState(()=>copyRows(value,initKeys))
  const [json,setJSON]=useState(null)
  const [field,name]=useState(''),[error,fail]=useState('')
  function serialize(){
    const data=json!==null?JSON.parse(json):rows.map(row=>Object.fromEntries(keys.filter(k=>!(roles&&k==='baseURL'&&!row[k])).map(k=>[k,k==='id'||roles?row[k]:decode(row[k])])))
    check(data,roles)
    return data
  }
  function save(){
    try{const data=serialize();onSave(data);close()}catch(e){fail(e.message)}
  }
  function switchView(){
    try{
      const data=serialize()
      if(json===null)setJSON(JSON.stringify(data,null,2))
      else{
        const all=roles?['id','name','baseURL']:[...new Set(['id',...data.flatMap(Object.keys)])]
        setKeys(all);setRows(copyRows(data,all));setJSON(null)
      }
      fail('')
    }catch(e){fail(e.message)}
  }
  function add(row){
    const seed=roles?'role':'case'
    let i=rows.length+1
    while(rows.some(r=>r.id===seed+i))i++
    const next=row?{...row,id:seed+i}:Object.fromEntries(keys.map(k=>[k,k==='id'?seed+i:'']))
    setRows([...rows,next])
  }
  function column(){
    const k=field.trim()
    if(!inputId.test(k)||['constructor','prototype'].includes(k))return fail('列名须以英文字母开头')
    if(keys.includes(k))return fail('列名重复')
    setKeys([...keys,k]);setRows(rows.map(v=>({...v,[k]:''})));name('');fail('')
  }
  return <Modal title={roles?'浏览器身份':'用例矩阵'} wide close={close} footer={<>
    <Btn icon={json===null?Code2:Table2} tone="ghost ink" onClick={switchView}>{json===null?'JSON 编辑':'表格编辑'}</Btn>
    <div className="fs-spacer"/><Btn onClick={close}>取消</Btn><Btn tone="primary" onClick={save}>应用配置</Btn>
  </>}>
    <div className="fs-info">{roles?'各身份分别保存 Cookie 和会话。站点留空时使用场景地址。':'每行独立运行。用 {{case.列名}} 引用数据，支持数字、布尔值和 {{input.参数}}，纯数字字符串请用双引号包住。'}</div>
    {error&&<Notice error>{error}</Notice>}
    {json!==null?<Field multi={13} mono title="原始 JSON" value={json} onChange={setJSON}/>:<>
      <div className="fs-table-wrap">
        <table className="fs-table"><thead><tr>{keys.map(k=><th key={k}><div className="fs-row">{roles?{id:'身份标识',name:'名称',baseURL:'站点地址（可选）'}[k]:k}
          {!roles&&k!=='id'&&<Btn icon={X} label={'移除列 '+k} tone="ghost" onClick={()=>setKeys(keys.filter(x=>x!==k))}/>}</div></th>)}<th>操作</th></tr></thead>
          <tbody>{rows.map((r,i)=><tr key={i}>{keys.map(k=><td key={k}>
            <Field mono value={r[k]??''} aria-label={'第'+(i+1)+'行 '+k} placeholder={k==='baseURL'?'继承场景地址':''} onChange={v=>setRows(rows.map((o,j)=>i===j?{...o,[k]:v}:o))}/>
          </td>)}<td><div className="fs-row smallgap"><Btn label={'复制第'+(i+1)+'行'} icon={Copy} tone="ghost" onClick={()=>add(r)}/><Btn label={'移除第'+(i+1)+'行'} icon={Trash2} tone="ghost danger" disabled={rows.length===1} onClick={()=>setRows(rows.filter((_,j)=>i!==j))}/></div></td></tr>)}</tbody></table>
      </div>
      <div className="fs-between wrap"><Btn icon={Plus} tone="subtle" onClick={()=>add()}>{roles?'添加身份':'添加用例'}</Btn>
        {!roles&&<div className="fs-row"><Field value={field} placeholder="新列名" onChange={name} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)column()}}/><Btn icon={Plus} onClick={column}>添加列</Btn></div>}</div>
    </>}
  </Modal>
}
