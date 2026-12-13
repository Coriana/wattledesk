# WattleDesk

WattleDesk is a self-hosted workspace for service businesses. Keep clients and contacts together, track jobs, time and equipment, then invoice the work and reconcile payments. Your records live in a local SQLite database.

## Stack

- React 18 + Vite + TypeScript
- Tailwind CSS + shadcn/ui
- Express 5 + SQLite (better-sqlite3)

## Requirements

- Node.js 20 or newer and npm, or Docker with the Compose plugin

## Run with Docker

```sh
git clone https://github.com/Coriana/wattledesk.git
cd wattledesk
umask 077
test -f .env || printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)" > .env
docker compose up -d --build --wait
```

Open [WattleDesk](http://localhost:18101) and set the owner password. The database and uploaded files are stored under `./data`. For deployment options, see [`.env.example`](.env.example).

### Upgrading an existing workspace

Keep the existing `.env` and database directory. If you moved the checkout, set `DATA_DIR` to the absolute path of the original `data` directory. Uploads default to `DATA_DIR/uploads`; set `UPLOADS_DIR` if your files are in `server/uploads` or another directory. Stop the previous app before starting WattleDesk on the same database. The first startup migrates existing contacts and billing settings.

To keep an existing address, set `APP_PORT` to the original port and set `APP_URL` and `CORS_ORIGIN` to the URL you open in the browser. For a separate instance with named volumes, see [Isolated Docker workspace](#isolated-docker-workspace).

## Local setup

1) Install dependencies

```sh
npm ci
```

2) Create `.env.local`

```sh
# API
VITE_API_URL=http://localhost:3001/api
API_PORT=3001
DATABASE_PATH=./data/app.db
JWT_SECRET=your-secret-key
CORS_ORIGIN=http://localhost:8080
APP_URL=http://localhost:8080

# SMTP (optional - for sending invoices/invites via email)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
SMTP_FROM=your-email@gmail.com
```

3) Export the settings for the API and start the development servers (frontend + backend)

```sh
set -a
. ./.env.local
set +a
npm run dev
```

Frontend: http://localhost:8080
Backend API: http://localhost:3001/api

## Isolated Docker workspace

Use `compose.ui.yml` to run a separate instance on [127.0.0.1:18102](http://127.0.0.1:18102). It has its own Docker volumes for SQLite and uploads. If upgrading an existing isolated instance, use `docker compose -p client-flow-ui -f compose.ui.yml` for each command to keep its original volumes and reuse its `.env.ui.local`. For a new workspace:

```sh
umask 077
test -f .env.ui.local || printf 'JWT_SECRET=%s\nAPP_URL=http://127.0.0.1:18102\nCORS_ORIGIN=http://127.0.0.1:18102\n' "$(openssl rand -hex 32)" > .env.ui.local
docker compose -f compose.ui.yml up -d --build --wait
curl -fsS http://127.0.0.1:18102/api/health
```

Use `docker compose -f compose.ui.yml stop` to stop it and `docker compose -f compose.ui.yml start` to resume. Add the optional SMTP variables to `.env.ui.local` and set `APP_URL` to the address recipients will open for invitations and password resets. Apply changes with `docker compose -f compose.ui.yml up -d --wait`.

## Default login

- Email: `admin@localhost`
- On a fresh database, open the login page and set the initial owner's password (at least 8 characters).
- Under **Team → Add member**, set an initial password or choose **Invite with a link**. You can copy the link even when SMTP is unavailable.

## Scripts

```sh
npm run dev           # Start both servers
npm run dev:client    # Vite dev server only
npm run dev:server    # API server only
npm run build         # Production build
npm run build:dev     # Development build
npm run lint          # ESLint
npm run typecheck     # Check server types
npm run test:run      # Run the server integration suite with Vitest
npm run test:browser  # Exercise the built frontend in Chrome (see below)
npm run preview       # Preview production build
npm run db:reset      # Reset SQLite database
```

For browser tests, build with `VITE_API_URL=/api npm run build` and run `npm run test:browser`. The suite uses Chrome, or set `CHROME_BIN` to a Chromium executable. It serves `dist/` on a random loopback port with a temporary SQLite database and no outgoing email.

## Email setup (optional)

To send invoices and team invites via email, configure SMTP in `.env.local`:

- For Gmail: Use an [App Password](https://support.google.com/accounts/answer/185833) (not your regular password)
- For other providers: Use your SMTP credentials
- If SMTP is not configured, email features will show warnings but the app will still work

## Features

### Everyday workflows

- **Today:** Open the invoices, issues and low-stock previews, review top active jobs by amount paid, or narrow recent activity by record type.
- **Search:** Use Ctrl+K (⌘K on Mac) or **Search** on mobile. Partial names and numbers work, including a client's name to find their invoices.
- **Invoices:** Select up to 100 across pages for a combined PDF, CSV, bulk email or draft status changes. **Select page** only toggles the visible page. Changing filters or search starts a new selection.
- **Payments:** Income and net reflect money received, excluding transfers of existing client credit. When recording a receipt, review the suggested credit and cash amounts; enter zero credit to skip it.

### Activity Logging

All changes to key business entities are automatically logged:
- **Tracked tables:** clients, jobs, invoices, estimates, payments, expenses, timesheets, inventory_items, purchases, assets, vendors, locations, profiles, company_settings
- **Logged actions:** created, updated, deleted
- **Stored data:** old values (for updates/deletes), new values (for creates/updates), entity name, user who made the change
- **Source tracking:** logs whether changes came from the browser UI or external API
- **API key attribution:** API-sourced changes show which API key was used
- View the activity log at `/activity-log` with filtering by source (Browser/API)

### External API

Programmatic access for integrations and AI tools:
- **API Keys:** Create and manage API keys at `/api-keys`
- **Scoped access:** Limit keys to specific resources (clients, jobs, invoices, etc.)
- **Request logging:** All API requests are logged with method, endpoint, status, duration, and IP address
- **Per-key usage:** View request logs filtered by specific API key
- See the [API examples](api-examples.md), [OpenAPI spec](openapi.yaml) and [MCP server](mcp-server/README.md).

### Reports

11 built-in reports accessible from `/reports`:
- **Profit & Loss** - Accrual by invoice issue date or cash received by payment date. Both views exclude sales tax and count purchase allocations once. Bookmarks and CSV exports include the basis and dates.
- **Job Profitability** - Client, status, net invoiced revenue, write-offs, labour, expenses, purchases, materials, profit and margin per job
- **Aged Receivables** - Outstanding invoices by age
- **Revenue by Client** - Client-wise revenue breakdown
- **Invoice Summary** - Invoice status overview
- **Time by Job** - Timesheet hours by job
- **Inventory Valuation** - Current inventory value
- **Asset Register** - Asset tracking
- **Bank Reconciliation** - Payment reconciliation
- **Vendor Spend** - Spending by vendor
- **GST Summary** - Tax summary

### Backups

The server automatically backs up the SQLite database on startup and on a recurring interval, using better-sqlite3's online backup API (safe to run while the app is live):

- Backups are written to `BACKUP_DIR` (default `data/backups`, already gitignored) as `app-YYYYMMDD-HHmmss.db`
- Runs every `BACKUP_INTERVAL_HOURS` (default `24`); set to `0` to disable
- Only the newest `BACKUP_RETENTION` backups are kept (default `7`); older ones are deleted automatically
- A backup failure is logged but never crashes the server

Configure these in `.env.local` if you want different values - see `.env.example`.

## Notes

- The local database file lives at `data/app.db` and is gitignored.
- Server integration tests use isolated temporary databases.
