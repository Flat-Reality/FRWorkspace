import type { WorkspaceMember } from './types';
export { OfficeWorkspace as EOffice } from './OfficeWorkspace';
export function pendingOfficeDocuments(member: WorkspaceMember) {
  return member.documents.filter(document => !document.signed);
}
