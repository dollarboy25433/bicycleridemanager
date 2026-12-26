# Bicycle Bookings

Customers can reserve a bicycle for a specific date and duration at **`/book`** (e.g. `https://bicycleridemanager.onrender.com/book`).

## How it works

1. Open `/book`, enter the rider name (phone optional), choose a date and duration (e.g. `3` → **Booked for 3hrs**), and select an available bicycle.
2. `POST /api/bookings` creates the booking and, if it is for **today**, sets that bicycle's status to **`booked`** in the `bikes` table (with a note like `Booked by John Doe for 3hrs`).
3. On the dashboard, a **calendar button** next to the gear icon opens the **Booked Bikes** modal listing **Bike No., Rider Name, Date, Duration (`Booked for 3hrs`), Status**, with a **Cancel** action and a **Book a Bike** shortcut. A badge shows the number of active bookings.
4. Booked bicycles are highlighted in amber with a 📅 icon in both the dashboard bicycle selector and `/book`, and cannot be started as rides or double-booked on the same date.
5. For future dates, `GET /api/bikes?date=YYYY-MM-DD` reports a bicycle as `booked` on that date without blocking it on other days.
6. Cancelling a booking (`DELETE /api/bookings/:id`) releases the bicycle back to `available` when no other booking remains for that day.

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/bookings` | Active bookings (optional `?date=YYYY-MM-DD`), ordered newest first |
| `POST` | `/api/bookings` | `{ rider_name, phone?, bike, booking_date?, duration_hours }` — `duration_hours` must be > 0 and ≤ 24 |
| `DELETE` | `/api/bookings/:id` | Cancels a booking and restores today's bicycle status |
| `GET` | `/api/bikes?date=YYYY-MM-DD` | Bikes with effective status for that date (`booked` overlay) |

## Database

New `bookings` table (auto-created in both PostgreSQL and SQLite): `id`, `bike`, `rider_name`, `phone`, `booking_date`, `duration_hours`, `status` (`booked` / `cancelled`), `created_at`.
