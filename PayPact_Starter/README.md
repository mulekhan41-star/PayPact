# PayPact

PayPact is a React + Vite and Express + Prisma freelancer project workflow. It includes client and freelancer workspaces, project milestones, reviews, notifications, a project activity history, and a **demo-only** payment ledger.

> **Payments are simulated.** PayPact does not hold, charge, or transfer real money. Demo funding and release records are not payment confirmations. A verified payment provider, compliance review, and production credentials are required before enabling live payments.

## Requirements

- Node.js 20 or newer
- npm

## One-time setup

From the repository root (the directory containing the root `package.json`):

```bash
npm install
npm --prefix PayPact_Starter install
npm --prefix PayPact_Starter/backend install
```

Copy `PayPact_Starter/backend/.env.example` to `PayPact_Starter/backend/.env` if you do not already have a backend environment file. Set a unique `JWT_SECRET` of at least 24 characters. Keep `.env` files private and never commit production credentials.

### Google Sign-In setup

1. In [Google Cloud Console](https://console.cloud.google.com/), select or create a project and configure its OAuth consent screen. Add test users if the app remains in testing.
2. Under **APIs & Services → Credentials**, create an **OAuth client ID** with application type **Web application**.
3. Add the exact browser origins under **Authorized JavaScript origins**:
   - Local Vite: `http://localhost:5173` (also add `http://127.0.0.1:5173` if you use that host).
   - Production: the HTTPS origin where PayPact is served.
4. This app uses Google Identity Services' popup ID-token flow. It does **not** need an authorized redirect URI or a Google Client Secret.
5. Copy the OAuth client ID into `VITE_GOOGLE_CLIENT_ID` in `PayPact_Starter/.env` and the same value into `GOOGLE_CLIENT_ID` in `PayPact_Starter/backend/.env`. Restart both processes after changing these values.

The client ID is public configuration; the backend verifies each Google ID token against `GOOGLE_CLIENT_ID` using Google's verification library and requires a verified email. Do not put a Google Client Secret or any other secret in a `VITE_*` variable, frontend source, or GitHub. This popup flow does not use a client secret. New Google users choose Client or Freelancer, complete the regular profile and password fields, and are registered with Google's verified email without a separate OTP. Existing email-verified accounts link securely by verified email. Linked Google sign-in updates the PayPact profile name from Google's verified account name.

Manual Client and Freelancer registrations require Email OTP verification and explicit contact-data consent. Google registration uses Google's verified email instead of a separate OTP and still requires explicit contact-data consent. Phone and WhatsApp numbers remain optional profile contact fields and are not used for verification. OTP values are never written to logs or returned by the API. `OTP_MODE=dev` is reserved for automated tests; use SMTP locally for interactive registration.

For local email delivery, set `OTP_MODE=email` and configure backend-only SMTP credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and optionally `SMTP_FROM`). Alternatively use `SMTP_SERVICE=gmail` with a Gmail app password. Production uses the Resend Node.js SDK over HTTPS and requires backend-only `RESEND_API_KEY` and `EMAIL_FROM` values. Registration and password-recovery OTPs use the same delivery provider.

OTP emails use the PayPact shield-and-wordmark branding, a responsive HTML layout, a plain-text fallback, and an inline logo. Production `EMAIL_FROM` must be a sender address verified with Resend; the sender display name defaults to **PayPact** when the value is a bare address.

### Configure Resend on Render

1. Create a Resend account and generate an API key from its dashboard.
2. Verify a sending domain or sender address in Resend and complete any required DNS verification.
3. In the Render service's **Environment** settings, add `NODE_ENV=production`, `OTP_MODE=email`, `RESEND_API_KEY` (the API key from Resend), and `EMAIL_FROM` (the verified sender address, optionally formatted as `PayPact <your-verified-address>`). Keep the key in Render's backend environment only.
4. Deploy the updated backend code. Confirm the Render deployment finishes and the service becomes healthy.
5. Register using a new email address whose inbox you can access, enter the received code, then sign in. A successful provider API response means Resend accepted the message; it does not guarantee inbox placement.

### Development-only admin cleanup

