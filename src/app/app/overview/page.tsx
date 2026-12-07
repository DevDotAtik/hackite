import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { OverviewPage } from '@/views/workspace/general/OverviewPage';

const tool = getToolById('overview');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <OverviewPage />;
}
