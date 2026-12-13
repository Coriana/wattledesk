import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return <main className="grid min-h-dvh place-items-center p-6">
    <section className="panel max-w-md space-y-4 p-8">
      <img alt="" src="/mark.svg" className="size-10" />
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground">Check the address or find your record from the workspace.</p>
      <Button asChild><Link to="/">Return to Today</Link></Button>
    </section>
  </main>;
}
