/** Format a North American number for display without changing the source value. */
export function formatPhoneDisplay(phone?: string | null): string {
  const value = (phone ?? "").trim();
  const match = value.match(/^(?:\+?1[ .-]*)?(?:\((\d{3})\)|(\d{3}))[ .-]*(\d{3})[ .-]*(\d{4})(?:\s*(?:ext\.?|x|#)\s*(\d+))?$/i);
  if (!match) return value;

  const [, bracketedArea, area, prefix, line, extension] = match;
  const formatted = `${bracketedArea ?? area}-${prefix}-${line}`;
  return extension ? `${formatted} ext. ${extension}` : formatted;
}
