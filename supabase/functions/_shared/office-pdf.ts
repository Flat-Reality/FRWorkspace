import { PDFDocument, PDFDict, PDFName, rgb } from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';
import { officeAssets } from './office-assets.ts';

export const templateTitles = { 'gdpr-v1': 'Personal Data Processing Consent (GDPR)', 'nda-v1': 'Non-Disclosure Agreement (NDA)', custom:'Upload another PDF' };
export const decode = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
export function encode(bytes: Uint8Array) { let s=''; for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(s); }
export async function sha(bytes: Uint8Array) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer)), b=>b.toString(16).padStart(2,'0')).join(''); }
const clean = (text: unknown) => String(text || '').replace(/[\x00-\x1f]/g,' ').slice(0,500);

export async function prepareDocument(template: keyof typeof templateTitles, member: Record<string, unknown>, id: string, custom?:Uint8Array, title?:string) {
 const pdf=await PDFDocument.load(template==='custom'?custom!:decode(officeAssets.templates[template])); pdf.registerFontkit(fontkit);
 if(pdf.context.enumerateIndirectObjects().some(([,object])=>object instanceof PDFDict && object.has(PDFName.of('ByteRange'))))throw new Error('Already signed PDFs must not be rewritten. Upload an unsigned source PDF.');
 if(pdf.getPageCount()>100)throw new Error('Documents may contain at most 100 pages.');
 const font=await pdf.embedFont(decode(officeAssets.font),{subset:true});
 const name=clean(member.fullName); const email=clean(member.entraEmail || member.personalEmail);
 if(!name || !email) throw new Error('The member needs a full name and email before a document can be issued.');
 const fit=(page: ReturnType<typeof pdf.addPage>, text: string,x:number,y:number,max:number,size=9) => { while(font.widthOfTextAtSize(text,size)>max && size>5)size-=0.25; page.drawText(text,{x,y,size,font}); };
 if(template==='nda-v1') {
  const page=pdf.getPages()[1];
  fit(page,name,305,527,212); fit(page,clean(member.jobRole)||'Contributor',305,490,212);
  fit(page,email,305,452,212); fit(page,'Individual contributor',305,410,212);
  const address=clean(member.addressOfResidence || [member.addressStreet,member.addressCity,member.addressCountry].filter(Boolean).join(', '));
  if(address) fit(page,address,305,272,210,8);
 } else if(template==='gdpr-v1') fit(pdf.getPages()[1],name,110,452,240);
 const page=pdf.addPage([595.28,841.89]); let y=785;
 page.drawText('Electronic signature record',{x:42,y,size:19,font}); y-=36;
 const lines=[title||templateTitles[template],`Document ID: ${id}`,`Recipient: ${name}`,`Email: ${email}`,`Workspace member: ${clean(member.id)}`,
  'The agreement on the preceding pages and this identity record form one document.',
  'Signing requires explicit consent and a verified Microsoft Entra session.',
  'The participant and an authorized company representative sign separately.',
  'Their identity confirmations and timestamps are recorded on the completed PDF.',
  'This is an electronic identity attestation, not a qualified certificate signature.'];
 for(const line of lines) { fit(page,line,42,y,510,10);y-=25; }
 for(const p of pdf.getPages()) p.drawText(`hashID: EO-${id.replaceAll('-','').toUpperCase()}`,{x:8,y:6,size:5,font,color:rgb(.4,.4,.4)});
 const bytes=await pdf.save();return {bytes,sha256:await sha(bytes)};
}

export async function completeDocument(source: Uint8Array, document: {id:string;template:string;prepared_hash:string;signer_receipt:Record<string,unknown>}, company: Record<string,unknown>) {
 if(await sha(source)!==document.prepared_hash) throw new Error('Prepared document integrity check failed.');
 const pdf=await PDFDocument.load(source);pdf.registerFontkit(fontkit);const font=await pdf.embedFont(decode(officeAssets.font),{subset:true});
 const page=pdf.addPage([595.28,841.89]);let y=785;
 const line=(text:string,size=10)=>{ while(font.widthOfTextAtSize(text,size)>510&&size>5)size-=.25; page.drawText(text,{x:42,y,size,font});y-=24; };
 line('Completed electronic signature record',18);y-=12;line(`Document: ${document.id}`);line(`Prepared PDF SHA-256: ${document.prepared_hash}`,8);
 for(const [label,r] of [['Participant',document.signer_receipt],['Company representative',company]] as const) {
  y-=18;line(label,13);line(`Name: ${clean(r.name)}`);line(`Email: ${clean(r.email)}`);line(`Entra identity: ${clean(r.identityId)}`,9);
  line(`Confirmed at (UTC): ${clean(r.signedAt)}`);line(`Signing intent: ${clean(r.intent)}`,9);line('Explicit consent: confirmed');
 }
 line('Both parties confirmed the same prepared PDF hash.',9);
 // Mark the source signature regions without replacing or concealing agreement text.
 const sourcePage=pdf.getPages()[1];
 if(document.template==='nda-v1') {
  sourcePage.drawText('Electronically signed - see signature record',{x:305,y:583,size:7,font});
  sourcePage.drawText('Electronically signed - see signature record',{x:77,y:583,size:7,font});
 } else if(document.template==='gdpr-v1') {
  sourcePage.drawText('Electronically signed - see signature record',{x:118,y:438,size:7,font});
  sourcePage.drawText('Electronically signed - see signature record',{x:118,y:360,size:7,font});
  sourcePage.drawText(clean(document.signer_receipt.signedAt).slice(0,10),{x:100,y:424,size:8,font});
  sourcePage.drawText(clean(company.signedAt).slice(0,10),{x:100,y:347,size:8,font});
 }
 const bytes=await pdf.save(); return {bytes,sha256:await sha(bytes)};
}