To enable the destructive test-data tool locally, set `ADMIN_EMAILS` to the authorized, verified admin email address (comma-separated for multiple admins) and set `ADMIN_TEST_CLEANUP_ENABLED=true` in `PayPact_Starter/backend/.env`. The backend still requires `NODE_ENV=development`; the flag cannot enable cleanup in production or test mode. Leave the feature flag false unless you intend to use the tool, and never expose the development backend publicly.

The admin account can open **Admin Tools** from the dashboard navigation and must type `DELETE ALL TEST DATA` before cleanup. In the development database, all non-admin accounts are treated as test accounts; review the data before enabling the flag. Eligible accounts and projects are deleted in a Prisma transaction. Projects containing payment, payout, transaction, or ledger records are preserved, as are accounts needed by those records or by retained project references. Uploaded files are left untouched. The API independently checks the authenticated account's verified email and the environment guard.

Apply database migrations once:

```bash
npm --prefix PayPact_Starter/backend run db:deploy
npm --prefix PayPact_Starter/backend run db:generate
```

The freelancer email-visibility migration adds a Boolean with a default of `false`; existing freelancers remain private until they opt in. This is an additive migration and does not reset or delete database records.

For local schema development, use `npm --prefix PayPact_Starter/backend run db:migrate -- --name your_migration_name`.

## Start the complete application

From the repository root, run:

```bash
npm run dev
```

This starts the Express API on `http://localhost:5000` and the Vite frontend on `http://localhost:5173` when available. Open the Vite URL printed in the terminal; Vite selects the next free port if its default is occupied. Frontend `/api` requests are proxied to Express, so the browser uses one frontend origin and does not need CORS configuration.

If either default port is already in use, set `PORT` and `VITE_PORT` before starting (for example, `PORT=5100 VITE_PORT=5178 npm run dev`). Vite's API proxy automatically follows `PORT`.

The backend runs Prisma Client generation before starting. Health endpoints:

- `GET /api/health` — API status and configured demo payment mode
- `GET /api/health/ready` — API and database readiness

### Test registration with email OTP and Google Sign-In

Configure local SMTP in `PayPact_Starter/backend/.env`, set `NODE_ENV=development` and `OTP_MODE=email`, then start the application from the repository root:

```bash
npm run dev
```

Run through these checks in the browser:

1. Create a Client account and a Freelancer account, completing the role-specific profile and consent.
2. Leave the website, portfolio, GitHub, and LinkedIn fields empty where available. Continue registration; blank optional URLs are accepted.
3. For each account, retrieve the six-digit code from the inbox and enter it in the browser. OTP codes are not logged or returned by the API.
4. Sign out and sign in with each account's email and password.
5. Select **Continue with Google**. Existing email-verified accounts link by matching verified email; new Google users select a role and finish the profile without a separate OTP.
6. Open **Profile** and confirm the Google-linked account name and email. Open each role's dashboard and check existing projects and project workflows.

An immediate repeated OTP request returns the current cooldown instead of sending another code. IP and per-email request limits, OTP expiry, attempt limits, and single-use verification remain enabled.

To run the backend integration tests against isolated temporary SQLite databases:

```bash
cd PayPact_Starter/backend && npm test
```

To build the frontend:

```bash
npm run build
```

### Test registration with real email

Configure working SMTP credentials in `PayPact_Starter/backend/.env`, set `OTP_MODE=email`, then start the application:

```bash
npm run dev
```

Register with an email inbox you can access and enter the received code. Production uses Resend; local development uses the configured SMTP server. Real production delivery has not been verified until a configured Resend account successfully delivers an email.

To run the frontend and backend separately, use `npm run dev` from `PayPact_Starter` for Vite and `npm run dev` from `PayPact_Starter/backend` for Express. Backend integration tests use isolated SQLite databases:

```bash
cd PayPact_Starter/backend && npm test
```

## Production-style single-origin run

Build the frontend and start Express:

```bash
npm run build
npm start
```

Express serves the generated frontend from `PayPact_Starter/dist` and handles the API on the same origin. The default URL is `http://localhost:5000`; set `PORT` in the backend environment to change it. `npm start` expects migrations to have been deployed first.

