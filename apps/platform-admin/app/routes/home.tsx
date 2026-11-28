import type { Route } from './+types/home';
import { Welcome } from '../welcome/welcome';
import { Button, Card, CardContent, CardHeader, CardTitle, ComponentExample } from '@spareparts/ui';
import { AdminRouteErrorBoundary } from '../components/states';

export function meta(_: Route.MetaArgs) {
  return [
    { title: 'New React Router App' },
    { name: 'description', content: 'Welcome to React Router!' },
  ];
}

export default function Home() {
  return (
    <div>
      <ComponentExample />
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <AdminRouteErrorBoundary error={error} />;
}
