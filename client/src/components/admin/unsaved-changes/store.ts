'use client';

import { create } from 'zustand';

/**
 * Registry of admin forms that may hold unsaved changes.
 * Used to block navigation (sidebar / header links, logout, refresh) until the
 * admin chooses Save, Discard or Keep editing.
 */
export interface UnsavedGuardEntry {
  label: string;
  isDirty: () => boolean;
  /** Triggers the form's own save. Navigation proceeds once the form reports clean. */
  save?: () => unknown;
  /** Optional cleanup when the admin discards changes. */
  discard?: () => void;
}

interface PendingNavigation {
  proceed: () => void;
}

interface UnsavedChangesState {
  guards: Record<string, UnsavedGuardEntry>;
  pending: PendingNavigation | null;
  register: (id: string, entry: UnsavedGuardEntry) => void;
  unregister: (id: string) => void;
  dirtyGuards: () => UnsavedGuardEntry[];
  hasUnsavedChanges: () => boolean;
  /** Runs `proceed` immediately when nothing is dirty, otherwise asks the admin first. */
  requestNavigation: (proceed: () => void) => void;
  clearPending: () => void;
}

export const useUnsavedChangesStore = create<UnsavedChangesState>()((set, get) => ({
  guards: {},
  pending: null,
  register: (id, entry) => set((s) => ({ guards: { ...s.guards, [id]: entry } })),
  unregister: (id) =>
    set((s) => {
      if (!(id in s.guards)) return s;
      const next = { ...s.guards };
      delete next[id];
      return { guards: next };
    }),
  dirtyGuards: () =>
    Object.values(get().guards).filter((g) => {
      try {
        return g.isDirty();
      } catch {
        return false;
      }
    }),
  hasUnsavedChanges: () => get().dirtyGuards().length > 0,
  requestNavigation: (proceed) => {
    if (!get().hasUnsavedChanges()) {
      proceed();
      return;
    }
    if (get().pending) return; // a prompt is already showing
    set({ pending: { proceed } });
  },
  clearPending: () => set({ pending: null }),
}));

/** Convenience for non-React callers (e.g. logout handlers). */
export function guardNavigation(proceed: () => void) {
  useUnsavedChangesStore.getState().requestNavigation(proceed);
}
