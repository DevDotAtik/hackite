import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { TerminalPage } from '@/views/workspace/general/TerminalPage';

const tool = getToolById('terminal');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <TerminalPage />;
}
