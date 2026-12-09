'use client';

import { useEffect } from 'react';

const TABLE_SELECTOR = 'table[data-mobile-stack]';

/** Column titles of a table, indexed by column position (respects colSpan). */
function readColumnLabels(table: HTMLTableElement): string[] {
  const headRows = table.tHead?.rows;
  if (!headRows || headRows.length === 0) return [];
  const labels: string[] = [];
  for (const th of Array.from(headRows[headRows.length - 1].cells)) {
    const text = (th.textContent || '').replace(/\s+/g, ' ').trim();
    for (let i = 0; i < Math.max(1, th.colSpan); i++) labels.push(text);
  }
  return labels;
}

function setAttr(el: Element, name: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

function labelTable(table: HTMLTableElement) {
  const labels = readColumnLabels(table);
  const columnCount = labels.length;
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const span = Math.max(1, cell.colSpan);
        const isFull = columnCount > 1 && span >= columnCount;
        setAttr(cell, 'data-mobile-full', isFull ? '' : null);
        const label = isFull ? '' : labels[col] || '';
        setAttr(cell, 'data-mobile-label', label ? label : null);
        col += span;
      }
    }
  }
}

/**
 * Fills in `data-mobile-label` on the cells of every `table[data-mobile-stack]`
 * (including tables inside portaled dialogs) so the mobile card layout in
 * globals.css can show each value next to its column name. Mount once.
 */
export function MobileTableLabels() {
  useEffect(() => {
    let frame = 0;
    const run = () => {
      frame = 0;
      document.querySelectorAll<HTMLTableElement>(TABLE_SELECTOR).forEach(labelTable);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };

    run();
    // Only structural / text changes; our own attribute writes don't re-trigger it.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
