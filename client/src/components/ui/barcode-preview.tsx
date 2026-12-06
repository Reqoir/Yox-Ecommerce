'use client';

import React, { useMemo, useRef } from 'react';
import { Printer, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { encodeCode128B, isValidEan13 } from '@/lib/barcode';

interface BarcodePreviewProps {
  value: string;
  label?: string;
  compact?: boolean;
  showActions?: boolean;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function BarcodePreview({
  value,
  label,
  compact = false,
  showActions = true,
}: BarcodePreviewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const trimmed = value.trim();

  const encoded = useMemo(() => encodeCode128B(trimmed), [trimmed]);
  const eanValid = useMemo(() => isValidEan13(trimmed), [trimmed]);

  if (!trimmed || !encoded) return null;

  const barHeight = compact ? 38 : 54;
  const svgHeight = barHeight + 22;

  const handleDownloadSvg = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgRef.current);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `barcode-${trimmed}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrintSticker = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgRef.current);
    const printWin = window.open('', '_blank', 'width=420,height=320');
    if (!printWin) return;

    const safeLabel = label ? escapeHtmlText(label) : '';
    printWin.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>Barcode Sticker - ${escapeHtmlText(trimmed)}</title>
  <style>
    @page { margin: 8mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 90vh;
      margin: 0;
      background: #fff;
      color: #000;
    }
    .sticker {
      border: 1px dashed #ccc;
      padding: 12px 18px;
      text-align: center;
      background: #fff;
    }
    .title {
      font-size: 12px;
      font-weight: 700;
      margin-bottom: 6px;
      max-width: 240px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    svg { width: 220px; height: auto; display: block; margin: 0 auto; }
  </style>
</head>
<body>
  <div class="sticker">
    ${safeLabel ? `<div class="title">${safeLabel}</div>` : ''}
    ${svgString}
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
    printWin.document.close();
  };

  return (
    <div className="mt-2 rounded-lg border bg-white p-3 text-black shadow-2xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-col items-center sm:items-start">
          <svg
            ref={svgRef}
            xmlns="http://www.w3.org/2000/svg"
            viewBox={`0 0 ${encoded.totalWidth} ${svgHeight}`}
            className={compact ? 'h-12 w-auto max-w-full' : 'h-16 w-auto max-w-full'}
            role="img"
            aria-label={`Barcode ${trimmed}`}
          >
            <rect width={encoded.totalWidth} height={svgHeight} fill="#ffffff" />
            {encoded.bars.map((bar, index) => (
              <rect
                key={index}
                x={bar.x}
                y={4}
                width={bar.width}
                height={barHeight}
                fill="#000000"
              />
            ))}
            <text
              x={encoded.totalWidth / 2}
              y={barHeight + 17}
              textAnchor="middle"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
              fontSize="11"
              fontWeight="700"
              fill="#000000"
              letterSpacing="1"
            >
              {trimmed}
            </text>
          </svg>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[10px] text-neutral-500 font-medium">
              Code 128 Scannable Preview
            </span>
            {eanValid && (
              <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded">
                EAN-13 Valid
              </span>
            )}
          </div>
        </div>

        {showActions && (
          <div className="flex items-center gap-1.5 self-end sm:self-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px] px-2 bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-100"
              onClick={handleDownloadSvg}
            >
              <Download className="h-3 w-3 mr-1" /> SVG
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px] px-2 bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-100"
              onClick={handlePrintSticker}
            >
              <Printer className="h-3 w-3 mr-1" /> Print
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
