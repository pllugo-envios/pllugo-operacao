import {asset} from './client-api';
import {parseSlaDriverReport,type SlaDriverReport,type SlaReportScope} from './sla-driver-report';

export type ReportImage={blob:Blob;filename:string;page:number;pages:number;width:number;height:number;rows:number;kind?:'drivers'|'offenders'};
const W=1600,M=56,CW=W-2*M,HEAD=344,TABLE_HEAD=44,FOOT=60,TARGET_HEIGHT=2264,MAX_HEIGHT=10000;
const driverWidths=[48,622,158,126,134,134,116,150],offenderWidths=[48,760,238,150,120,172];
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
 const offenders=report.kind==='offenders',widths=offenders?offenderWidths:driverWidths;
 const search=report.search?wrap('Busca de motorista: '+report.search,CW,20,measure):[];
 const header=HEAD+(search.length?search.length*25+34:0);
 const sorted=[...report.drivers].sort((a,b)=>(offenders?b.pending-a.pending||a.sla-b.sla:a.sla-b.sla||b.pending-a.pending)||a.name.localeCompare(b.name,'pt-BR'));
 const fit=(bodySize:number)=>{
  const clientSize=Math.max(10,bodySize-3),lineHeight=Math.ceil(bodySize*1.15),clientLineHeight=Math.ceil(clientSize*1.15),padding=Math.max(2,Math.round(bodySize*.22));
  const rows=sorted.map((driver,index)=>{const name=wrap(driver.name,widths[1]-24,bodySize,measure,true),client=wrap(driver.client,widths[2]-24,clientSize,measure);return {driver,index,name,client,height:Math.max(lineHeight,Math.max(name.length*lineHeight,client.length*clientLineHeight))+2*padding}});
  return {bodySize,clientSize,lineHeight,clientLineHeight,padding,rows,height:header+TABLE_HEAD+FOOT+rows.reduce((s,r)=>s+r.height,0)};
 };
 let size=26,page=fit(size);while(page.height>TARGET_HEIGHT&&size>18)page=fit(--size);
 while(page.height>MAX_HEIGHT&&size>10)page=fit(--size);
 if(page.height>MAX_HEIGHT)throw Error('Reduza o filtro para gerar uma imagem completa.');
 return {widths,header,search,tableHead:TABLE_HEAD,bodySize:page.bodySize,clientSize:page.clientSize,lineHeight:page.lineHeight,clientLineHeight:page.clientLineHeight,padding:page.padding,pages:[{rows:page.rows,height:page.height}]};
}

async function logoImage(){
 try{const response=await fetch(asset('/brands/pllugo.png'),{signal:AbortSignal.timeout(6000)});if(!response.ok)return null;const url=URL.createObjectURL(await response.blob());try{const image=new Image();image.src=url;await image.decode();return image}finally{URL.revokeObjectURL(url)}}catch{return null}
}

