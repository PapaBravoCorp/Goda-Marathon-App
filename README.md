# GODA Epic Trail Run

Registration and event site for the GODA Epic Trail Run, organised by Godavari
Expedition and G5 Foundation in the Gangapur Backwaters near Nashik.

React 19 + Vite on the front, Supabase (PostgreSQL, Auth, Storage, Edge
Functions) behind it. Deployed on Vercel.

---

## Read this before deploying

**The frontend and the database migrations must go out together.** This build
calls database functions that migrations 0006 to 0008 create. Deploying the
site without running them first breaks registration completely, and the admin
dashboard will refuse every sign-in.

Order:

1. Run the migrations (below).
2. Create an admin account (below).
3. Deploy the frontend.

---

## Local setup

```bash
npm install
cp .env.example .env     # then fill in the two Supabase values
npm run dev
```

Anything prefixed `VITE_` is **inlined into the public JavaScript bundle** by
Vite at build time. Never put a secret there. The Supabase anon key belongs
there and is public by design; the `service_role` key must never appear in this
project at all.

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | ESLint |
| `npm run supabase -- <args>` | Supabase CLI (see below) |

### Supabase CLI

The CLI is a dev dependency (`supabase` in `package.json`), so there is **nothing
to install and no global binary to keep in sync**. Call it through the script and
pass the CLI arguments after `--`:

```bash
npm run supabase -- --version         # works straight after npm install
npm run supabase -- secrets list
npm run supabase -- functions deploy send-bulk-email
```

A bare `supabase ...` only works if the CLI is also installed globally
(`npm install -g supabase`, or `npx supabase ...` for a one-off). Using the
project-local copy means everyone gets version 2.117.0, the version pinned in
`package-lock.json`, rather than whatever happens to be on their machine.

> A fresh clone is not linked to any Supabase project yet, so commands such as
> `secrets`, `functions` and `db push` stop with `Cannot find project ref`. Link
> once first — the ref is the `xxxxxxxx` part of
> `https://xxxxxxxx.supabase.co`, and the CLI asks for the database password:
>
> ```bash
> npm run supabase -- login
> npm run supabase -- link --project-ref xxxxxxxx
> ```
>
> The link target is stored in `supabase/.temp/`, which is gitignored: it is
> per-machine state, not project config.

---

## Database

Migrations are plain SQL in `supabase/migrations/`, numbered and safe to re-run.
Apply them **in order** in the Supabase SQL editor, or with
`npm run supabase -- db push`.

