# Testing Guide - Real-time Updates & Double-Booking Prevention

## Prerequisites
- Server running on http://localhost:3001
- Multiple browser tabs/windows for testing

## Test 1: WebSocket Connection Verification

**Steps:**
1. Open http://localhost:3001 in your browser
2. Open Browser DevTools (Press F12)
3. Go to the Console tab
4. Look for these messages:
   ```
   ✅ WebSocket connected
   ✅ Registered as admin dashboard
   ```

**Expected Result:** Both messages appear, confirming WebSocket is connected

**If connection fails:**
- Check server is running: `netstat -ano | findstr :3001`
- Check for errors in server console
- Try refreshing the page

---

## Test 2: Real-time Booking Updates

**Steps:**
1. Open **Admin Dashboard** in Tab 1: http://localhost:3001
2. Open **Booking Page** in Tab 2: http://localhost:3001/book.html
3. In Tab 2, fill out the booking form:
   - Rider Name: "Test Rider"
   - Phone: 0712345678
   - Select any available bike
   - Select today's date
   - Duration: 2 hours
4. Click "Book Now"
5. **Immediately switch to Tab 1** (Admin Dashboard)

**Expected Results:**
- ✅ Bookings badge count increases instantly (no 30-second wait)
- ✅ If bookings modal is open, new booking appears instantly
- ✅ If bike was booked for today, its status changes to "booked" instantly
- ✅ Console shows: `📨 WebSocket message: booking_created`

**Before this fix:** Would take up to 30 seconds to see the update

---

## Test 3: Real-time Ride Updates

**Steps:**
1. Open Admin Dashboard in Tab 1
2. Start a new ride:
   - Name: "Test Rider"
   - Bike: Any available bike (e.g., #5)
   - Click "Start Ride"
3. Watch the dashboard

**Expected Results:**
- ✅ New ride appears in "Active Rides" instantly
- ✅ Bike card shows "In Use" status instantly
- ✅ Console shows: `📨 WebSocket message: ride_started`

4. Stop the ride:
   - Click "Stop Ride"
   - Enter payment amount
   - Click "Complete Ride"

**Expected Results:**
- ✅ Ride moves to completed rides instantly
- ✅ Total revenue increases instantly
- ✅ Bike status updates instantly
- ✅ Console shows: `📨 WebSocket message: ride_completed`

---

## Test 4: Real-time Bike Status Updates

**Steps:**
1. Open Admin Dashboard in **two separate browser tabs** (Tab 1 and Tab 2)
2. In Tab 1, find any bike card (e.g., Bike #10)
3. Change its status to "Under Repair"
4. **Immediately switch to Tab 2**

**Expected Results:**
- ✅ Tab 2 shows Bike #10 as "Under Repair" instantly (no page refresh needed)
- ✅ Console in Tab 2 shows: `📨 WebSocket message: bike_status_changed`

---

## Test 5: Double-Booking Prevention (Automated)

**Steps:**
1. Ensure server is running
2. Run the automated test:
   ```powershell
   node test-double-booking.js
   ```

**Expected Output:**
```
═══════════════════════════════════════════════════
Testing Double-Booking Prevention
═══════════════════════════════════════════════════

Test Parameters:
  Bike: #1
  Date: 2026-12-26
  Duration: 2 hours

Sending two simultaneous booking requests...

Results:
─────────────────────────────────────────────────

Booking Request #1:
  Status: 201
  Success: true
  Booking ID: 123
  Status: pending_payment

Booking Request #2:
  Status: 400
  Success: false
  Error: This bicycle is already booked for that date.

═══════════════════════════════════════════════════
Test Summary:
═══════════════════════════════════════════════════
Successful bookings: 1
Failed bookings: 1

✅ TEST PASSED: Race condition prevented!
   Only one booking succeeded as expected.
   The database unique constraint is working correctly.
```

**What this proves:**
- Two simultaneous requests were made
- Database unique constraint prevented double-booking
- One succeeded, one failed with clear error message
- No race condition exists

---

## Test 6: Double-Booking Prevention (Manual)

**Steps:**
1. Open **TWO booking pages** in separate tabs: http://localhost:3001/book.html
2. In **both tabs simultaneously**:
   - Select the **same bike number** (e.g., Bike #5)
   - Select the **same date** (today)
   - Duration: 2 hours
3. Click "Book Now" in **both tabs at the exact same time**

**Expected Results:**
- ✅ One tab: Shows success/payment screen
- ✅ Other tab: Shows error "This bicycle is already booked for that date."
- ✅ Only ONE booking is created in the database

**Before this fix:** Both could succeed, creating double-booking

---

## Test 7: WebSocket Reconnection

**Steps:**
1. Open Admin Dashboard
2. Open Browser Console (F12)
3. Stop the server: 
   ```powershell
   Get-Process node | Stop-Process -Force
   ```
4. Watch the console

**Expected Result:**
```
❌ WebSocket disconnected, reconnecting in 3 seconds...
```

5. Restart the server:
   ```powershell
   node server.js
   ```

6. Wait 3-5 seconds

**Expected Result:**
```
✅ WebSocket connected
✅ Registered as admin dashboard
```

**What this proves:**
- Dashboard automatically reconnects if connection drops
- Real-time updates resume automatically
- 30-second polling provides fallback during disconnection

---

## Test 8: Multiple Admin Dashboards

**Steps:**
1. Open Admin Dashboard in **3 different browser tabs**
2. In Tab 1, start a ride on Bike #8
3. Watch Tabs 2 and 3

**Expected Results:**
- ✅ All tabs update instantly
- ✅ All tabs show Bike #8 in use
- ✅ All tabs show the new ride

**What this proves:**
- Multiple admins can monitor the system simultaneously
- All dashboards stay in sync in real-time

---

## Troubleshooting

### "WebSocket connection failed"
- Ensure server is running
- Check if firewall is blocking WebSocket connections
- Try accessing from localhost instead of IP address

### "No real-time updates"
- Check Browser Console for WebSocket connection messages
- Verify server console shows "Admin dashboard connected"
- Fallback: Updates will still work via 30-second polling

### "Test script fails"
- Check Paystack is configured (or disable payment requirement for testing)
- Ensure database is accessible
- Check bike #1 is available and not already booked

### "Both bookings succeed in double-booking test"
- Database constraint may not be created
- Restart server to run database migrations
- Check database type (PostgreSQL or SQLite)

---

## Performance Comparison

| Metric | Before | After |
|--------|--------|-------|
| Update delay | 0-30 seconds | <100ms (instant) |
| Double-booking risk | High | Eliminated |
| Server polling load | High (every 30s × clients) | Low (broadcasts only) |
| User experience | Laggy | Responsive |
| Dashboard sync | Eventually consistent | Real-time consistent |

---

## Success Criteria

✅ **WebSocket connects and registers**
✅ **Bookings update instantly across all dashboards**
✅ **Rides update instantly across all dashboards**
✅ **Bike statuses update instantly across all dashboards**
✅ **Double-booking prevented (automated test passes)**
✅ **WebSocket auto-reconnects if disconnected**
✅ **Multiple admins can monitor simultaneously**
✅ **30-second fallback polling still works**

If all tests pass, the implementation is working correctly!