## Environment

Backend variables (`PayPact_Starter/backend/.env`):

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | Express listen port | `5000` |
| `NODE_ENV` | Runtime environment (`production` requires Resend email configuration) | `development` |
| `DATABASE_URL` | Prisma SQLite connection (relative to `backend/prisma/schema.prisma`) | `file:./dev.db` |
| `JWT_SECRET` | JWT signing secret; at least 24 characters | Required |
| `PAYMENT_MODE` | Payment adapter mode | `DEMO` |
| `PAYOUT_MODE` | Payout adapter mode | `DEMO` |
| `FILE_STORAGE_PATH` | Private directory for submission attachments | `./private_uploads` (backend working directory) |
| `GOOGLE_CLIENT_ID` | Audience accepted by server-side Google ID-token verification | Optional |
| `ADMIN_EMAILS` | Comma-separated verified emails authorized to see admin tools | Unset |
| `ADMIN_TEST_CLEANUP_ENABLED` | Explicit opt-in for development-only test data cleanup | `false` |
| `OTP_MODE` | Email verification mode (`email` for delivery; `dev` is test-only) | `email` |
| `RESEND_API_KEY`, `EMAIL_FROM` | Backend-only Resend API key and verified sender; required in production | Required in production |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Local SMTP server configuration when `OTP_MODE=email` | Provider-specific |
| `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Backend-only local SMTP authentication and sender address | Required for local SMTP |
| `SMTP_SERVICE` | Nodemailer service shortcut, e.g. `gmail`, when no SMTP host is supplied | Optional |

Only `PAYMENT_MODE=DEMO` and `PAYOUT_MODE=DEMO` are accepted. The payment adapter lives in `backend/src/services/payment-provider.js`; replace it with a verified provider adapter and webhook-backed transaction state before introducing any real payment flow. Never put payment secrets in frontend variables.

## Implemented workflows

- Role-aware client/freelancer registration with profile records and required email verification; existing accounts remain verified for login
- Hashed email OTPs with five-minute expiry, five attempts, 60-second resend cooldown, rate limits and single-use verification
- Optional Google sign-in with server-verified ID tokens, verified-email account linking, and role-aware registration for new users
- Freelancer directory email is opt-in per freelancer profile and returned only to authenticated clients
- Password recovery using hashed, expiring, single-use OTP records, attempt limits, resend cooldowns, and one-use reset sessions
- Independent client projects, each with at least three ordered payment phases whose allocations exactly match the project budget; unstarted plans can be revised on the same project
- Freelancer project discovery/search and atomic single-freelancer acceptance
- Phase-specific work submissions, revision/rejection history, authenticated deliverable files, client review, and phase-by-phase approval/release
- Sequential phase unlocking only after the prior phase is approved and its release is recorded
- Demo funding and approval-gated, idempotent demo release records with a 2% example platform fee
- Project-level funding state, payment ledger, activity history and user notifications
- Completed milestone submissions with HTTPS preview/GitHub links, private screenshots and ZIP attachments; archive paths and secret/dependency/build folders are screened before storage
- Sandboxed client preview, authenticated attachment downloads and revision/rejection decisions
- Earnings ledger with net amounts after the example fee and payout request idempotency
- Per-project workspace codes generated on project acceptance, eight-day fixed expiry, single-use redemption and project-scoped rotating authorizations
- Workspace connection status/history, manual revocation, completion/cancellation/reassignment revocation and filtered selected-folder metadata sync
- Provider setup/deployment history that explicitly remains blocked until a deployment adapter exists
- Ownership checks, role checks, input validation, password hashing, JWT expiry and API rate limiting

## Project phases and payments

Every new project remains one `Project` record. Its `ProjectPhase` rows, submissions, revision notes, payment records, ledger entries, and notifications are linked to that project and phase. A freelancer may submit only for the assigned project; only its client can review work. Phase submissions are retained as a version history. The next phase stays locked until the previous phase has both an approval and a recorded release.

The existing ₹20,000 project is preserved. Its original ₹5,000 release transaction is linked to a completed historical phase and a ledger entry; the migration does not create another transaction or modify the original record. The project is corrected to `IN_PROGRESS` / `PARTIALLY_RELEASED`, leaving ₹15,000 for the client to configure as subsequent phases through **Manage Project Phases** after the historical phase is confirmed released.

All payment activity remains **DEMO**. New release calculations use the requested 2% example fee; previously stored financial records are not rewritten. Approval records a simulated phase release in a database transaction and an idempotent ledger entry; it does not hold or transfer funds or claim provider confirmation. A real gateway and verified provider/webhook adapter are not configured.

Apply migrations before starting an existing checkout:

```bash
npm --prefix PayPact_Starter/backend run db:deploy
```

The phase integration test uses a temporary SQLite database and a locally running Node.js environment:

```bash
npm run test:phases
```

It exercises project creation/phase validation, acceptance, demo funding, sequential submissions and releases, duplicate approval protection, revision history, client ownership, cross-project phase isolation, and project completion.

## Universal Workspace Access

The backend API and data model support project-scoped workspace authorizations, but **Visual Studio Code is currently the only supported editor integration**. Cursor, Windsurf, JetBrains IDEs, and other editors do not yet have working integrations and must not be treated as connected.

When a freelancer accepts a project, PayPact generates a cryptographically random `PP-XXXX-XXXX` code. It is valid for exactly eight days, is single-use, and is stored server-side only as a SHA-256 hash. The code is shown once in the dashboard so it can be copied into **PayPact: Connect Account**. The extension requires the assigned freelancer to sign in before redeeming it, and the backend verifies the account/project assignment. The code cannot be recovered later; if lost, wait until it expires (or revoke access) and issue a replacement while the project remains active and assigned to that freelancer. The eight-day expiry is not extended by use.

The VS Code extension stores per-project access and refresh credentials in VS Code `SecretStorage`, rotates the refresh credential on use, and remembers the explicitly selected folder locally so it can survive VS Code or computer restarts. Authorization is restricted to that project and expires with the original code. A client cannot use connector APIs to access a freelancer's computer. The freelancer can revoke access from the dashboard or run **PayPact: Disconnect Account**. Access is also revoked when all project phases (or legacy milestones) are submitted, the project completes or is cancelled, or a client reopens an eligible project for reassignment. Reassignment is only available before demo funding or milestone work begins; the next freelancer gets a fresh code on acceptance.

Install instructions are in `vscode-extension/README.md`. The extension sends the selected folder name, technology/build metadata and filtered relative filenames only; it does not send the folder's absolute path, source files, `.env` values or other file contents. It excludes environment files, private keys, dependency/build directories and symlinks. Do not upload secrets or material you are not authorized to share.

The `ProjectWorkspaceCode`, `WorkspaceAuthorization`, `WorkspaceConnection`, and `WorkspaceActivity` data are stored in the additive Prisma migration under `backend/prisma/migrations/`. Workspace API endpoints are mounted under `/api/integrations/workspace`; project ownership and freelancer assignment are checked for every connector operation. Pairing attempts are rate limited, refresh credentials are one-time rotated, and project codes are not logged or returned by status endpoints.

## Deployment and payouts

Vercel/Netlify deployment requests are recorded as `BLOCKED_CONFIGURATION`; the app has **no deployment provider adapter**, isolated builder, upload pipeline, or live URL generation. Adding provider credentials alone will not deploy anything. No project files or environment variables are uploaded and no arbitrary browser-provided commands are executed.

The payout UI accepts only a bank name, IFSC and the last four digits for masked demo display. It never accepts or stores the full account number. Beneficiaries remain `NOT_VERIFIED`. Demo payout requests reserve their eligible demo ledger entry and remain `NOT_CONFIGURED`; they are not sent to a bank and are not marked successful. RazorpayX credentials/webhooks and a verified payout adapter are not implemented. Do not enter real bank/payment credentials in this prototype.

The project preview uses a restrictive iframe sandbox and an external-link fallback because many sites disallow embedding. There is no automatic seven-day release, formal dispute service, production identity verification, payment custody, real provider webhook verification, or money settlement. Review provider, legal, privacy and operational requirements before any production integration.
