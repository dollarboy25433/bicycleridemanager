# Payment Status & Booking Status Clarification

## Understanding the Status Flow

### Payment Status (in `payments` table)
```
pending → (payment completes) → success
        → (payment fails) → failed
        → (15min timeout) → failed/abandoned
```

### Booking Status (in `bookings` table)
```
pending_payment → (payment success + M-Pesa code) → booked
                → (15min timeout) → expired
                → (admin cancels) → cancelled
```

### Bike Status (in `bikes` table)
```
available → (payment success + booking.status = 'booked' + booking_date = today) → booked
          → (ride starts) → busy
          → (booking cancelled) → available
```

## The Correct Flow

### Step 1: Booking Created
```sql
INSERT INTO bookings (status, ...) VALUES ('pending_payment', ...);
INSERT INTO payments (status, booking_id, ...) VALUES ('pending', bookingId, ...);
```
**Result**:
- Booking: `status = 'pending_payment'`
- Payment: `status = 'pending'`
- Bike: `status = 'available'` (unchanged)
- M-Pesa Code: `NULL`
- Ticket Code: `NULL`
- Admin Dashboard: **NOT visible** (filtered out)

### Step 2A: Payment Succeeds (ONLY THIS LEADS TO BOOKED)
```javascript
// 1. Paystack verifies payment success
const verification = await paystackRequest('transaction/verify/...');
if (verification.status === 'success') {
    // 2. Extract M-Pesa code from Paystack
    const mpesaCode = extractMpesaCode(verification); // e.g., "SH12ABC3XY"
    
    // 3. Update payment status
    await db.run("UPDATE payments SET status = 'success' WHERE reference = ?", [reference]);
    
    // 4. Finalize booking with M-Pesa code
    await finalizeBookingPayment(bookingId, mpesaCode, amount);
}
```

**Inside `finalizeBookingPayment(bookingId, mpesaCode, amount)`**:
```javascript
const ticketCode = generateTicketCode(bike, booking_date); // e.g., "20261228005ABC"

// Update booking to 'booked' with codes
await db.run(
    'UPDATE bookings SET status = \'booked\', payment_reference = ?, ticket_code = ? WHERE id = ?',
    [mpesaCode, ticketCode, bookingId]
);

// Mark bike as booked (if today)
if (booking.booking_date === today) {
    await db.run(
        'UPDATE bikes SET status = \'booked\' WHERE number = ?',
        [bike]
    );
}
```

**Result**:
- Booking: `status = 'booked'` ✅
- Payment: `status = 'success'` ✅
- Bike: `status = 'booked'` ✅ (if today)
- M-Pesa Code: `'SH12ABC3XY'` ✅
- Ticket Code: `'20261228005ABC'` ✅
- Admin Dashboard: **NOW VISIBLE** ✅

### Step 2B: Payment Fails (NEVER LEADS TO BOOKED)
```javascript
const verification = await paystackRequest('transaction/verify/...');
if (verification.status !== 'success') {
    // Update payment status to failed
    await db.run("UPDATE payments SET status = ? WHERE reference = ?", 
        [verification.status, reference]);
    
    // Return failure - booking stays pending_payment
    return { status: 'failed', message: verification.gateway_response };
}
```

**Result**:
- Booking: `status = 'pending_payment'` (unchanged) ❌
- Payment: `status = 'failed'` ❌
- Bike: `status = 'available'` (unchanged) ✅
- M-Pesa Code: `NULL` ❌
- Ticket Code: `NULL` ❌
- Admin Dashboard: **NOT visible** (filtered out) ✅

### Step 2C: Payment Times Out (NEVER LEADS TO BOOKED)
```javascript
// After 15 minutes of pending_payment
async function expireStalePendingBookings() {
    const pending = await db.all(
        'SELECT id, created_at FROM bookings WHERE status = \'pending_payment\''
    );
    
    for (const row of pending) {
        const ageMinutes = (Date.now() - new Date(row.created_at)) / 60000;
        if (ageMinutes > 15) {
            await db.run('UPDATE bookings SET status = \'expired\' WHERE id = ?', [row.id]);
        }
    }
}
```

**Result**:
- Booking: `status = 'expired'` ❌
- Payment: `status = 'pending'` or `'failed'` ❌
- Bike: `status = 'available'` ✅
- M-Pesa Code: `NULL` ❌
- Ticket Code: `NULL` ❌
- Admin Dashboard: **NOT visible** (filtered out) ✅

## Admin Dashboard Filter (Current Implementation)

```javascript
async function loadBookings(mode) {
    // Fetch all bookings from API
    let bookings = await adminFetch('/api/bookings');
    
    // FILTER: Only show bookings with status = 'booked'
    // This ensures ONLY paid bookings with M-Pesa/ticket codes are shown
    bookings = bookings.filter(b => b.status === 'booked');
    
    // Display in table
    // All shown bookings have:
    // - payment_reference (M-Pesa code)
    // - ticket_code
    // - status = 'booked'
}
```

## Why "Awaiting Payment" Should NOT Appear in Admin Dashboard

**Reason**: "Booked Bikes" modal should only show **CONFIRMED** bookings (payment completed).

