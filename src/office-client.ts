import { callWorkspaceApi } from './storage';
export type OfficeRequest = {id:string;member_id:string;kind:'pause'|'sick'|'mental';start_date:string;end_date:string|null;status:string;note:string;certificate_path:string|null;allowance:number|null;decision_note:string;created_at:string};
export type OfficeDocument = {id:string;member_id:string;template:string;title:string;status:string;prepared_hash:string;final_hash:string|null;signer_receipt:{name:string;signedAt:string}|null;company_receipt:{name:string;signedAt:string}|null;created_at:string};
export type OfficeSnapshot = {requests:OfficeRequest[];documents:OfficeDocument[];templates:Record<string,string>;members:Array<{id:string;name:string;email:string}>};
export async function officeCommand<T=Record<string,unknown>>(command:string,data:Record<string,unknown>={}):Promise<T> {
 let token:string|undefined;
 try {token=JSON.parse(localStorage.getItem('flat-reality-workspace-session')||'null')?.token;}catch{ /* sign-in message below */ }
 if(!token)throw new Error('Sign in to Workspace to use eOffice.');
 return callWorkspaceApi<T>({action:'office',command,data,sessionToken:token});
}
export async function fileBase64(file:File) {
 if(!file.size||file.size>10*1024*1024)throw new Error('Choose a file between 1 byte and 10 MB.');
 const bytes=new Uint8Array(await file.arrayBuffer());let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);
}
