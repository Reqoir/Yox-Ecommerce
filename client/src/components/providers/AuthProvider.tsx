'use client';

import { useEffect, useRef } from 'react';
import { useAuthStore } from '@/store/useAuthStore';
import { useAdminAuthStore } from '@/store/useAdminAuthStore';
import { authApi } from '@/api/auth';
import { isAdminPathname } from '@/lib/axios';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, setUser } = useAuthStore();
  const { isAuthenticated: isAdminAuthenticated, loginUser: setAdminUser } = useAdminAuthStore();
  const initRef = useRef<string | null>(null);

  useEffect(() => {
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    const isAdminRoute = isAdminPathname(pathname);
    const scopeKey = isAdminRoute ? 'admin' : 'store';

    if (initRef.current === scopeKey) return;
    initRef.current = scopeKey;

    if (isAdminRoute) {
      if (isAdminAuthenticated) {
        authApi.getMe()
          .then((freshAdmin) => {
            setAdminUser(freshAdmin);
          })
          .catch(() => {
            // 401/refresh handled centrally by axios interceptor
          });
      }
      return;
    }

    if (isAuthenticated) {
      authApi.getMe()
        .then((user) => {
          setUser(user);
        })
        .catch(() => {
          // 401/refresh handled centrally by axios interceptor
        });
    }
  }, [isAuthenticated, isAdminAuthenticated, setUser, setAdminUser]);

  return <>{children}</>;
}
