import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Markdown from 'react-markdown';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Search, BookOpen, Rocket, HelpCircle, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';

interface DocSection {
  id: string;
  title: string;
  icon: React.ReactNode;
  articles: { id: string; title: string; content: string }[];
}

const docSections: DocSection[] = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    icon: <Rocket className="h-4 w-4" />,
    articles: [
      {
        id: 'welcome',
        title: 'From a new client to a paid job',
        content: `Start on **Today**. Use **Quick review** for outstanding invoices, open issues and low stock. Select a total to see all the records behind it. Press **Ctrl K** (⌘ K on Mac) or tap **Search** on a phone. Try part of a name or invoice number, or a client's name to find their invoices.

1. Choose **Create → New client** and enter contact and billing details.
2. Open the client, choose **New job** and set a rate. Log billable time and expenses on the job.
3. Choose **Review & invoice**, check the dates and tax, then **Preview** and **Save draft**.
4. **Email invoice** sends it through your configured mail server. If you delivered the invoice yourself, choose **Mark as sent**.
5. Choose **Record payment** and select the deposit account. Record partial payments as they arrive.
6. Open the account under **Banking**, import the statement CSV and match the payment under **Reconcile**.

**Finding your way back**

Pin a page with the star in the sidebar. Use **Save view** to keep a filter or sort order. On a phone, **More** opens the full menu.`,
      },
      {
        id: 'company-setup',
        title: 'Setting Up Your Company',
        content: `Before you start, configure your company details in Settings.

**Essential Settings:**
1. **Company Tab** - Enter your business name, ABN, address, and contact details
2. **Trading Names** - Add different trading names if you operate under multiple brands
3. **Tax Rates** - Configure GST and any other tax rates you use
4. **Invoicing** - Set your invoice prefix, numbering, and default payment terms
5. **Branding** - Upload your logo and customize the app name

**Pro tip:** Complete your company setup first - this information appears on all your invoices.`,
      },
      {
        id: 'first-client',
        title: 'Adding Your First Client',
        content: `Clients are the foundation of your workflow.

**To add a client:**
1. Go to **Clients** in the sidebar
2. Click **New Client**
3. Fill in the client details:
   - Business name (required)
   - Trading name (if different)
   - ABN/ACN
   - Contact information
   - Billing address
4. Click **Save**

**Client features:**
- Add contacts, or link an existing person if they've moved from another client or vendor
- Set custom payment terms
- View all jobs and invoices for each client
- Track client history and notes`,
      },
      {
        id: 'first-job',
        title: 'Creating Your First Job',
        content: `Jobs help you track work and billable time.

**To create a job:**
1. Go to **Jobs** in the sidebar
2. Click **New Job**
3. Select the client
4. Enter job details:
   - Job name and description
   - Start/end dates
   - Budget (optional)
   - Hourly rate
5. Click **Save**

**Job statuses:**
- **Prospect** - Potential work, not yet confirmed
- **Active** - Currently in progress
- **On Hold** - Temporarily paused
- **Completed** - Finished work
- **Cancelled** - Work cancelled`,
      },
      {
        id: 'first-invoice',
        title: 'Generating Your First Invoice',
        content: `Create professional invoices in seconds.

**To create an invoice:**
1. Go to **Invoices** in the sidebar
2. Click **New Invoice**
3. Select the client (and optionally a job)
4. Add line items:
   - Description
   - Quantity and unit price
   - Tax rate
5. Review totals and click **Save**

**Invoice actions:**
- **Download PDF** - Get a printable version
- **Record Payment** - Mark partial or full payment
- **Send** - Email to client (coming soon)

**Tip:** Use recurring jobs for regular billing.`,
      },
    ],
  },
  {
    id: 'features',
    title: 'Feature Guides',
    icon: <BookOpen className="h-4 w-4" />,
    articles: [
      {
        id: 'clients',
        title: 'Clients',
        content: `Manage all your client relationships in one place.

**Client Management:**
- View all clients in a searchable list
- Filter by active/inactive status
- Click any client to see full details

**Client Details Page:**
- **Overview** - Contact info, ABN, payment terms
- **Contacts** - People affiliated with this client. Contacts can move between clients and vendors over time, and ending an affiliation keeps their history — find everyone under **Contacts** in the sidebar.
- **Jobs** - All work for this client
- **Invoices** - Billing history
- **History** - Audit trail of changes

**Bulk Actions:**
- Export client list
- Mark clients as inactive`,
      },
      {
        id: 'jobs',
        title: 'Jobs & Time Tracking',
        content: `Track all your projects and billable work.

**Job Features:**
- Assign team members to jobs
- Set budgets and track spending
- Link expenses and timesheets
- Generate invoices from job data

**Recurring Jobs:**
For regular services, enable recurring billing:
1. Toggle "Recurring" on the job
2. Set the billing frequency and rate
3. The system will remind you when invoices are due

**Job Tags:**
Use tags to categorize and filter jobs (e.g., "Website", "Support", "Consulting").`,
      },
      {
        id: 'invoicing',
        title: 'Invoicing & Payments',
        content: `Professional invoicing with flexible payment tracking.

**Invoice Statuses:**
- **Draft** - Not yet sent, can be edited
- **Sent** - Delivered to client
- **Partial** - Some payment received
- **Paid** - Fully paid
- **Overdue** - Past due date
- **Void** - Cancelled without a payment
- **Written off** - Remaining debt removed from receivables

**Recording Payments:**
1. Choose **Record payment** on an issued invoice or **Receive payment** on Payments.
2. Check the suggested client credit. Reduce it or enter 0 to keep the credit for later.
3. Check **Amount received** against the actual deposit. Enter 0 if you’re only applying credit.
4. Check the date, method and deposit account before confirming.

**Payments totals:**
Income counts money received, excluding transfers of existing credit. Expenses are vendor payments, including tax. Net is the difference. These all-time totals cover every page and are independent of list filters.

**Bulk invoices:**
Select up to 100 invoices across pages. **Select page** toggles only the current page. Use **Download PDF** for one combined file, **Email** for issued invoices or **Mark drafts sent** for drafts you delivered yourself. Changing the search or filters clears the selection.`,
      },
      {
        id: 'banking',
        title: 'Banking & Reconciliation',
        content: `Connect and reconcile your bank accounts.

**Bank Account Setup:**
1. Go to **Banking** in the sidebar
2. Click **Add Account**
3. Enter account details (name, BSB, account number)
4. Set opening balance

**Importing Transactions:**
1. Download a CSV from your bank
2. Click **Import CSV** on the account
3. Review and confirm transactions

**Reconciliation:**
Match incoming deposits to payments and withdrawals to purchases. Check the date and reference before confirming an exact amount. Undo a match to return the entry to the queue.`,
      },
      {
        id: 'inventory',
        title: 'Inventory Management',
        content: `Track stock levels and product pricing.

**Adding Items:**
1. Go to **Inventory** in the sidebar
2. Click **New Item**
3. Enter SKU, name, and pricing
4. Set stock levels and reorder points

**Stock Movements:**
- Purchases increase stock
- Sales/usage decreases stock
- View movement history per item

**Low Stock Alerts:**
Items below reorder level are highlighted for reordering.`,
      },
      {
        id: 'assets',
        title: 'Asset Tracking',
        content: `Manage equipment, tools, and rentable assets.

**Asset Features:**
- Track serial numbers and tags
- Record purchase cost and warranty
- Assign to clients or jobs
- Schedule maintenance
- Manage firmware versions

**Rental Assets:**
For equipment you rent out:
1. Mark asset as "Rental"
2. Set monthly rate
3. Assign to a job for billing
4. Track rental history`,
      },
      {
        id: 'issues',
        title: 'Issue Management',
        content: `Track problems, tickets, and support requests.

**Creating Issues:**
1. Go to **Issues** in the sidebar
2. Click **New Issue**
3. Enter title and description
4. Set severity (Low, Medium, High, Critical)
5. Link to client, job, or asset

**Issue Workflow:**
- **Open** - New issue, needs attention
- **In Progress** - Being worked on
- **Resolved** - Fixed, pending verification
- **Closed** - Completed

**Bookmarks & Resolutions:**
Save important solutions as bookmarks to reference across issues.`,
      },
      {
        id: 'knowledge-base',
        title: 'Knowledge Base',
        content: `Build your internal documentation library.

**Creating Articles:**
1. Go to **Knowledge Base** in the sidebar
2. Click **New Article**
3. Write content with rich formatting
4. Add tags and categories
5. Attach files (images, PDFs)

**Linking to Issues:**
Connect KB articles to issues at different stages:
- Diagnosis - What helped identify the problem
- Procedure - Steps taken to fix it
- Resolution - Final solution

Track which articles successfully resolve issues.`,
      },
      {
        id: 'reports',
        title: 'Reports',
        content: `Gain insights with built-in reports.

**Available Reports:**
- **Profit & Loss** - Accrual uses the invoice issue date. Cash received uses payment dates and excludes transfers of client credit. Both exclude invoice tax, and count a purchase only once.
- **Revenue by Client** - Who pays the most
- **Aged Receivables** - Outstanding invoices
- **Job Profitability** - Compare invoiced revenue, write-offs, labour, expenses, purchases and materials by client and job
- **Time by Job** - Hours worked
- **GST Summary** - Tax collected/paid
- **Inventory Valuation** - Stock worth
- **Asset Register** - All assets

**Filtering:**
Most reports support date ranges and additional filters. Use **Bookmark** to save a view. Profit & Loss bookmarks include the selected dates and accounting basis.`,
      },
      {
        id: 'team',
        title: 'Team & Permissions',
        content: `Manage users and access control.

**Adding Team Members:**
1. Go to **Team** in the sidebar
2. Click **Add member**
3. Enter their email and choose a role
4. Set an initial password or enable **Invite with a link**. Copy the invitation link to share it directly. If SMTP is configured, WattleDesk also emails the link.

**Roles & Permissions:**
Define what each role can access:
- **View** - Read-only access
- **Edit** - Create and modify records
- **Admin** - Manage the team and daily operations, with read-only settings by default
- **Owner** - Manage permissions, API keys and workspace settings

**Custom Roles:**
Create roles tailored to your workflow (e.g., "Accountant" with access only to invoices and banking).`,
      },
    ],
  },
  {
    id: 'faq',
    title: 'FAQ',
    icon: <HelpCircle className="h-4 w-4" />,
    articles: [
      {
        id: 'reset-password',
        title: 'How do I reset my password?',
        content: `If you've forgotten your password:

1. Go to the login page
2. Click "Forgot password?"
3. Enter your email address
4. Check your inbox for a reset link
5. Click the link and enter a new password

**Note:** The reset link expires after 30 minutes. If it expires, request a new one.

If you're already signed in, open your avatar and choose **My profile** to change your password.`,
      },
      {
        id: 'add-team',
        title: 'How do I add team members?',
        content: `To add team members:

1. Go to **Team** in the sidebar
2. Click **Add member**
3. Enter their email address
4. Select their role (determines permissions)
5. Enable **Invite with a link** and click **Create invitation**

Copy and share the link directly. It expires after 72 hours. If SMTP is configured, the link is also emailed. You can instead set an initial password with **Create member**.

**Permissions:**
Team members can only see what their role allows. Configure roles in **Roles** settings.`,
      },
      {
        id: 'export-data',
        title: 'How do I export data?',
        content: `You can export data from most list pages:

**Exporting:**
1. Go to the list (Clients, Jobs, Invoices, etc.)
2. Apply any filters you want
3. Select rows, or leave them unchecked to include **all matching records**.
4. Choose **CSV** to download the visible columns. For invoices, select rows and choose **Download PDF** for a combined document.

**Available Exports:**
- Client list
- Job list
- Invoice list
- Payment history
- Inventory items
- Asset register

**Reports:**
Use **Export CSV** on a report or choose **Print** to save a PDF through your browser.`,
      },
      {
        id: 'invoice-numbering',
        title: 'How do I change invoice numbering?',
        content: `To customize invoice numbers:

1. Go to **Settings**
2. Click the **Invoicing** tab
3. Update:
   - **Prefix** - Text before the number (e.g., "INV-")
   - **Next Number** - The next invoice number to use

**Example:**
With prefix "INV-" and next number 1001, your next invoice will be "INV-1001".

**Note:** You can only increase the next number, not decrease it, to prevent duplicate invoice numbers.`,
      },
      {
        id: 'trading-names',
        title: 'How do I set up multiple trading names?',
        content: `If your business operates under multiple names:

1. Go to **Settings**
2. Click the **Trading Names** tab
3. Click **Add Trading Name**
4. Enter the name and bank details
5. Set one as default

**Using Trading Names:**
- Assign trading names to jobs
- Invoices show the trading name's details
- Bank details appear on printed invoices

**Per-Name Banking:**
Each trading name can have its own BSB, account number, and PayPal address for receiving payments.`,
      },
      {
        id: 'locations',
        title: 'How do I manage multiple locations?',
        content: `For businesses with multiple sites:

1. Go to **Locations** in the sidebar
2. Click **New Location**
3. Enter address and contact details
4. Add location-specific contacts

**Using Locations:**
- Assign clients to locations
- Assign jobs to locations
- Assign assets to locations
- Filter lists by location

Locations help you organize work geographically.`,
      },
    ],
  },
];

