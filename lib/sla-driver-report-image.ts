import {asset} from './client-api';
import {parseSlaDriverReport,type SlaDriverReport,type SlaReportScope} from './sla-driver-report';

export type ReportImage={blob:Blob;filename:string;page:number;pages:number;width:number;height:number;rows:number};
const W=1600,M=56,CW=W-2*M,HEAD=476,TABLE_HEAD=58,FOOT=86,MAX_HEIGHT=2200,MAX_ROWS=25;
const widths=[54,660,184,132,150,150,158];
const ink='#252934',muted='#747c89',red='#f44255',green='#18885d',amber='#a66a15';
const day=(v:string)=>v.split('-').reverse().join('/');
const num=(v:number)=>v.toLocaleString('pt-BR');
const pct=(v:number)=>v.toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%';
type Measure=(text:string,size:number,bold?:boolean)=>number;
function wrap(value:string,width:number,size:number,measure:Measure,bold=false){
 const lines:string[]=[];let line='';
 for(const word of value.split(/\s+/)){
  if(measure(word,size,bold)>width){if(line){lines.push(line);line=''}let part='';for(const char of word){if(part&&measure(part+char,size,bold)>width){lines.push(part);part=''}part+=char}line=part;continue}
  if(line&&measure(line+' '+word,size,bold)>width){lines.push(line);line=word}else line+=(line?' ':'')+word;
 }
 if(line)lines.push(line);return lines.length?lines:[''];
}

export function layoutDriverReportImages(report:SlaDriverReport,measure:Measure){
 const search=report.search?wrap('Busca de motorista: '+report.search,CW,23,measure):[];
 const header=HEAD+(search.length?search.length*29+46:0);
 const rows=report.drivers.map((driver,index)=>{const name=wrap(driver.name,widths[1]-28,28,measure,true),client=wrap(driver.client,widths[2]-28,23,measure);return {driver,index,name,client,height:Math.max(60,Math.max(name.length*34,client.length*29)+22)}});
 const pages:(typeof rows)[]=[];let page:typeof rows=[],height=header+TABLE_HEAD+FOOT;
 for(const row of rows){if(page.length&&(page.length>=MAX_ROWS||height+row.height>MAX_HEIGHT)){pages.push(page);page=[];height=header+TABLE_HEAD+FOOT}page.push(row);height+=row.height;}
 if(page.length)pages.push(page);
 return {header,search,pages:pages.map(rows=>({rows,height:header+TABLE_HEAD+rows.reduce((s,r)=>s+r.height,0)+FOOT}))};
}

async function logoImage(){
 try{const response=await fetch(asset('/brands/pllugo.png'),{signal:AbortSignal.timeout(6000)});if(!response.ok)return null;const url=URL.createObjectURL(await response.blob());try{const image=new Image();image.src=url;await image.decode();return image}finally{URL.revokeObjectURL(url)}}catch{return null}
}