| File | What it does |
| --- | --- |
| `0001_registration_participant_details.sql` | Participant and safety columns |
| `0002_homepage_configurable_content.sql` | Editable hero copy and category perks |
| `0003_past_events.sql` | Past editions table and the media storage bucket |
| `0004_multiple_editions_per_year.sql` | Real foreign key from media to edition |
| `0005_faqs_and_testimonials.sql` | FAQ and testimonial tables |
| `0006_security_lockdown.sql` | **Row Level Security. Not optional.** |
| `0007_registration_rpc.sql` | Server-side registration, pricing and bib numbers |
| `0008_results_and_newsletter.sql` | Real finish times, results switch, newsletter |
| `0009_policy_rebuild.sql` | **Required.** Rebuilds every policy and verifies the result |
| `0010_group_registrations_and_coupons.sql` | Bulk (group) entries and real discount codes |
| `0011_razorpay_payments.sql` | Online payment: reservations with a deadline, `payments` table, settlement functions |
| `0012_cancel_reservation.sql` | Lets a runner release their own unpaid reservation from the payment step |
| `0015_sponsors.sql` | Sponsor logos for the homepage strip and hero partner credit (Admin → Content → Sponsors) |
| `0017_category_bib_series.sql` | A bib number series per category (21 km → 21001–21999), issued by the database; renumbers live entries of upcoming events |
| `0019_category_course_maps.sql` | A GPX course map per category (`event_categories.route_gpx`); lets the media bucket accept GPX files |
| `0020_website_settings.sql` | Admin → Website: header and hero logos, the Register Now effect, the hero's Distances box, the Event Details heading, footer contacts, about line and copyright name, and the homepage Guests of Honour (`featured_guests`) |
| `0022_stats_viewers.sql` | View-only **stats viewer** logins: `stats_viewers`, `can_view_stats()`, `get_reg_stats()` (counts only). Changes nothing existing. Rollback: `supabase/rollbacks/0022_stats_viewers.down.sql` |
| `0025_category_badge.sql` | What the badge on the homepage category cards says (`site_settings.category_badge`): Open with no count (default), the live places-left count, or your own text. Set it in Admin → Website → **Category cards**. 10 or fewer places left always shows the real count. Changes nothing existing. Rollback: `supabase/rollbacks/0025_category_badge.down.sql` |
| `0024_featured_coupon.sql` | One discount code per event shown on the site (`events.featured_coupon_code`): applied automatically on the registration form and priced on the category cards. Set it in Admin → Coupons → **Show on site**. Changes nothing existing. Rollback: `supabase/rollbacks/0024_featured_coupon.down.sql` |
| `0026_coupon_schedule_and_offer_mode.sql` | Offer settings without code changes: a **scheduled change** on any code (`coupons.next_discount_value` / `next_discount_from`, e.g. GODA 20% until 29 Nov, 10% from 30 Nov), and whether the site code is **applied automatically or only shown** with an Apply button (`events.featured_coupon_auto_apply`). Coupon dates now follow India time. Replaces `evaluate_coupon()`; entries already made are not re-priced. Rollback: `supabase/rollbacks/0026_coupon_schedule_and_offer_mode.down.sql` |
| `0023_runner_lookup.sql` | Read-only runner list for stats viewers: `list_registrations_basic()`, with phone and email masked in the database (`mask_phone()`, `mask_email()`). Changes nothing existing. Rollback: `supabase/rollbacks/0023_runner_lookup.down.sql` |
| `0027_drop_legacy_email_constraint.sql` | Already live (6 Nov). Drops the dashboard-made `unique_email_per_event`, which counted cancelled rows and made every retry after a lapsed reservation fail |
| `0028_registration_log.sql` | Already live (6 Nov). **Admin → Activity**: `registration_log`, written by the forms through `log_registration_event()` (public, rate-limited, never raises) and read through `admin_registration_log()` (admins only). Every submit OK/failed with the raw database error, payment outcomes, cancellations. Rollback: `supabase/rollbacks/0028_registration_log.down.sql` |
| `0029_registration_log_match_by_phone.sql` | Already live (6 Nov). Activity: a person who failed and then got in under another email is matched by phone (last 10 digits) and shown as "Got in as …" instead of needing follow-up. Replaces `admin_registration_log()` only |
| `0030_one_email_many_runners.sql` | One email can cover several runners (a parent entering their children). A runner is now the email **together with the name** (`runner_name_key()`): the live unique index, `create_registration()`, `create_group_registration()` and the new details-step check `is_runner_registered()` all compare email + name. Activity's "has an entry" / "needs follow-up" match the name too. Rollback: `supabase/rollbacks/0030_one_email_many_runners.down.sql` (refuses while two live entries share an email) |
| `0031_viewer_field_access.sql` | **Admin → Team**: what each view-only login sees in the Runners tab, set per person with six switches (phone, email, emergency contact, blood group & medical, age & gender, address & club). All off by default; enforced in the database by `list_runners()`, so a switched-off detail never reaches the browser. Also marks a cancelled or pending attempt by a runner who paid in another entry (same name + same email or phone). Replaces the `list_runners()` applied live on 7 Nov from branch `claude/funny-lovelace-9f4mrv` (full phone for every viewer). Changes nothing else. Rollback: `supabase/rollbacks/0031_viewer_field_access.down.sql` |
| `0032_prize_money.sql` | **Admin → Prizes**: the prize money on the homepage band, the category cards and Event Details, edited without code changes. Per edition (`events`): show/hide, the headline purse (empty adds up the cash prizes), the tagline and the groups each prize is paid in. Per category (`event_categories`): cash for 1st–5th place and a non-cash note such as "Gift hampers". The first run fills the current edition in with the Sakal x G5 poster's prizes; a re-run never overwrites them. Run before deploying the matching frontend, which hides prize money until it runs. Rollback: `supabase/rollbacks/0032_prize_money.down.sql` |
| `0033_fast_registration_log.sql` | Already live (7 Dec). Fixes **Admin → Activity** failing with "canceling statement due to statement timeout": `admin_registration_log()` checked each log row against every entry one at a time (10.5 s at 682 rows, limit 8 s). It now matches all rows in one pass (0.07 s), with the same rules and the same output. Replaces `admin_registration_log()` only. Rollback: `supabase/rollbacks/0033_fast_registration_log.down.sql` |
| `0034_site_health.sql` | Already live (7 Dec, 22:13 IST). **Admin → Health** and the five-minute health checks (see *Health checks* below): `site_errors` + `log_site_error()` (public, rate-limited, never raises) for errors in visitors' browsers; `health_settings`, `health_runs`, `health_checks`, `health_state`, `health_alerts`; `health_db_checks()`, `record_health_run()`, `health_invoke()` and `health_watchdog()`, scheduled with pg_cron. Also **Admin → Activity**: each row now says what entry the person has (`live_entry_status` PAID / PENDING, `live_entry_due_at`, `live_entry_bib`; a paid entry is preferred), where "Has an entry now" also covered unpaid reservations. Deploy the edge function `health-check` with it. Rollback: `supabase/rollbacks/0034_site_health.down.sql` |
| `0036_entry_channel.sql` | Already live (13 Dec, 23:50 IST). **Paid via Website / Offline** on every entry and group (`registrations.entry_channel`, `registration_groups.entry_channel`). Website = Razorpay, or a code that made the entry free; Offline = paid to the organisers another way. A fee-bearing entry marked PAID without a Razorpay `pay_...` id (Mark Paid, the status toggle, group Mark Paid, an entry added by hand) is tagged Offline automatically by `_tag_offline_payment()`; change it in Edit Registration → Paid Via. Existing entries tagged by the same rule on the first run. `get_registration_groups()` returns the tag. Admin: Offline badge, Website/Offline filter, offline total under Confirmed Revenue, "Paid Via" column in the CSV export. Rollback: `supabase/rollbacks/0036_entry_channel.down.sql` |
| `0037_race_results.sql` | Official race results (`race_results`, one row per event and bib, as the timing partner issued them) for **/results** and the finisher certificates at **/results/&lt;bib&gt;**. Replaces 0008's `get_published_results()`, which read finish times from `registrations`; entries are no longer involved, so on-the-spot runners have results too. Nothing is public until `events.results_published` is true (how to load, publish and take down is in the file's header). Rollback: `supabase/rollbacks/0037_race_results.down.sql` |
| `0038_results_follow_registrations.sql` | The name on **/results** and the certificate follows the paid registration with the same bib, so a correction in Admin → Registrations shows up there by itself. On-the-spot runners without a registration, and names that differ only in capitals, keep the timing partner's. Times, ranks and distances never come from a registration. Replaces `get_published_results()` only. Rollback: `supabase/rollbacks/0038_results_follow_registrations.down.sql` |
| `0039_certificate_lock.sql` | A finisher certificate opens only with the bib and the last 4 digits of the runner's phone (`open_certificate()`): the paid registration's number, or `race_results.phone_last4` when an organiser has set one (runners without a registration). Five wrong tries close a bib for the rest of the hour. The results list stays public. Rollback: `supabase/rollbacks/0039_certificate_lock.down.sql` |
| `0040_category_results.sql` | Results by gender and age group: `get_published_results()` also returns gender, age group (Up to 39 / 40 & above) and the ranks within them, as the timing partner issued them. **/results** shows the first three overall and in each group per distance; everyone else searches by bib or name for their full result. The Privacy Policy and Terms say so from the same release. Rollback: `supabase/rollbacks/0040_category_results.down.sql` |
| `0041_photo_albums.sql` | The **/photos** page's albums (`photo_albums`: Google Drive folder ids, tab names and order) and its on/off switch (`site_settings.photos_page_enabled`), both edited in Admin → Photos. Seeds the three GODA 2026 albums. Additive: until it runs, the page is on with those albums built in. Rollback: `supabase/rollbacks/0041_photo_albums.down.sql` |

