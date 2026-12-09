const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

// Models often write typographic hyphens and quotes; treat them like plain ones.
export function normalizeText(text) {
  return String(text)
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const squash = normalizeText;

export function isIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) {
    return false;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  // Reject dates like 2026-02-30 that Date silently rolls over.
  return value.length > 10 || date.toISOString().slice(0, 10) === value;
}

function checkItem(item, participantIds, notes) {
  if (!item || typeof item !== 'object') return 'NOT_AN_OBJECT';
  if (typeof item.description !== 'string' || !item.description.trim()) return 'MISSING_DESCRIPTION';
  if (item.owner_id != null && !participantIds.has(Number(item.owner_id))) return 'OWNER_NOT_PARTICIPANT';
  if (typeof item.evidence_quote !== 'string' || !item.evidence_quote.trim()) return 'MISSING_QUOTE';
  if (!notes.includes(squash(item.evidence_quote))) return 'QUOTE_NOT_IN_NOTES';
  if (item.due_date != null && !isIsoDate(item.due_date)) return 'INVALID_DUE_DATE';
  return null;
}

// Checks every item the LLM proposed. Nothing reaches the database unless the
// owner attended, the quote appears in the notes, and the date is ISO 8601.
export function validateItems(items, { notes, participants }) {
  if (!Array.isArray(items)) {
    return { accepted: [], rejected: [{ item: items ?? null, reason: 'ITEMS_NOT_ARRAY' }] };
  }
  const participantIds = new Set(participants.map((p) => p.id));
  const squashedNotes = squash(notes);
  const accepted = [];
  const rejected = [];

  for (const item of items) {
    const reason = checkItem(item, participantIds, squashedNotes);
    if (reason) {
      rejected.push({ item, reason });
    } else {
      accepted.push({
        description: item.description.trim(),
        owner_id: item.owner_id == null ? null : Number(item.owner_id),
        due_date: item.due_date ?? null,
        evidence_quote: item.evidence_quote.trim(),
      });
    }
  }
  return { accepted, rejected };
}
