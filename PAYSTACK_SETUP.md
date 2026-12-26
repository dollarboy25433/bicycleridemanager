# Paystack Charge Payment Setup

When a rider clicks **STOP RIDE**, the app now asks how the customer will pay:

1. **Prompt Customer (M-Pesa)** — creates a Paystack Charge (`mobile_money` with `provider: "mpesa"` and the rider's phone, KES). A **Waiting for M-Pesa payment verification** modal appears with a spinner and the reference while the app polls Paystack for confirmation. Once verified, a **Payment Successful** modal with a circular green tick appears, with a **Print Receipt** button.
2. **Proceed with Cash** — finalizes the ride immediately as cash and shows the same success modal.

The **RECEIPT** button in the table (and in the success modal) prints **Payment Method** and the reference: for M-Pesa payments, Paystack's `receipt_number` (the M-Pesa confirmation code, e.g. `SLF3K9T2QP`) is stored and displayed as **M-Pesa Code**; cash payments show a `CASH-...` **Reference Number**. Paystack's own reference remains stored in the `payments` table for verification.

## Configuration

### Option A — Settings modal (recommended)
1. Open **Settings** (gear icon in header).
2. Paste your Paystack secret key (`sk_test_...` or `sk_live_...`) into **Paystack Secret Key**.
3. Click **Save Settings**. The key is stored server-side and is **never returned** by `/api/settings` (only `paystack_configured` / `paystack_mode` are exposed).

### Option B — `.env` file (auto-loaded on startup)
Create a `.env` file next to `server.js`:
```env
PAYSTACK_SECRET_KEY=<your-paystack-secret-key>
PUBLIC_URL=https://philologic-debi-unsophisticatedly.ngrok-free.dev
```
Then start normally with `node server.js` — no `dotenv` package or extra flags are needed. Supported keys:
- `PAYSTACK_SECRET_KEY` — takes precedence over the Settings value; Settings will show **Configured (live)** once loaded.
- `PUBLIC_URL` — public HTTPS base URL used as Paystack's `callback_url` (`<PUBLIC_URL>/payment/callback`). Replace the placeholder with your real ngrok/public URL so Paystack can redirect back after payment.
- `PORT`, `PAYSTACK_DEFAULT_EMAIL` (optional).
- `PAYSTACK_MOBILE_MONEY_PROVIDER` (optional, defaults to `mpesa`): the charge sends `mobile_money: { phone, provider }` so the customer gets an M-Pesa prompt on their phone. If a ride has no phone number, the charge falls back to Paystack's hosted checkout.

Variables already set in the OS/shell environment take precedence over `.env`.

## Default Paystack email
All Paystack Charge requests use the fixed business email **`mcokothtechnologies@gmail.com`** — no email is requested from the rider. To change it, update `DEFAULT_PAYSTACK_EMAIL` in `server.js`.

## Endpoints added
- `POST /api/payments/charge` — creates a Paystack Charge for an active ride, returns `reference`, `authorization_url`, `amount`, `currency`.
- `GET /api/payments/verify/:reference` — verifies with Paystack (`GET /transaction/verify/:reference`) and finalizes the ride only when the payment succeeds and the amount/currency match.
- `GET /payment/callback?reference=...` — Paystack redirect landing page; verifies the payment and notifies the dashboard popup via `postMessage`.
- `PATCH /api/rides/:id/stop` now accepts `payment_method` (`cash` / `paystack`) and `payment_reference`.

## Database changes (auto-migrated on startup)
- `rides.payment_method` (default `cash`), `rides.payment_reference` (and legacy `rides.email` column kept for existing databases)
- `payments` table tracks charge references, amounts, and status to prevent duplicate finalization
- Existing completed rides are backfilled with `payment_method = 'cash'` and `CASH-LEGACY-<id>` references
