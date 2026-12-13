import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { workspace } from '@/lib/records';
import type { Tables } from '@/integrations/supabase/types';

export interface JobWorkspace {
  margin?: {profit:number;uncosted_hours:number};
  job: Tables<'jobs'>;
  settings: Pick<Tables<'company_settings'>, 'default_hourly_rate' | 'default_billable_time' | 'default_billable_expenses'> & { default_billing_in_advance: boolean };
  number: string;
  clients: Pick<Tables<'clients'>,'id'|'name'|'location_id'|'default_billable_expenses'|'default_billable_time'>[];
  trading: {id:string;name:string;is_default:boolean}[];
  time: (Tables<'timesheets'> & { billed: boolean; full_name: string })[];
  expenses: (Tables<'expenses'> & { billed: boolean })[];
  equipment: (Tables<'job_assets'> & { name:string; asset_tag:string; billed:boolean })[];
  materials: (Tables<'inventory_movements'> & { name:string })[];
  invoices: Tables<'invoices'>[];
}

export function useJob(id: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey:['job',user.id,id],
    enabled: Boolean(id),
    gcTime:0,
    queryFn: () => workspace<JobWorkspace>('job', {id}),
  });
}
