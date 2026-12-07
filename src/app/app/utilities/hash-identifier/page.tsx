import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { HashIdentifierPage } from '@/views/workspace/utilities/HashIdentifierPage';

const tool = getToolById('hash-identifier');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <HashIdentifierPage />;
}