export default function Docs() {
  const [searchQuery, setSearchQuery] = useState('');
  const [params,setParams] = useSearchParams();
  const articleId = params.get('article') || 'welcome';

  const filteredSections = docSections
    .map((section) => ({
      ...section,
      articles: section.articles.filter(
        (article) =>
          article.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          article.content.toLowerCase().includes(searchQuery.toLowerCase())
      ),
    }))
    .filter((section) => section.articles.length > 0);

  const section = docSections.find(s=>s.articles.some(a=>a.id===articleId)) || docSections[0];
  const currentArticle = section.articles.find(a=>a.id===articleId) || section.articles[0];

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      {/* Sidebar */}
      <div className="panel lg:sticky lg:top-20">
        <div className="p-4 border-b">
          <h1 className="mb-3">Help & docs</h1>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search docs"
              placeholder="Search docs..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        <ScrollArea className="h-44 lg:h-[calc(100dvh-16rem)]">
          <div className="p-2">
            {!filteredSections.length && <p className="p-3 text-muted-foreground">No matching articles.</p>}
            <Accordion type="multiple" defaultValue={docSections.map(s=>s.id)}>
              {filteredSections.map((section) => (
                <AccordionItem key={section.id} value={section.id} className="border-none">
                  <AccordionTrigger className="py-2 px-2 hover:bg-muted rounded-md hover:no-underline">
                    <div className="flex items-center gap-2">
                      {section.icon}
                      <span className="text-sm font-medium">{section.title}</span>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="pb-0">
                    <div className="ml-6 space-y-1">
                      {section.articles.map((article) => (
                        <button
                          key={article.id}
                          aria-current={article.id===currentArticle.id ? 'page':undefined}
                          onClick={()=>{
                            setParams({article:article.id});
                            document.getElementById('help-article')?.focus();
                          }}
                          className={cn(
                            'w-full text-left text-sm py-1.5 px-2 rounded-md transition-colors',
                            currentArticle.id === article.id
                              ? 'bg-primary text-primary-foreground'
                              : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                          )}
                        >
                          {article.title}
                        </button>
                      ))}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </ScrollArea>
      </div>

      {/* Content */}
      <article id="help-article" tabIndex={-1} className="panel scroll-mt-20 p-5 sm:p-8">
            <div className="flex items-center gap-2 text-sm text-muted-foreground mb-4">
              <span>
                {section.title}
              </span>
              <ChevronRight className="h-4 w-4" />
              <span className="text-foreground">{currentArticle.title}</span>
            </div>
            <h2 className="mb-6 text-xl font-semibold">{currentArticle.title}</h2>
            <div className="max-w-prose space-y-4 break-words leading-7 [&_li]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
              <Markdown>{currentArticle.content}</Markdown>
            </div>
      </article>
    </div>
  );
}
