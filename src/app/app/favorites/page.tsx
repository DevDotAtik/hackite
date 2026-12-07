import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { FavoritesPage } from '@/views/workspace/general/FavoritesPage';

const tool = getToolById('favorites');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <FavoritesPage />;
}
