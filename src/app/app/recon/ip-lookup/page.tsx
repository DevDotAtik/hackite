import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { IpIntelligencePage } from '@/views/workspace/recon/IpIntelligencePage';

const tool = getToolById('ip-lookup');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <IpIntelligencePage />;
}
