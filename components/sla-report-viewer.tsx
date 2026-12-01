import {useEffect,useRef,useState} from 'react';
import {X,ChevronLeft,ChevronRight,Download,Share2} from 'lucide-react';
import {downloadReportImage,type ReportImage} from '../lib/sla-driver-report-image';
import './sla-report-viewer.css';

export default function SlaReportViewer({images,onClose}:{images:ReportImage[];onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),[index,setIndex]=useState(0),[url,setUrl]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);const image=images[index];
 useEffect(()=>{dialog.current?.showModal();const prior=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=prior}},[]);
 useEffect(()=>{const url=URL.createObjectURL(image.blob);setUrl(url);return()=>URL.revokeObjectURL(url)},[image]);
 const files=()=>images.map(i=>new File([i.blob],i.filename,{type:'image/jpeg'}));
 let canShare=false;try{canShare=typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files:files()})}catch{}
 async function share(){setBusy(true);setError('');try{await navigator.share({files:files(),title:'Relatório Pllugo - Motoristas'})}catch(e:any){if(e.name!=='AbortError')setError('Não foi possível compartilhar. Baixe as imagens e envie pelo WhatsApp.')}finally{setBusy(false)}}
 return <dialog className="slareportviewer" ref={dialog} aria-label="Relatório de motoristas em imagem" onCancel={e=>{e.preventDefault();if(!busy)onClose()}} onClick={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}><section><header><div><strong>Relatório de motoristas</strong><span>JPG · Imagem {index+1} de {images.length}</span></div><button type="button" disabled={busy} onClick={onClose} aria-label="Fechar relatório"><X size={21}/></button></header><div className="slareportpreview"><img src={url} alt={'Relatório Pllugo - imagem '+(index+1)+' de '+images.length}/></div>{error&&<p className="error" role="alert">{error}</p>}<footer><div className="slareportpages"><button type="button" aria-label="Imagem anterior" disabled={index===0||busy} onClick={()=>setIndex(i=>i-1)}><ChevronLeft size={20}/></button><span>{index+1} / {images.length}</span><button type="button" aria-label="Próxima imagem" disabled={index===images.length-1||busy} onClick={()=>setIndex(i=>i+1)}><ChevronRight size={20}/></button></div><button type="button" disabled={busy} onClick={()=>downloadReportImage(image)}><Download size={18}/>Baixar imagem{images.length>1?' '+(index+1):''}</button>{canShare&&<button type="button" className="primary" disabled={busy} onClick={share}><Share2 size={18}/>{busy?'Compartilhando…':images.length>1?'Compartilhar imagens':'Compartilhar imagem'}</button>}</footer></section></dialog>;
}
