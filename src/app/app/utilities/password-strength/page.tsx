import type { Metadata } from 'next';
import { getToolById } from '@/config/tools';
import { PasswordStrengthPage } from '@/views/workspace/utilities/PasswordStrengthPage';

const tool = getToolById('password-strength');

export const metadata: Metadata = {
  title: `${tool.name} · HackITE`,
  description: tool.description,
};

export default function Page() {
  return <PasswordStrengthPage />;
}