0009 is not optional. 0006 removed the old permissive policies by name, which
missed allow-all policies that had been created outside these migrations. It
reported success while `events`, `event_categories` and `event_schedule` were
still writable with the public key. 0009 drops every policy on the managed
tables, rebuilds them from one known state, revokes the write grants from the
`anon` role as a second independent layer, and then refuses to finish unless no
anonymous write path remains.

### What 0006 and 0009 fix

Before it, every table was readable and writable with the anon key — the key
that ships inside the JavaScript bundle. Demonstrated against the live project
with nothing but that key: reading every participant record (names, emails,
dates of birth, phone numbers, blood groups, emergency contacts, medical notes,
addresses), and updating and deleting those rows.

After it: content tables are world-readable and admin-writable, registrations
are admin-only, and the public writes them through a validating function.

### Create the first admin

1. Supabase dashboard → **Authentication → Users → Add user**. Real address,
   strong password, tick **Auto Confirm User**.
2. Copy the new user's UUID.
3. In the SQL editor:

   ```sql
   insert into public.admin_users (user_id, email, note)
   values ('<uuid>', 'you@example.com', 'primary admin');
   ```

4. Sign in at `/admin`.

While you are in Authentication settings, turn **off** public sign-ups:
**Sign In / Providers → User Signups → Allow new users to sign up** (and keep
**Allow anonymous sign-ins** off), then **Save changes**. Leave the Email
provider itself enabled; admin and viewer logins use it. Nothing here needs
public sign-ups (runners never use Supabase Auth), leaving them on lets strangers
create accounts on your project, and **Add user** keeps working without them.

### Stats viewers (view-only team logins)

A stats viewer signs in at `/admin` and gets two read-only tabs (needs
migrations 0022, 0023 and 0031):

- **Stats**: entry counts by discount code, category, payment status and day,
  plus a CSV of those totals.
- **Runners**: one row per entry, every status, with name, category,
  individual/group (and group name), payment status, amount paid, coupon code,
  Razorpay payment ID, registered at, bib, T-shirt size and city. Searchable by
  name, phone and Razorpay ID (and email when it is switched on); filterable by
  category and payment status; CSV of exactly the columns on screen. A status
  key above the list says what PAID, PENDING, CANCELLED and REFUNDED mean.

  **What else each viewer sees is set per person in Admin → Team** (0031).
  Six switches, all off for a new viewer:

  | Switch | On | Off |
  | --- | --- | --- |
  | Phone | full number, tap to call | last 4 digits |
  | Email | full address | first 2 characters + domain |
  | Emergency contact | name and number | not sent |
  | Blood group & medical | blood group, medical condition yes/no, allergies | not sent |
  | Age & gender | age on race day, gender | not sent |
  | Address & club | state, pincode, running club | not sent |

  The database applies the switches (`list_runners()`), so a switched-off
  detail never reaches that person's browser, and the date of birth is never
  sent at all. A switch takes effect on the viewer's next Refresh. The privacy
  policy shares medical details with the race-day medical team only, so leave
  that switch off for anyone else.

  A CANCELLED or PENDING row marked **Registered: 10K · bib 10005** is an
  earlier attempt by a runner who paid in that other entry: same name, and the
  same email or phone. The name has to match because one email or phone can
  cover a whole family (0030).

  **Amount paid** is what the runner was charged, after any coupon, and only
  for PAID entries. It never follows the category's current price. A solo
  entry paid through Razorpay shows the amount on its payment record, less any
  partial refund. A group pays once, so each member shows their own share of
  that payment; the shares add up to it. An entry an admin marked as paid
  shows its own price after the coupon, as fixed when it was made.

They are not admins, cannot change anything, and have no access to any table:
both tabs come from database functions that check access themselves.

Never add a viewer to `admin_users`: every row there is a full admin.

**Add a viewer**

1. Supabase dashboard → **Authentication → Users → Add user → Create new
   user**. Their email, a strong password, tick **Auto Confirm User**. Give them
   the password privately.
2. In the SQL editor (by email, so there is no UUID to copy):

   ```sql
   insert into public.stats_viewers (user_id, name)
   select id, 'Akash' from auth.users where email = 'akash@example.com'
   returning user_id, name;
   ```

   One row back means done. No rows means no user has that email.
3. In **Admin → Team**, switch on what they should see. Everything starts off.
4. They sign in at `/admin`.

**Deactivate a viewer** (keeps the record of who had access): switch off
**Can sign in** on their card in Admin → Team, or in the SQL editor:

```sql
update public.stats_viewers set active = false
where user_id = (select id from auth.users where email = 'akash@example.com')
returning user_id, name, active;
```

