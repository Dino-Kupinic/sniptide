# Sniptide admin

A small app for running a hosted Sniptide instance: an overview of accounts and pastes, and the
emails sent to subscribers. It runs next to a hosted
Sniptide instance, reads the same database and sends through the same Resend segment, and isn't
part of the self-hosted Docker image. Self-hosted instances don't need it.

The app itself manages who is subscribed: people turn on **Product updates** in Settings, and the
app adds and removes them in the Resend segment. This admin app only writes and sends the emails.

## What it does

- **Sign in** with one operator password (`ADMIN_PASSWORD`). The session lasts 30 days, and
  changing the password signs everyone out.
- **Overview** shows the number of accounts, sign-ups in the last 7 and 30 days, pastes, product
  update subscribers and sent emails, and the newest accounts.
- **Accounts** lists every account with its storage, its pastes and its busiest API token-day in
  the last 7 days, each as a share of its limit. The table sorts by any column, and opens on the
  highest share first, so the accounts close to a limit come first. The limits come from
  `ACCOUNT_STORAGE_BYTES` and `ACCOUNT_PASTE_LIMIT`, the same variables and defaults as the app,
  and a token allows one request a second, 86,400 a day.
- **Limits digest** emails the operator every Monday between 08:00 and 09:00 UTC with the accounts at 80% or
  more of a limit, sent to `DIGEST_TO` or, without it, `BROADCAST_TEST_TO`. A week with no such
  account sends nothing, and each week's digest goes out once, even after a restart.
- **Emails** lists drafts and sent emails with their kind and the number of subscribers. Each
  kind goes only to the subscribers who turned it on in Settings, through its Resend topic
  (`RESEND_TOPIC_UPDATES`, `RESEND_TOPIC_SURVEYS` and `RESEND_TOPIC_GUIDES`, the same ids as the
  app's).
- **New email** asks for the kind of email, then opens its editor. Every kind has a subject,
  preview text and a Markdown body. The finished email shows beside the form as you type, and
  drafts save on their own.
  - A **product update** adds a cover label and an optional screenshot at least 700px wide,
    uploaded or pasted, or given as an https link.
  - A **survey or feedback request** adds a heading, the https survey link, a button label, the
    minutes it takes and an optional rating question. The question shows scores from 1 to 5, and
    each opens the survey link with `?rating=` and the score. A survey can't be sent without its
    link.
  - **Educational content** adds a title, a topic, a reading time and an optional link to the full
    guide.
- **Images** go into any email body. Drop or paste an image into the body, or choose one with
  **Add image**, and it lands at the cursor as Markdown with its file name selected, so typing a
  short description replaces the name as the alt text. The editor scales images wider than
  1200px down and turns WebP into PNG and other types such as HEIC into JPEG, because mail clients
  only show PNG, JPEG and GIF everywhere. GIFs keep their animation, and each image can be up to
  5 MB.

  Images are stored in the shared database (`broadcast_image`) and the Sniptide app serves them at
  `APP_URL/api/email-images/<id>-<width>x<height>.<ext>`, a public address with a random id that
  browsers and the CDN may cache for a year. Every mail client loads images from an address like
  this, and Gmail and Outlook block images embedded as data. The size in the address gives each
  image a width attribute in the email, at most the 552px text column, which Outlook on Windows
  needs. Deleting a draft deletes its images, and a sent email keeps them.
- **Send test** sends one copy, with `[Test]` before the subject, to `BROADCAST_TEST_TO`.
- **Send to subscribers** asks for confirmation with the subscriber count, then creates the Resend
  broadcast and sends it at once. A sent email can no longer change, and sending it twice is
  refused. When the Resend segment has no contacts, it stops before creating the broadcast and
  says "No subscribers synced to Resend yet". Run the segment backfill from the
  [configuration docs](https://docs.sniptide.com/self-hosting/configuration#backfill-the-segment),
  then send again.

## Run it locally

Start the Sniptide app first, so its database is migrated and it serves the email logo and fonts.
Then copy `.env.example` to `.env.local`, fill it in and run:

```sh
bun run --filter admin dev
```

The admin app runs on http://localhost:3002.

## Deploy it

Deploy it as its own service, such as a Coolify application built from this repository with the
Dockerfile `apps/admin/Dockerfile` and the repository root as the build context. Set the variables
from `.env.example` on the service, with `DATABASE_URL` pointing at the production database and the
same Resend key and segment as the app. The container listens on port 3000.

Put it on its own domain, such as `admin.sniptide.com`. Every page needs the password, and the app
sends `noindex`, but a firewall rule or access proxy in front of it adds a second lock.

## Test it

```sh
TEST_DATABASE_URL=postgres://sniptide:sniptide@localhost:5432/sniptide_test bun run --filter admin test
```

Without `TEST_DATABASE_URL` the database tests are skipped.

## Add a section

Each section is a route under `app/(admin)`, which wraps it in the shell, and an entry in
`lib/sections.ts`, which adds it to the sidebar and the phone navigation.
