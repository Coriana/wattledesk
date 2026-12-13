import Directory from '@/components/shared/Directory';

export default function Locations() {
  return <Directory resource="locations" description="Find sites, equipment and people at each address."
    columns={[['name','Location'],['location_type','Type'],['address_line1','Address'],['city','City'],['state','State'],['clients','Clients','number'],['assets','Assets','number'],['vendors','Vendors','number'],['jobs','Jobs','number'],['status','Status','badge']]}
    filters={{location_type:{},status:{active:'Active',inactive:'Inactive'}}} empty="Add the first site for your clients, jobs or equipment." />;
}
