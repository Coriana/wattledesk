import { supabase } from '@/integrations/supabase/client';

export function unwrap<T>({ data, error }: { data: T; error?: { message: string } }) {
  if (error) throw new Error(error.message);
  return data;
}

export async function workspace<T>(action: string, body: object = {}): Promise<T> {
  return unwrap(await supabase.functions.invoke(`workspace/${action}`, { body }));
}
