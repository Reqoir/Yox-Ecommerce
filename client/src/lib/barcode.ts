/**
 * @file barcode.ts
 * @description Standards-compliant EAN-13 generator and Code 128B barcode encoder.
 * Zero external dependencies — produces exact bar/space modules scannable by hardware
 * laser/CCD barcode scanners and mobile camera scanners.
 */

const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_B_CODE = 104;
const STOP_CODE = 106;

/**
 * Computes the standard Mod-10 EAN-13 check digit for a 12-digit numeric string.
 */
export function computeEan13CheckDigit(twelveDigits: string): number {
  const digits = twelveDigits.replace(/\D/g, '').slice(0, 12);
  if (digits.length !== 12) {
    throw new Error('EAN-13 check digit requires exactly 12 digits');
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(digits[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Validates whether a string is a checksum-valid 13-digit EAN-13 barcode.
 */
export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  return computeEan13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/**
 * Generates a unique, checksum-valid 13-digit EAN-13 barcode (default '890' GS1 India prefix).
 */
export function generateEan13Barcode(prefix = '890'): string {
  const cleanPrefix = prefix.replace(/\D/g, '').slice(0, 11) || '890';
  let body = cleanPrefix;
  while (body.length < 12) {
    body += Math.floor(Math.random() * 10).toString();
  }
  const checkDigit = computeEan13CheckDigit(body);
  return `${body}${checkDigit}`;
}

export interface BarcodeBar {
  x: number;
  width: number;
}

export interface EncodedBarcode {
  bars: BarcodeBar[];
  totalWidth: number;
}

/**
 * Encodes an ASCII string (32..126) into Code 128B bar coordinates with 10-module quiet zones.
 */
export function encodeCode128B(value: string): EncodedBarcode | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const codes: number[] = [START_B_CODE];
  let checksum = START_B_CODE;

  for (let i = 0; i < trimmed.length; i++) {
    const charCode = trimmed.charCodeAt(i);
    if (charCode < 32 || charCode > 126) {
      return null;
    }
    const symbolCode = charCode - 32;
    codes.push(symbolCode);
    checksum += (i + 1) * symbolCode;
  }

  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  const quietZone = 10;
  let cursor = quietZone;
  const bars: BarcodeBar[] = [];

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    for (let j = 0; j < pattern.length; j++) {
      const width = Number(pattern[j]);
      // Even indices in each pattern are black bars; odd indices are white spaces
      if (j % 2 === 0) {
        bars.push({ x: cursor, width });
      }
      cursor += width;
    }
  }

  return {
    bars,
    totalWidth: cursor + quietZone,
  };
}
