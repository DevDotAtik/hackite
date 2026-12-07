import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { Base64CodecPage } from '@/views/workspace/utilities/Base64CodecPage';

const tool = getToolById('base64-codec');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <Base64CodecPage />;
}
