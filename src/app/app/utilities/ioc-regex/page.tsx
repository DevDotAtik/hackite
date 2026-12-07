import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { IocRegexPage } from '@/views/workspace/utilities/IocRegexPage';

const tool = getToolById('ioc-regex');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <IocRegexPage />;
}
