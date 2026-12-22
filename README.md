# E-signatures

Send agreements and get them signed, on any phone. Write an agreement once in Markdown, fill in
the blanks, and send it. Each signer gets a plain page with the agreement's words and headings,
fills in their part and taps to sign. Everyone gets the signed PDF with a certificate and a full
audit trail. Send from the dashboard, or from your own app through the API.

**[Try the live demo](https://sign.examples.whisk.page)**: press **Look around** to use it with
sample data. It resets every night.

<p>
  <img src="docs/screenshots/contracts.png" alt="The contracts list: one waiting, one signed, one draft" width="68%">
  <img src="docs/screenshots/signing.png" alt="A signer filling in their fields on a phone, with Tap to sign at the bottom" width="28%">
</p>

## What is Whisk

[Whisk](https://whisk.run) hosts business apps built with AI coding agents. Your agent pushes the
app and Whisk runs it with sign-in for your team, a Postgres database, file storage, email,
background jobs, backups and security already handled. This whole app is one folder with a
`whisk.yaml`; there are no servers or accounts to set up.

## Features

- **Templates in Markdown.** Headings, lists and bold, `{{placeholders}}` filled in when you
  send, and fields the signers fill in: text, longer text, date, a choice or a checkbox. The
  field syntax is eSignatures.com's, so their templates work here unchanged. The editor previews
  as you type.
- **Send** from a template: add signers, fill in the blanks, add a message. Everyone at once or
  one after another. Each signer gets an email with their own link, or you copy the link and
  share it yourself. Contracts expire after 30 days and remind signers every 3 days by default.
- **Sign** on a plain page, on any phone: the agreement, the signer's own fields in place, and
  **Tap to sign** at the bottom. Draw or type a signature. Signers can decline with a reason.
- **Signed PDF**: the agreement typeset with every answer and signature, then certificate pages
  with each signer's IP, device and method, the timeline, and the SHA-256 of the agreement and of
  the PDF. Anyone can check a signed PDF at `/verify`; the file is hashed in their browser.
- **Audit trail**: every event is hash-chained to the one before it, so a changed or missing
  event shows.
- **API and webhooks**: create contracts from templates, read their status, withdraw them,
  manage templates. Signed webhooks for every step.
- **Staff**: anyone on the team sends contracts and manages their own. Owners and admins also
  manage everyone's, change settings and make API keys.

## Deploy it

Tell your coding agent:

> Deploy https://github.com/whiskcloud/e-signatures to my Whisk.

Whisk builds it and gives you its address. Open it and sign in: the first visit adds three sample templates
(a mutual NDA, a contractor agreement and an offer letter) and a few sample contracts. Set your
business name, color and reply-to address under **Settings**.

Or do it yourself with the [Whisk CLI](https://whisk.run):

```
git clone https://github.com/whiskcloud/e-signatures sign && cd sign
whisk init --name sign
whisk deploy
```

## Customize it

Tell your coding agent what to change:

> Build me an e-signature app on Whisk like https://github.com/whiskcloud/e-signatures, but
> for <what you need>: <the changes>.

Common changes are small:

- **Your own sample templates**: `src/samples.ts`.
- **Another field type**: add it to `LINE_TYPES` in `src/contract.ts`, then how it is checked
  (`answer`), shown on the page (`src/views/agreement.ts`) and in the PDF (`src/pdflayout.ts`).
- **Different emails**: `src/emails.ts`.
- **Colors and type**: the tokens at the top of `src/views/styles.ts`.

## Templates

A template is Markdown. The contract's title is its heading, so start with the text.

```markdown
This agreement is between **{{business_name}}** and **{{client_name}}**.

## 1. Payment

The client pays {{amount}} within 20 days of each invoice.

Purchase order number `{"line_type": "text-input", "input_type": "only_second_signer", "input_required": "no"}`

I agree to these terms `{"line_type": "checkbox", "input_type": "every_signer", "input_required": "yes"}`
```

- `{{name}}` is a blank filled in when the contract is sent. `{{business_name}}` fills itself
  from Settings.
- A line ending in a JSON config in backticks is a field. The text before it is its label.
  - `line_type`: `text-input`, `text-area`, `date`, `select-input` (with `select_values`, one
    option per line) or `checkbox`.
  - `input_type`: `only_first_signer` (the default), `only_second_signer`, `only_last_signer`
    or `every_signer`.
  - Optional: `signer_field_id` (the key in the API and webhooks), `input_required` (`yes` or
    `no`; checkboxes default to no, everything else to yes), `placeholder_text`,
    `default_value`.
- Every signer signs at the end; there is no signature field to place.

## API

Make a key under **Settings → API** and send it as a Bearer token
(`Authorization: Bearer $SIGN_API_KEY`). Requests and responses are JSON under `/api/v1`.
Errors look like `{"error": {"code", "message", "fix"}}`.

The same endpoints also answer under `/api`, with the key as a Bearer token, the HTTP Basic
username or `?token=`, so code written for eSignatures.com works with only a new base URL.

| Method and path | What it does |
| --- | --- |
| `GET /api/v1/templates` | List templates |
| `POST /api/v1/templates` | Create one: `title`, `markdown` |
| `GET /api/v1/templates/{id}` | One template, with its placeholders and fields |
| `POST /api/v1/templates/{id}` | Update its `title` or `markdown` |
| `POST /api/v1/templates/{id}/delete` | Delete it |
| `POST /api/v1/contracts` | Create and send a contract from a template |
| `GET /api/v1/contracts` | List contracts, newest first (`?status=`, `?limit=`) |
| `GET /api/v1/contracts/{id}` | One contract, with its signers and their answers |
| `POST /api/v1/contracts/{id}/send_draft` | Send a draft |
| `POST /api/v1/contracts/{id}/withdraw` | Withdraw a contract waiting for signatures |
| `POST /api/v1/contracts/{id}/delete` | Delete a draft |
| `POST /api/v1/contracts/{id}/signers/{signer_id}/send_contract` | Send the signing request again |

Creating a contract:

```
curl https://sign.example.com/api/v1/contracts \
  -H "Authorization: Bearer $SIGN_API_KEY" \
  -H "content-type: application/json" \
  -d '{
    "template_id": "tkhg54fccd6gp",
    "title": "Contractor agreement: Sam Patel",
    "metadata": "order-42",
    "signers": [
      {"name": "Sarah Mitchell", "email": "sarah@example.com", "signing_order": 1},
      {"name": "Sam Patel", "email": "sam@example.com", "signing_order": 2,
       "redirect_url": "https://example.com/thanks"}
    ],
    "placeholder_fields": [
      {"placeholder_key": "contractor", "replace_with_text": "Sam Patel"},
      {"placeholder_key": "services", "replace_with_markdown": "Design and **build**"}
    ],
    "signer_fields": [{"signer_field_id": "invoice_frequency", "default_value": "Monthly"}],
    "emails": {"signature_request_subject": "Your contract", "signature_request_text": "Hi Sam"},
    "expires_in_hours": 72,
    "custom_webhook_url": "https://example.com/webhooks/sign",
    "test": "yes"
  }'
```

- `signature_request_delivery_methods: []` on a signer means no email; share their
  `sign_page_url` yourself.
- `save_as_draft: "yes"` saves without sending.
- `test: "yes"` stamps TEST on the signed PDF.

The answer is `{"status": "queued", "data": {"contract": {...}}}`. The contract has `id`,
`status` (`draft`, `sent`, `signed`, `withdrawn` or `expired`), `title`, `metadata`,
`signers` (each with `id`, `status`, `sign_page_url` and `signer_field_values`), and, once
signed, `contract_pdf_url`. That link works without a key for three days.

### Webhooks

Set a webhook URL under **Settings**, or `custom_webhook_url` per contract. Each event is a POST
of `{"status": "<event>", "data": {"contract": {...}, "signer": {...}}}`:
`contract-sent-to-signer`, `contract-reminder-sent-to-signer`, `signer-viewed-the-contract`,
`signer-signed`, `signer-declined` (with `reason_for_decline`), `contract-signed` and
`contract-withdrawn`.

Check the `X-Signature-SHA256` header: the hex HMAC-SHA256 of the raw body under the webhook
secret in Settings. Anything but a 2xx answer is retried with backoff.

## How it is built

Hono on Node 22, Postgres through `postgres`, Markdown through `marked` and the signed PDF
through `pdf-lib`, with no front-end framework. Decisions are pure functions over read-only
data; the effects are a thin layer around them.

```
src/contract.ts    pure: the Markdown, placeholders, fields and answers; shared with the browser
src/model.ts       pure: reading input, what stops a send, who signs next, reminders, hashes
src/rules.ts       pure: what a contract's next step is, and the JSON it is told as
src/rows.ts        pure: the rows the store writes, and which changes a row still allows
src/store.ts       one small query per function; the audit trail is appended under a row lock
src/flow.ts        what happens when a contract moves: rows first, then emails and webhooks
src/api.ts         the API, shaped like eSignatures.com's
src/pdflayout.ts   pure: where everything goes on the signed PDF and its certificate
src/pdf.ts         draws that layout with pdf-lib
src/links.ts       signing links and PDF links: an id and an HMAC, so there is no token table
src/samples.ts     the sample templates
src/demo.ts        the live demo: guest sign-in, nightly reset (off unless DEMO=1)
src/functions.ts   send-email, deliver-webhook, finish-contract and the daily reminders
src/routes/        contracts, templates, signing, settings, verify
src/views/         layout, pages, the agreement, styles, icons
src/client/        the signing page, the live previews and verify
src/*form.ts       pure: reading each staff form
migrations/        plain SQL, run in order by src/migrate.ts before each release
```

Whisk provides sign-in (`X-Whisk-*` headers), the database, file storage (`storage: true`),
email (`email: true`), the queue and schedules (`functions`), and the challenge on the public
signing routes (`routes.challenge`).

Electronic signatures made this way meet the requirements of the US ESIGN Act and the Uniform
Electronic Transactions Act (UETA) for most agreements. Some documents still need a wet
signature or a witness; check what applies to yours.

## Run it locally

With Postgres running:

```
npm install && npm run build
DATABASE_URL=postgres://… node dist/migrate.js
DATABASE_URL=postgres://… node dist/index.js
```

Locally, files are kept in `/tmp/sign-files`, emails are recorded but not sent (there is no Whisk
email outside Whisk), and webhooks are delivered right away.
Send the headers Whisk would to act as staff, for example `x-whisk-audience: team`,
`x-whisk-user-id: u1`, `x-whisk-email: you@example.com`, `x-whisk-roles: owner`.

`npm test` runs the table tests for the pure functions.

To deploy the live demo, naming the demo app as `<org>/<app>`:

```
WHISK_DEMO_APP=examples/sign npm run deploy:demo
```

This copies the app to a temporary folder, uses `demo/whisk.yaml` there as `whisk.yaml`, and
deploys it, so this folder's manifest never changes.

## License

MIT
