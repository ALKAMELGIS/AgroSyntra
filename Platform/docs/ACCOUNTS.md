# Accounts and SaaS

How a customer goes from sign-up to a paying farm, and how the platform owner runs the accounts.

## The customer's path

1. **Sign up** (`/register`): name, e-mail, password, or **Continue with Google**. No farm name here.
2. **Verify** the e-mail (link sent at sign-up).
3. **Your farm** (`/welcome`): farm name, country, crops.
4. **First field**: draw it on the map or import a file (or later).
5. **14-day trial** of the Professional plan starts at sign-up, no card. Settings: `trial_days` (0 = no trial),
   `trial_plan_code`, `trial_credits` (Owner console ▸ Settings and keys).
6. **Invite the team** (Team page; roles owner, admin, agronomist, operator, viewer).
7. **Choose a plan** (Billing). If the trial ends without one, the farm moves to `default_plan_code` (Free) with all
   its fields and data.

E-mails (Backend `services/lifecycle.py`, run every hour by the API): trial reminders 7 days, 2 days and on the last
day; failed payment on days 1, 3 and 7, then the farm moves to Free after `GRACE_DAYS` (nothing is deleted).
They need the e-mail server (Owner console ▸ Settings and keys ▸ E-mail).

## Owner console (`/admin`)

- **Overview**: monthly revenue, paying farms, trials (and how many end this week), failed payments, sign-ups;
  sign-ups per day; **Needs you today** (failed payments, trials ending in 3 days, farms at 90 % of their area,
  farms waiting for deletion) with the action on the line.
- **Accounts**: every farm, search by farm, person or e-mail; filters. A row opens the **drawer**: usage against the
  plan, change plan, extend trial, add credits, sign in as owner, send password reset, export fields, suspend,
  delete (30-day grace, cancellable), people, history.
- **Sign in as owner**: 30 minutes, written to the audit log, and the owner is e-mailed. A yellow strip shows on every
  page with "Back to the console".
- **Support staff**: Users ▸ set `platform_role` to `support`. They see Overview and Accounts and can sign in as an
  owner or send a password reset; no money, no trials, no deletion, no settings.

## Two-step sign-in

Settings ▸ Account ▸ Two-step sign-in: scan the QR code with an authenticator app, type the 6 digits. Sign-in then
asks for the code. Codes follow RFC 6238 (checked against its published test values).

## Continue with Google (one-time setup)

1. Google Cloud console ▸ APIs and services ▸ Credentials ▸ Create credentials ▸ OAuth client ID ▸ Web application.
2. Authorised JavaScript origins: the site's address (for example `https://agrosyntra.app`, and
   `https://alkamelgis.github.io` for the public copy).
3. Copy the client ID (ends in `.apps.googleusercontent.com`; it is public, not a secret).
4. Owner console ▸ Settings and keys ▸ `google_client_id`: paste it as a JSON string (with quotes), Save.

The button then appears on the sign-in and sign-up pages. The server checks each Google token with Google and that it
was issued for this client ID; a new Google user gets a farm on the trial, an existing e-mail is linked to Google.
