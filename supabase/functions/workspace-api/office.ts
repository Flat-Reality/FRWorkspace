import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { completeDocument, decode, prepareDocument, sha, templateTitles } from '../_shared/office-pdf.ts';
type Member = { id:string; fullName?:string; entraObjectId?:string; entraEmail?:string; personalEmail?:string; isAdmin?:boolean; status?:string };
const bucket='workspace-office';
const uuid=(s:unknown)=>typeof s==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function fail(message:string):never {throw new Error(message);}

export async function officeAction(db:SupabaseClient, actor:Member, state:{members:Member[]}, body:Record<string,unknown>, authorization:string, verifyIdentity:(token:string,actor:Member)=>Promise<{id:string;email:string}>) {
 const command=String(body.command||'snapshot'); const p=(body.data||{}) as Record<string,unknown>;
 const rpc=async(name:string,data:Record<string,unknown>)=>{const r=await db.rpc('workspace_office_command',{p_actor:actor.id,p_command:name,p_data:data});if(r.error)throw new Error(r.error.message);return r.data;};
 const getDoc=async()=>{if(!uuid(p.id))fail('Invalid document ID');const r=await db.from('workspace_office_documents').select('*').eq('id',p.id).maybeSingle();if(r.error)throw r.error;if(!r.data||(!actor.isAdmin&&r.data.member_id!==actor.id))fail('Document not found');return r.data;};
 const put=async(path:string,bytes:Uint8Array,type='application/pdf')=>{const r=await db.storage.from(bucket).upload(path,bytes,{contentType:type,upsert:false});if(r.error)throw new Error(r.error.message);};
 const link=async(path:string)=>{const r=await db.storage.from(bucket).createSignedUrl(path,120);if(r.error)throw r.error;return r.data.signedUrl;};
 const read=async(path:string)=>{const r=await db.storage.from(bucket).download(path);if(r.error)throw r.error;return new Uint8Array(await r.data.arrayBuffer());};
 if(command==='snapshot') {
  const reconciled=await db.rpc('workspace_office_reconcile');if(reconciled.error)throw reconciled.error;
  let requests=db.from('workspace_office_requests').select('*').order('created_at',{ascending:false});
  let docs=db.from('workspace_office_documents').select('*').order('created_at',{ascending:false});
  if(!actor.isAdmin){requests=requests.eq('member_id',actor.id);docs=docs.eq('member_id',actor.id);}
  const [a,b]=await Promise.all([requests.limit(1000),docs.limit(1000)]);if(a.error||b.error)throw a.error||b.error;
  return {requests:a.data,documents:b.data,templates:templateTitles,members:actor.isAdmin?state.members.filter(m=>m.status!=='suspended').map(m=>({id:m.id,name:m.fullName,email:m.entraEmail||m.personalEmail})):[]};
 }
 if(command==='submit') {
  if(!uuid(p.id))fail('Invalid request ID');
  const existing=await db.from('workspace_office_requests').select('member_id').eq('id',p.id).maybeSingle();if(existing.error)throw existing.error;
  if(existing.data){if(existing.data.member_id!==actor.id)fail('Request ID unavailable');return {request:await rpc('submit',p)};}
  let certificate:string|undefined;
  if(p.kind==='sick') {
   if(p.certificateConsent!==true)fail('Consent to confidential review of the medical certificate is required.');
   if(typeof p.file!=='string'||p.file.length>14_000_000)fail('Choose a medical certificate up to 10 MB.');
   const bytes=decode(p.file);if(bytes.length===0||bytes.length>10*1024*1024)fail('Certificate must be between 1 byte and 10 MB.');
   const signature=Array.from(bytes.subarray(0,8)).map(x=>x.toString(16).padStart(2,'0')).join('');
   const type=signature.startsWith('255044462d')?'application/pdf':signature==='89504e470d0a1a0a'?'image/png':signature.startsWith('ffd8ff')?'image/jpeg':fail('Only PDF, JPEG and PNG medical certificates are accepted.');
   certificate=`${actor.id}/${p.id}/${crypto.randomUUID()}`;await put(certificate,bytes,type);
  }
  try {return {request:await rpc('submit',{...p,file:undefined,certificate})};}
  catch(e) {if(certificate)await db.storage.from(bucket).remove([certificate]);throw e;}
 }
 if(['approve','reject','cancel','end'].includes(command))return {request:await rpc(command,p)};
 if(command==='certificate') {
  if(!uuid(p.id))fail('Invalid request ID');const r=await db.from('workspace_office_requests').select('member_id,certificate_path').eq('id',p.id).maybeSingle();
  if(r.error)throw r.error;if(!r.data||(!actor.isAdmin&&r.data.member_id!==actor.id)||!r.data.certificate_path)fail('Certificate not available');
  return {url:await link(r.data.certificate_path)};
 }
 if(command==='issue_document') {
  if(!actor.isAdmin)fail('Administrator access required');if(!uuid(p.id))fail('Invalid document ID');
  const template=String(p.template) as keyof typeof templateTitles;if(!Object.hasOwn(templateTitles,template))fail('Choose a document template');
  const target=state.members.find(m=>m.id===p.memberId&&m.status!=='suspended');if(!target)fail('Choose an active member');
  const existing=await db.from('workspace_office_documents').select('id').eq('id',p.id).maybeSingle();if(existing.error)throw existing.error;if(existing.data)return {ok:true};
  let custom:Uint8Array|undefined;const title=template==='custom'?String(p.title||'').trim().slice(0,150):templateTitles[template];
  if(template==='custom') {if(!title||typeof p.file!=='string'||p.file.length>14_000_000)fail('Provide a title and PDF up to 10 MB');custom=decode(p.file);if(custom.length>10*1024*1024||new TextDecoder().decode(custom.subarray(0,5))!=='%PDF-')fail('Choose a valid PDF up to 10 MB');}
  const pdf=await prepareDocument(template,target as unknown as Record<string,unknown>,String(p.id),custom,title);
  const path=`documents/${p.id}/prepared-${crypto.randomUUID()}.pdf`;await put(path,pdf.bytes);
  try {await rpc(command,{id:p.id,memberId:p.memberId,template,title,path,hash:pdf.sha256});const saved=await db.from('workspace_office_documents').select('prepared_path').eq('id',p.id).single();if(saved.data&&saved.data.prepared_path!==path)await db.storage.from(bucket).remove([path]);}catch(e){await db.storage.from(bucket).remove([path]);throw e;}
  return {ok:true};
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
  const receipt={name:actor.fullName,email:identity.email,identityId:identity.id,signedAt:new Date().toISOString(),intent:p.intent,preparedHash:doc.prepared_hash,consent:true};
  let finalPath:string|undefined,finalHash:string|undefined;
  if(doc.status==='pending_company') {
   const final=await completeDocument(await read(doc.prepared_path),doc,receipt);finalHash=final.sha256;finalPath=`documents/${doc.id}/completed-${p.intent}.pdf`;
   // A prior lost response may have uploaded this same immutable output. Use a new path per retry.
   finalPath=`documents/${doc.id}/completed-${crypto.randomUUID()}.pdf`;await put(finalPath,final.bytes);
  }
  try {const result=await rpc('sign',{intent:p.intent,sessionHash,receipt,finalPath,finalHash});if(finalPath&&result.final_path!==finalPath)await db.storage.from(bucket).remove([finalPath]);return {document:result};}
  catch(e){if(finalPath)await db.storage.from(bucket).remove([finalPath]);throw e;}
 }
 if(command==='cancel_document') {
  if(!actor.isAdmin)fail('Administrator access required');const doc=await getDoc();if(doc.status==='completed')fail('Completed signatures cannot be cancelled');
  return {document:await rpc(command,{id:doc.id})};
 }
 fail('Unknown eOffice command');
}
