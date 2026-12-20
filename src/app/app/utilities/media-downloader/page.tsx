import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { MediaDownloaderPage } from '@/views/workspace/utilities/MediaDownloaderPage';

const tool = getToolById('media-downloader');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <MediaDownloaderPage />;
}
