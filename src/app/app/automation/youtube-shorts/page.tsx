import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { YouTubeShortsAutomationPage } from '@/views/workspace/automation/YouTubeShortsAutomationPage';

const tool = getToolById('youtube-shorts');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <YouTubeShortsAutomationPage />;
}
