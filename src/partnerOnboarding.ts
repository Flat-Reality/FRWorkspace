import { useEffect, useState } from 'react';
import { callWorkspaceApi } from './storage';
import type { WorkspaceMember } from './types';

export const PAYMENT_CENTER_URL = 'https://payments.flatreality.eu/';
export type PartnerPayment = 'missing' | 'inactive' | 'not_submitted' | 'pending' | 'approved';
type Progress = { payment: PartnerPayment | 'unavailable'; checks?: Record<string, boolean> };

export function usePartnerPayment(memberId: string, enabled: boolean, sessionToken?: string) {
  const [snapshot, setSnapshot] = useState<Progress & { memberId: string }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      if (!sessionToken) return;
      busy = true;
      try {
        const progress = await callWorkspaceApi<Progress>({ action: 'partner_payment_status', sessionToken, memberId });
        if (active) setSnapshot({ memberId, ...progress });
      } catch {
        if (active) setSnapshot({ memberId, payment: 'unavailable' });
      } finally { busy = false; }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [memberId, enabled, sessionToken]);
  return enabled && snapshot?.memberId === memberId ? snapshot : undefined;
}

export function confirmPartnerOnboarding(memberId: string, force: boolean, sessionToken?: string) {
  return callWorkspaceApi<Pick<WorkspaceMember, 'xp' | 'onboarding'>>({
    action: 'confirm_partner_onboarding', sessionToken, memberId, force,
  });
}
