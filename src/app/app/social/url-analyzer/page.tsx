import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { UrlAnalyzerPage } from '@/views/workspace/social/UrlAnalyzerPage';

const tool = getToolById('url-analyzer');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <UrlAnalyzerPage />;
}
