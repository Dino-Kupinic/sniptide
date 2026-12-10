# Sniptide Zapier Integration

Zapier Platform CLI integration for [Sniptide](https://sniptide.com).

Sniptide is an open-source snippet manager and pastebin with optional end-to-end encrypted pastes. End-to-end encrypted pastes are created and read only in the Sniptide web app; they are not available through the API, so Zapier cannot read or create encrypted paste content.

## Prerequisites

- Node.js 20 or later
- npm

## Setup

```bash
cd integrations/zapier
npm install
cp .env.example .env
```

Set `CLIENT_ID` in `.env` after registering a Sniptide OAuth client (see below). Sniptide uses public OAuth 2.0 PKCE clients only, so there is no `CLIENT_SECRET`. Never commit `.env`.

## Running Tests and Validation

```bash
# Build and run unit tests
npm test

# Build and run Zapier schema/definition validation
npm run validate
```

## Registering Locally With Zapier

1. Log in to the Zapier Platform CLI:

   ```bash
   npx zapier-platform login
   ```

2. Register the integration in your Zapier developer account:

   ```bash
   npx zapier-platform register "Sniptide"
   ```

3. Copy the integration's OAuth Redirect URL from the Zapier Platform UI (Authentication tab) or CLI output (looks like `https://zapier.com/dashboard/auth/oauth/return/<AppId>/`).

4. Register a public OAuth 2.0 client on Sniptide:

   ```bash
   curl -s -X POST https://app.sniptide.com/api/oauth/register \
     -H 'Content-Type: application/json' \
     -d '{"client_name":"Zapier","redirect_uris":["<Zapier OAuth Redirect URL>"]}'
   ```

5. Store the returned `client_id` (`sntc_...`) in Zapier for your app version:

   ```bash
   npx zapier-platform env:set 1.0.0 CLIENT_ID=sntc_...
   ```

6. Push when ready to test privately in the Zap editor:

   ```bash
   npx zapier-platform push
   ```

## Included Triggers, Actions, and Searches

- **Triggers (polling):**
  - `new_paste` (New Paste)
  - `new_paste_in_collection` (New Paste in Collection)
  - `new_collection` (New Collection, hidden)
  - `list_collections` (List Collections, hidden dropdown source)
- **Actions:**
  - `create_paste` (Create Paste)
  - `update_paste` (Update Paste)
  - `create_collection` (Create Collection)
- **Searches:**
  - `find_paste` (Find Paste)
  - `find_collection` (Find Collection)
