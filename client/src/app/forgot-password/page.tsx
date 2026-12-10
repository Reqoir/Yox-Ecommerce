'use client';

import { useEffect, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthModalStore } from '@/store/useAuthModalStore';
import { useAuthStore } from '@/store/useAuthStore';

function ForgotPasswordContent() {
  const router = useRouter();
  const { user, isAuthenticated } = useAuthStore();

  useEffect(() => {
    if (user || isAuthenticated) {
      router.replace('/profile/settings');
      return;
    }
    useAuthModalStore.getState().openModal('login');
    router.replace('/');
  }, [router, user, isAuthenticated]);

  return null;
}

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ForgotPasswordContent />
    </Suspense>
  );
}
