import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { DnsResolverPage } from '@/views/workspace/network/DnsResolverPage';

const tool = getToolById('dns-resolver');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <DnsResolverPage />;
}
