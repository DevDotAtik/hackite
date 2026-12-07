import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { OsintToolkitPage } from '@/views/workspace/recon/OsintToolkitPage';

const tool = getToolById('osint-toolkit');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <OsintToolkitPage />;
}