Access stops at once: the database refuses their next request, so an open Stats
page shows "no longer has access" within a minute and the Runners tab on its
next Refresh, and the login is signed out at the next reload.
Set `active = true` the same way to restore access.

**Remove a viewer completely**: delete the user under Authentication → Users.
Their `stats_viewers` row goes with it.

**Who has access**

Admin → Team lists every viewer with their switches, last sign-in and who
last changed them. Or in the SQL editor:

```sql
select u.email, v.name, v.active,
       v.show_phone, v.show_email, v.show_emergency_contact,
       v.show_medical, v.show_age_gender, v.show_address_club,
       v.updated_at, v.created_at
from public.stats_viewers v
join auth.users u on u.id = v.user_id
order by v.created_at;
```

**Rolling back**: in the SQL editor, run
`supabase/rollbacks/0031_viewer_field_access.down.sql` to remove the per-viewer
switches (viewers go back to the masked list from 0023, and the switches are
forgotten). `supabase/rollbacks/0023_runner_lookup.down.sql` then removes the
Runners tab's data (the Stats tab keeps working). To remove viewers entirely,
run those first and then `supabase/rollbacks/0022_stats_viewers.down.sql`. Each
drops only what its migration added; admins are unaffected.

### Database tests

```bash
bash supabase/tests/run-db-tests.sh
```

Runs on a throwaway local PostgreSQL and never touches Supabase. It applies
`supabase/tests/bootstrap.sql` (stand-ins for Supabase's auth, storage and
roles), then every migration in order, so the tests see the real `is_admin()`
and the real policies. Then it runs each `*.test.sql` (shared setup in
`helpers.sql` / `cleanup.sql`), checks that every migration with a rollback
script can be re-run, rolls them back newest first, and re-applies them. Needs
PostgreSQL 15+ (`initdb`, `pg_ctl`, `psql`); set `PG_BIN` to their folder if
they are not on `PATH`.

After applying 0022 and 0023 and adding a viewer, check the live project with
that viewer's login. It covers the stats, the runner list's columns and masking,
the empty table reads and the send-bulk-email 403. It is read-only and sends
nothing:

```bash
VIEWER_EMAIL=akash@example.com VIEWER_PASSWORD='...' node supabase/tests/stats-viewer-live-check.mjs
```

In PowerShell: `$env:VIEWER_EMAIL='...'; $env:VIEWER_PASSWORD='...'; node supabase/tests/stats-viewer-live-check.mjs`

---

## Email

The admin Email tab calls an edge function that previously did not exist, so
every send was logged as failed and no participant ever received anything. It
now lives in `supabase/functions/send-bulk-email/`.

```bash
npm run supabase -- secrets set RESEND_API_KEY=re_xxx MAIL_FROM="GODA Trail Run <noreply@yourdomain.com>"
npm run supabase -- functions deploy send-bulk-email
```

Verify the sending domain with your mail provider first, or everything lands in
spam. Until the secrets are set, the function returns a clear error and the
admin panel shows it.

On Windows, do not pass `MAIL_FROM` on the command line if it contains a display
name: PowerShell hands the argument to `cmd.exe`, which reads the `<` in
`GODA Trail Run <noreply@yourdomain.com>` as a redirect and silently creates a
file instead. Put the values in `supabase/.env` (gitignored) and use `--env-file`:

```dotenv
RESEND_API_KEY=re_xxx
MAIL_FROM=GODA Trail Run <noreply@yourdomain.com>
```

```bash
npm run supabase -- secrets set --env-file supabase/.env
```

---

## Payments (Razorpay)

Razorpay Standard Checkout, confirmed on the server. **Nothing changes for
runners until an admin switches on Admin → Settings → Online payment**, so
everything below can be deployed and tested before the public sees it. The
frontend works with or without migration 0011 applied; without it the switch
simply does not appear.

### How it works

1. Submitting the form **reserves** the entry: place and coupon are held for
   30 minutes (adjustable in Settings) and the row is `PENDING` with a
   `payment_due_at` deadline. The bib number is issued when the payment is
   confirmed, so abandoned checkouts do not use up numbers (0017).
2. The `razorpay-order` edge function reads what is owed **from the database**
   and creates a Razorpay order. The browser sends only the reservation's id.
3. Checkout opens in the page. The runner pays by UPI, card, net banking, etc.
4. `razorpay-verify` checks Razorpay's signature, re-fetches the payment from
   Razorpay's API, captures it if needed, and marks the entry `PAID`.
   `razorpay-webhook` does the same server to server, so the entry is
   confirmed even if the runner closes the tab the moment they pay.
5. A reservation nobody pays for is released at its deadline: it becomes
   `CANCELLED` with `cancelled_reason = PAYMENT_TIMEOUT`, and its place, email
   address and coupon use are freed.
6. Money that arrives for an entry that can no longer take it (paid after the
   deadline once the email re-entered, a second payment, an entry an admin
   cancelled) is **never kept silently**. It is recorded as `REFUND_REQUIRED`
   and listed at the top of Admin → Registrations until refunded.

A group pays once, by the coordinator; the group and all its members are
settled together. An entry with nothing to pay (a 100% code) is confirmed
outright.

### Setup — test mode first

Everything in the Razorpay dashboard below is done with the **Test Mode**
toggle on. Test and live mode have separate keys and separate webhooks.

1. **Apply migration 0011** (SQL editor, or `npm run supabase -- db push`). It
   ends with `0011 OK` when the lockdown checks pass.

2. **API keys.** Razorpay dashboard → Account & Settings → API Keys → Generate
   Key. Copy the key id (`rzp_test_...`) and the secret — the secret is shown
   once.

