import { redirect } from 'next/navigation';
import { AirLinkProvider } from '@/context/AirLinkContext';
import { WorkspaceLayout } from '@/layouts/WorkspaceLayout';
import { getServerAdminSession } from '@/lib/auth/adminAuth';
import { RequireSession } from '@/routes/guards';
import { ROUTES } from '@/routes/paths';

export const dynamic = 'force-dynamic';

export default async function AppWorkspaceLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getServerAdminSession();
  if (!session) {
    redirect(ROUTES.login);
  }

  return (
    <RequireSession>
      <AirLinkProvider>
        <WorkspaceLayout>{children}</WorkspaceLayout>
      </AirLinkProvider>
    </RequireSession>
  );
}
