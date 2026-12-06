'use client';

import { useEffect } from 'react';

export default function PrivacyPolicyPage() {
  useEffect(() => {
    window.location.replace('/help-centre#privacy');
  }, []);

  return null;
}
