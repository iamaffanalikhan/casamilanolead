# Casa Milano Lead Desk

**Live app:** https://iamaffanalikhan.github.io/casa-milano-leads/

Lead management and quotation ticketing for Casa Milano: logins per employee, lead tickets with stages and history,
file uploads, follow-up tracking, pipeline board and a manager dashboard.

## How the live version is built (free)
| Part | Where | Notes |
|---|---|---|
| Web app (`docs/`) | GitHub Pages | Static HTML/JS, no build step. Settings in `docs/config.js`. |
| Database, logins, files | Supabase (free plan) | Postgres + Auth + Storage. Schema, security rules and functions in `supabase/`. |

Security lives in the database (row-level security), not in the browser: sales users only read/edit their own and unassigned
leads, *Accounts* users are read-only, only admins can create users or reset passwords. The key in `config.js` is the
public "publishable" key and is safe to expose. Customer data is **not** stored in this repository.

Roles: **Admin** (everything + users) · **Manager** (all leads) · **Sales** (own + unassigned) · **Accounts** (view only).
Login ID = employee number; first login forces a password change.

**Supabase free plan note:** a free project is paused after about a week with no activity; daily use keeps it awake.
Upgrade to Supabase Pro if you need backups and no pausing.

---

## Alternative: self-hosted server version
The `src/` + `public/` folders are a standalone Node.js version (SQLite, own logins, Outlook/Graph email intake) that can run
on an office PC or server instead of Supabase. Instructions below.


A standalone lead management and quotation ticketing system for Casa Milano. You create a username and password for each person. They log in from any browser (PC or phone) to log leads, update them, upload quotations, drawings and photos, and track follow-ups. You don't need Microsoft 365, Claude or any other account.

## What it does

| | |
|---|---|
| **Logins** | You (admin) create users and hand out a temporary password. Everyone must set their own password at first login. 8 wrong attempts lock that login out for 15 minutes. |
| **Roles** | **Sales**: sees their own and unassigned leads (admin can let them *view* all) and edits only their own. **Manager**: sees and edits all leads, bulk-assigns, sees the whole team's dashboard. **Admin**: everything, plus users, settings, import and delete. |
| **Lead tickets** | Each lead gets an ID (`CM-L-00001` …) and moves through New → Contacted → Quoted → Follow-up → Negotiation → Won or Lost. Marking a lead Lost requires a reason. The close date is stamped automatically. |
| **Activity log** | Every change ("Stage: Contacted → Quoted", "Sales owner: Ziad → Juhi") and every note is saved with the person's name and the time. Nothing is lost. |
| **Files** | Upload quotations, PDFs, drawings (DWG/DXF), photos, Excel/Word and ZIP files, up to 25 MB each. Drag and drop works. PDFs and images open in the browser. |
| **Follow-ups** | Each lead has a next follow-up date. *Follow-ups due* shows everything due today or overdue, and the menu badge shows the count. A quotation automatically sets a follow-up 3 days later. |
| **Pipeline board** | Drag cards between stages (Kanban). |
| **Dashboard** | Totals, win rate, pipeline value, overdue follow-ups, leads per month, by salesperson, by source (landline / WhatsApp / email), by division, and lost reasons. |
| **Quotation emails → leads** | Quotation emails with a PDF create a lead, or update the client's open lead to *Quoted*, with the quote number and the PDF attached. This works through Outlook (Microsoft 365) or a webhook. |
| **Daily reminder email** | At 08:30, each salesperson gets an email listing their due follow-ups. This needs the Outlook connection. |
| **Import / export** | Your existing 346 leads load automatically on first start. You can export any list to CSV (opens in Excel) and import more leads from CSV. |

---

## 1. Run it on a Windows PC or server (simplest)

1. Install **Node.js 22 LTS or newer** from https://nodejs.org (accept the defaults).
2. Unzip this folder, for example to `C:\LeadDesk`.
3. **Before the first start:** put `leads.csv` and `staff.csv` (from the Lead Tracker conversion) in the `seed` folder, and fill in each person's work email in `staff.csv`. These files are kept out of GitHub on purpose, because they hold customer phone numbers. You can also add emails later on the *Users* page.
4. Double-click **`START-WINDOWS.bat`**. The first start:
   - creates the database in `storage\`
   - imports the 346 leads from your Excel tracker
   - creates a login for the admin and for each of the 18 salespeople
   - writes all usernames and temporary passwords to **`storage\initial-logins.csv`**
5. Open **http://localhost:3000** and log in as `admin` with the password shown in the window (or in that CSV). Set your own password.
6. **Hand out the logins** from `storage\initial-logins.csv`, then **delete that file**.

**So other people in the office can open it:** they browse to `http://<that-PC's-IP>:3000` (find the IP with `ipconfig`). Allow port 3000 in Windows Firewall when Windows asks. The PC has to stay on.
**To keep it running after a restart:** ask IT to run it as a service (for example with NSSM: `nssm install LeadDesk "C:\Program Files\nodejs\node.exe" "C:\LeadDesk\src\server.js"`).

## 2. Or put it online (open from anywhere, including phones outside the office)

Any host that runs Node.js or Docker and has a **persistent disk** will work.