3. **Payment capture.** In Account & Settings, set payment capture to
   **automatic**. The code captures authorised payments itself as a safety net,
   but with manual capture an uncaptured payment is refunded by Razorpay after
   a few days and the entry would quietly revert.

4. **Webhook.** Account & Settings → Webhooks → Add New Webhook:
   - URL: `https://<project-ref>.supabase.co/functions/v1/razorpay-webhook`
   - Secret: a long random string you make up (e.g. `openssl rand -hex 32`).
     Keep it for the next step.
   - Active events: `payment.authorized`, `payment.captured`, `payment.failed`,
     `order.paid`, `refund.processed`

5. **Secrets.** Add the three values to `supabase/.env` (gitignored, next to the
   email secrets) and push them:

   ```dotenv
   RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxx
   RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
   RAZORPAY_WEBHOOK_SECRET=the-random-string-from-step-4
   ```

   ```bash
   npm run supabase -- secrets set --env-file supabase/.env
   ```

   None of these go in the root `.env`. The key id reaches the browser from the
   edge function with each order, so switching test → live never needs a site
   rebuild.

6. **Deploy the functions.** `--no-verify-jwt` is required: visitors and
   Razorpay have no Supabase login. Each function authenticates its caller
   itself (a reservation UUID, the checkout signature, the webhook signature).

   ```bash
   npm run supabase -- functions deploy razorpay-order --no-verify-jwt
   npm run supabase -- functions deploy razorpay-verify --no-verify-jwt
   npm run supabase -- functions deploy razorpay-webhook --no-verify-jwt
   ```

7. **Deploy the frontend.** `vercel.json`'s Content-Security-Policy now allows
   Razorpay's script and iframe; without that update Checkout opens blank.

8. **Switch it on:** Admin → Settings → Online payment → On → Save.

9. **Test, end to end:**
   - Pay with UPI ID `success@razorpay` (or a test card from Razorpay's test
     card docs). The success screen says *Entry confirmed*; Admin shows the
     entry `PAID` with a Payment ID; Razorpay → Webhooks shows deliveries with
     200 responses.
   - Pay with `failure@razorpay`: the page offers a retry, the entry stays
     reserved.
   - Close Checkout without paying, reload the page: it returns to the payment
     step with the countdown.
   - Press *Cancel reservation*: you land on the form with everything filled
     in, the entry shows `CANCELLED` / `RUNNER_CANCELLED` in Admin, and
     resubmitting with the same email works straight away. *Clear form* empties
     it.
   - Let one reservation lapse (set the hold to 10 minutes to speed this up):
     it turns `CANCELLED` / `PAYMENT_TIMEOUT` and the same email can register
     again.
   - Do the same for a group entry.
   - Delete the test entries afterwards.

### Going live

1. Finish Razorpay account activation (KYC, website review — they check the
   policy pages; see the checklist below).
2. With Test Mode **off**: generate live API keys, and create a **second**
   webhook with the same URL and events and a new secret.
3. Replace the three values in `supabase/.env` with the live ones, run
   `secrets set` again, and redeploy the three functions.
4. Make one real payment yourself and refund it from the dashboard; the entry
   should turn `REFUNDED`. Then cancel it in Admin.

### Running it

- **Refunds** are issued from the Razorpay dashboard. The webhook marks the
  payment (and the entry, if that payment settled it) `REFUNDED`.
- **Offline payments** still work: an admin can mark any entry paid by hand.
- **Switching online payment off** keeps reservations already waiting; they
  become ordinary `PENDING` entries for you to collect.
- **Optional timer.** Lapsed reservations are released whenever the next
  registration arrives, and hidden from the "places left" figure the moment
  they lapse. To also sweep every five minutes on quiet days, enable the
  `pg_cron` extension (Database → Extensions) and re-run 0011.
- **In-app browsers.** Razorpay notes that some in-app browsers (Instagram,
  Facebook Messenger) handle Checkout's iframe poorly. Any payment that does go
  through is still confirmed by the webhook. If social traffic shows drop-off
  at the payment step, the next improvement is Razorpay's redirect mode
  (`callback_url`), which is not built yet.

---

## Health checks and error reporting

