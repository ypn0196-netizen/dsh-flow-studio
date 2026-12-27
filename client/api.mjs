export function nativeRpc(ctx){
  const call=async(method,input,signal)=>{
    const result=await ctx.connection.rpc.call('/flow-studio',method,input,signal)
    if(!result?.ok)throw Error(result?.error?.message||'无法连接开发编排服务')
    return result.value
  }
  return async(method,input={},signal=AbortSignal.timeout(210000))=>{
    const json=JSON.stringify(input)
    let value
    if(json.length>120000&&['save','inspect','resolve','inventory','detect','library.save','library.decode'].includes(method)){
      const ticket=await call('begin',{method},signal)
      for(let offset=0;offset<json.length;offset+=100000)await call('append',{ticket,offset,text:json.slice(offset,offset+100000)},signal)
      value=await call('finish',{ticket},signal)
    }else value=await call(method,input,signal)
    if(value?._transfer){
      let data=''
      while(data.length<value.length){
        const part=await call('part',{ticket:value._transfer,offset:data.length},signal)
        if(!part)throw Error('数据传输中断')
        data+=part
      }
      return JSON.parse(data)
    }
    return value
  }
}
