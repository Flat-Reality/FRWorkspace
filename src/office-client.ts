import { callWorkspaceApi } from './storage';

export async function officeCommand<T = Record<string, unknown>>(command: string, data: Record<string, unknown> = {}) {
  const token = JSON.parse(localStorage.getItem('flat-reality-workspace-session') || 'null')?.token;
  if (!token) throw new Error('Sign in to Workspace to use eOffice.');
  return await callWorkspaceApi<T>({ action: 'office', command, data, sessionToken: token });
}
