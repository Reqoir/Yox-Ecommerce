'use client';

import { useEffect, useRef } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface UnsavedChangesPromptProps {
  /** "fixed" covers the whole screen; "contained" covers its positioned parent (e.g. a dialog). */
  variant?: 'fixed' | 'contained';
  label?: string;
  canSave: boolean;
  isSaving?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onKeepEditing: () => void;
}

export function UnsavedChangesPrompt({
  variant = 'fixed',
  label,
  canSave,
  isSaving = false,
  onSave,
  onDiscard,
  onKeepEditing,
}: UnsavedChangesPromptProps) {
  const keepEditingRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    keepEditingRef.current?.focus();
  }, []);

  const position =
    variant === 'fixed' ? 'fixed inset-0 z-[200]' : 'absolute inset-0 z-[60] rounded-[inherit]';

  return (
    <div
      className={`${position} flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]`}
      // Keep clicks/keys inside the prompt from reaching the form or dialog underneath
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onKeepEditing();
        }
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-changes-title"
        aria-describedby="unsaved-changes-desc"
        className="w-full max-w-md rounded-xl bg-popover p-5 text-popover-foreground shadow-xl ring-1 ring-foreground/10"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400">
            <AlertTriangle size={18} />
          </div>
          <div className="space-y-1">
            <h2 id="unsaved-changes-title" className="text-base font-semibold">
              You have unsaved changes
            </h2>
            <p id="unsaved-changes-desc" className="text-sm text-muted-foreground">
              {label
                ? `Your changes to ${label} have not been saved. What would you like to do?`
                : 'Your changes have not been saved. What would you like to do?'}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button ref={keepEditingRef} type="button" variant="outline" onClick={onKeepEditing} disabled={isSaving}>
            Keep editing
          </Button>
          <Button type="button" variant="destructive" onClick={onDiscard} disabled={isSaving}>
            Discard changes
          </Button>
          {canSave && (
            <Button type="button" onClick={onSave} disabled={isSaving}>
              {isSaving && <Loader2 size={14} className="mr-1.5 animate-spin" />}
              Save changes
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
