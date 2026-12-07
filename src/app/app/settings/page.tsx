import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { SettingsPage } from '@/views/workspace/system/SettingsPage';

const tool = getToolById('settings');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <SettingsPage />;
}
