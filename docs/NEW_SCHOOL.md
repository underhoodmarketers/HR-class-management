# Setting up a new school

Each school gets its own copy of this app: its own Vercel project, its own
Postgres database and (optionally) its own Stripe account. The code is the
same for every school; everything school-specific lives in its database
(set up through `/setup` and Admin → Settings) or in the environment
variables below.

## 1. Database

Create an empty Postgres database (a new Neon project is easiest), copy its
connection string, then create the tables from the schema:

```sh
DATABASE_URL="<new school's connection string>" npx drizzle-kit push --force
```

Do **not** run the files in `db/migrations/` on a new school's database:
they upgrade Holistic Rhythm's existing database and contain its data
steps. `drizzle-kit push` already creates every table and column.

## 2. Vercel project

Import the GitHub repo as a **new** Vercel project for the school and set
these environment variables (Production):

| Variable | Value |
|---|---|
| `DATABASE_URL` | The new database's connection string |
| `AUTH_SECRET` | A new random secret: `openssl rand -base64 32` |
| `SETUP_TOKEN` | A new random secret: `openssl rand -base64 24` |
| `NEXT_PUBLIC_BASE_URL` | The school's app address, e.g. `https://app.starlightballet.com` |
| `NEXT_PUBLIC_STUDIO_TZ` | Optional default time zone for the setup page, e.g. `America/New_York` |
| `NEXT_PUBLIC_CURRENCY` | Optional default currency for the setup page, e.g. `USD`, `CAD`, `GBP` |
| `NEXT_PUBLIC_LOCALE` | Optional default date and number format, e.g. `en-US`, `en-GB` |
| `CRON_SECRET` | A new random secret (protects the daily jobs) |
| `RESEND_API_KEY` | Resend key for sending email |
| `EMAIL_FROM_ADDRESS` | An address on a domain verified in Resend, e.g. `hello@mail.starlightballet.com`. Without it, email goes out from Holistic Rhythm's address. |

Card payments (optional — only if the school takes cards):

| Variable | Value |
|---|---|
| `STRIPE_SECRET_KEY` | From the **school's own** Stripe account |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Same account |
| `STRIPE_WEBHOOK_SECRET` | From a webhook endpoint pointing at `<NEXT_PUBLIC_BASE_URL>/api/webhooks/stripe` |

The school picks its time zone, currency and format on the setup page and
can change them later in Settings (upcoming classes keep their local times;
prices are not converted).

Deploy, then add the school's domain in Vercel if it has one.

## 3. First-run setup

Send the school's owner this link (keep it private):

```
<NEXT_PUBLIC_BASE_URL>/setup?token=<SETUP_TOKEN>
```

They enter the school's name, contact details, colours, time zone and currency, create their
admin login, add their first studio, pick how customers pay, and get a
starter waiver. The page disappears as soon as the first admin exists.
After that you can remove `SETUP_TOKEN` from Vercel.

The dashboard then shows a checklist: review the waiver, upload the logo,
add class types, packages, classes and instructors.

## 4. Updates

All schools run the same code. When a change needs a database change, run
`npx drizzle-kit push` against each school's database before deploying it,
then redeploy each school's Vercel project (or let Vercel deploy them all
from the `main` branch).
