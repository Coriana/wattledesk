import Directory from '@/components/shared/Directory';

export default function KnowledgeBase() {
  return <Directory resource="kb" description="Find procedures, fixes and answers from past issues." initialSort="-updated_at"
    columns={[['title','Article'],['category','Category'],['status','Status','badge'],['view_count','Views','number'],['links','Issues','number'],['resolved','Helped resolve','number'],['updated_at','Updated','date']]}
    summary="summary" filters={{category:{},status:{published:'Published',draft:'Draft',archived:'Archived'}}} empty="Create a guide to share with your team." />;
}
