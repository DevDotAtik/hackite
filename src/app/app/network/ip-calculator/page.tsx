import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { IpCalculatorPage } from '@/views/workspace/network/IpCalculatorPage';

const tool = getToolById('ip-calculator');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <IpCalculatorPage />;
}
