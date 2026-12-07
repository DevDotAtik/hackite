import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { EmailHeaderAnalyzerPage } from '@/views/workspace/social/EmailHeaderAnalyzerPage';

const tool = getToolById('email-header-analyzer');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <EmailHeaderAnalyzerPage />;
}
