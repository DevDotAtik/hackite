import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { JwtInspectorPage } from '@/views/workspace/utilities/JwtInspectorPage';

const tool = getToolById('jwt-inspector');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <JwtInspectorPage />;
}
