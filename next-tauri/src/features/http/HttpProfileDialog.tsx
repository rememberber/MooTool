import { useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { ToolDialog } from '../../shared/ToolDialog'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import type { HttpApi, HttpProfile } from '../../platform/contracts/http'
import { httpMessages } from './httpMessages'

import { httpWorkspaceCopy } from './httpProfileMessages'

const create = ():HttpProfile=>({id:crypto.randomUUID(),name:'',origin:'https://',variables:{},secrets:[]})

export function HttpProfileDialog({api,profiles,onClose,onChange}:{api:HttpApi;profiles:HttpProfile[];onClose():void;onChange():void}){
  const {locale}=useLocalizedMessages(httpMessages)
  const t=httpWorkspaceCopy[locale]
  const dialog=useDesktopDialog()
  const [profile,setProfile]=useState<HttpProfile>(create)
  const [variables,setVariables]=useState('{}')
  const [secretName,setSecretName]=useState('')
  const [secretValue,setSecretValue]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const exists=profiles.some(row=>row.id===profile.id)
  function select(next:HttpProfile){setProfile(next);setVariables(JSON.stringify(next.variables,null,2));setSecretName('');setSecretValue('');setError('')}
  async function action(task:()=>Promise<void>){if(busy)return;setBusy(true);setError('');try{await task();onChange()}catch(cause){setError(cause instanceof Error?cause.message:typeof cause==='object'&&cause&&'message' in cause?String(cause.message):String(cause))}finally{setBusy(false)}}
  return <ToolDialog width={650} title={t.title} closeLabel={t.close} onClose={()=>{if(!busy)onClose()}} footer={<button type="button" className="tool-dialog-command" disabled={busy} onClick={onClose}>{t.close}</button>}>
    <div style={{display:'grid',gap:8}}>
      <p>{t.instructions}</p>
      <select aria-label={t.title} value={exists?profile.id:''} disabled={busy} onChange={e=>select(profiles.find(row=>row.id===e.target.value)||create())}><option value="">{t.newProfile}</option>{profiles.map(row=><option value={row.id} key={row.id}>{row.name}</option>)}</select>
      <label>{t.name}<input value={profile.name} disabled={busy} onChange={e=>setProfile({...profile,name:e.target.value})}/></label>
      <label>{t.origin}<input value={profile.origin} disabled={busy||exists} onChange={e=>setProfile({...profile,origin:e.target.value})}/></label>
      <label>{t.variables}<textarea spellCheck={false} value={variables} disabled={busy} onChange={e=>setVariables(e.target.value)}/></label>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" className="tool-dialog-command tool-dialog-command--primary" disabled={busy||!profile.name.trim()} onClick={()=>void action(async()=>{const parsed:unknown=JSON.parse(variables);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.values(parsed).some(value=>typeof value!=='string'))throw new Error(t.variables);select(await api.saveProfile({...profile,variables:parsed as Record<string,string>}))})}>{t.save}</button>
      <button type="button" className="tool-dialog-command tool-dialog-command--danger" disabled={busy||!exists} onClick={()=>void action(async()=>{if(await dialog.confirm(t.confirm,{dangerous:true})){await api.deleteProfile(profile.id);select(create())}})}>{t.remove}</button></div>
      {exists&&<><p>{t.saved}: {profile.secrets.join(', ')||'—'}</p><label>{t.secretName}<input value={secretName} disabled={busy} onChange={e=>setSecretName(e.target.value)} /></label>
        <label>{t.secretValue}<input type="password" autoComplete="off" value={secretValue} disabled={busy} onChange={e=>setSecretValue(e.target.value)} /></label>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" className="tool-dialog-command" disabled={busy||!secretName||!secretValue} onClick={()=>void action(async()=>{const value=secretValue;setSecretValue('');select(await api.setSecret(profile.id,secretName,value))})}>{t.saveSecret}</button>
        <button type="button" className="tool-dialog-command tool-dialog-command--danger" disabled={busy||!profile.secrets.includes(secretName)} onClick={()=>void action(async()=>{if(await dialog.confirm(t.confirm,{dangerous:true}))select(await api.setSecret(profile.id,secretName,''))})}>{t.removeSecret}</button></div></>}
      {error&&<p role="alert" className="http-dialog-error">{error}</p>}
    </div>
  </ToolDialog>
}
