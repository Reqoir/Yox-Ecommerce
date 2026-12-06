import { create } from 'zustand';

export type AuthModalMode = 'login' | 'register' | 'forgot-password';

interface AuthModalState {
  isOpen: boolean;
  mode: AuthModalMode;
  redirectUrl: string | null;
  openModal: (mode?: AuthModalMode, redirectUrl?: string) => void;
  closeModal: () => void;
  setMode: (mode: AuthModalMode) => void;
}

export const useAuthModalStore = create<AuthModalState>((set) => ({
  isOpen: false,
  mode: 'login',
  redirectUrl: null,
  openModal: (mode = 'login', redirectUrl: string | null = null) =>
    set({ isOpen: true, mode, redirectUrl: sanitizeRedirectPath(redirectUrl) }),
  closeModal: () => set({ isOpen: false, redirectUrl: null }),
  setMode: (mode) => set({ mode }),
}));

/** Only allow same-site relative paths ("/track-order?q=1"), never "//evil.com" or "https://…". */
export function sanitizeRedirectPath(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  return trimmed;
}
