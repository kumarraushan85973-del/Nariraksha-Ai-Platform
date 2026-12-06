import { type CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js';

export interface CountrySmsPolicy {
  countryCode: string;
  countryName: string;
  supportsAlphanumericSender: boolean;
  requiresDltTemplate: boolean;
  requires10DlcOrTollFree: boolean;
  notes: string;
}

export interface NormalizedGlobalPhone {
  valid: boolean;
  e164: string;
  digitsOnly: string;
  countryCode: string | null;
  dialingCode: string | null;
  nationalNumber: string;
  policy: CountrySmsPolicy | null;
  error?: string;
}

const COUNTRY_POLICIES: Record<string, CountrySmsPolicy> = {
  IN: {
    countryCode: 'IN',
    countryName: 'India',
    supportsAlphanumericSender: true,
    requiresDltTemplate: true,
    requires10DlcOrTollFree: false,
    notes: 'Requires TRAI DLT-approved Sender ID and Template ID via Indian gateways (MSG91).',
  },
  US: {
    countryCode: 'US',
    countryName: 'United States',
    supportsAlphanumericSender: false,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: true,
    notes: 'Alphanumeric sender IDs are unsupported; requires registered 10DLC, Toll-Free, or Short Code From number.',
  },
  CA: {
    countryCode: 'CA',
    countryName: 'Canada',
    supportsAlphanumericSender: false,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: true,
    notes: 'Alphanumeric sender IDs are unsupported; requires registered Canadian/US Toll-Free or 10DLC number.',
  },
  GB: {
    countryCode: 'GB',
    countryName: 'United Kingdom',
    supportsAlphanumericSender: true,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: false,
    notes: 'Supports E.164 From numbers and pre-registered Alphanumeric Sender IDs.',
  },
  AE: {
    countryCode: 'AE',
    countryName: 'United Arab Emirates',
    supportsAlphanumericSender: true,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: false,
    notes: 'Requires pre-registered Sender ID with UAE TDRA regulations.',
  },
  AU: {
    countryCode: 'AU',
    countryName: 'Australia',
    supportsAlphanumericSender: true,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: false,
    notes: 'Supports Australian E.164 numbers and registered Alphanumeric Sender IDs.',
  },
  SG: {
    countryCode: 'SG',
    countryName: 'Singapore',
    supportsAlphanumericSender: true,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: false,
    notes: 'Sender IDs must be registered with Singapore SSIR registry.',
  },
};

export function getCountrySmsPolicy(countryCode: string | null | undefined): CountrySmsPolicy {
  const code = (countryCode || '').toUpperCase();
  if (COUNTRY_POLICIES[code]) {
    return COUNTRY_POLICIES[code];
  }
  return {
    countryCode: code || 'UNKNOWN',
    countryName: code || 'International',
    supportsAlphanumericSender: true,
    requiresDltTemplate: false,
    requires10DlcOrTollFree: false,
    notes: 'Uses standard international E.164 routing subject to destination carrier rules.',
  };
}

export function normalizeGlobalPhone(
  rawPhone: string,
  defaultCountry?: string
): NormalizedGlobalPhone {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      digitsOnly: '',
      countryCode: null,
      dialingCode: null,
      nationalNumber: '',
      policy: null,
      error: 'Phone number is required.',
    };
  }

  // Clean common separators while preserving leading +
  const sanitized = trimmed.replace(/[\s()-]/g, '');
  const countryHint =
    defaultCountry && /^[A-Z]{2}$/i.test(defaultCountry.trim())
      ? (defaultCountry.trim().toUpperCase() as CountryCode)
      : undefined;

  const parsed = parsePhoneNumberFromString(sanitized, countryHint);

  if (!parsed || !parsed.isValid()) {
    return {
      valid: false,
      e164: sanitized,
      digitsOnly: sanitized.replace(/[^\d]/g, ''),
      countryCode: countryHint || null,
      dialingCode: null,
      nationalNumber: sanitized,
      policy: countryHint ? getCountrySmsPolicy(countryHint) : null,
      error:
        'Invalid international mobile number. Provide E.164 format (e.g. +919876543210, +14155552671, +447911123456) or select a country code.',
    };
  }

  const countryCode = parsed.country ? String(parsed.country) : countryHint || null;
  const e164 = parsed.number;
  const digitsOnly = e164.replace(/[^\d]/g, '');
  const dialingCode = `+${parsed.countryCallingCode}`;

  return {
    valid: true,
    e164,
    digitsOnly,
    countryCode,
    dialingCode,
    nationalNumber: parsed.nationalNumber,
    policy: getCountrySmsPolicy(countryCode),
  };
}
