'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { UnsavedChangesPrompt } from './UnsavedChangesPrompt';
import { useUnsavedChangesStore } from './store';

const SAVE_WAIT_TIMEOUT_MS = 20000;
const SAVE_POLL_MS = 150;

/**
 * Mounted once in the admin layout. While any registered form is dirty it:
 * - intercepts in-app link clicks (sidebar, header, breadcrumbs …) and asks Save / Discard / Keep editing
 * - warns on browser refresh / tab close
 */
export function AdminNavigationGuard() {
  const router = useRouter();
  const pending = useUnsavedChangesStore((s) => s.pending);
  const clearPending = useUnsavedChangesStore((s) => s.clearPending);
  const [isSaving, setIsSaving] = useState(false);

  // Intercept link clicks before Next.js <Link> handles them (capture phase on document).
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target as Element | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;

      const store = useUnsavedChangesStore.getState();
      if (!store.hasUnsavedChanges()) return;

      e.preventDefault();
      e.stopPropagation();
      store.requestNavigation(() => router.push(`${url.pathname}${url.search}${url.hash}`));
    };

    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [router]);

  // Browser refresh / close / external navigation
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!useUnsavedChangesStore.getState().hasUnsavedChanges()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  if (!pending) return null;

  const dirty = useUnsavedChangesStore.getState().dirtyGuards();
  const canSave = dirty.length > 0 && dirty.every((g) => typeof g.save === 'function');
  const label = dirty.length === 1 ? dirty[0].label : undefined;

  const handleDiscard = () => {
    const proceed = pending.proceed;
    dirty.forEach((g) => g.discard?.());
    clearPending();
    proceed();
  };

  const handleSave = async () => {
    const proceed = pending.proceed;
    setIsSaving(true);
    clearPending();
    const toastId = toast.loading('Saving changes…');
    try {
      await Promise.all(dirty.map((g) => Promise.resolve(g.save?.())));
      // Proceed only once every form reports it is saved (failed saves keep the admin on the page).
      const start = Date.now();
      while (useUnsavedChangesStore.getState().hasUnsavedChanges() && Date.now() - start < SAVE_WAIT_TIMEOUT_MS) {
        await new Promise((r) => setTimeout(r, SAVE_POLL_MS));
      }
      toast.dismiss(toastId);
      if (!useUnsavedChangesStore.getState().hasUnsavedChanges()) {
        proceed();
      }
    } catch {
      toast.dismiss(toastId);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <UnsavedChangesPrompt
      variant="fixed"
      label={label}
      canSave={canSave}
      isSaving={isSaving}
      onKeepEditing={clearPending}
      onDiscard={handleDiscard}
      onSave={handleSave}
    />
  );
}
