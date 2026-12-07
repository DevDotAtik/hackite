import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { LookalikeDomainPage } from '@/views/workspace/social/LookalikeDomainPage';

const tool = getToolById('lookalike-domain');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <LookalikeDomainPage />;
}
