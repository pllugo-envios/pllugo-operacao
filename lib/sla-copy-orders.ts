export async function copySlaOrderIds(value:unknown,clipboard:{writeText:(text:string)=>Promise<void>}|undefined){
 if(typeof value!=='string'||!value||value.length>2000000||value.includes('\0'))throw Error('Lista de pedidos inválida.');
 const ids=[...new Set(value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean))];
 if(!ids.length||ids.length>50000||ids.some(id=>id.length>180))throw Error('Lista de pedidos inválida.');
 if(!clipboard?.writeText)throw Error('Copie a lista selecionada abaixo.');
 await clipboard.writeText(ids.join('\n'));return {copied:ids.length};
}