export async function createSlaDriverReportImages(input:any,options:{scope:SlaReportScope;now?:Date;signal?:AbortSignal}){
 const report=parseSlaDriverReport(input,options.scope),offenders=report.kind==='offenders',widths=offenders?offenderWidths:driverWidths,slaColumn=offenders?4:6,barColumn=slaColumn+1;
 if(report.drivers.length>500)throw Error('Selecione um filtro com até 500 motoristas para gerar a imagem.');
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
  if(logo){const scale=Math.min(235/logo.naturalWidth,76/logo.naturalHeight);ctx.drawImage(logo,M,38,logo.naturalWidth*scale,logo.naturalHeight*scale)}else text('pllugo',M,42,60,true,red);
  text('OPERAÇÃO',350,27,19,true,red);text(offenders?'SLA Operação - Ofensores':'SLA Operação - Motoristas',350,56,36,true);
  const scope=wrap(report.unitLabel+' - '+report.carrierLabel,W-M-350,23,measure,true);scope.forEach((line,i)=>text(line,350,103+i*26,23,true));
  text('Período: '+(report.start===report.end?day(report.start):day(report.start)+' a '+day(report.end)),350,140+(scope.length-1)*26,20,false,muted);
  rect(M,179,CW,2,'#e6e9ef');const s=report.summary,gap=14,large=300,small=(CW-large-4*gap)/4;
   const cards=offenders?[{label:'SLA OPERACIONAL',value:s.total?pct(s.sla):'—',width:(CW-2*gap)/3,color:s.sla>=95?green:red},{label:'MOTORISTAS OFENSORES',value:num(report.people),width:(CW-2*gap)/3,color:ink},{label:'PENDENTES DOS OFENSORES',value:num(report.drivers.reduce((sum,d)=>sum+d.pending,0)),width:(CW-2*gap)/3,color:amber}]:[{label:'SLA OPERACIONAL',value:s.total?pct(s.sla):'—',width:large,color:s.sla>=95?green:red},{label:'EM ROTA',value:num(s.total),width:small,color:ink},{label:'ENTREGUES',value:num(s.delivered),width:small,color:green},{label:'PENDENTES',value:num(s.pending),width:small,color:amber},{label:'MOTORISTAS',value:num(s.activeDrivers),width:small,color:ink}];let x=M;
  for(const [i,c] of cards.entries()){rect(x,198,c.width,102,i===0?'#fff1f3':'#f4f6f9',12);text(c.label,x+18,214,18,true,muted);const base=i===0?54:44,size=Math.min(base,base*(c.width-36)/Math.max(1,measure(c.value,base,true)));text(c.value,x+18,245,size,true,c.color);x+=c.width+gap;}
  const details=offenders?'SLA abaixo de 90% e mais de 20 pedidos pendentes':(report.basis==='movements'?'Entregas pela data da baixa   |   ':s.received==null?'':'Recebidos na base: '+num(s.received)+'   |   ')+report.people+' motorista(s)'+(report.people!==report.drivers.length?' · '+report.drivers.length+' linhas por unidade':' no relatório');text(details,M,316,20,false,muted);text(offenders?'Pendências: maior para menor':'SLA: menor para maior',W-M,316,20,false,muted,'right');
  if(layout.search.length){layout.search.forEach((line,i)=>text(line,M,342+i*25,20,false,muted));text('Resumo de SLA referente à operação completa selecionada.',M,342+layout.search.length*25,18,false,muted);}
  let y=layout.header;rect(M,y,CW,TABLE_HEAD,'#edf0f5',8);x=M;
  (offenders?['#','Motorista','Cliente','Pendentes','SLA','Evolução']:['#','Motorista','Cliente','Em rota','Entregues','Pendentes','SLA','Evolução']).forEach((label,i)=>{text(label,i>=3&&i<=slaColumn?x+widths[i]-12:x+12,y+13,20,true,'#566071',i>=3&&i<=slaColumn?'right':'left');x+=widths[i]});y+=TABLE_HEAD;
  for(const row of page.rows){const top=y+layout.padding;rect(M,y,CW,row.height,row.index%2?'#f8f9fb':'#ffffff');x=M;text(String(row.index+1),x+12,top,Math.max(12,layout.bodySize-3),false,muted);x+=widths[0];row.name.forEach((line,i)=>text(line,x+12,top+i*layout.lineHeight,layout.bodySize,true));x+=widths[1];row.client.forEach((line,i)=>text(line,x+12,top+i*layout.clientLineHeight,layout.clientSize,false,muted));x+=widths[2];
   (offenders?[row.driver.pending]:[row.driver.total,row.driver.delivered,row.driver.pending]).forEach((value,i)=>{const label=num(value),size=Math.min(layout.bodySize,layout.bodySize*(widths[i+3]-24)/Math.max(1,measure(label,layout.bodySize,!offenders&&i===1)));text(label,x+widths[i+3]-12,top,size,!offenders&&i===1,offenders?amber:i===1?green:i===2&&value?amber:ink,'right');x+=widths[i+3]});
    const color=row.driver.sla>=95?green:row.driver.sla>=80?amber:red;text(row.driver.total?pct(row.driver.sla):'—',x+widths[slaColumn]-12,top,layout.bodySize,true,color,'right');x+=widths[slaColumn];const barHeight=Math.max(5,Math.round(layout.bodySize*.3)),barTop=y+(row.height-barHeight)/2;rect(x+12,barTop,widths[barColumn]-24,barHeight,'#e4e8ee',3);if(row.driver.sla)rect(x+12,barTop,(widths[barColumn]-24)*Math.min(100,row.driver.sla)/100,barHeight,color,3);y+=row.height;rect(M,y,CW,1,'#e9edf2');
  }
  rect(M,page.height-45,CW,2,'#e6e9ef');text('Pllugo Envios - '+stamp+' (Brasília)',M,page.height-29,17,false,muted);text('Relatório completo',W-M,page.height-29,17,false,muted,'right');
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Não foi possível gerar o JPG.')),'image/jpeg',.9));
  images.push({blob,kind:offenders?'offenders':'drivers',filename:`Pllugo-Operacao-${offenders?'Ofensores':'Motoristas'}-${report.carrierLabel}-${report.unit}-${report.start}${report.end!==report.start?'-a-'+report.end:''}.jpg`,page:pageIndex+1,pages:1,width:W,height:page.height,rows:page.rows.length});
 }}finally{canvas.width=1;canvas.height=1;}
 return images;
}

export function downloadReportImage(image:ReportImage){
 const url=URL.createObjectURL(image.blob),link=document.createElement('a');link.href=url;link.download=image.filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
