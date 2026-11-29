export interface NormalizedPhoneResult {
  phoneRaw?: string;
  phoneNormalized?: string;
  isMobile: boolean;
  whatsappUrl?: string;
}

/**
 * Normalizes Indian phone numbers.
 * Only 10-digit Indian mobile numbers starting with 6-9 receive a wa.me/91XXXXXXXXXX link.
 * Landlines (STD codes like 0141, 022, 011, 1800, etc.) get Copy-only (isMobile: false).
 */
export function normalizeIndianPhone(raw?: string): NormalizedPhoneResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { isMobile: false };
  }

  const digits = trimmed.replace(/\D/g, '');
  let tenDigits = '';

  if (digits.length === 10) {
    tenDigits = digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    tenDigits = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    tenDigits = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith('091')) {
    tenDigits = digits.slice(3);
  } else if (digits.length === 14 && digits.startsWith('0091')) {
    tenDigits = digits.slice(4);
  }

  if (/^[6-9]\d{9}$/.test(tenDigits)) {
    return {
      phoneRaw: trimmed,
      phoneNormalized: `+91 ${tenDigits.slice(0, 5)} ${tenDigits.slice(5)}`,
      isMobile: true,
      whatsappUrl: `https://wa.me/91${tenDigits}`,
    };
  }

  return {
    phoneRaw: trimmed,
    phoneNormalized: trimmed,
    isMobile: false,
  };
}
