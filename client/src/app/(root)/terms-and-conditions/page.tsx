'use client';

import { useEffect } from 'react';

export default function TermsAndConditionsPage() {
  useEffect(() => {
    window.location.replace('/help-centre#terms');
  }, []);

  return null;
}
