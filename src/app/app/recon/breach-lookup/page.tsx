import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { BreachLookupPage } from '@/views/workspace/recon/BreachLookupPage';

const tool = getToolById('breach-lookup');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <BreachLookupPage />;
}
