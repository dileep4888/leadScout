import type { LeadScoutLead, LeadTrackerStatus } from '../types/leadscout';
import { getLeadStatus } from './storage';

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  if (value === undefined || value === null) return '';
  let str = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatChecksSummary(lead: LeadScoutLead): string {
  const c = lead.websiteCheck;
  if (!c) return lead.website ? 'Not audited' : 'No website';
  if (!c.checked) return c.error || 'Not audited';
  if (!c.reachable) return `Failed (${c.error || 'Unreachable'})`;

  const parts = [
    `HTTPS:${c.hasHttps ? 'Yes' : 'No'}`,
    `Mobile:${c.hasMobileViewport ? 'Yes' : 'No'}`,
    `Form:${c.hasContactOrBookingForm ? 'Yes' : 'No'}`,
    `Social:${c.hasSocialLinks ? 'Yes' : 'No'}`,
  ];
  if (c.instagramUrl) {
    parts.push(`Instagram:${c.instagramUrl}`);
  }
  if (typeof c.approxResponseTimeMs === 'number') {
    parts.push(`ApproxMs:${c.approxResponseTimeMs}`);
  }
  return parts.join(' | ');
}

export function buildLeadsCsv(
  leads: LeadScoutLead[],
  statusMap: Record<string, LeadTrackerStatus>,
  editedDrafts?: Record<string, string>,
  leadTone?: Record<string, 'short' | 'friendly' | 'formal'>
): string {
  const headers = [
    'Name',
    'Category',
    'City',
    'Locality',
    'Address',
    'Opportunity Score',
    'Confidence',
    'Status',
    'Phone',
    'Phone Type',
    'WhatsApp URL',
    'Website',
    'Photo URL',
    'Rating',
    'Reviews',
    'Website Checks',
    'Explanation',
    'Hinglish Pitch',
    'English Pitch',
    'Demo Data',
  ];

  const rows = leads.map((lead) => {
    const status = getLeadStatus(lead, statusMap);
    const activeTone = leadTone?.[lead.id] || 'friendly';
    const hinglish =
      editedDrafts?.[`${lead.id}:${activeTone}:hinglish`] ??
      lead.messages?.[activeTone]?.hinglish ??
      lead.messages?.friendly?.hinglish ??
      '';
    const english =
      editedDrafts?.[`${lead.id}:${activeTone}:english`] ??
      lead.messages?.[activeTone]?.english ??
      lead.messages?.friendly?.english ??
      '';

    return [
      lead.name,
      lead.category,
      lead.city,
      lead.locality || '',
      lead.address || '',
      lead.opportunityScore,
      lead.confidence,
      status,
      lead.phoneNormalized || lead.phoneRaw || '',
      lead.phoneNormalized ? (lead.isMobile ? 'Mobile' : 'Landline') : '',
      lead.isMobile && lead.whatsappUrl ? lead.whatsappUrl : '',
      lead.website || '',
      lead.photoUrl || lead.websiteCheck?.imageUrl || '',
      typeof lead.rating === 'number' ? lead.rating : '',
      typeof lead.reviews === 'number' ? lead.reviews : '',
      formatChecksSummary(lead),
      lead.explanation || '',
      hinglish,
      english,
      lead.isDemo ? 'Yes' : 'No',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function downloadLeadsCsv(
  leads: LeadScoutLead[],
  statusMap: Record<string, LeadTrackerStatus>,
  filenameLabel = 'leadscout-leads',
  editedDrafts?: Record<string, string>,
  leadTone?: Record<string, 'short' | 'friendly' | 'formal'>
): void {
  const csv = buildLeadsCsv(leads, statusMap, editedDrafts, leadTone);
  const safeSlug =
    filenameLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'leadscout-leads';
  const datePart = new Date().toISOString().slice(0, 10);

  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeSlug}-${datePart}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
