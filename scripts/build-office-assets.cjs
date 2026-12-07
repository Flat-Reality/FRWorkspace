const fs = require('node:fs');
const templates = Object.fromEntries(
  ['gdpr-v1', 'nda-v1'].map(id => [id, fs.readFileSync(`resources/office-templates/${id}.pdf`).toString('base64')]),
);
if (!process.env.OFFICE_FONT) throw new Error('Set OFFICE_FONT to an approved Unicode TrueType font.');
const font = fs.readFileSync(process.env.OFFICE_FONT).toString('base64');
fs.writeFileSync(
  'supabase/functions/_shared/office-assets.ts',
  `// Generated server-only assets; do not commit.\nexport const officeAssets = ${JSON.stringify({ templates, font })} as const;\n`,
);
