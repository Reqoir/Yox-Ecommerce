'use client';

import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface ConfirmRequest {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export interface ReasonRequest {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  placeholder?: string;
  destructive?: boolean;
}

type Tone = 'store' | 'admin';

function takeResolver<T>(resolver: { current: ((value: T) => void) | null }, value: T) {
  const resolve = resolver.current;
  if (!resolve) return false;
  resolver.current = null;
  resolve(value);
  return true;
}

export function useConfirmDialog(tone: Tone = 'admin') {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const finish = useCallback((value: boolean) => {
    if (!takeResolver(resolver, value)) return;
    setRequest(null);
  }, []);

  const ask = useCallback((next: ConfirmRequest) => {
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }, []);

  const dialog = (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open) finish(false); }}>
      {request && tone === 'store' ? (
        <DialogContent className="rounded-none border border-gray-200 bg-white p-6 shadow-lg ring-0 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold tracking-tight text-gray-900">
              {request.title}
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed text-gray-600 sm:text-sm">
              {request.description}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => finish(false)}
              className="h-11 flex-1 cursor-pointer rounded-none border border-gray-300 text-xs font-bold uppercase tracking-wider text-gray-800 transition-colors hover:border-black"
            >
              {request.cancelLabel || 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => finish(true)}
              className="h-11 flex-1 cursor-pointer rounded-none bg-black text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-gray-800"
            >
              {request.confirmLabel || 'Confirm'}
            </button>
          </div>
        </DialogContent>
      ) : request ? (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{request.title}</DialogTitle>
            <DialogDescription>{request.description}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => finish(false)}>
              {request.cancelLabel || 'Cancel'}
            </Button>
            <Button
              type="button"
              variant={request.destructive ? 'destructive' : 'default'}
              onClick={() => finish(true)}
            >
              {request.confirmLabel || 'Confirm'}
            </Button>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );

  return { ask, dialog };
}

export function useReasonDialog() {
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const [value, setValue] = useState('');
  const resolver = useRef<((value: string | null) => void) | null>(null);

  const finish = useCallback((result: string | null) => {
    if (!takeResolver(resolver, result)) return;
    setRequest(null);
    setValue('');
  }, []);

  const ask = useCallback((next: ReasonRequest) => {
    setValue('');
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }, []);

  const submit = () => {
    const reason = value.trim();
    if (!reason) {
      toast.error('Please enter a reason.');
      return;
    }
    finish(reason);
  };

  const dialog = (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open) finish(null); }}>
      {request ? (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{request.title}</DialogTitle>
            <DialogDescription>{request.description}</DialogDescription>
          </DialogHeader>
          <Textarea
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={request.placeholder || 'Enter a reason'}
            rows={3}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              {request.cancelLabel || 'Cancel'}
            </Button>
            <Button
              type="button"
              variant={request.destructive ? 'destructive' : 'default'}
              onClick={submit}
            >
              {request.confirmLabel || 'Continue'}
            </Button>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );

  return { ask, dialog };
}
