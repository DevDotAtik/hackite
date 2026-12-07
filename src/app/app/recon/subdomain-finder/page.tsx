import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { SubdomainFinderPage } from '@/views/workspace/recon/SubdomainFinderPage';

const tool = getToolById('subdomain-finder');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <SubdomainFinderPage />;
}
