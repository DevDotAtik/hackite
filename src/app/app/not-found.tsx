import type { Metadata } from 'next';
import { NotFoundPage } from '@/views/errors/NotFoundPage';

export const metadata: Metadata = {
  title: 'Not found · HackITE',
};

export default function WorkspaceNotFound() {
  return <NotFoundPage scope="workspace" />;
}
