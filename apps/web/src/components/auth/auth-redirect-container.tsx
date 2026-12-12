'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { sanitizeRedirectPath } from '@/lib/auth-validation';
import { useAuth } from './auth-provider';

export function AuthRedirectContainer({
  children,
}: {
  children: (redirectTo: string) => React.ReactNode;
}) {
  const { status } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = sanitizeRedirectPath(searchParams.get('next'), '/dashboard');

  React.useEffect(() => {
    if (status === 'authenticated') {
      router.replace(redirectTo);
    }
  }, [redirectTo, router, status]);

  return <>{children(redirectTo)}</>;
}
