'use client';

import React, { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ROUTES, isWorkspacePath } from '@/routes/paths';

/** Workspace routes need an operator session. Remember where the visitor was heading. */
export const RequireSession: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, sessionReady, setRedirectTarget } = useWorkbench();
  const pathname = usePathname() ?? ROUTES.workspace;
  const router = useRouter();

  useEffect(() => {
    if (!sessionReady || session) return;
    const search = typeof window !== 'undefined' ? window.location.search : '';
    setRedirectTarget((prev) => prev ?? { pathname, search });
    router.replace(ROUTES.login);
  }, [pathname, router, session, sessionReady, setRedirectTarget]);

  if (!sessionReady || !session) {
    return (
      <div className="min-h-screen bg-[#030404] text-[#84958B] flex items-center justify-center font-mono text-xs">
        <span className="inline-flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#A3FF6F] animate-pulse" />
          VERIFYING SESSION...
        </span>
      </div>
    );
  }

  return <>{children}</>;
};

/** Signed-in operators skip the login screen and continue to their destination. */
export const RedirectIfSignedIn: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, sessionReady, redirectTarget, setRedirectTarget } = useWorkbench();
  const router = useRouter();

  useEffect(() => {
    if (!sessionReady || !session) return;
    const target =
      redirectTarget && isWorkspacePath(redirectTarget.pathname)
        ? `${redirectTarget.pathname}${redirectTarget.search ?? ''}`
        : ROUTES.overview;
    if (redirectTarget) {
      setRedirectTarget(null);
    }
    router.replace(target);
  }, [redirectTarget, router, session, sessionReady, setRedirectTarget]);

  if (sessionReady && session) {
    return (
      <div className="min-h-screen bg-[#030404] text-[#84958B] flex items-center justify-center font-mono text-xs">
        <span className="inline-flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#A3FF6F] animate-pulse" />
          ENTERING WORKSPACE...
        </span>
      </div>
    );
  }

  return <>{children}</>;
};
