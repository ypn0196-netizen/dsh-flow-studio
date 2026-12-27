import {zipSync} from 'fflate'
export function pdfSample(total=11){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count '+total+' /Kids ['+Array.from({length:total},(_,i)=>(4+i*2)+' 0 R').join(' ')+'] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  for(let i=0;i<total;i++){
    const stream='BT /F1 18 Tf 50 240 Td (Sample '+(i+1)+') Tj ET\n'
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 320] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(5+i*2)+' 0 R >>',
      '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream')
  }
  let file='%PDF-1.4\n',offsets=[]
  objects.forEach((item,i)=>{offsets.push(file.length);file+=String(i+1)+' 0 obj\n'+item+'\nendobj\n'})
  const xref=file.length
  file+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')
  file+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
  return Buffer.from(file,'ascii')
}
export function docxSample(){
  const xml='<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>网关 &amp; 订单</w:t></w:r></w:p><w:p><w:r><w:t>保留请求编号</w:t></w:r></w:p></w:body></w:document>'
  return Buffer.from(zipSync({'word/document.xml':Buffer.from(xml),'word/header.xml':Buffer.from('unrelated')}))
}
