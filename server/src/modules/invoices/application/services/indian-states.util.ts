/**
 * @file indian-states.util.ts
 * @layer Application › Services
 * @description Official Indian GST State & Union Territory Code mapping and place-of-supply resolver.
 */

const STATE_NAME_TO_CODE: Record<string, { code: string; canonical: string }> = {
  'jammu and kashmir': { code: '01', canonical: 'Jammu and Kashmir' },
  'jammu & kashmir': { code: '01', canonical: 'Jammu and Kashmir' },
  'himachal pradesh': { code: '02', canonical: 'Himachal Pradesh' },
  'punjab': { code: '03', canonical: 'Punjab' },
  'chandigarh': { code: '04', canonical: 'Chandigarh' },
  'uttarakhand': { code: '05', canonical: 'Uttarakhand' },
  'haryana': { code: '06', canonical: 'Haryana' },
  'delhi': { code: '07', canonical: 'Delhi' },
  'nct of delhi': { code: '07', canonical: 'Delhi' },
  'new delhi': { code: '07', canonical: 'Delhi' },
  'rajasthan': { code: '08', canonical: 'Rajasthan' },
  'uttar pradesh': { code: '09', canonical: 'Uttar Pradesh' },
  'bihar': { code: '10', canonical: 'Bihar' },
  'sikkim': { code: '11', canonical: 'Sikkim' },
  'arunachal pradesh': { code: '12', canonical: 'Arunachal Pradesh' },
  'nagaland': { code: '13', canonical: 'Nagaland' },
  'manipur': { code: '14', canonical: 'Manipur' },
  'mizoram': { code: '15', canonical: 'Mizoram' },
  'tripura': { code: '16', canonical: 'Tripura' },
  'meghalaya': { code: '17', canonical: 'Meghalaya' },
  'assam': { code: '18', canonical: 'Assam' },
  'west bengal': { code: '19', canonical: 'West Bengal' },
  'jharkhand': { code: '20', canonical: 'Jharkhand' },
  'odisha': { code: '21', canonical: 'Odisha' },
  'orissa': { code: '21', canonical: 'Odisha' },
  'chhattisgarh': { code: '22', canonical: 'Chhattisgarh' },
  'madhya pradesh': { code: '23', canonical: 'Madhya Pradesh' },
  'gujarat': { code: '24', canonical: 'Gujarat' },
  'dadra and nagar haveli and daman and diu': { code: '26', canonical: 'Dadra and Nagar Haveli and Daman and Diu' },
  'daman and diu': { code: '26', canonical: 'Dadra and Nagar Haveli and Daman and Diu' },
  'dadra and nagar haveli': { code: '26', canonical: 'Dadra and Nagar Haveli and Daman and Diu' },
  'maharashtra': { code: '27', canonical: 'Maharashtra' },
  'karnataka': { code: '29', canonical: 'Karnataka' },
  'goa': { code: '30', canonical: 'Goa' },
  'lakshadweep': { code: '31', canonical: 'Lakshadweep' },
  'kerala': { code: '32', canonical: 'Kerala' },
  'tamil nadu': { code: '33', canonical: 'Tamil Nadu' },
  'puducherry': { code: '34', canonical: 'Puducherry' },
  'pondicherry': { code: '34', canonical: 'Puducherry' },
  'andaman and nicobar islands': { code: '35', canonical: 'Andaman and Nicobar Islands' },
  'telangana': { code: '36', canonical: 'Telangana' },
  'andhra pradesh': { code: '37', canonical: 'Andhra Pradesh' },
  'ladakh': { code: '38', canonical: 'Ladakh' },
};

const CODE_TO_STATE_NAME: Record<string, string> = Object.values(STATE_NAME_TO_CODE).reduce(
  (acc, item) => {
    if (!acc[item.code]) acc[item.code] = item.canonical;
    return acc;
  },
  {} as Record<string, string>
);
CODE_TO_STATE_NAME['97'] = 'Other Territory';

const GSTIN_CHECKSUM_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function hasValidGstinChecksum(gstin?: string | null): boolean {
  const value = typeof gstin === 'string' ? gstin.trim().toUpperCase() : '';
  if (!/^[0-9A-Z]{15}$/.test(value)) return false;

  let sum = 0;
  for (let index = 0; index < 14; index += 1) {
    const valueAtIndex = GSTIN_CHECKSUM_ALPHABET.indexOf(value[index]);
    if (valueAtIndex < 0) return false;
    const product = valueAtIndex * (index % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }

  return GSTIN_CHECKSUM_ALPHABET[(36 - (sum % 36)) % 36] === value[14];
}

export function getIndianStateCodeByName(stateName?: string | null): string | null {
  if (typeof stateName !== 'string' || !stateName.trim()) return null;
  return STATE_NAME_TO_CODE[stateName.trim().toLowerCase()]?.code || null;
}

export function isKnownIndianStateCode(stateCode?: string | null): boolean {
  return typeof stateCode === 'string' && Boolean(CODE_TO_STATE_NAME[stateCode.trim()]);
}

export function resolveStateAndCode(
  stateName?: string | null,
  explicitCode?: string | null,
  gstin?: string | null
): { state: string; stateCode: string } {
  const cleanCode = typeof explicitCode === 'string' && /^[0-9]{2}$/.test(explicitCode.trim()) ? explicitCode.trim() : '';
  const gstinCode = typeof gstin === 'string' && /^[0-9]{2}/.test(gstin.trim()) ? gstin.trim().slice(0, 2) : '';
  const cleanName = typeof stateName === 'string' ? stateName.trim() : '';

  if (cleanName) {
    const matched = STATE_NAME_TO_CODE[cleanName.toLowerCase()];
    if (matched) {
      return {
        state: matched.canonical,
        stateCode: cleanCode || gstinCode || matched.code,
      };
    }
  }

  const resolvedCode = cleanCode || gstinCode;
  if (resolvedCode && CODE_TO_STATE_NAME[resolvedCode]) {
    return {
      state: cleanName || CODE_TO_STATE_NAME[resolvedCode],
      stateCode: resolvedCode,
    };
  }

  return {
    state: cleanName || 'Unknown',
    stateCode: resolvedCode || '',
  };
}

export function determinePlaceOfSupply(params: {
  sellerState?: string | null;
  sellerStateCode?: string | null;
  sellerGstin?: string | null;
  shippingState?: string | null;
  buyerState?: string | null;
}): {
  sellerState: string;
  sellerStateCode: string;
  placeOfSupplyState: string;
  placeOfSupplyCode: string;
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  basis: string;
} {
  const seller = resolveStateAndCode(params.sellerState, params.sellerStateCode, params.sellerGstin);
  // Under IGST Act Sec 10(1)(a), for supply of goods involving movement, Place of Supply is delivery destination.
  const targetStateRaw = params.shippingState || params.buyerState || '';
  const pos = resolveStateAndCode(targetStateRaw);

  const sameByCode =
    seller.stateCode.length === 2 &&
    pos.stateCode.length === 2 &&
    seller.stateCode === pos.stateCode;
  const sameByName =
    !sameByCode &&
    seller.state !== 'Unknown' &&
    pos.state !== 'Unknown' &&
    seller.state.toLowerCase() === pos.state.toLowerCase();

  return {
    sellerState: seller.state,
    sellerStateCode: seller.stateCode,
    placeOfSupplyState: pos.state,
    placeOfSupplyCode: pos.stateCode,
    supplyType: sameByCode || sameByName ? 'INTRA_STATE' : 'INTER_STATE',
    basis: 'IGST_ACT_SEC_10_1_A_DELIVERY_DESTINATION',
  };
}
