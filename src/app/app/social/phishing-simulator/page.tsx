import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { PhishingSimulatorPage } from '@/views/workspace/social/PhishingSimulatorPage';

const tool = getToolById('phishing-simulator');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <PhishingSimulatorPage />;
}
