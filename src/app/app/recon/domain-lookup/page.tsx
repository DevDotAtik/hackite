import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { DomainLookupPage } from '@/views/workspace/recon/DomainLookupPage';

const tool = getToolById('domain-lookup');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <DomainLookupPage />;
}
