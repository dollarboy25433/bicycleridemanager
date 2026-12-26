# Bicycle Bookings

Riders reserve and pay for a bicycle at **`/book`** (e.g. `https://bicycleridemanager.onrender.com/book`). The dashboard (`/`) is for the admin only.

## Rider flow (`/book`)

1. Enter **full name** and **phone number (required)** — the M-Pesa payment prompt is sent to this number.
2. Choose a date (today or later), duration (e.g. `3` → **3hrs**), and an available bicycle. The estimated amount is shown live (`duration × rate_per_hour`).
3. Click **Pay with M-Pesa & Confirm Booking**. The app creates a pending booking and initiates a **Paystack Charge** with `mobile_money: { phone: '+254...', provider: 'mpesa' }` using the fixed business email (`mcokothtechnologies@gmail.com`).
4. A waiting modal polls Paystack verification while the rider enters their M-Pesa PIN.
5. On successful payment, a confirmation modal appears with the **M-Pesa Code**, **Ticket Code**, QR code, and a **Download Ticket** button. The rider downloads the ticket PNG and presents it at the counter to claim their ride.

Riders only see bicycle **statuses** (Available, Booked, In Use, Repair/Sold/Unavailable) — never the list of bookings or other riders' names. Abandoned unpaid bookings expire after 15 minutes.

## Admin flow (dashboard `/`)

- The calendar button next to the gear icon opens the **Booked Bikes** modal with a date filter (default **Today**), showing:
  **Bike No. | Rider Name | Date | Duration (`Booked for 3hrs`) | Status | Cancel**
  and **No bookings for this date** when empty.
- A badge shows the count of paid bookings; pending (unpaid) bookings appear as **Awaiting Payment**.
- **Verify a rider's ticket** accepts a ticket code or M-Pesa code and confirms the paid booking details.
- Admin-only API requests send `x-admin-pin` matching the `auth_pin` setting (used by the dashboard).

## Status rules

- Only a **paid** booking sets `bikes.status = 'booked'` for its booked day; cancelling restores `available` when no other booking remains that day.
- `GET /api/bikes?date=YYYY-MM-DD` overlays `booked` for that date; unpaid bookings set `reserved: true` so riders cannot double-book them, without changing the bicycle's dashboard status.
- Booked bicycles cannot be started as rides; duplicate bookings for the same bicycle/date are rejected.

## API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/bikes?date=YYYY-MM-DD` | Public | Bicycle statuses only (`booking` and rider details are admin-only) |
| `POST` | `/api/bookings` | Public | `{ rider_name, phone (required), bike, booking_date?, duration_hours }` → creates `pending_payment` with calculated `amount` |
| `POST` | `/api/bookings/:id/charge` | Public | Starts Paystack M-Pesa Charge; returns `reference`, `phone`, `amount` |
| `GET` | `/api/payments/verify/:reference` | Public | Verifies charge; on success marks booking `booked`, sets bike status, issues `ticket_code` + QR |
| `GET` | `/api/bookings` | Admin (`x-admin-pin`) | Bookings list (optional `?date=YYYY-MM-DD`) |
| `GET` | `/api/bookings/ticket/:code` | Admin | Verify a ticket code or M-Pesa code |
| `DELETE` | `/api/bookings/:id` | Admin | Cancels a booking and restores today's bicycle status |

## Database

- `bookings`: `id`, `bike`, `rider_name`, `phone`, `booking_date`, `duration_hours`, `amount`, `status` (`pending_payment` / `booked` / `cancelled` / `expired`), `payment_reference` (M-Pesa code), `ticket_code`, `created_at`.
- `payments`: `ride_id` defaults to `0` for booking payments; `booking_id` links the charge to the booking.
