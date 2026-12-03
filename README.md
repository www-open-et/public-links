# p.open.et — Git-backed public links

A small Node.js program/API creates static landing pages and commits them to Git. GitHub Pages hosts the result. No database, Cloudflare Worker, or visitor-side API lookup is needed.

```text
POST { business: "kb-jobs", url: "https://example.com/job" }
  → data/links.json (deduplicate + allocate the next business ID)
  → public/kbjobs/0001/index.html
  → Git commit (JSON + page together)
  → optional git push → GitHub Actions → GitHub Pages
  → https://p.open.et/kbjobs/0001/
```

The visitor sees your sponsored content and a Continue button. Only clicking Continue navigates to the destination. Optional GA4 tracks visits/clicks after consent.

## Naming and duplicates

- Business names normalize to lowercase ASCII letters/digits: `kb-jobs`, `KB Jobs`, and `kbjobs` share the `kbjobs` namespace. Use a unique business name if these are different clients.
- Every business starts at `0001`, then `0002`. Padding is a minimum of four digits; `9999` is followed by `10000`.
- IDs increment for **new URLs only**, independently per business. Counters never reset by date.
- URLs normalize via JavaScript's URL parser (`https://example.com` equals `https://example.com/`). Paths, query parameters and fragments remain significant. No destination fetching or tracking-parameter stripping occurs.
- Same normalized business + URL returns the existing short link without creating another commit or consuming an ID. New title/description on a duplicate do not overwrite the original page.
- Registry entries include numeric ID, padded code, URL, SHA-256 URL hash, title, description, and UTC `created_at`. The URL is checked as well as its hash.

## Setup

Requires Node 22+ and Git. There are no npm dependencies.

```sh
npm install
# If this directory is not already a repository:
git init -b main
git config user.name "Your Name"
git config user.email "you@example.com"
git add .
git commit -m "Initialize public link generator"
```

Configure an empty GitHub repository and upstream before enabling pushes:

```sh
git remote add origin git@github.com:YOUR_ACCOUNT/YOUR_REPO.git
git push -u origin main
```

Use a dedicated clone for the running service. It must be clean before creation; commit source edits first. The service uses the current branch, so keep its clone on `main` (the Pages deployment branch). It does not pull, merge or force-push automatically.

## Create from the CLI

```sh
npm run link:create -- kb-jobs 'https://example.com/job/123' 'New job opening'
```

This writes the page and registry and creates a local Git commit. To push automatically:

```sh
PUSH_ON_CREATE=true npm run link:create -- kb-jobs 'https://example.com/job/456'
```

Or review the local commits and run `git push` yourself. Change the domain with `PUBLIC_BASE_URL=https://p.open.et` (an origin, not a project path).

## Create through the API

Run the Node service on a machine with a persistent writable Git clone and Git push credentials. GitHub Pages hosts only the generated pages, not this service.

```sh
export API_TOKEN="$(openssl rand -hex 32)"
export PUBLIC_BASE_URL=https://p.open.et
export PUSH_ON_CREATE=true
npm start
```

Store the token in your service manager/environment for reuse; don't regenerate it on every restart. `.env.example` documents settings, but `.env` is not automatically loaded. Default bind: `127.0.0.1:8787`. For remote clients, place the service behind your HTTPS reverse proxy, e.g. `api.open.et`. This is a backend-to-backend API; do not embed the token in a public browser page.

```sh
curl http://127.0.0.1:8787/v1/links \
  -H "Authorization: Bearer $API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"business":"kb-jobs","url":"https://example.com/job/123","title":"New job opening","description":"Read the details before applying."}'
```

Response includes:

```json
{
  "id": 1,
  "code": "0001",
  "business": "kbjobs",
  "short_url": "https://p.open.et/kbjobs/0001/",
  "duplicate": false,
  "commit": "<git commit SHA>",
  "pushed": true,
  "deployment_status": "pending"
}
```

New link: `201`. Duplicate: `200`. Missing/wrong token: `401`. Invalid JSON/input or repository failure: `400` (details in service logs). Oversized body: `413`. Unsupported media type: `415`. Maximum JSON body: 8 KB; URL 4096 characters, title 120, description 500. `GET /health` reports process availability only.

**A commit/push is not a completed deployment.** `pending` means pushed, waiting for GitHub Actions; `not_pushed` means local only. Check the Pages workflow before sharing a newly created URL. If push fails, the local commit is retained and the response includes a warning. Fix credentials/upstream, then retry the same request or run `git push`; duplicates also retry pushing.

## GitHub Pages + DNS

1. Push to the repository's `main` branch.
2. In **Settings → Pages**, choose **GitHub Actions**.
3. Set custom domain to `p.open.et`.
4. Add a DNS CNAME: `p` → `YOUR_ACCOUNT.github.io`. Enable HTTPS after verification. With Cloudflare DNS, use DNS-only mode during certificate provisioning.
5. The included workflow tests, builds `dist/`, and deploys it. It runs on pushes to `main` or manual dispatch.

Optional repository Actions variables:

| Variable | Default/purpose |
| --- | --- |
| `PUBLIC_DOMAIN` | `p.open.et`, written to `CNAME` |
| `GA_MEASUREMENT_ID` | Optional GA4 `G-…` |
| `SPONSOR_LABEL` | Sponsor headline |
| `SPONSOR_TEXT` | Sponsor description |
| `SPONSOR_URL` | Optional sponsor HTTP(S) destination |

This version targets a custom domain/root site. Asset paths intentionally start at `/assets/`; GitHub project-subpath hosting is not configured.

## Preview and checks

```sh
npm run check
npm run build
npm run dev:site
# Open http://localhost:4173/kbjobs/0001/ after creating that link.
```

Generated HTML is committed under `public/`; the registry is committed under `data/`. Only generated pages and shared assets go into `dist/` and the Pages deployment; the registry is not published there. If your GitHub repository itself is public, its registry and history are public too.

## Reliability and scale

- One JSON registry is deliberately simple. It is read/scanned per creation; this is suited to modest link inventories and creation volume, not millions of frequent writes.
- Visitors use static hosting only. No database/API availability is needed to open a published link.
- API requests are queued in-process. An exclusive lock coordinates CLI/API writers in the same clone. A second process receives a retry error if busy.
- Run **one writer clone**. Separate machines/clones do not share the lock and could allocate the same IDs. Resolve divergent Git history manually before resuming; never force-push.
- A failed commit restores the registry and removes the newly generated page. A hard process/machine crash may leave a lock and partial changes. Stop the writer, inspect `git status` and the last commit, restore or complete the interrupted change, then remove `.link-create.lock` only when no writer is running.
- Each new link creates a commit. You can leave auto-push off, create a batch, then push once to reduce deployments. The Pages workflow coalesces runs; new links are unavailable until a successful deployment containing their commit.
- Removing a link requires deleting its HTML and registry entry in a reviewed commit; keep `next_id` unchanged so published IDs are never reused. Static/CDN/browser caches can retain earlier content temporarily.
- GitHub Pages usage policies and quotas still apply. The generated `dist/` is portable to another static host.

## Analytics

GA loads only after acceptance, with `page_view`, `link_ready`, `continue_click`, and `sponsor_click` events. Register `link_code` as an event-scoped custom dimension; values look like `kbjobs/0001`. Disable GA4 Enhanced Measurement, especially outbound clicks, to avoid automatic destination-URL collection. The app itself sends a clean page location and does not send destination URLs or referrers. Tracking is best effort and affected by consent/blockers.

The sponsor slot is editable house-ad content, not an AdSense integration. Continue remains distinct from sponsor links.
