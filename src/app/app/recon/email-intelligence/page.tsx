import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { EmailIntelligencePage } from '@/views/workspace/recon/EmailIntelligencePage';

const tool = getToolById('email-intelligence');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <EmailIntelligencePage />;
}
