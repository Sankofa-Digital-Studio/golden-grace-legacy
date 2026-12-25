# Golden Grace Legacy — Release Readiness, Evidence Ledger & Operations Runbook

## 1. Phase 0–10 Delivery & Evidence Ledger

| Phase | Deliverable | Evidence / Status |
| --- | --- | --- |
| **0. Baseline** | `docs/PHASE_0_BASELINE.md`, domain/alias audit, `dev` trunk alignment | **MERGED (`v1.4.2`, `794e6c4`)** |
| **1. Storefront & Pricing** | Integer-cent `R500`/`R75` rules, SA delivery validation, `v2` cart storage, `"Your bag is empty"`, private WhatsApp street omission, footer policy `<dialog>`s, mobile overlap fix | **MERGED (`v1.4.2`, `794e6c4`)** |
| **2. Backend Schema & RBAC** | 3 portable **Neon PostgreSQL 17** migrations (`db/migrations/001..003*.sql`, 37/37 RLS tables, 0 Supabase `auth.*`), 7 roles, append-only audit, last-owner guard, `FOR UPDATE` stock reservation, JSON 404 boundary, `cpt1`, `goldengrace-preview.vercel.app` attached | **MERGED (`0e86d73`, PR #38)** |
| **3. Commerce & Finance API** | `POST /api/v1/quotes`, `/orders`, `/orders/:id/payment`, `/webhooks/payments` (HMAC-SHA512), `/staff/orders/:id/events` (assisted EFT, unpaid dispatch block, refunds, quarantine, cancel) | **MERGED (`e1e37bb`, PR #39)** — live Vercel preview `cpt1` routing verified |
| **4. Customer Experience** | `api/_lib/customer-service.js`, `POST /api/v1/tracking/recover`, `GET /api/v1/me/orders` — SHA-256 guest link digests, non-enumerating recovery, verified order claiming, saved addresses, favourites, reorder repricing, private invoice tokens, separate consents | **COMPLETE IN PR (adapter-backed, verified locally)** |
| **5. Staff Operations Dashboard** | `api/_lib/ops-service.js`, `POST /api/v1/staff/dashboard` — all 10 Blueprint modules (`overview`, `orders`, `inventory`, `products`, `customers`, `deliveries`, `finance`, `content`, `reports`, `settings`), SAST reporting, versioned content restore, daily close | **COMPLETE IN PR (adapter-backed, verified locally)** |
| **6. Harvest & Traceability** | `api/_lib/harvest-service.js`, `POST /api/v1/staff/packing-runs` — apiaries, lots, atomic 50 kg packing runs w/ packaging consumption & mass balance, forward/backward traceability, shared-lot quarantine cascade | **COMPLETE IN PR (adapter-backed, verified locally)** |
| **7. Fulfilment & Reconciliation** | `api/_lib/fulfilment-service.js` — `$0` Google Maps waybill links, Places free-cap guard (`9,000/10,000`), POPIA-safe GA4 helper, deduplicated notification dispatcher w/ retry (never reverses payment), invoice snapshot, daily settlement reconciliation | **COMPLETE IN PR (adapter-backed, verified locally)** |
| **8. QA & Acceptance (`T01`–`T08`)** | Automated tests covering `T01`–`T06`, `T08` isolated state restore drill, security/secret scans, rollout & brand-safety audits | **VERIFIED LOCALLY** (`T07` physical Android Chrome / iPhone Safari hardware UAT remains an external gate) |
| **9. Release Readiness** | Release checklist, additive migration policy, rollback steps, owner sign-off gates below | **DOCUMENTED** (pending live credentials & owner sign-off) |
| **10. Monitoring & Handover** | 5-minute dual-domain probe spec, incident response runbook, 7-role training drills below | **DOCUMENTED** (pending external uptime monitor activation) |

---

## 2. Dual-Domain Monitoring Spec (Every 5 Minutes)

Probe independently with a second retry check on failure; **never include PII in alert payloads**:
1. `https://goldengracelegacy.co.za/` — HTTP `200`, valid TLS, `<title>` contains `Golden Grace`, CSP header present.
2. `https://www.goldengracelegacy.co.za/` — HTTP `200`, valid TLS, apex/www parity.
3. `https://goldengracelegacy.co.za/api/v1/health` — HTTP `200`, `application/json`, `{"ok":true}`, `Cache-Control: no-store`.
4. `https://goldengracelegacy.co.za/api/v1/nonexistent` — HTTP `404`, `application/json`, `API_ROUTE_NOT_FOUND` (no HTML leaked).
5. `https://goldengrace-preview.vercel.app/api/v1/health` — HTTP `200` on `preview` branch.

Route confirmed outages to both the **Technical Owner** and **Business Owner**.

---

## 3. Incident Response & Rollback Runbook

- **Checkout or Payment Instability:** Pause affected payment creation, preserve all pending `orderReference` values, show WhatsApp/support assistance, and reconcile in-flight Paystack references before inviting retries. Never auto-charge twice.
- **Domain Detachment:** Compare DNS records against Vercel project domain assignments (`goldengracelegacy.co.za`, `www.goldengracelegacy.co.za`, `goldengrace-preview.vercel.app`) and inspect the latest production deployment before altering DNS.
- **Database & Code Rollback:** Apply additive SQL migrations only. Roll back application code via Vercel instant rollback while **retaining all new payment, order, and stock ledger events**. Never restore an older database snapshot over newer paid orders without full finance reconciliation.

---

## 4. Seven-Role Training Drills (Handover)

| Role | Exercise | Pass Criterion |
| --- | --- | --- |
| **Sales consultant** | Draft R205 WhatsApp order | Street address omitted; cannot confirm funds received |
| **Finance officer** | Reconcile mismatch + partial refund | Screenshot-only rejected; over-refund blocked |
| **Dispatch officer** | Attempt unpaid order dispatch | Rejected with `UNPAID_ORDER_DISPATCH_BLOCKED` |
| **Operations manager** | Commit 50 kg pack run + quarantine shared lot | Mass balances; affected batches blocked from shipping |
| **Content manager** | Publish & restore prior revision | Restores without code deploy; no customer/finance access |
| **Technical administrator** | Review health & audit diagnostics | Redacted logs only; no financial approval |
| **Business owner** | Revoke staff permission & update delivery rule | Immediate next-request denial; audit logs actor + prior value |

---

## 5. External Gates Pending Live Credentials / Hardware

These items **cannot** be completed from a local workstation and require owner action before live public launch:
1. Link **Neon Postgres** (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `APPROVED_DB_HOST`) to `golden-grace-legacy` on Vercel and execute `db/migrations/001..003*.sql` + `db/seed.sql`, then run live cross-account RLS & backup-restore drills against Neon.
2. Confirm **Paystack** merchant agreement and inject live `PAYSTACK_SECRET_KEY` (`sk_live_*`) / webhook URL `https://goldengracelegacy.co.za/api/v1/webhooks/payments`.
3. Complete **WhatsApp Business** approved templates, outbound **email** sender authentication (SPF/DKIM/DMARC), and courier account agreements.
4. Execute **T07 physical hardware UAT** on Android Chrome and iPhone Safari (keyboard, focus, zoom, screen reader, reduced motion, slow 3G/Data-Saver).
5. Record explicit **Business Owner go-live sign-off**.
