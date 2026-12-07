import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { RecentActivityPage } from '@/views/workspace/general/RecentActivityPage';

const tool = getToolById('recent-activity');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <RecentActivityPage />;
}
