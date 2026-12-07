import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { NetworkDiagnosticsPage } from '@/views/workspace/network/NetworkDiagnosticsPage';

const tool = getToolById('network-diagnostics');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <NetworkDiagnosticsPage />;
}
