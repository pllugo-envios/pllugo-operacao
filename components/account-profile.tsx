import {ShieldCheck,KeyRound} from 'lucide-react';
import PasswordInput from './password-input';

export function OwnerProfile({account,busy,onPassword}:{account:any,busy:boolean,onPassword:()=>void}){
  return <div className="accountprofile"><div className="accountprofileidentity"><ShieldCheck size={30}/><div><h3>{account.name}</h3><span>Administrador proprietário</span></div></div><label>E-mail de acesso<input readOnly value={account.email} autoComplete="username"/></label><p>Você tem acesso a todas as unidades e à administração da equipe.</p><div className="notice">Sua conta de proprietário não pode ser excluída ou rebaixada por outros administradores.</div><button type="button" className="primary accountpasswordbutton" disabled={busy} onClick={onPassword}><KeyRound size={18}/>Alterar minha senha</button></div>;
}

export function AccountPasswordFields({account,busy}:{account:any,busy:boolean}){
  return <div className="accountpasswordfields"><p>Altere a senha do seu acesso ao app Operação.</p><label>E-mail de acesso<input readOnly value={account.email} autoComplete="username"/></label><PasswordInput label="Senha atual" name="currentPassword" autoComplete="current-password" disabled={busy}/><PasswordInput label="Nova senha" name="password" autoComplete="new-password" minLength={10} disabled={busy}/><PasswordInput label="Repita a nova senha" name="confirm" autoComplete="new-password" minLength={10} disabled={busy}/><p className="footnote">Use de 10 a 128 caracteres. Ao salvar, os outros aparelhos precisarão entrar com a nova senha.</p></div>;
}
