export const timeAwayPolicy = {
  pause: {
    available: true,
    description: 'Schedule an inactive period for your Workspace account. Choose both dates, up to 30 calendar days per request.',
  },
  sick: {
    available: false,
    notice: 'This benefit is still unavailable for this account',
    description: 'Flat Reality Entertainment Group may consider support during a period of incapacity documented by a medical certificate. After three months of collaboration, the policy covers up to 20 paid calendar days per year. The first three days of a period are unpaid. From day four, the minimum is €1 per day, with possible additional support based on average monthly earnings.',
  },
  mental: {
    available: true,
    paidAvailable: false,
    notice: 'Paid Mental Health benefits are still unavailable for this account.',
    description: 'Take up to five calendar days per year to recharge, without giving a reason. Unused days expire at the end of the calendar year. Reschedule meetings and adjust deadlines around your time away, and consider enabling Do Not Disturb in your work apps.',
    paymentTerms: 'The paid benefit, when available, applies after three months of collaboration. The minimum is €1 per day, with possible additional support based on average monthly earnings.',
  },
} as const;

export const timeAwayPaymentReporting = 'Approved financial support is included in the monthly payment summary and reported as income. Flat Reality generally pays this support without withholding.';