Asked for after 7 Dec, when Supabase restricted the project for five hours
(the free plan's cached egress was used up), nobody knew until runners said so
on WhatsApp, and the site meanwhile showed an old "Aug 9" template as if it
were the race date. Migration 0034 and the `health-check` edge function.

### What is checked, every five minutes

pg_cron calls `health_invoke()`, which calls `health-check` through pg_net
with the token in `health_settings`. The function walks the runner's path with
the public anon key, as a browser does, then adds the database's own checks
(`health_db_checks()`):

| Stage | Checks |
| --- | --- |
| Website | homepage HTML and its JavaScript bundle; the address with/without `www`, `/register`, `/event` |
| Race info | the current event, categories, prices, schedule and site settings reach visitors; registration open |
| Photos & course maps | the hero photo/video and every GPX file (HEAD requests: no download, no egress) |
| Discount code | the code shown on the site (`featured_coupon_code`) still applies |
| Registration form | `create_registration` for every category and `create_group_registration`, each with a form the database refuses at its first field check (nothing is written); places left; the duplicate check |
| Payment | `razorpay-order`, `razorpay-verify`, `razorpay-webhook` answer and check signatures; the Razorpay keys work and are live; **every payment Razorpay captured in the last six hours settled its entry**; lapsed reservations are released; refunds owed; people opening checkout but nobody paying (7 AM–11 PM) |
| Confirmation | paid entries have a bib; recorded payments marked their entries paid |
| Emails | nothing stuck in the outbox; failures; the sending domain is verified (skipped with a sending-only key) |
| Background jobs | the pg_cron jobs exist and their latest run succeeded |
| Visitor errors | visitors getting 402/5xx from the database; a new kind of error |
| Registration attempts | failed submits in the last 15 minutes that are the site's fault, with names and phones |
| Admin login | Supabase Auth answers |

Late arrivals are left out of "visitor errors" and "registration attempts": a
phone that could not reach the site sends its reports on the next visit, and
those describe the past, not now.

### Alerts

Emailed through Resend from `MAIL_FROM`'s address, to `health_settings.alert_emails`
(empty = every admin), set in **Admin → Health**:

- a problem when it starts: at once for anything that stops registrations or
  payments, after two runs in a row (10 minutes) for the rest;
- a reminder every hour while a failing check stays failing;
- an all-clear once it has passed twice in a row (so a flapping check is one email).

**Pause** in Admin → Health (1 h or 8 h; at most 7 days). Checks keep running and
anything still wrong when the pause ends is emailed then.

**The watchdog.** If the checks cannot run at all -- the function unreachable
because Supabase restricted the project, as on 7 Dec -- nothing above can
email. `health_watchdog()` runs inside Postgres two minutes after each check,
reads what pg_net got back, and emails straight from the database through
Resend: at once on a 402 ("Supabase has restricted the project"), otherwise
when no run has finished for 11 minutes. It uses a copy of `RESEND_API_KEY`
that the function keeps in Vault (`health_alert_resend_key`).

### Errors from visitors' browsers

`src/utils/services/siteErrors.js`, started first thing in `main.jsx`, reports
uncaught errors, unhandled rejections, React crashes (`ErrorBoundary`), our own
scripts/stylesheets/photos failing to load, and every Supabase request that
gets 402, 5xx or no answer (a wrapper around the client's `fetch` in
`supabaseClient.js`). Same error from the same browser within 10 minutes is one
row with a count; at most 30 reports per page load. Reports that cannot be sent
wait in the browser and go out on the next visit with the time they happened.
**Admin → Health → Errors visitors hit** groups them with stack, page, device
and site version.

A tab left open across a deploy asks for code files that no longer exist; the
page now reloads itself once instead of showing "Something went wrong".

Home and Event Details no longer fall back to hardcoded race details when the
database cannot be reached: they say the details did not load (with Try again)
and report it.

### Deploying

```bash
npm run supabase -- functions deploy health-check --no-verify-jwt
```

Then apply 0034. No new secrets: it uses `RESEND_API_KEY`, `MAIL_FROM` and the
Razorpay keys the other functions already have. Run once by hand and check:

```sql
select public.health_invoke('manual');
-- 20 seconds later:
select stage, label, status, detail from public.health_state order by public._health_stage_rank(stage), rank;
```

To stop it: `select cron.unschedule('goda-health-check'); select cron.unschedule('goda-health-watchdog');`
(or switch `health_settings.enabled` off).

---

## Meta Pixel (Facebook and Instagram ads)

Pixel ID `1690222886147383`. Tracks the whole registration funnel for ads:
which ads bring visitors, who reaches checkout, and who pays.

### What is sent

| When | Meta event | Notes |
| --- | --- | --- |
| Any page (every route change) | `PageView` | Not on `/admin` |
| Event details, registration, past events, results | `ViewContent` | |
| Solo: race and category chosen (step 1) | `AddToCart` | Value after the code in the field |
| Solo: personal details done (step 2) | `Lead` | |
| Group: coordinator done (step 1) | `Lead` | |
| Group: roster done (step 2) | `AddToCart` | Number of runners, list value |
| Razorpay Checkout opened | `InitiateCheckout` | Amount owed |
| Payment confirmed | `Purchase` | Amount paid, `eventID` `purchase_<entry id>` |
| Entry confirmed (paid, or online payment off) | `CompleteRegistration` | Once per entry |
| Phone, email or WhatsApp link clicked | `Contact` | Footer, policy pages, success screen |
| Newsletter signup | `Subscribe` | |
| Everything else passed to `trackEvent()` | custom, named in PascalCase: `CategorySelected`, `OfferAutoApplied`, `RegistrationValidationFailed`, `PaymentNotCompleted`, `ReservationCancelled`… | For funnel debugging |
| Link to another site | custom `OutboundClick` | Destination host only |

All of it lives in `src/utils/analytics.js`. The base code in `index.html` only
loads the library and initialises the pixel; it sends nothing itself.

No personal data goes in event parameters. Matching uses Meta's hashing only:
Automatic Advanced Matching in the browser, and the server-side Purchase below.
Date of birth, gender, emergency contact and medical details are never sent.

### Setup

1. **Deploy the frontend.** `vercel.json`'s Content-Security-Policy now allows
   `connect.facebook.net` and `www.facebook.com`; without it the pixel loads
   nothing and says nothing.
2. **Events Manager → the pixel → Settings → Automatic advanced matching: On**,
   with email, phone, first and last name, city, state and ZIP selected. This
   is how the browser events are matched to people: in a single-page app the
   pixel only takes these at start-up, before the form is filled in.
3. **Verify** with the Meta Pixel Helper extension, or Events Manager → Test
   events. Walk the funnel end to end with a Razorpay test payment; each row in
   the table above should appear once. Purchase shows "Deduplicated" once the
   server-side events are on.

### Server-side Purchase (Conversions API) — optional, recommended

Sends `Purchase` from the payment edge functions as well, with the runner's
(or coordinator's) email, phone, name, city, state and PIN code SHA-256
hashed, plus the IP, user agent and `_fbp`/`_fbc` cookies captured when
Checkout opened. It catches the purchases the browser misses: tabs closed
before the success screen, and visitors who block the pixel. Meta counts it
once with the browser's Purchase through the shared `eventID`.

Off until the secrets are set; nothing is collected or sent before that.

1. Events Manager → the pixel → Settings → Conversions API → **Generate access
   token**. Whoever owns the pixel's Business account has to do this.
2. Add to `supabase/.env` and push:

   ```dotenv
   META_PIXEL_ID=1690222886147383
   META_CAPI_ACCESS_TOKEN=EAAG...
   # Only while testing: the code from Events Manager -> Test events
   # META_TEST_EVENT_CODE=TEST12345
   ```

   ```bash
   npm run supabase -- secrets set --env-file supabase/.env
   ```

3. Redeploy the three payment functions (they share the code):

   ```bash
   npm run supabase -- functions deploy razorpay-order --no-verify-jwt
   npm run supabase -- functions deploy razorpay-verify --no-verify-jwt
   npm run supabase -- functions deploy razorpay-webhook --no-verify-jwt
   ```

4. Make a test payment and check Events Manager → Test events for a server
   Purchase. Then **unset `META_TEST_EVENT_CODE`** (`npm run supabase -- secrets
   unset META_TEST_EVENT_CODE`), or real purchases keep landing as test events.

Errors (an expired token, a retired API version) are logged by the functions
as `Meta Conversions API: ...` and never affect the payment. The API version
defaults to v26.0; override with `META_GRAPH_VERSION`.

---

## Event photos (Google Drive)

`/photos` shows event photos straight from Google Drive as a plain photo grid
with a full-screen viewer. Nothing is copied into Supabase Storage.

- **Admin -> Photos** has an on/off switch for the whole page (it also hides
  the menu and footer links) and the list of albums. Each album is a Drive
  folder link plus a tab name, shown in the order listed. Folders must be
  shared as **Anyone with the link can view**; sub-folders are included,
  except one that is itself an album. Needs migration `0041_photo_albums.sql`;
  until it runs, the page is on and shows the three built-in GODA 2026 albums
  in `src/utils/photoAlbums.js`.
- `api/photos.js` is a Vercel function that lists one published album's folder
  and caches the list at the edge for an hour, so new uploads show up within
  the hour. It reads the published albums with the public Supabase key
  (`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, already set for the site)
  and refuses any other folder. Tiles load `drive.google.com/thumbnail`,
  resized by Drive.
- **No key needed.** Without `GOOGLE_DRIVE_API_KEY`, the route reads Drive's
  public embedded folder view. That works, but it is not an official API and
  Google could change it. For a sturdier setup, add a Google Cloud API key
  restricted to the Google Drive API (application restrictions: None) as the
  Vercel env var `GOOGLE_DRIVE_API_KEY` (no `VITE_` prefix).
- `npm run dev` does not run `api/`. Use `vercel dev` to try the full page locally.

## Go-live checklist

### Blocking

- [ ] Migrations 0006 through 0011 applied to the production project
- [ ] First admin account created and sign-in tested at `/admin`
- [ ] Public sign-ups disabled in Supabase Auth
- [ ] Test the full registration flow end to end, then delete the test entry
- [ ] Confirm the anon key can no longer read `registrations` (see below)
- [x] Replace `https://goda-marathon-app.vercel.app` with the real domain in `index.html`,
      `public/robots.txt` and `public/sitemap.xml`
- [ ] `godavariexpedition.in` off GoDaddy hold, DNS pointed at Vercel, and Supabase
      Auth Site URL set to it
- [ ] Fill in the entity details marked `TODO` in `src/utils/constants.js`
- [ ] Have a lawyer review `/privacy-policy`, `/terms` and `/refund-policy`

Verifying the lockdown, replacing the two values:

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "apikey: $ANON_KEY" -H "authorization: Bearer $ANON_KEY" \
  "$SUPABASE_URL/rest/v1/registrations?select=email&limit=1"
```

Anything other than an empty result or a permission error means 0006 did not
apply.

### Content

- [ ] Only one race category exists in the database; the site advertises more.
      Add the rest under **Admin → Categories**.
- [ ] Two FAQ entries are seeded **unpublished** because their answers are
      factually wrong (one cites 15km and 10km categories that do not exist,
      the other gives August bib collection for a December race). Fix and
      publish them, or delete them.
- [ ] The seeded FAQ says a bib can be transferred up to 14 days before the
      event. The declaration runners actually accept, and `/refund-policy`,
      both say entries are non-transferable. **These contradict each other.**
      Decide which is true and make all three agree.
- [ ] Set contact email and phone under **Admin → Settings**; the policy pages
      and contact page read them from there.
- [ ] Delete the test registrations still in the table.

### Before switching on payment

- [ ] Registered entity name and address match across the policy pages and your
      gateway application
- [ ] `/contact`, `/terms`, `/privacy-policy` and `/refund-policy` reachable
      from every page — they are, via the footer
- [x] Price is read from the database, never from the browser — `razorpay-order`
      takes the amount from the stored entry via `prepare_payment()`
- [ ] `/refund-policy` states how long an approved refund takes to reach the
      original payment method (Razorpay's website review commonly asks for a
      timeline)
- [ ] Full test-mode run from *Payments → Setup* step 9 passed, solo and group
- [ ] Live keys and a live-mode webhook set up, secrets replaced, functions
      redeployed
- [ ] One real payment made and refunded

---

## Notable behaviour

**Payment is online when switched on.** With Admin → Settings → Online
payment on, an entry is a reservation until paid through Razorpay and is
released if unpaid by its deadline (see *Payments*). With it off, submitting
reserves an entry as `PENDING` with no deadline and says so plainly; an admin
marks it paid.

**Results stay hidden** until Admin → Settings → Race Results is switched to
Public (`events.results_published`). They live in
`race_results` (0037), exactly as the timing partner issued them: ranks are never
recomputed, so a runner missing from the file leaves a gap instead of moving
everyone below up by one. The public function returns bib, name, category, time,
gender, age group and the ranks overall, by gender and in the age group (0040),
which is what the Privacy Policy promises and no more. The page shows the first
three of each distance and prize group; a runner finds their own full result by
bib or name.
0037's header says how to load, correct, publish and take down results.

**Finisher certificates** are at `/results/<bib>` for everyone with a published
finish. Anyone can open them. From 20 to 21 December 2026 they asked for the
last 4 digits of the runner's phone (0039); that stopped too many runners
(group entries typed by someone else, spot entries with no phone), so the site
no longer calls `open_certificate()`. They are drawn in the runner's browser (`src/utils/certificate.js`) over
ready-made artwork in `public/images/certificate/`, so nothing is generated or
stored on a server. The name follows the registration with the same bib (0038):
correct it in Admin → Registrations and the certificate changes with it. The ridge in the artwork is that distance's real elevation profile. To
change the artwork or add a distance, edit `scripts/certificate-art/` and run
`python3 scripts/certificate-art/build.py`; a distance without artwork of its own
gets the plain shoreline version, and a finisher without a chip time gets
"Finisher" where the time would be. The organisers' logo is the sponsor labelled
"Organised by" in Admin → Content → Sponsors.

**Bib numbers** come from a series per category, so the number shows the
race: by default the distance in thousands (5 km → 5001–5999, 21 km →
21001–21999), editable under Admin → Categories, which also has a lookup for
"which race is bib N?". A trigger on `registrations` issues them (0017): when
the entry holds its place for good (paid, free, or offline pending), never
twice in an event, and afresh after a category change. The database refuses a
series that overlaps another, is smaller than the category's capacity, or
would strand bibs already issued, and refuses a typed bib outside the runner's
series. Bibs were once `Math.random()` over 9000 values, where a collision
becomes more likely than not by about the 112th entry; 0007 replaced that with
a per-event counter, which 0017 replaces in turn.

**Race-day details sit inside Event Details' own sections.** Race Information
lists each distance's flag-off (Admin → Categories) and the first line of every
Features & Expo item marked Highlight, such as bib collection and the bus. The
whole card, with its map link, is under Event Features & Expo (Admin → Event
Settings). The 3K's tab under Course Map is its obstacle layout, list and safety
tips from `src/utils/obstacleCourse.js`. That file is tied to `goda-2026`, so
another edition shows no 3K tab until it is replaced or a GPX is uploaded.

**Discounts are run from Admin → Coupons, not from code** (0010, 0024, 0026).
Every common change is a form edit that takes effect immediately:

| To do this | In Admin → Coupons |
|---|---|
| Change what a code is worth | **Edit** → Percentage / Amount |
| Change it on a date (e.g. 20% → 10% after 29 Nov) | **Edit** → Scheduled Change: from date + new value. Starts 00:00 India time; same code, so posters stay right |
| End a code on a date | **Edit** → Valid Until (India date, works all that day) |
| Pick the code advertised on the site | **Show on site** on that code |
| Apply the site code for runners, or only show it with an Apply button | **Site code** → Apply automatically / Show only |
| Give a club, company or ambassador their own rate | **New Code**, then **Copy link** — the link applies that code in either mode, in place of the site code |
| See which codes bring entries | Redemptions / runners / given on each code |
| Stop a code | **Deactivate** |

One code per entry: a code the runner types or arrives with replaces the site
code, it never adds to it. Entries keep the discount they were given; changing
a code only affects entries made after the change.

**Entry prices** are read from `event_categories` inside the database. The
browser used to send the price, so anyone could enter any category for zero.

**Logos, footer contacts and guests** are set in Admin → Website (0020), so
none of them needs a deploy. Every field there is optional: left empty, the
site keeps its built-in default (the round logo-mark, the "GODA EPIC TRAIL"
headline, the organiser's legal name in the copyright line). Two settings
change the look as soon as 0020 runs, because they were asked for: the hero's
Distances box lists each distance instead of a range, and Register Now
pulses. Both can be switched back there. The pulse never plays for visitors
whose device asks for reduced motion. A hidden guest is not readable with the
public key, so someone not yet confirmed can be prepared in advance. The
favicon (`public/logo-mark.svg`) is a file, not a setting: replace it in the
repository when the logo changes.

**Course maps** come from a GPX file per category (Admin → Categories → Course
map). The browser checks the file and trims it, keeping every bend over 4 m and
every rise over 3 m, so a one-second watch recording of a 17 km course drops
from 1.2 MB to about 11 KB. It is uploaded to the media bucket under `courses/`
when the category is saved. Waypoints in the file that lie within 150 m of the
course are listed as stops with their distance. The event page draws the course
with Leaflet on OpenStreetMap tiles (OpenTopoMap as the Terrain layer), adds an
elevation profile, and offers the same file as a download for runners' watches;
categories without a file show no map. Both tile services are free with
attribution at this site's traffic. Their hosts are listed under `img-src` in
`vercel.json`, so a different tile provider needs its host added there as well,
or production blocks its tiles.

---

## Project layout

```
src/
  components/         Shared UI, error boundary, SEO, scroll restoration
  components/admin/   Dashboard panels, one per tab
  pages/              One folder or file per route
  pages/legal/        Privacy, terms, refunds, contact
  utils/services/     Every Supabase call lives here, nowhere else
supabase/
  migrations/         Numbered SQL, applied in order
  rollbacks/          Undo scripts, run by hand (kept out of migrations/)
  tests/              Database tests (run-db-tests.sh) and live checks
  functions/          Edge functions
```

Components never call Supabase directly. If you need data, add it to a service.
