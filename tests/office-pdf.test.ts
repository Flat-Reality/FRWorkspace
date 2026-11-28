import {prepareDocument,completeDocument,sha} from '../supabase/functions/_shared/office-pdf.ts';
import {PDFDocument} from 'npm:pdf-lib@1.17.1';
const member={id:'qa-person',fullName:'Александр Example',entraEmail:'qa@example.org',jobRole:'Contributor'};
for(const template of ['gdpr-v1','nda-v1'] as const) {
 Deno.test(`prepare and sign ${template} preserves pages and hashes`,async()=>{
  const id=crypto.randomUUID();const prepared=await prepareDocument(template,member,id);
  const pdf=await PDFDocument.load(prepared.bytes);if(pdf.getPageCount()!==(template==='gdpr-v1'?3:8))throw new Error('Page count changed');
  const receipt={name:member.fullName,email:member.entraEmail,identityId:'fixture-id',signedAt:'2026-11-02T18:00:00Z',intent:crypto.randomUUID(),consent:true};
  const final=await completeDocument(prepared.bytes,{id,template,prepared_hash:prepared.sha256,signer_receipt:receipt},{...receipt,name:'Company Representative'});
  if(final.sha256!==await sha(final.bytes)||final.sha256===prepared.sha256)throw new Error('Invalid final hash');
  const completed=await PDFDocument.load(final.bytes);if(completed.getPageCount()!==pdf.getPageCount()+1)throw new Error('Receipt page missing');
  await Deno.mkdir('outputs/eoffice/pdf-qa',{recursive:true});await Deno.writeFile(`outputs/eoffice/pdf-qa/${template}-prepared.pdf`,prepared.bytes);await Deno.writeFile(`outputs/eoffice/pdf-qa/${template}-completed.pdf`,final.bytes);
 });
}
