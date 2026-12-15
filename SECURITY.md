# Security Policy

## Reporting a Vulnerability

**Do not report security vulnerabilities, exposed credentials, or POPIA data-privacy concerns through public GitHub issues or pull requests.**

Please report suspected vulnerabilities privately to:

- **Email:** `sankofa.digital.studios@gmail.com`
- **Subject Prefix:** `[SECURITY] golden-grace-legacy`

Include a concise description, reproduction steps using synthetic/non-personal data only, affected files or routes, and potential impact.

### Response & Disclosure SLA

- **Acknowledgement:** Within **72 hours** of receipt.
- **Triage & Remediation Plan:** Communicated privately once verified.
- **Coordinated Disclosure:** Please allow reasonable time to deploy a verified fix before any public disclosure.

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.4.x` | Yes (current production) |
| `< 1.4.0` | No — upgrade to latest `main` |

## POPIA & Secrets Hygiene

- Never commit `.env*`, service-role keys, Paystack secret keys, or raw customer PII.
- All automated UAT findings and bug reports must use synthetic fixtures only.
- Automated checks (`npm run check:security` and `npm audit --omit=dev --audit-level=high`) run in CI on pull requests and `main` pushes.
