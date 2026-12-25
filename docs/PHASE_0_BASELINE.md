# Phase 0 Production Baseline — Golden Grace Legacy

- **Recorded Date:** 2026-12-16
- **Production Commit SHA:** `5a651dcc445c7a4da36aa448ed0d6dffb2ce11b0`
- **Release Tag:** `v1.4.1` (`a017da5f03841da7f68cacc5c6614b71214ad3d8`)
- **Trunk Parity (`dev` / `preview` / `main`):** All three remote branches synchronized at `5a651dc`
- **Active Feature Branch:** `feat/phase-0-1-storefront-v1.4.2`

---

## 1. Live Domain & Endpoint Probes (Pre-Phase 1)

| URL | Status | Content / Header Observations | Region (`x-vercel-id`) |
| :--- | :---: | :--- | :---: |
| `https://goldengracelegacy.co.za/` | `200` | `lang="en-ZA"`, `title="Golden Grace Legacy & Honey"`, `Content-Security-Policy` present | `cpt1` |
| `https://www.goldengracelegacy.co.za/` | `200` | `lang="en-ZA"`, `title="Golden Grace Legacy & Honey"`, `Content-Security-Policy` present | `cpt1` |
| `https://goldengracelegacy.vercel.app/` | `404` | Stale Vercel alias documented in legacy docs | `cpt1` |
| `https://goldengrace-preview.vercel.app/` | `404` | Preview alias from uncommitted `dev-image-update` note; currently returns 404 (needs Vercel alias check on `preview` branch) | `cpt1` |
| `https://golden-grace-legacy.vercel.app/` | `fetch failed` | Legacy/unresolvable alias during Phase 0 probe from local host | — |
| `https://goldengracelegacy.co.za/api/v1/nonexistent` | `404` | `text/plain; charset=utf-8` (not structured JSON prior to Phase 1 `/api` boundary) | `cpt1` |

---

## 2. Current Architecture & Integration Inventory

- **Storefront Runtime:** React 19 + Vite 8 SPA deployed on Vercel (`cpt1`).
- **Catalogue & Pricing:** Pure ESM catalogue in `src/data/catalog.js` and grouped variants in `src/data/shop-products.js` (27 storefront cards; bee removal services separated as WhatsApp enquiry-only items).
- **Bag & Client State:** `localStorage` key `golden-grace-cart` via `src/context/cart-context.jsx` (pre-Phase 1 stored full product objects without schema versioning or catalogue repricing).
- **Payments:** `src/utils/paystack.js` loads Paystack inline script when `VITE_PAYSTACK_PUBLIC_KEY` is configured; pre-Phase 1 had a browser fallback confirmation without a live server-side webhook or verification endpoint.
- **Database & Server APIs:** Reference PostgreSQL/Supabase schema in `docs/SCHEMA_AND_RLS.sql`; no live database migrations, `/api/v1/*` serverless endpoints, email sender, or automated WhatsApp API connected yet.
- **Recovery Point:** Annotated Git tag `v1.4.1` (`5a651dc`) on `main`, `preview`, and `dev`, with GitHub Actions `Quality gate` and `Release & Tagging Automation` verified green.

---

## 3. Open Owner Decisions Required Before Phase 2–3

1. **Verified Social Profiles:** Confirm official Instagram, X, and Facebook profile URLs (generic links removed in Phase 1 until verified).
2. **Supabase Environment Provisioning:** Confirm existing Supabase project reference or approve provisioning separate `dev`, `preview`, and `prod` projects on the free tier.
3. **Paystack Live Activation:** Confirm merchant registration, test/live keys, and allowed webhook domain.
4. **Notification & Courier Providers:** Confirm outbound email sender domain, WhatsApp Business templates, courier coverage/outpost rules, and `15-minute` online hold / assisted-order expiry windows.
5. **Commercial Margin Sign-Off:** Review contribution margin at the `R499` vs. `R500` free-delivery threshold before Phase 3 billing goes live.
