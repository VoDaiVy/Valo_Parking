// Open the normal phone dialer; never accept USSD codes, URI parameters or extensions.
export function buildViolationDialUrl(phone?: string | null): string | null {
  const value = phone?.trim();
  if (!value || !/^\+?[\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return `tel:${value.startsWith('+') ? '+' : ''}${digits}`;
}
