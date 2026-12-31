# Adding a new school

All schools share **one app** (one Vercel project, one Neon database). Each
school's data lives in its own Postgres schema — Holistic Rhythm's is
`public`, a new school's is `school_<slug>` — so one school can never see
another's customers, classes or money, even if a query forgets a filter.
`platform.schools` maps web addresses to schools.

## Add a school (about 2 minutes)

```sh
# dry run first — shows what it will create
node --env-file=.env scripts/create-school.mjs --slug starlight --name "Starlight Ballet" --domain portal.starlightballet.com
# then for real
node --env-file=.env scripts/create-school.mjs --slug starlight --name "Starlight Ballet" --domain portal.starlightballet.com --yes
```

It creates the school's schema with every table (`db/school-tables.sql`),
registers it, and prints a **one-time setup link**. Send that link privately
to the school's owner. On it they enter the school's name, colours, time zone
and currency, create their admin login, add their first studio and pick how
customers pay. The link stops working once their admin exists.

Options: `--domain` (repeatable) for the school's own address; `--unlisted`
to keep it out of the school finder.

### The school's web address

Either:

- **Their own domain** (e.g. `portal.starlightballet.com`): pass it with
  `--domain`, add it to the Vercel project (Settings → Domains), and have the
  school point a CNAME at Vercel; or
- **A subdomain of the platform address**: with `PLATFORM_HOSTS=myschoolapp.com`
  set in Vercel and a wildcard domain `*.myschoolapp.com` added to the
  project, the school is at `starlight.myschoolapp.com` automatically.

The platform address itself (`PLATFORM_HOSTS`) shows the **school finder** —
this is the address the phone app opens. Its title is `PLATFORM_NAME`.

### Card payments

Each school connects its **own** Stripe account on Admin → Payments → "Connect
your Stripe account" (keys are stored encrypted; the page shows the webhook
address to add in Stripe). A school without keys simply has card payments off.
Holistic Rhythm keeps using the Stripe keys in the Vercel environment.

### Email

All schools send through the platform's Resend account. Emails show the
school's name and replies go to the school's own inbox. The sending address is
`PLATFORM_EMAIL_FROM` (on a domain verified in Resend) unless the school has
its own `email_from_address` in `platform.schools`. Holistic Rhythm keeps
`EMAIL_FROM_ADDRESS`.

## Changing the database later

Every school has the same tables, so a schema change goes to all of them:

1. Change `db/schema.ts` and write the migration in `db/migrations/` —
   unqualified and re-runnable (`ADD COLUMN IF NOT EXISTS`), with no
   Holistic-Rhythm-only data steps.
2. Apply it to every school before deploying:
   `node --env-file=.env scripts/migrate-all.mjs db/migrations/00NN_name.sql --yes`
3. Regenerate what new schools start with: `node scripts/gen-school-tables.mjs`
4. Deploy.

## Daily jobs

The two Vercel cron jobs run once and loop over every active school, each in
its own time zone.

## Environment (Vercel)

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`, `RESEND_API_KEY` | Shared by all schools |
| `PLATFORM_HOSTS` | The platform's own address(es), comma-separated — shows the school finder; `<slug>.<host>` reaches a school |
| `PLATFORM_NAME` | Name shown on the school finder |
| `PLATFORM_EMAIL_FROM` | Default sending address for schools without their own |
| `STRICT_SCHOOL_HOSTS` | `1` = an address that isn't registered shows "School not found" instead of Holistic Rhythm |
| `STRIPE_*`, `EMAIL_FROM_ADDRESS`, `NEXT_PUBLIC_BASE_URL`, `SETUP_TOKEN`, `INSTRUCTOR_MASTER_PASSWORD` | Holistic Rhythm only |

## Local development

`localhost:3000` is Holistic Rhythm (or `DEV_SCHOOL_SLUG`). Other schools are
at `<slug>.localhost:3000`; with `PLATFORM_HOSTS=app.localhost`, the finder is
at `app.localhost:3000` and schools at `<slug>.app.localhost:3000`.
