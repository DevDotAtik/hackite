import { redirect } from 'next/navigation';
import { ROUTES } from '@/routes/paths';

export default function AppIndexPage() {
  redirect(ROUTES.overview);
}
