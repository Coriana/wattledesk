import { useSearchParams } from 'react-router-dom';
import { startOfYear } from 'date-fns';
import { dayKey } from '@/lib/formatting';

export function useReportRange() {
  const [params,setParams] = useSearchParams();
  const startDate = params.get('from') || dayKey(startOfYear(new Date()));
  const endDate = params.get('to') || dayKey();
  function change(key:string,value:string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key,value); else next.delete(key);
    setParams(next,{replace:true});
  }
  return {
    startDate, endDate,
    setStartDate:(date:string)=>change('from',date),
    setEndDate:(date:string)=>change('to',date),
    statusFilter:params.get('status') || 'all',
    setStatusFilter:(status:string)=>change('status',status==='all' ? '' : status),
    typeFilter:params.get('type') || 'all',
    setTypeFilter:(type:string)=>change('type',type==='all' ? '' : type),
  };
}
