import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { HashGeneratorPage } from '@/views/workspace/utilities/HashGeneratorPage';

const tool = getToolById('hash-generator');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <HashGeneratorPage />;
}
