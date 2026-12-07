import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { UsernameSearchPage } from '@/views/workspace/recon/UsernameSearchPage';

const tool = getToolById('username-search');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <UsernameSearchPage />;
}
