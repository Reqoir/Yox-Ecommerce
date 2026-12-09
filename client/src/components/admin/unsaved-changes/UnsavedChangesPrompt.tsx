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

  const isContained = variant === 'contained';
  const position = isContained
    ? 'absolute inset-0 z-[70] rounded-[inherit]'
    : 'fixed inset-0 z-[200]';

  return (
    <div
      className={`${position} flex items-center justify-center bg-black/50 p-4 sm:p-5 backdrop-blur-[3px]`}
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
        className={`w-full ${isContained ? 'max-w-[380px] p-5' : 'max-w-md p-6'} rounded-2xl border border-border/80 bg-popover text-popover-foreground shadow-2xl`}
      >
        <div className="flex items-start gap-3.5">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-200/80 bg-amber-50 text-amber-600 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-400">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h2
              id="unsaved-changes-title"
              className="text-base font-semibold leading-snug tracking-tight text-foreground"
            >
              You have unsaved changes
            </h2>
            <p id="unsaved-changes-desc" className="text-sm leading-relaxed text-muted-foreground">
              {label
                ? `Your changes to ${label} have not been saved yet. Choose how you want to continue.`
                : 'Your changes have not been saved yet. Choose how you want to continue.'}
            </p>
          </div>
        </div>

        <div className="mt-5 border-t border-border/70 pt-4">
          {isContained ? (
            <div className="flex flex-col gap-2.5">
              {canSave && (
                <Button
                  type="button"
                  onClick={onSave}
                  disabled={isSaving}
                  aria-label="Save changes"
                  className="h-9 w-full rounded-lg px-4 text-sm font-medium"
                >
                  {isSaving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Save Changes
                </Button>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  ref={keepEditingRef}
                  type="button"
                  variant="outline"
                  onClick={onKeepEditing}
                  disabled={isSaving}
                  aria-label="Keep editing"
                  className="h-9 w-full rounded-lg px-3 text-sm font-medium"
                >
                  Keep Editing
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={onDiscard}
                  disabled={isSaving}
                  aria-label="Discard changes"
                  className="h-9 w-full rounded-lg border border-destructive/25 px-3 text-sm font-medium"
                >
                  Discard Changes
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
              <Button
                ref={keepEditingRef}
                type="button"
                variant="outline"
                onClick={onKeepEditing}
                disabled={isSaving}
                aria-label="Keep editing"
                className="h-9 rounded-lg px-4 text-sm font-medium"
              >
                Keep Editing
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={onDiscard}
                disabled={isSaving}
                aria-label="Discard changes"
                className="h-9 rounded-lg border border-destructive/25 px-4 text-sm font-medium"
              >
                Discard Changes
              </Button>
              {canSave && (
                <Button
                  type="button"
                  onClick={onSave}
                  disabled={isSaving}
                  aria-label="Save changes"
                  className="h-9 rounded-lg px-4 text-sm font-medium"
                >
                  {isSaving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Save Changes
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
