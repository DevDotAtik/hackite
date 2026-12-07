import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { DeviceLinkPage } from '@/views/workspace/utilities/DeviceLinkPage';

const tool = getToolById('device-link');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <DeviceLinkPage />;
}
