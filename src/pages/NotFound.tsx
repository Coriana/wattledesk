import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useBranding } from '@/contexts/BrandingContext';

export default function NotFound() {
  const { branding } = useBranding();
  useEffect(() => { document.title = `Page not found · ${branding.appName}`; }, [branding.appName]);
  return <main className="grid min-h-dvh place-items-center p-6">
    <section className="panel max-w-md space-y-4 p-8">
      <img alt={branding.appName} src={branding.logoUrl || '/mark.svg'} className="h-10 max-w-40 object-contain" />
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground">Check the address or find your record from the workspace.</p>
      <Button asChild><Link to="/">Return to Today</Link></Button>
    </section>
  </main>;
}
