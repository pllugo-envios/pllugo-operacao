import {useState} from 'react';
import {Eye,EyeOff} from 'lucide-react';

export default function PasswordInput({label,name,autoComplete,minLength,disabled=false}:{label:string,name:string,autoComplete:'current-password'|'new-password',minLength?:number,disabled?:boolean}){
  const [visible,setVisible]=useState(false),[capsLock,setCapsLock]=useState(false);
  return <label>{label}<span className="passwordfield"><input name={name} type={visible?'text':'password'} autoComplete={autoComplete} minLength={minLength} maxLength={128} required disabled={disabled} onKeyDown={e=>setCapsLock(e.getModifierState('CapsLock'))} onKeyUp={e=>setCapsLock(e.getModifierState('CapsLock'))} onBlur={()=>setCapsLock(false)}/><button type="button" className="passwordreveal" aria-label={(visible?'Ocultar ':'Mostrar ')+label.toLowerCase()} aria-pressed={visible} disabled={disabled} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button></span>{capsLock&&<small className="passwordcaps" role="status">Caps Lock está ativado.</small>}</label>;
}
