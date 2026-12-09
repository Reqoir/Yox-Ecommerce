'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UnsavedChangesPrompt } from './UnsavedChangesPrompt';
import { useUnsavedChangesStore } from './store';

export interface UseUnsavedChangesOptions {
  /** Shown in the prompt: "Your changes to {label} have not been saved." */
  label?: string;
  /** Whether the form is currently open/editable (e.g. the dialog's `open`). Defaults to true. */
  active?: boolean;
  /** Explicit dirty flag. When omitted, `value` is compared with a snapshot taken when the form becomes active. */
  isDirty?: boolean;
  /** Form state to snapshot (snapshot mode). */
  value?: unknown;
  /** Re-take the snapshot whenever this changes (e.g. after async data has loaded into the form). */
  resetKey?: unknown;
  /** Custom save action. Defaults to submitting the form marked with `data-unsaved-form={formId}`. */
  onSave?: () => unknown;
  /** Disable the "Save changes" option (e.g. multi-step forms that cannot be saved in one go). */
  disableSave?: boolean;
  /** Optional cleanup when the admin chooses "Discard changes" while navigating away. */
  onDiscard?: () => void;
}

function stableSerialize(value: unknown): string | null {
  try {
    return JSON.stringify(value, (_key, v) => {
      if (typeof File !== 'undefined' && v instanceof File) return `file:${v.name}:${v.size}:${v.lastModified}`;
      if (typeof Blob !== 'undefined' && v instanceof Blob) return `blob:${v.size}:${v.type}`;
      if (v instanceof Set) return Array.from(v);
      if (v instanceof Map) return Array.from(v.entries());
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        return Object.keys(v)
          .sort()
          .reduce<Record<string, unknown>>((acc, k) => {
            acc[k] = (v as Record<string, unknown>)[k];
            return acc;
          }, {});
      }
      return v;
    });
  } catch {
    return null;
  }
}

/**
 * Protects an admin form from losing unsaved input.
 *
 * - Dialog forms: wrap `onOpenChange` with `guardOpenChange(setOpen)` and close buttons with
 *   `requestClose(close)`, and render `{prompt}` inside the dialog content.
 * - Page forms: just call the hook; sidebar/header navigation, logout and refresh are blocked
 *   by <AdminNavigationGuard /> while the form is dirty.
 */
export function useUnsavedChanges(options: UseUnsavedChangesOptions) {
  const { label, active = true, isDirty: explicitDirty, value, resetKey, onSave, disableSave, onDiscard } = options;
  const id = useId();
  // Put `data-unsaved-form={formId}` on the <form> so "Save changes" can submit it.
  // (An attribute rather than a ref keeps the returned object render-safe for the React compiler.)
  const formId = `unsaved-form-${id}`;

  // ── Snapshot-based dirty tracking ────────────────────────────────────────
  const serialized = useMemo(() => (value === undefined ? null : stableSerialize(value)), [value]);
  const serializedRef = useRef(serialized);
  useLayoutEffect(() => {
    serializedRef.current = serialized;
  }, [serialized]);

  const [baseline, setBaseline] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    // Wait a frame so state populated in the same open handler / effects has settled.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setBaseline(serializedRef.current));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      // Forget the snapshot when the form closes / is re-keyed.
      setBaseline(null);
    };
  }, [active, resetKey]);

  const isDirty =
    explicitDirty !== undefined
      ? Boolean(active && explicitDirty)
      : Boolean(active && baseline !== null && serialized !== null && serialized !== baseline);

  const isDirtyRef = useRef(isDirty);
  useLayoutEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const markClean = useCallback(() => setBaseline(serializedRef.current), []);

  // ── Save action ──────────────────────────────────────────────────────────
  const onSaveRef = useRef(onSave);
  useLayoutEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  const canSave = !disableSave;

  const runSave = useCallback(() => {
    if (onSaveRef.current) return onSaveRef.current();
    const form =
      typeof document !== 'undefined'
        ? document.querySelector<HTMLFormElement>(`form[data-unsaved-form="${CSS.escape(formId)}"]`)
        : null;
    if (form) {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }
    return undefined;
  }, [formId]);

  const onDiscardRef = useRef(onDiscard);
  useLayoutEffect(() => {
    onDiscardRef.current = onDiscard;
  }, [onDiscard]);
  const runDiscard = useCallback(() => {
    onDiscardRef.current?.();
  }, []);

  // ── Register for navigation blocking ────────────────────────────────────
  const register = useUnsavedChangesStore((s) => s.register);
  const unregister = useUnsavedChangesStore((s) => s.unregister);
  useEffect(() => {
    register(id, {
      label: label || 'this form',
      isDirty: () => isDirtyRef.current,
      save: canSave ? () => runSave() : undefined,
      discard: runDiscard,
    });
    return () => unregister(id);
  }, [id, label, canSave, runSave, runDiscard, register, unregister]);

  // ── Local prompt for closing dialogs ─────────────────────────────────────
  const [pendingClose, setPendingClose] = useState<(() => void) | null>(null);

  useEffect(() => {
    if (!active) return;
    // Drop any open prompt once the form closes.
    return () => setPendingClose(null);
  }, [active]);

  const requestClose = useCallback((close: () => void) => {
    if (!isDirtyRef.current) {
      close();
      return;
    }
    setPendingClose((current) => current ?? close);
  }, []);

  const guardOpenChange = useCallback(
    <A extends unknown[]>(setOpen: (open: boolean, ...rest: A) => void) =>
      (open: boolean, ...rest: A) => {
        if (!open && isDirtyRef.current) {
          requestClose(() => setOpen(false, ...rest));
          return;
        }
        setOpen(open, ...rest);
      },
    [requestClose]
  );

  const prompt: ReactNode = pendingClose ? (
    <UnsavedChangesPrompt
      variant="contained"
      label={label}
      canSave={canSave}
      onKeepEditing={() => setPendingClose(null)}
      onDiscard={() => {
        const close = pendingClose;
        setPendingClose(null);
        close();
      }}
      onSave={() => {
        // Hide the prompt so validation errors are visible; the form closes itself on success.
        setPendingClose(null);
        void runSave();
      }}
    />
  ) : null;

  return { isDirty, formId, markClean, requestClose, guardOpenChange, prompt };
}
