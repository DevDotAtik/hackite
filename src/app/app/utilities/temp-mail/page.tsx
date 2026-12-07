import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { TempEmailPage } from '@/views/workspace/utilities/TempEmailPage';

const tool = getToolById('temp-mail');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <TempEmailPage />;
}
