# HomeKent photo quote (`homekent.co.uk/quote`)

Three-step estimator: service + size + extras → 2–8 photos → instant guide
price, then the customer sends a quote request to `info@homekent.co.uk`.

Prices are **never** produced by the AI. The vision model only returns
structured JSON (`roomsDetected`, `conditionLevel` 1–4, `suggestedAddons`,
`summary`, `needsManualQuote`); every £ figure comes from the deterministic
engine in `src/lib/homekent/pricing.ts` (unit tested in `pricing.test.ts`).
Condition level 4 (extreme, post-renovation, unclear photos) never shows a
price — the customer is told a member of the team will quote personally.

## Flow and storage

| Step | Endpoint | Writes |
| --- | --- | --- |
| Customer taps **Get my estimate** | `POST /api/homekent/estimate` (multipart) | `<HOMEKENT_UPLOAD_DIR>/<id>/photo-NN.jpg`, `estimate.json` |
| Customer sends the request | `POST /api/homekent/quote` (JSON with `estimateId`) | `<HOMEKENT_UPLOAD_DIR>/<id>/quote.json` + email |

`<id>` looks like `hk-20261222-3f9a1c0b7d2e` and is quoted in the email
subject/body so the office can find the folder. The price is always
recomputed server-side from the stored assessment; the browser cannot set it.
The original simple form (`name/email/phone/service/message` without
`estimateId`) still works unchanged.

Photos are resized in the browser to max 1280px JPEG (~100–300 KB each)
before upload. The server re-checks count (≤ 8), size (≤ 3 MB each, ≤ 9 MB
total) and file type by magic bytes (JPEG/PNG/WebP). Each IP is limited to 12
estimates and 8 quote submissions per 10 minutes (in-memory, per process).

## Environment variables

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | No | — | Enables vision assessment. Without it the estimator shows a standard 1.0× guide and the email says "AI vision not enabled". |
| `OPENAI_BASE_URL` | No | `https://api.openai.com/v1` | Only for an OpenAI-compatible proxy or local testing. |
| `HOMEKENT_VISION_MODEL` | No | `gpt-4o-mini` | Any OpenAI chat model with image input + structured outputs. |
| `HOMEKENT_UPLOAD_DIR` | Recommended | `./data/homekent-uploads` | Absolute path on the Hetzner disk, writable by the Node process. Include it in backups if you want to keep photos. |
| `HOMEKENT_EMAIL_ATTACHMENT_LIMIT_MB` | No | `15` | Photos beyond this cumulative size are listed by server path instead of attached. |
| `HOMEKENT_SMTP_*`, `HOMEKENT_QUOTE_EMAIL` | Yes (email) | — | Existing settings; quote emails go to `HOMEKENT_QUOTE_EMAIL` or `info@homekent.co.uk`. |

Example (Hetzner `.env.production`):

```bash
OPENAI_API_KEY=sk-...
HOMEKENT_VISION_MODEL=gpt-4o-mini
HOMEKENT_UPLOAD_DIR=/srv/homekent/uploads
```

```bash
sudo mkdir -p /srv/homekent/uploads
sudo chown <app-user>:<app-user> /srv/homekent/uploads
sudo chmod 750 /srv/homekent/uploads
```

If the app runs in Docker, bind-mount the directory (for example
`- /srv/homekent/uploads:/srv/homekent/uploads`) so photos survive redeploys.

## Caddy / upload size

Caddy has no request body limit by default, so no change is needed. If the
site block sets `request_body { max_size ... }`, keep it at **10MB or more**
for `homekent.co.uk`:

```caddy
homekent.co.uk {
    request_body {
        max_size 10MB
    }
    reverse_proxy 127.0.0.1:3000
}
```

Next.js itself buffers request bodies through middleware up to 10 MB, which is
why the estimator caps a whole upload at 9 MB.

The rate limiter keys on the **rightmost** `X-Forwarded-For` entry (the
address Caddy saw), so keep Node bound to `127.0.0.1` and reachable only
through Caddy; otherwise clients could set that header themselves.

## Pruning old uploads

`scripts/homekent-prune-uploads.mjs` deletes estimate folders the customer
never sent after 14 days, and sent quote folders after 90 days. It only
touches folders matching the `hk-YYYYMMDD-…` pattern.

```bash
# preview
HOMEKENT_UPLOAD_DIR=/srv/homekent/uploads node scripts/homekent-prune-uploads.mjs --dry-run
# custom ages
HOMEKENT_UPLOAD_DIR=/srv/homekent/uploads node scripts/homekent-prune-uploads.mjs --abandoned-days=7 --quoted-days=180
```

Nightly cron (as the app user, run from the app checkout):

```cron
15 3 * * * cd /srv/rideconnect-uk && HOMEKENT_UPLOAD_DIR=/srv/homekent/uploads /usr/bin/node scripts/homekent-prune-uploads.mjs >> /var/log/homekent-prune.log 2>&1
```
