# Deploying to Render

## Fix for the Python/Pillow build error

Render uses Python 3.14, which had no wheel for the old pinned `Pillow==10.1.0`, causing
`KeyError: '__version__'` during wheel build. `requirements.txt` is now unpinned
(`pytesseract`, `opencv-python-headless`, `Pillow`, `numpy`) so pip installs Python 3.14-compatible wheels.
`opencv-python-headless` also avoids needing GUI/GL system libraries on Linux.

## Build & start commands (Render Dashboard → Settings → Build & Deploy)

**Build Command:**
```bash
apt-get update && apt-get install -y tesseract-ocr && npm install && pip install -r requirements.txt
```

**Start Command:**
```bash
node server.js
```

The `tesseract-ocr` apt package is required for the ID card OCR scanner (`/api/ocr`).
Alternatively, connect the repo with `render.yaml` (Blueprint), which sets these commands automatically.

## Environment Variables (Render Dashboard → Environment)

| Key | Value |
| --- | --- |
| `DATABASE_URL` | Your Aiven PostgreSQL URL (`postgres://...?sslmode=require`) |
| `PAYSTACK_SECRET_KEY` | Your Paystack secret key (`sk_live_...` or `sk_test_...`) |
| `PUBLIC_URL` | `https://bicycleridemanager.onrender.com` (used as Paystack Charge `callback_url`) |
| `PAYSTACK_DEFAULT_EMAIL` | `mcokothtechnologies@gmail.com` (optional; this is the default) |

`PORT` is injected automatically by Render — do not set it manually.

## Verify after deploy

- `GET https://<your-render-url>/api/settings` → includes `"database": "postgres"` and `"paystack_configured": true`
- `GET https://<your-render-url>/api/stats` → rides and revenue from Aiven
- `GET https://<your-render-url>/scanner` → mobile OCR scanner
