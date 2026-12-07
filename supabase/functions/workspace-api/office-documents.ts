import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { completeDocument, decode, prepareDocument, sha, templateTitles } from '../_shared/office-pdf.ts';
type Member = { id:string; fullName?:string; entraObjectId?:string; entraEmail?:string; personalEmail?:string; isAdmin?:boolean; status?:string };
const bucket='workspace-office';
const uuid=(s:unknown)=>typeof s==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function fail(message:string):never {throw new Error(message);}

export async function officeDocuments(db:SupabaseClient, actor:Member, state:{members:Member[]}, body:Record<string,unknown>, authorization:string, verifyIdentity:(token:string,actor:Member)=>Promise<{id:string;email:string}>) {
 const command=String(body.command||''); const p=(body.data||{}) as Record<string,unknown>;
 const rpc=async(name:string,data:Record<string,unknown>)=>{const r=await db.rpc('workspace_office_sign',{p_actor:actor.id,p_command:name,p_data:data});if(r.error)throw new Error(r.error.message);return r.data;};
 const getDoc=async()=>{if(!uuid(p.id))fail('Invalid document ID');const r=await db.from('workspace_office_documents').select('*').eq('id',p.id).maybeSingle();if(r.error)throw r.error;if(!r.data||(!actor.isAdmin&&r.data.member_id!==actor.id))fail('Document not found');return r.data;};
 const put=async(path:string,bytes:Uint8Array,type='application/pdf')=>{const r=await db.storage.from(bucket).upload(path,bytes,{contentType:type,upsert:false});if(r.error)throw new Error(r.error.message);};
 const link=async(path:string)=>{const r=await db.storage.from(bucket).createSignedUrl(path,120);if(r.error)throw r.error;return r.data.signedUrl;};
 const read=async(path:string)=>{const r=await db.storage.from(bucket).download(path);if(r.error)throw r.error;return new Uint8Array(await r.data.arrayBuffer());};

 if (command==='onboarding_documents' || command==='ensure_onboarding_documents') {
  const onboarding=actor as Member & { contractType?:string; onboarding?:Record<string,unknown> };
  if (String(onboarding.contractType).toUpperCase().includes('INDEPENDENT') && actor.status !== 'suspended' && !onboarding.onboarding?.completed) {
   for (const [template, flag] of [['nda-v1','ndaSigned'],['gdpr-v1','gdprSigned']] as const) {
    if (onboarding.onboarding?.[flag] || !actor.entraObjectId) continue;
    const existing=await db.from('workspace_office_documents').select('id').eq('member_id',actor.id).eq('template',template).neq('status','cancelled').maybeSingle();
    if(existing.error)throw existing.error;if(existing.data)continue;
    const id=crypto.randomUUID();
    const pdf=await prepareDocument(template,actor as unknown as Record<string,unknown>,id);
    const path=`documents/${id}/prepared.pdf`;
    await put(path,pdf.bytes);
    const row=await db.from('workspace_office_documents').insert({id,member_id:actor.id,template,title:templateTitles[template],prepared_path:path,prepared_hash:pdf.sha256,created_by:'workspace-onboarding'});
    if(row.error){await db.storage.from(bucket).remove([path]);if(row.error.code!=='23505')throw row.error;}
   }
  }
  if(command==='ensure_onboarding_documents')return {ok:true};
  let query=db.from('workspace_office_documents').select('id,member_id,title,template,status,prepared_hash,final_hash').neq('status','cancelled').order('created_at',{ascending:false});
  if(!actor.isAdmin)query=query.eq('member_id',actor.id);
  const documents=await query.limit(250);if(documents.error)throw documents.error;
  return {documents:documents.data.map(doc=>({...doc,recipient:state.members.find(m=>m.id===doc.member_id)?.fullName || 'Former member'}))};
 }
 if(command==='document_file') {const doc=await getDoc();return {url:await link(p.final===true&&doc.final_path?doc.final_path:doc.prepared_path),hash:p.final===true&&doc.final_hash?doc.final_hash:doc.prepared_hash};}
 if(command==='intent'||command==='sign') {
  const doc=await getDoc();const sessionHash=await sha(new TextEncoder().encode(String(body.sessionToken||'')));
  const session=await db.from('workspace_sessions').select('auth_method').eq('token_hash',sessionHash).eq('member_id',actor.id).maybeSingle();
  if(session.error)throw session.error;if(session.data?.auth_method!=='entra')fail('Reauthenticate with Microsoft Entra ID before signing. Impersonation and legacy sessions cannot sign.');
  const token=authorization.startsWith('Bearer ')?authorization.slice(7).trim():'';
  const identity=await verifyIdentity(token,actor);
  if(doc.status==='completed')return {ok:true};
  if((doc.status==='pending_signer'&&doc.member_id!==actor.id)||(doc.status==='pending_company'&&(!actor.isAdmin||doc.member_id===actor.id))||!['pending_signer','pending_company'].includes(doc.status))fail('You cannot sign this document in this role.');
  if(command==='intent') {
   if(p.hash!==doc.prepared_hash)fail('Document changed. Review the PDF again.');
   const id=crypto.randomUUID();const r=await db.from('workspace_office_intents').insert({id,document_id:doc.id,member_id:actor.id,session_hash:sessionHash,stage:doc.status,prepared_hash:doc.prepared_hash});if(r.error)throw r.error;
   return {intent:id,hash:doc.prepared_hash};
  }
  if(p.consent!==true||String(p.name||'').trim().normalize('NFKC').toLowerCase()!==String(actor.fullName||'').trim().normalize('NFKC').toLowerCase())fail('Enter your full legal name and explicitly confirm your consent.');
  if(!uuid(p.intent))fail('A valid signing intent is required');
  const intent=await db.from('workspace_office_intents').select('*').eq('id',p.intent).eq('document_id',doc.id).eq('member_id',actor.id).eq('session_hash',sessionHash).maybeSingle();
  if(intent.error)throw intent.error;if(!intent.data||Date.parse(intent.data.expires_at)<Date.now())fail('Signing intent expired. Review and try again.');
  if(intent.data.consumed_at)return {ok:true};
  if(await sha(await read(doc.prepared_path))!==doc.prepared_hash)fail('Prepared document integrity check failed.');
  const receipt={name:actor.fullName,email:identity.email,identityId:identity.id,signedAt:new Date().toISOString(),intent:p.intent,preparedHash:doc.prepared_hash,consent:true};
  let finalPath:string|undefined,finalHash:string|undefined;
  if(doc.status==='pending_company') {
   const final=await completeDocument(await read(doc.prepared_path),doc,receipt);finalHash=final.sha256;
   // A prior lost response may have uploaded this same immutable output. Use a new path per retry.
   finalPath=`documents/${doc.id}/completed-${crypto.randomUUID()}.pdf`;await put(finalPath,final.bytes);
  }
  try {const result=await rpc('sign',{intent:p.intent,sessionHash,receipt,finalPath,finalHash});if(finalPath&&result.final_path!==finalPath)await db.storage.from(bucket).remove([finalPath]);return {document:result};}
  catch(e){if(finalPath)await db.storage.from(bucket).remove([finalPath]);throw e;}
 }

 fail('Unknown document action');
}
