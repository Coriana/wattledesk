import { Link } from 'react-router-dom';
import { ArrowLeft, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, StatusBadge } from '@/components/shared/Workspace';
import type { ReactNode } from 'react';

export function RecordOverview({back,label,title,status,edit,actions,children}:{
  back:string;label:string;title:string;status:string;edit?:()=>void;actions?:ReactNode;children:ReactNode;
}) {
  return <div className="space-y-5">
    <Link to={back} className="quiet-link inline-flex items-center gap-1 text-xs"><ArrowLeft className="size-4" />{label}</Link>
    <PageHeader title={title} description={<StatusBadge value={status} />}>
      {actions}{edit && <Button onClick={edit}><Pencil />Edit</Button>}
    </PageHeader>
    {children}
  </div>;
}

export function Facts({title,values,image}:{title:string;values:Record<string,ReactNode>;image?:string}) {
  return <section className="panel space-y-4 p-5">
    <h2 className="section-title">{title}</h2>
    {image && <img alt="" src={image} className="max-h-48 rounded-lg object-contain" />}
    <dl className="divide-y">{Object.entries(values).map(([key,value])=><div className="grid grid-cols-[2fr_3fr] gap-2 py-3" key={key}>
      <dt className="text-muted-foreground">{key}</dt><dd className="whitespace-pre-wrap break-words">{value==null || value===''?'—':value}</dd>
    </div>)}</dl>
  </section>;
}