- **Render.com:** New → Web Service → upload this folder to a private GitHub repo and connect it. Build command: `npm install`. Start command: `npm start`. Add a **Disk** mounted at `/data`, and set the environment variables `DATA_DIR=/data COOKIE_SECURE=1 TRUST_PROXY=1 INTERNAL_DOMAINS=… ADMIN_PASSWORD=…`.
- **Railway / Fly.io / a company VM:** use the included `Dockerfile` and mount a volume at `/data`.
- **Company server behind IIS or nginx:** run `npm start` and reverse-proxy HTTPS to port 3000. Set `COOKIE_SECURE=1` and `TRUST_PROXY=1`.

Always use **HTTPS** when it's on the internet. Render and Railway give you HTTPS automatically.

## 3. Settings (`.env`)

Copy `.env.example` to `.env` and edit it. The important settings are:
- `INTERNAL_DOMAINS`: your email domains, so that colleagues on CC are never mistaken for clients.
- `ADMIN_PASSWORD`: the first admin password (only used on the very first start).
- `DATA_DIR`: where the database and files are stored. **Back this folder up daily.** It holds everything: `leads.db` plus `uploads\`.

## 4. Linking Outlook: quotation emails create leads automatically

Choose **one** of these options.

### Option A — Outlook connection (recommended, fully automatic)
Ask IT to do these four things once:
1. **Intake mailbox:** create a shared mailbox, for example `crm-intake@casamilano.ae`.
2. **Exchange mail-flow rule:** if the sender is in the *Casa Milano Sales* group, **and** the subject contains `Quotation`, `QTN` or `Quote`, **and** an attachment matches `.pdf` → **Bcc** `crm-intake@…`.
   This covers every salesperson's own mailbox, including people who join later.
3. **App registration** (Entra ID → App registrations → New):
   - API permissions → Microsoft Graph → **Application** → `Mail.Read` and `Mail.Send` → *Grant admin consent*.
   - Certificates & secrets → New client secret.
   - Restrict the app to the intake mailbox only (Exchange PowerShell):
     `New-ApplicationAccessPolicy -AppId <client-id> -PolicyScopeGroupId crm-intake@casamilano.ae -AccessRight RestrictAccess -Description "Lead Desk"`
4. Put the values in `.env`:
   ```
   GRAPH_TENANT_ID=…   GRAPH_CLIENT_ID=…   GRAPH_CLIENT_SECRET=…
   GRAPH_MAILBOXES=crm-intake@casamilano.ae
   GRAPH_FOLDER=inbox
   DIGEST_FROM_MAILBOX=crm-intake@casamilano.ae
   ```
   Restart the app. *Settings → Outlook connection* should show **Connected**, and the *Check mailboxes now* button runs a check straight away.

Without the Exchange rule, you can instead list every salesperson's mailbox in `GRAPH_MAILBOXES` and set `GRAPH_FOLDER=sentitems`. In that case, the access policy group must contain those mailboxes.

### Option B — Webhook
Any tool that can send an HTTP POST (Power Automate's HTTP action, Zapier, a script) can create leads:
```
POST https://<your-address>/api/intake/quotation
X-Api-Key: <key from Settings>
{ "from": "ziad@casamilano.ae", "to": ["client@company.com"], "subject": "Quotation | CMQ-24518 | Villa 12",
  "attachments": [ { "name": "CMQ-24518.pdf", "contentBase64": "…" } ] }
```

### How emails are matched
- The **client** is the first recipient who isn't on your company domains.
- The **salesperson** is the sender, matched by the email on their user account. This is why every user needs an email.
- If the client already has an **open** lead (matched by email), that lead becomes *Quoted*, its quote count goes up and the PDF is attached. Otherwise, a new lead is created with the client's name taken from their email address, and the salesperson completes the name, phone and value.
- **Quotation number:** use the subject format `Quotation | <Quote No> | <Client/Project>`, for example `Quotation | CMQ-24518 | Al Habtoor Villa`. Codes like `QTN-1234` or `CMQ-24518` anywhere in the subject are picked up too.
- The same email is never counted twice.

## 5. Day-to-day rules for the team
1. Every enquiry (call, WhatsApp, walk-in) → **+ New lead**, assigned to a salesperson.
2. Every open lead must have a **Next follow-up** date. Post an update after each call and move the date.
3. Send quotations with the subject format above, with the PDF attached. The system logs them on its own.
4. Close every lead as **Won** (with the final value) or **Lost** (with a reason). Never leave it hanging.
5. Managers check the **Dashboard** and **Follow-ups due** daily.

## Technical notes
- Node.js 22+ and Express, using Node's built-in SQLite (one file, `storage/leads.db`), so there is no separate database server. Dependencies: `express`, `bcryptjs`, `multer`.
- Passwords are hashed with bcrypt. Session cookies are HttpOnly and SameSite. The API rejects cross-site requests. There are file-type checks on upload, and files are only downloadable by users who can see the lead.
- **Backup:** copy the whole `storage` folder (stop the app first, or copy `leads.db`, `leads.db-wal` and `uploads` together).
- Code layout: `src/server.js` (routes), `src/leads.js` (rules and email intake), `src/graph.js` (Outlook), `src/seed.js` (first-run import), `public/` (the web pages).
