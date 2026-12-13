import { useEffect } from 'react';
import { useLocation, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { usePermissions } from '@/contexts/PermissionContext';
import type { Shortcut } from '@/components/layout/CommandPalette';

export function useWorkspace(title?: string) {
  const { setRecordTitle, recent } = useOutletContext<{ setRecordTitle: (title: string) => void; recent: Shortcut[] }>();
  const { state, pathname } = useLocation();
  useEffect(() => {
    if (title) setRecordTitle(title);
  }, [title, setRecordTitle]);
  const root = `/${pathname.split('/')[1]}`;
  return { recent, back: state?.from?.split('?')[0] === root ? state.from : root };
}

export function useRecordMode(resource:string,title:string) {
  const {id} = useParams();
  const [params,setParams] = useSearchParams();
  const {canWrite,canRead} = usePermissions();
  const {back} = useWorkspace(id==='new'?null:title);
  const writable = canWrite(resource);
  const overview = id!=='new' && !(writable && params.has('edit'));
  function setEditing(edit:boolean) {
    setParams(edit?{edit:'1'}:{},{state:{from:back},replace:true});
    window.scrollTo(0,0);
  }
  return {back,writable,overview,canRead,canWrite,edit:()=>setEditing(true),done:()=>setEditing(false)};
}
