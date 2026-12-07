import { AirLinkProvider } from '@/context/AirLinkContext';
import { WorkspaceLayout } from '@/layouts/WorkspaceLayout';
import { RequireSession } from '@/routes/guards';

export default function AppWorkspaceLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <RequireSession>
      <AirLinkProvider>
        <WorkspaceLayout>{children}</WorkspaceLayout>
      </AirLinkProvider>
    </RequireSession>
  );
}