export async function createSlaDriverReportImages(input:any,options:{scope:SlaReportScope;now?:Date;signal?:AbortSignal}){
 const report=parseSlaDriverReport(input,options.scope);
 if(report.drivers.length>500)throw Error('Selecione um filtro com até 500 motoristas para gerar as imagens.');
 const canvas=document.createElement('canvas');canvas.width=W;canvas.height=1;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Não foi possível preparar a imagem.');
 ctx.textBaseline='top';const font=(size:number,bold=false)=>{ctx.font=(bold?'700 ':'400 ')+size+'px Arial, sans-serif'};
 const measure:Measure=(text,size,bold=false)=>{font(size,bold);return ctx.measureText(text).width};
 const layout=layoutDriverReportImages(report,measure),logo=await logoImage(),now=options.now||new Date(),images:ReportImage[]=[];
 const stamp=now.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
 const text=(value:string,x:number,y:number,size=28,bold=false,color=ink,align:CanvasTextAlign='left')=>{font(size,bold);ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(value,x,y)};
 const rect=(x:number,y:number,w:number,h:number,color:string,radius=0)=>{ctx.fillStyle=color;ctx.beginPath();ctx.roundRect(x,y,w,h,radius);ctx.fill()};
 try{for(const [pageIndex,page] of layout.pages.entries()){
  options.signal?.throwIfAborted();canvas.height=page.height;ctx.textBaseline='top';rect(0,0,W,page.height,'#ffffff');
  if(logo){const scale=Math.min(286/logo.naturalWidth,100/logo.naturalHeight);ctx.drawImage(logo,M,52,logo.naturalWidth*scale,logo.naturalHeight*scale)}else text('pllugo',M,58,70,true,red);
  text('OPERAÇÃO SLA',418,42,23,true,red);text('Visão Operação - Motoristas',418,80,44,true);
  const scope=wrap(report.unitLabel+' - '+report.carrierLabel,W-M-418,26,measure,true);scope.forEach((line,i)=>text(line,418,140+i*30,26,true));
  text('Período: '+(report.start===report.end?day(report.start):day(report.start)+' a '+day(report.end)),418,183+(scope.length-1)*30,24,false,muted);
  rect(M,232,CW,2,'#e6e9ef');const s=report.summary,gap=16,large=330,small=(CW-large-4*gap)/4;
  const cards=[{label:'SLA OPERACIONAL',value:pct(s.sla),width:large,color:s.sla>=95?green:red},{label:'EM ROTA',value:num(s.total),width:small,color:ink},{label:'ENTREGUES',value:num(s.delivered),width:small,color:green},{label:'PENDENTES',value:num(s.pending),width:small,color:amber},{label:'MOTORISTAS',value:num(s.activeDrivers),width:small,color:ink}];let x=M;
  for(const [i,c] of cards.entries()){rect(x,254,c.width,154,i===0?'#fff1f3':'#f4f6f9',15);text(c.label,x+22,277,21,true,muted);const base=i===0?74:55,size=Math.min(base,base*(c.width-44)/Math.max(1,measure(c.value,base,true)));text(c.value,x+22,321,size,true,c.color);x+=c.width+gap;}
  const details=(s.received==null?'':'Recebidos na base: '+num(s.received)+'   |   ')+report.drivers.length+' motorista(s) no relatório';text(details,M,429,23,false,muted);
  if(layout.search.length){layout.search.forEach((line,i)=>text(line,M,468+i*29,23,false,muted));text('O resumo de SLA mantém o recorte completo da operação selecionada.',M,468+layout.search.length*29,21,false,muted);}
  let y=layout.header;rect(M,y,CW,TABLE_HEAD,'#edf0f5',8);x=M;
  ['#','Motorista','Cliente','Em rota','Entregues','Pendentes','SLA'].forEach((label,i)=>{text(label,i>=3?x+widths[i]-14:x+14,y+18,23,true,'#566071',i>=3?'right':'left');x+=widths[i]});y+=TABLE_HEAD;
  for(const row of page.rows){rect(M,y,CW,row.height,row.index%2?'#f8f9fb':'#ffffff');x=M;text(String(row.index+1),x+14,y+17,23,false,muted);x+=widths[0];row.name.forEach((line,i)=>text(line,x+14,y+13+i*34,28,true));x+=widths[1];row.client.forEach((line,i)=>text(line,x+14,y+16+i*29,23,false,muted));x+=widths[2];
   [row.driver.total,row.driver.delivered,row.driver.pending].forEach((value,i)=>{const label=num(value),size=Math.min(28,28*(widths[i+3]-28)/Math.max(1,measure(label,28,i===1)));text(label,x+widths[i+3]-14,y+16,size,i===1,i===1?green:i===2&&value?amber:ink,'right');x+=widths[i+3]});
   const color=row.driver.sla>=95?green:row.driver.sla>=80?amber:red;text(pct(row.driver.sla),x+widths[6]-14,y+10,28,true,color,'right');rect(x+15,y+47,widths[6]-29,5,'#e4e8ee',2);if(row.driver.sla)rect(x+15,y+47,(widths[6]-29)*Math.min(100,row.driver.sla)/100,5,color,2);y+=row.height;rect(M,y,CW,1,'#e9edf2');
  }
  rect(M,page.height-65,CW,2,'#e6e9ef');text('Pllugo Envios - '+stamp+' (Brasília)',M,page.height-43,20,false,muted);text('Imagem '+(pageIndex+1)+' de '+layout.pages.length,W-M,page.height-43,20,false,muted,'right');
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Não foi possível gerar o JPG.')),'image/jpeg',.9));
  images.push({blob,filename:`Pllugo-Operacao-Motoristas-${report.carrierLabel}-${report.unit}-${report.start}${report.end!==report.start?'-a-'+report.end:''}-${String(pageIndex+1).padStart(2,'0')}-de-${String(layout.pages.length).padStart(2,'0')}.jpg`,page:pageIndex+1,pages:layout.pages.length,width:W,height:page.height,rows:page.rows.length});
 }}finally{canvas.width=1;canvas.height=1;}
 return images;
}

export function downloadReportImage(image:ReportImage){
 const url=URL.createObjectURL(image.blob),link=document.createElement('a');link.href=url;link.download=image.filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
