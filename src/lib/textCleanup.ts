/**
 * Lightweight display-only cleanup helper for saved PDF excerpt previews and search snippets.
 * Normalizes stray Latin-1 / UTF-8 non-breaking-space artifacts (`Â `, `Â\u00a0`, mojibake)
 * and collapsed/broken spacing without mutating stored PDF highlight anchors.
 */
export function cleanPdfExcerptPreview(raw: string | null | undefined): string {
  if (!raw) return '';

  let text = String(raw)
    // Strip zero-width spaces, BOM, and soft hyphens
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    // Normalize common UTF-8-as-Latin-1 mojibake punctuation & symbols
    .replace(/\u00C2\u00A0/g, ' ')
    .replace(/Â(?=\s|[,.;:!?)}\]\-–—•·°±µ®©]|$)/g, ' ')
    .replace(/Â·/g, '·')
    .replace(/Â±/g, '±')
    .replace(/Â°/g, '°')
    .replace(/Âµ/g, 'µ')
    .replace(/Â®/g, '®')
    .replace(/Â©/g, '©')
    .replace(/â€™|â€˜/g, "'")
    .replace(/â€œ|â€\u009d/g, '"')
    .replace(/â€“/g, '–')
    .replace(/â€”/g, '—')
    .replace(/â€¢/g, '•')
    // Replace non-breaking and exotic spaces with normal spaces
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    // Rejoin hyphenated line breaks from PDF text extraction
    .replace(/([A-Za-z])-\s*\r?\n\s*([a-z])/g, '$1$2')
    // Normalize line breaks and whitespace runs
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ');

  // Clean stray spaces immediately before punctuation or closing delimiters
  text = text
    .replace(/\s+([,.;:!?%])/g, '$1')
    .replace(/([([{])\s+/g, '$1')
    .replace(/\s+([)\]}])/g, '$1')
    // Restore missing space after punctuation before words (preserving decimals like 1.5 and abbreviations)
    .replace(/([,;:])([A-Za-z])/g, '$1 $2')
    .replace(/([.!?])([A-Z][a-z]{2,})/g, '$1 $2')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}
