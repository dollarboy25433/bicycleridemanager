# PostgreSQL Cloud Database Setup

The app now supports a cloud PostgreSQL database. When credentials are present in `.env`, it connects to PostgreSQL automatically; when they are absent, it keeps using the local `bicycle_rides.db` SQLite file.

## 1. Add credentials to `.env`

Preferred (single URL — Neon, Supabase, Render, Railway, Heroku, etc.):

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require
```

Or individual variables:

```env
PGHOST=your-host.example.com
PGPORT=5432
PGUSER=your_user
PGPASSWORD=your_password
PGDATABASE=your_database
PGSSL=true
```

Optional:
- `PGSSL=false` — disable TLS (for local PostgreSQL without SSL).
- `DB_FALLBACK_SQLITE=true` — if the cloud connection fails at startup, fall back to local SQLite instead of exiting.

See `.env.example` for the full template.

## 2. Restart the server

```powershell
node server.js
```

On startup you should see:

```
Database: PostgreSQL (cloud) connected and ready
💾 Database: PostgreSQL (cloud)
```

`GET /api/settings` also reports `"database": "postgres"` (or `"sqlite"`).

## 3. Tables created automatically

`rides`, `settings`, `bikes`, and `payments` are created automatically with default settings (`rate_per_hour = 50`, `auth_pin = 9198`) and bikes `1`–`20`. All existing API endpoints work unchanged.

## 4. Copy existing local data (optional, once)

To import your current `bicycle_rides.db` into the new PostgreSQL database after adding credentials:

```powershell
node migrate-to-postgres.js
```

This inserts rides, settings, bikes, and payments with `ON CONFLICT DO NOTHING` (safe to re-run) and advances the ride ID sequence.

## Troubleshooting

- **Connection timed out**: check the host/port, firewall, and that your cloud DB allows connections from your IP.
- **`password authentication failed`**: verify user/password and URL encoding of special characters (`@`, `#`, `:` → percent-encoded).
- **SSL error**: keep `?sslmode=require` in `DATABASE_URL` or set `PGSSL=true`; TLS uses `rejectUnauthorized: false` for self-signed cloud certificates.
- **Credentials not picked up**: `.env` is loaded from the project root; real OS environment variables take precedence. Restart Node after editing `.env`.