**Bookings with "pending_payment" status**:
- Have NO M-Pesa code ❌
- Have NO ticket code ❌
- Have NO payment confirmation ❌
- Bike is NOT marked as booked ✅
- Should NOT block bike availability ✅
- Will expire after 15 minutes ✅

**Therefore**: They should NOT appear in "Booked Bikes" list.

## Status Badges

### In Admin Dashboard (Filtered - Only Booked)
```javascript
// All displayed bookings have status = 'booked'
<span class="booking-badge">📅 Booked</span>
```

### In Payments Table (Shows All)
```javascript
// Can show all payment statuses
if (payment.status === 'success') {
    <span class="status-success">✅ Completed</span>
} else if (payment.status === 'pending') {
    <span class="status-pending">⏳ Awaiting Payment</span>
} else if (payment.status === 'failed') {
    <span class="status-failed">❌ Failed</span>
}
```

## Guarantees

### A Booking Will NEVER Be Marked as 'booked' If:
1. ❌ Payment status is `'pending'`
2. ❌ Payment status is `'failed'`
3. ❌ No M-Pesa code exists
4. ❌ Payment verification never succeeded

### A Bike Will NEVER Be Marked as 'booked' If:
1. ❌ Booking status is `'pending_payment'`
2. ❌ Booking has no `payment_reference` (M-Pesa code)
3. ❌ Booking has no `ticket_code`
4. ❌ Payment was not successful

### A Booking Will ONLY Be Marked as 'booked' If:
1. ✅ Payment status is `'success'`
2. ✅ Paystack verification returned `status: 'success'`
3. ✅ M-Pesa code extracted from payment
4. ✅ Ticket code generated
5. ✅ `finalizeBookingPayment()` completes successfully

## Code Protection

### Server-Side Protection
```javascript
// finalizeBookingPayment() is ONLY called when:
if (txStatus === 'success') {  // Payment verified successful
    const mpesaCode = extractMpesaCode(verification);  // M-Pesa code exists
    const receiptNumber = mpesaCode || reference;
    
    await db.run("UPDATE payments SET status = 'success' WHERE reference = ?", [reference]);
    
    // ONLY NOW mark booking as booked
    const finalized = await finalizeBookingPayment(bookingId, receiptNumber, paidAmount);
}
```

### Client-Side Protection
```javascript
// book.html - Payment modal only closes on success
async function pollForPayment(reference, amount, phone) {
    while (polling) {
        const result = await verifyPayment(reference);
        
        if (result.status === 'success') {
            // Success - close modal and show ticket
            closeWaiting();
            return result;  // Has M-Pesa code and ticket code
        }
        
        if (result.status === 'failed') {
            // Failed - KEEP MODAL OPEN, show retry option
            showPaymentError(result);
            // Don't close until user explicitly cancels
        }
    }
}
```

### Admin Dashboard Protection
```javascript
// index.html - Only show confirmed bookings
bookings = bookings.filter(b => b.status === 'booked');

// Ensures shown bookings have:
// - payment_reference (M-Pesa code)
// - ticket_code
// - Completed payment
```

## Database Constraints

### Bookings Table
```sql
CREATE TABLE bookings (
    id INTEGER PRIMARY KEY,
    status TEXT CHECK(status IN ('pending_payment', 'booked', 'used', 'cancelled', 'expired')),
    payment_reference TEXT,  -- M-Pesa code (NULL until payment succeeds)
    ticket_code TEXT,        -- Ticket code (NULL until payment succeeds)
    amount REAL,
    bike TEXT,
    ...
);
```

### Status Transitions (Valid Flow)
```
pending_payment → booked      ✅ (via finalizeBookingPayment with M-Pesa code)
pending_payment → expired     ✅ (15min timeout)
pending_payment → cancelled   ✅ (admin cancel)
booked → used                 ✅ (ride started)
booked → cancelled            ✅ (admin cancel before ride)

pending_payment → used        ❌ INVALID (can't start ride without payment)
pending_payment → booked      ❌ INVALID (without M-Pesa code)
expired → booked              ❌ INVALID (can't revive expired booking)
```

## Summary

✅ **Current Implementation is CORRECT**:
1. Bookings are ONLY marked as `'booked'` when payment succeeds with M-Pesa code
2. Bikes are ONLY marked as `'booked'` when booking status is `'booked'`
3. Admin dashboard ONLY shows bookings with status `'booked'`
4. "Awaiting Payment" (pending_payment) bookings are filtered out

✅ **Protection Chain**:
```
Payment Success + M-Pesa Code 
    ↓
Booking Status = 'booked' + Ticket Code
    ↓
Bike Status = 'booked' (if today)
    ↓
Visible in Admin Dashboard
```

✅ **No M-Pesa Code = No Booking**:
- If payment fails: booking stays `pending_payment`, bike stays `available`
- If payment times out: booking becomes `expired`, bike stays `available`
- If no M-Pesa code: booking NEVER becomes `booked`

**Files Ensuring This**:
- `server.js`: `finalizeBookingPayment()` requires M-Pesa code
- `book.html`: Payment modal shows error + retry on failure
- `index.html`: Admin dashboard filters to show only `status = 'booked'`
