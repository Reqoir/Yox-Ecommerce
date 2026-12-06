import React from 'react';

export type CareSymbolKind =
  | 'wash-30'
  | 'hand-wash'
  | 'no-wash'
  | 'no-bleach'
  | 'line-dry'
  | 'no-tumble'
  | 'iron'
  | 'no-iron'
  | 'dry-clean';

export interface CareSymbol {
  kind: CareSymbolKind;
  label: string;
}

function SymbolMark({ kind }: { kind: CareSymbolKind }) {
  const stroke = 'currentColor';
  const common = { fill: 'none', stroke, strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

  if (kind === 'wash-30' || kind === 'hand-wash' || kind === 'no-wash') {
    return (
      <svg viewBox="0 0 32 32" className="w-7 h-7" aria-hidden="true">
        <path d="M6 8h20v12.5c0 3.2-4.2 5.5-10 5.5S6 23.7 6 20.5V8z" {...common} />
        <path d="M6 14c2 1.4 3.2 1.4 5 0s3-1.4 5 0 3.2 1.4 5 0 3-1.4 5 0" {...common} />
        {kind === 'wash-30' && <text x="16" y="22" textAnchor="middle" fontSize="7" fill="currentColor" stroke="none" fontFamily="ui-sans-serif, system-ui">30</text>}
        {kind === 'hand-wash' && <path d="M13 19.5c1.2-2 2.2-2 3.2 0 .8 1.6 1.6 1.6 2.6 0" {...common} />}
        {kind === 'no-wash' && <path d="M7 25L25 7" {...common} />}
      </svg>
    );
  }

  if (kind === 'no-bleach') {
    return (
      <svg viewBox="0 0 32 32" className="w-7 h-7" aria-hidden="true">
        <path d="M16 5l11 20H5L16 5z" {...common} />
        <path d="M9 23L23 9" {...common} />
      </svg>
    );
  }

  if (kind === 'line-dry' || kind === 'no-tumble') {
    return (
      <svg viewBox="0 0 32 32" className="w-7 h-7" aria-hidden="true">
        <rect x="5" y="5" width="22" height="22" {...common} />
        {kind === 'line-dry' && <path d="M8 21c3-4 5-4 8 0s5 4 8 0" {...common} />}
        {kind === 'no-tumble' && (
          <>
            <circle cx="16" cy="16" r="5" {...common} />
            <path d="M8 24L24 8" {...common} />
          </>
        )}
      </svg>
    );
  }

  if (kind === 'iron' || kind === 'no-iron') {
    return (
      <svg viewBox="0 0 32 32" className="w-7 h-7" aria-hidden="true">
        <path d="M8 18h16l-2 6H8v-6z" {...common} />
        <path d="M10 18V12h8" {...common} />
        {kind === 'no-iron' && <path d="M7 25L25 7" {...common} />}
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 32 32" className="w-7 h-7" aria-hidden="true">
      <circle cx="16" cy="16" r="9" {...common} />
      <path d="M16 10v4M16 18h.01" {...common} />
    </svg>
  );
}

export function careSymbolsFromText(text: string): CareSymbol[] {
  const value = text.toLowerCase();
  const symbols: CareSymbol[] = [];

  if (value.includes('do not machine wash') || value.includes('dry clean') || value.includes('specialist') || value.includes('wipe')) {
    symbols.push({ kind: 'no-wash', label: value.includes('dry clean') || value.includes('specialist') ? 'Dry clean' : 'Do not machine wash' });
    if (value.includes('dry clean') || value.includes('specialist')) {
      symbols.push({ kind: 'dry-clean', label: 'Professional clean' });
    }
  } else if (value.includes('hand')) {
    symbols.push({ kind: 'hand-wash', label: 'Hand wash cold' });
  } else {
    symbols.push({ kind: 'wash-30', label: 'Machine wash 30°C' });
  }

  symbols.push({ kind: 'no-bleach', label: 'Do not bleach' });

  if (value.includes('flat dry')) {
    symbols.push({ kind: 'line-dry', label: 'Flat dry' });
  } else if (value.includes('do not tumble') || value.includes('line dry') || value.includes('hang dry') || value.includes('air dry') || value.includes('shade')) {
    symbols.push({ kind: 'line-dry', label: 'Line dry in shade' });
    symbols.push({ kind: 'no-tumble', label: 'Do not tumble dry' });
  } else if (value.includes('tumble dry')) {
    symbols.push({ kind: 'line-dry', label: 'Tumble dry low' });
  } else {
    symbols.push({ kind: 'line-dry', label: 'Line dry' });
  }

  if (value.includes('do not iron') || value.includes('wipe') || value.includes('leather')) {
    symbols.push({ kind: 'no-iron', label: 'Do not iron' });
  } else if (value.includes('iron')) {
    symbols.push({ kind: 'iron', label: value.includes('reverse') ? 'Iron on reverse' : 'Warm iron' });
  } else {
    symbols.push({ kind: 'iron', label: 'Iron if needed' });
  }

  return symbols.slice(0, 4);
}

export function CareSymbolRow({ symbols }: { symbols: CareSymbol[] }) {
  if (symbols.length === 0) return null;

  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-2.5">
        Wash symbols
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {symbols.map((symbol) => (
          <div
            key={`${symbol.kind}-${symbol.label}`}
            className="flex items-center gap-2.5 border border-gray-200 bg-[#F8F7F4] px-2.5 py-2 min-h-[52px]"
          >
            <span className="text-gray-900 shrink-0">
              <SymbolMark kind={symbol.kind} />
            </span>
            <span className="text-[11px] font-semibold text-gray-800 leading-tight">
              {symbol.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
