import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff, MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useBranding } from '@/contexts/BrandingContext';
import { supabase } from '@/integrations/supabase/client';
import { accountRequest, consumePostLoginRedirect } from '@/lib/account';
import type { FormEvent } from 'react';

type Mode = 'login' | 'recover' | 'reset' | 'invite';
const actions = { login:'Sign in', recover:'Send reset link', reset:'Set new password', invite:'Join workspace' };

export default function Account({ mode }: { mode: Mode }) {
  return <AccountForm key={mode} mode={mode} />;
}

function AccountForm({ mode }: { mode: Mode }) {
  const { branding } = useBranding();
  const { state } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token');
  const [show,setShow] = useState(false);
  const [sent,setSent] = useState(false);
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);
  const login = mode==='login';
  const recover = mode==='recover';
  const link = mode==='invite' || mode==='reset';
  const { data, isLoading, refetch } = useQuery({
    queryKey:['first-run'], enabled:login, gcTime:0,
    queryFn:()=>accountRequest<{ firstRun: boolean; email?: string }>('first-run', {}),
  });
  const first = login && data?.firstRun;
  const choosePassword = first || link;
  const action = first ? 'Set owner password' : actions[mode];
  const title = sent ? 'Check your email' : recover ? 'Reset your password' : action;
  useEffect(()=>{document.title=`${title} · ${branding.appName}`;},[title,branding.appName]);

  async function handleSubmit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') || '').trim();
    const password = String(form.get('password') || '');
    if (choosePassword && password!==form.get('confirm')) return setError('The passwords don’t match.');
    setError('');
    setPending(true);
    try {
      if (recover) {
        await accountRequest('recover',{email});
        setSent(true);
        return;
      }
      if (mode === 'invite' && token) {
        const result = await supabase.auth.acceptInvite(token, password, String(form.get('full_name') || ''));
        if (result.error) throw new Error(result.error.message);
        consumePostLoginRedirect(undefined);
        navigate('/', { replace: true });
        return;
      }
      const credentials = mode === 'reset'
        ? await accountRequest<{ email: string }>('accept', { token, password, purpose: 'reset' })
        : { email };
      const result = await supabase.auth.signInWithPassword({ email: credentials.email, password });
      if (result.error) throw new Error(result.error.message);
      navigate(consumePostLoginRedirect(state?.from), { replace: true });
    } catch (err) {
      setError((err as Error).message);
      if (first) void refetch();
    } finally {
      setPending(false);
    }
  }

  return <main className="grid min-h-dvh place-items-center px-5 py-10">
    <div className="w-full max-w-[410px] space-y-7">
      <div className="flex items-center justify-center gap-3 text-xl font-semibold tracking-tight">
        <img className="h-10 max-w-40 object-contain" src={branding.logoUrl || '/mark.svg'} alt="" />
        {branding.appName}
      </div>
      <section className="panel space-y-6 p-6 sm:p-8">
        <div className="space-y-2">
          {sent && <MailCheck className="mb-4 size-8 text-success" />}
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {sent ? 'If your account is active, a link will arrive shortly. It expires in 30 minutes.'
              : first ? 'Choose a password of at least 8 characters for the first administrator of this workspace.'
              : login ? `Continue to ${branding.companyName==='My Company'?'your workspace':branding.companyName}.`
              : recover ? 'Enter the email you use to sign in.'
              : !token ? mode==='invite' ? 'Ask your workspace owner for an invitation and open the link they share with you.' : 'Open the reset link in your email or request a new one.'
              : 'Choose a password with at least 8 characters.'}
          </p>
        </div>
        {!sent && !isLoading && (!link || token) && <form key={first ? 'setup' : mode} onSubmit={handleSubmit} className="space-y-5">
          {mode==='invite' && <div className="space-y-2">
            <Label htmlFor="full_name">Full name (optional)</Label><Input id="full_name" name="full_name" autoComplete="name" />
          </div>}
          {!link && <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" className="h-11" autoComplete="username" required
              defaultValue={first ? data.email || 'admin@localhost' : ''} readOnly={first} placeholder="name@company.com" />
          </div>}
          {!recover && <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">{choosePassword?'New password':'Password'}</Label>
              {login && !first && <Link className="quiet-link text-xs" to="/forgot-password">Forgot password?</Link>}
            </div>
            <div className="relative">
              <Input className="h-11 pr-12" type={show?'text':'password'} id="password" name="password"
                required minLength={choosePassword?8:undefined} autoComplete={choosePassword?'new-password':'current-password'} />
              <button type="button" onClick={()=>setShow(!show)} className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-md text-muted-foreground"
                aria-label={show?'Hide password':'Show password'}>{show?<EyeOff className="size-4" />:<Eye className="size-4" />}</button>
            </div>
          </div>}
          {choosePassword && <div className="space-y-2">
            <Label htmlFor="confirm">Confirm password</Label>
            <Input className="h-11" id="confirm" name="confirm" type={show?'text':'password'} required minLength={8} autoComplete="new-password" />
          </div>}
          {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-destructive">{error}</p>}
          <Button className="h-11 w-full" type="submit" disabled={pending}>{pending?'Please wait…':action}<ArrowRight /></Button>
        </form>}
        {mode === 'reset' && (!token || error) && <Link className="quiet-link block" to="/forgot-password">Request a new link</Link>}
        {!login && <Link className="quiet-link block text-center" to="/login">Back to sign in</Link>}
      </section>
      {login && !first && <p className="text-center text-xs text-muted-foreground">New to the team? Use the invitation sent by your workspace owner.</p>}
    </div>
  </main>;
}
