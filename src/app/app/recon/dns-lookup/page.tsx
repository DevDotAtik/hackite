import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { DnsLookupPage } from '@/views/workspace/recon/DnsLookupPage';

const tool = getToolById('dns-lookup');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <DnsLookupPage />;
}
