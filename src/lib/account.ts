export async function accountRequest<T = {success:boolean}>(action:string, body:object):Promise<T> {
  const response = await fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:3001/api'}/auth/${action}`, {
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:`Bearer ${localStorage.getItem('auth_token') || ''}`},
    body:JSON.stringify(body),
  });
  const result = await response.json().catch(()=>({error:response.statusText}));
  if (!response.ok) throw new Error(result.error);
  return result;
}
