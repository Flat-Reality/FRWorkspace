// Real Workspace UI with synthetic integrations. No production credentials, emails or signatures.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs');const assert=require('node:assert/strict');
fs.mkdirSync('outputs/eoffice',{recursive:true});
const fixture=`
import {emptyMember,initialLevels,initialRewards,initialGuidePages,initialFileProjects} from '/src/data.ts';
const actor=localStorage.getItem('qa-office-actor')||'person';
const defaults=[{...emptyMember,id:'person',employmentId:'QA-P',fullName:'Office Participant',preferredName:'Participant',entraEmail:'person@example.org',entraObjectId:'oid-person',timeZone:'Europe/Madrid',workStartDate:'2020-01-01',onboarding:{...emptyMember.onboarding,completed:true},benefitPrograms:['RAIN HEART']},{...emptyMember,id:'owner',employmentId:'QA-O',fullName:'Office Owner',preferredName:'Owner',isAdmin:true,entraEmail:'owner@example.org',entraObjectId:'oid-owner',onboarding:{...emptyMember.onboarding,completed:true}}];
const load=()=>JSON.parse(localStorage.getItem('qa-office-store')||JSON.stringify({members:defaults,requests:[],documents:[],events:[]}));
const save=s=>localStorage.setItem('qa-office-store',JSON.stringify(s));
const workspace=s=>({members:s.members.filter(m=>actor==='owner'||m.id===actor),levels:initialLevels,rewards:initialRewards,guidePages:initialGuidePages,workRecords:[],scheduleShifts:[],scheduleCompletions:[],fileProjects:initialFileProjects,teamsInvites:[]});
const snapshot=s=>({requests:s.requests.filter(r=>actor==='owner'||r.member_id===actor),documents:s.documents.filter(d=>actor==='owner'||d.member_id===actor),members:actor==='owner'?s.members.map(m=>({id:m.id,name:m.fullName,email:m.entraEmail})):[],templates:{'gdpr-v1':'GDPR consent','nda-v1':'NDA',custom:'Upload another PDF'}});
export const isSupabaseConfigured=true;
export const supabase={functions:{async invoke(name,{body}){try{
 const s=load();
 if(name==='upwork-oauth')return {data:{snapshot:{eligible:false,connected:false,available:false,connectionStatus:'disabled',message:'',lastSyncedAt:'',profile:null,contracts:[],payments:null,timeEntries:[]}},error:null};
 if(body.action==='load')return {data:{state:workspace(s)},error:null};
 if(body.action==='policy_status')return {data:{consentRequired:false},error:null};
 if(body.action==='timesheet')return {data:{timesheet:{entries:[],timer:null}},error:null};
 if(body.action==='save')return {data:{entraSyncWarnings:[]},error:null};
 if(body.action!=='office')return {data:{},error:null};
 const p=body.data||{};const r=s.requests.find(r=>r.id===p.id);const d=s.documents.find(d=>d.id===p.id);
 if(body.command==='snapshot')return {data:snapshot(s),error:null};
 if(body.command==='submit'){if(window.__failSubmit)throw new Error('Temporary submission failure. Please retry.');s.requests.push({...p,member_id:actor,start_date:p.start,end_date:p.end,status:'pending',certificate_path:p.kind==='sick'?'private-certificate':null,allowance:null,decision_note:'',created_at:new Date().toISOString()});s.events.push('request_submitted');}
 if(body.command==='approve'){r.status='approved';s.members.find(m=>m.id===r.member_id).status=r.kind==='mental'?'mental_health_days':'paused';s.events.push('request_approved');}
 if(body.command==='issue_document'){s.documents.push({id:p.id,member_id:p.memberId,template:p.template,title:p.template==='custom'?p.title:p.template==='nda-v1'?'Non-Disclosure Agreement (NDA)':'GDPR consent',status:'pending_signer',prepared_hash:'fixture-prepared-hash',final_hash:null,signer_receipt:null,company_receipt:null});s.events.push('document_issued');}
 if(body.command==='document_file'||body.command==='certificate')return {data:{url:'/qa-office.pdf'},error:null};
 if(body.command==='intent'){if(!window.__verified)throw new Error('Reauthenticate with Microsoft Entra ID before signing.');return {data:{intent:'fixture-intent'},error:null};}
 if(body.command==='sign') {const receipt={name:s.members.find(m=>m.id===actor).fullName,signedAt:new Date().toISOString()};if(d.status==='pending_signer'){d.status='pending_company';d.signer_receipt=receipt;}else {d.status='completed';d.company_receipt=receipt;d.final_hash='fixture-completed-hash';s.members.find(m=>m.id===d.member_id).documents=[{id:d.id,officeDocumentId:d.id,title:d.title,url:'',signed:true,category:'onboarding'}];}s.events.push('document_signed');}
 save(s);return {data:{ok:true},error:null};
}catch(e){return {data:{error:e.message},error:null};}}},auth:{signOut:async()=>({error:null}),getSession:async()=>({data:{session:null},error:null}),signInWithOAuth:async()=>({error:new Error('Use real Entra in production')})}};
`;
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});const errors=[];let debugPage;
 try{const context=await browser.newContext({viewport:{width:1440,height:1100},colorScheme:'light'});
 await context.route('**/src/supabase.ts',route=>route.fulfill({contentType:'application/javascript',body:fixture}));
 await context.route('**/qa-office.pdf',route=>route.fulfill({contentType:'application/pdf',body:fs.readFileSync('resources/office-templates/gdpr-v1.pdf')}));
 await context.route(/^https:\/\//,route=>route.abort());
 await context.addInitScript(()=>{if(window.top!==window)return;const id=localStorage.getItem('qa-office-actor')||'person';localStorage.setItem('flat-reality-workspace-session',JSON.stringify({token:'qa-only',memberId:id,expiresAt:Date.now()+86400000,authMethod:'entra'}));});
 const page=await context.newPage();debugPage=page;page.on('pageerror',e=>errors.push(e.message));
 const open=async actor=>{if(actor){await page.evaluate(actor=>localStorage.setItem('qa-office-actor',actor),actor);await page.reload();}else await page.goto('http://127.0.0.1:5174/#/eoffice');await page.getByRole('heading',{name:'eOffice',exact:true}).waitFor();};
 await open();
 await page.getByRole('button',{name:/Mental Health Days Make/}).click();
 assert.equal(await page.locator('textarea,input[type="file"]').count(),0);
 await page.getByLabel('Start date').fill('2026-11-10');await page.getByLabel('End date').fill('2026-11-12');
 await page.evaluate(()=>window.__failSubmit=true);await page.getByRole('button',{name:'Submit for review',exact:true}).click();await page.getByRole('alert').filter({hasText:'Temporary submission'}).waitFor();
 await page.evaluate(()=>window.__failSubmit=false);await page.getByRole('button',{name:'Submit for review',exact:true}).click();await page.getByText('Request submitted.',{exact:false}).waitFor();
 await open('owner');await page.getByRole('button',{name:/Review queue/}).click();await page.getByRole('button',{name:'Review request',exact:true}).click();
 await page.getByRole('button',{name:'Approve request',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('qa-office-store')).members[0].status),'mental_health_days');
 await page.screenshot({path:'outputs/eoffice/review-queue.png',fullPage:true});
 await page.getByRole('button',{name:'Documents',exact:true}).click();await page.getByLabel('Participant',{exact:true}).selectOption('person');await page.getByLabel('Document',{exact:true}).selectOption('nda-v1');
 await page.getByRole('button',{name:'Prepare PDF & request signature',exact:true}).click();await page.getByText('Awaiting participant signature',{exact:false}).waitFor();
 await open('person');await page.getByRole('button',{name:/Documents \(1\)/}).click();await page.getByRole('button',{name:'Review & sign',exact:true}).click();
 const modal=page.getByRole('dialog');await modal.locator('iframe').waitFor();await modal.getByLabel('Your full legal name').fill('Office Participant');await modal.getByRole('checkbox').check();
 await modal.getByRole('button',{name:'Sign with Entra ID',exact:true}).click();await modal.getByRole('alert').filter({hasText:'Reauthenticate'}).waitFor();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('qa-office-store')).documents[0].status),'pending_signer');
 await page.evaluate(()=>window.__verified=true);await modal.getByRole('button',{name:'Sign with Entra ID',exact:true}).click();await modal.waitFor({state:'hidden'});
 await open('owner');await page.getByRole('button',{name:/Documents \(1\)/}).click();await page.getByRole('button',{name:'Review & sign',exact:true}).click();await modal.locator('iframe').waitFor();
 await modal.getByLabel('Your full legal name').fill('Office Owner');await modal.getByRole('checkbox').check();await page.evaluate(()=>window.__verified=true);
 await page.screenshot({path:'outputs/eoffice/company-signature.png',fullPage:true});
 await modal.getByRole('button',{name:'Sign with Entra ID',exact:true}).click();await modal.waitFor({state:'hidden'});await page.getByText('Fully signed',{exact:false}).waitFor();
 await page.getByRole('button',{name:'View signed PDF',exact:true}).click();await modal.getByText('Completed PDF SHA-256:',{exact:false}).waitFor();
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'outputs/eoffice/signed-mobile.png'});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('qa-office-store')).events.filter(e=>e==='document_signed').length),2);
 assert.deepEqual(errors,[]);console.log('Workspace UI passed: request failure/retry, admin review, status refresh, document issue, Entra failure without signature, two-party consent, journal, private PDF and mobile.');
 }catch(e){if(debugPage){console.log((await debugPage.locator('body').innerText()).slice(-10000));await debugPage.screenshot({path:'outputs/eoffice/browser-failure.png',fullPage:true});}throw e;}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
