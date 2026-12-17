const GSTIN_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Pre-division)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
};

export interface GstinValidationResult {
  valid: boolean;
  gstin: string;
  reason?: 'length' | 'characters' | 'checksum' | 'state';
  error?: string;
  stateCode: string;
  stateName: string | null;
  pan: string;
}

export function normalizeGstin(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

export function computeGstinChecksumChar(first14: string): string | null {
  if (first14.length !== 14) return null;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const code = GSTIN_ALPHABET.indexOf(first14[i]);
    if (code === -1) return null;
    const prod = code * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  const rem = sum % 36;
  return GSTIN_ALPHABET[(36 - rem) % 36];
}

export function validateGstin(raw: unknown): GstinValidationResult {
  const gstin = normalizeGstin(raw);
  if (gstin.length !== 15) {
    return {
      valid: false,
      gstin,
      reason: 'length',
      error: 'GSTIN must be exactly 15 alphanumeric characters (without spaces or hyphens).',
      stateCode: gstin.slice(0, 2),
      stateName: GST_STATE_CODES[gstin.slice(0, 2)] || null,
      pan: gstin.length >= 12 ? gstin.slice(2, 12) : '',
    };
  }

  if (!/^[0-9A-Z]{15}$/.test(gstin)) {
    return {
      valid: false,
      gstin,
      reason: 'characters',
      error: 'GSTIN must contain only ASCII letters and digits.',
      stateCode: gstin.slice(0, 2),
      stateName: GST_STATE_CODES[gstin.slice(0, 2)] || null,
      pan: gstin.slice(2, 12),
    };
  }

  const stateCode = gstin.slice(0, 2);
  const stateName = GST_STATE_CODES[stateCode] || null;
  const pan = gstin.slice(2, 12);

  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
    return {
      valid: false,
      gstin,
      reason: 'characters',
      error: 'GSTIN structure is invalid (expected 2-digit state + 10-char PAN + entity code + Z + check digit).',
      stateCode,
      stateName,
      pan,
    };
  }

  const expectedCheck = computeGstinChecksumChar(gstin.slice(0, 14));
  if (!expectedCheck || expectedCheck !== gstin[14]) {
    return {
      valid: false,
      gstin,
      reason: 'checksum',
      error: 'GSTIN checksum verification failed. Please re-check the 15th character.',
      stateCode,
      stateName,
      pan,
    };
  }

  return {
    valid: true,
    gstin,
    stateCode,
    stateName,
    pan,
  };
}
