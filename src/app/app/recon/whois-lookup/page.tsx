import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { WhoisLookupPage } from '@/views/workspace/recon/WhoisLookupPage';

const tool = getToolById('whois-lookup');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <WhoisLookupPage />;
}
