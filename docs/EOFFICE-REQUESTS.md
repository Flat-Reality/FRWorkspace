# eOffice requests: UI and workflow contract

This delivery implements the interface and browser-local drafts only. Submit is visibly disabled. No email is queued, no account status is changed, and no medical attachment is uploaded or persisted. The existing signing button remains disabled.

## Templates inspected

The supplied HR directory contains GDPR Agreement.docx and NDA - Universal (For Contributors).docx; no PDFs were present. GDPR has data-subject and company signature/date regions. NDA identifies the company/disclosing party and receiving party. These are source templates, not completed signature evidence. Next: generate versioned PDFs, inspect their rendered signature regions, and map fields before enabling signing. Do not publish templates containing company identification data as frontend assets.

## Confirmed benefit rules

- Calendar days, both dates inclusive (owner confirmed).
- Sick leave: medical certificate required for coverage review, 3 months of employment, first 3 days unpaid, up to 20 paid days per calendar year.
- Mental health: up to 5 days per calendar year, no reason or certificate, unused days expire at year end. Compensation eligibility after 3 months.
- No minimum EUR 1 payment for either benefit. Any allowance is reviewed based on average monthly earnings. No rate or earned amount is invented.
- Pause may have an unknown return date. No paid entitlement is implied.

## Server workflow to implement next

Requests should be service-owned records, separate from client-editable workspace_state and signature flags: id, member_id, kind, inclusive dates, state, version, created/submitted/reviewed timestamps, reviewer and decision. Record append-only events and a document/reference ID. A pause request is an administrative record; it does not need an electronic signature by default. Request approval and legal-document signing are separate workflows.

Use private storage for certificates with short-lived access restricted to the applicant and authorized reviewers. Do not email medical files or clinical details. Browser drafts deliberately omit file bytes, filenames and medical notes. Never ask for a mental-health reason. Determine certificate retention and deletion rules before enabling uploads.

Submission must atomically validate identity, dates, overlapping requests and annual allocations, save the request and enqueue an administrator review notification. Approval/rejection must be authorized and idempotent, reserve the entitlement, record the decision, and enqueue the employee notification with a unique dedupe_key. Editing submitted dates requires re-review. Split cross-year requests for entitlement accounting. Cancel/reject must release reserved allocations. Do not count drafts as used days.

Reuse workspace_email_queue, workspace-email worker and _shared/workspace-email.ts. Existing pause_approved, sick_pay_approved and mental_health_approved templates cover employee approvals. Add request_submitted, request_rejected, document_review_required and document_signed templates using the same branded rendering. Derive admin recipients from server configuration, not a client-entered recipient. Send links to authenticated review pages; email delivery failure must not lose an approved request. Do not activate currently disabled email automations as part of UI work.

Approval of an ongoing period must change status immediately: pause → paused; sick → sick_leave; mental → mental_health_days. Future periods must be scheduled for their start date in the member's timezone. A daily scheduled reconciler plus reconciliation at authenticated load restores status after the inclusive end date. Never override suspended status or unrelated later admin changes. Open-ended periods remain active until explicitly ended. Existing emails triggered by status changes must be deduplicated against new request-based notifications.

Before production enablement, settle overlapping benefits, whether the 3 unpaid days reset per certificate/episode, treatment of the 3-month threshold mid-period, pause approval criteria, reviewer recipients and delegation, certificate retention, and allowance calculation. These do not block reviewing the current UI.
