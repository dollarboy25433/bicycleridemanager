# Bookings Modal "All" Button Enhancement

## Summary
Added functionality to the existing "All" button in the bookings modal on the dashboard page. This button now displays all active bookings from today onwards.

## Changes Made

### 1. Enhanced `loadBookings()` Function
- Added a `mode` parameter (default: `'date'`) to handle different view modes
- Added `mode === 'all'` logic to:
  - Fetch all bookings from the API (without date filter)
  - Filter bookings to show only those from today onwards
  - Update the heading to "All Active Bookings (Today Onwards)"
  - Clear the date input field
  - Manage active state styling for both buttons

### 2. Added State Tracking
- Introduced `currentBookingsMode` variable to track the current view mode
- Ensures the view mode is preserved after operations like canceling a booking

### 3. Button Active States
- The "Today" button gets the `.active` class when showing today's bookings
- The "All" button gets the `.active` class when showing all bookings
- Buttons have visual feedback (blue background) when active

### 4. Event Listener for "All" Button
- Added click event listener in `initBookingsOverlay()` function
- Clicking "All" calls `loadBookings('all')`

### 5. Updated `cancelBooking()` Function
- Now uses `loadBookings(currentBookingsMode)` instead of `loadBookings()`
- Preserves the current view after canceling a booking

## User Experience
- **Today Button**: Shows bookings for today's date only
- **All Button**: Shows all active bookings from today onwards (future bookings)
- **Date Picker**: Shows bookings for a specific selected date
- When a booking is canceled, the view stays in the same mode (Today/All/specific date)

## Technical Details

### API Endpoint Used
- **Without date**: `GET /api/bookings` - returns all bookings
- **With date**: `GET /api/bookings?date=YYYY-MM-DD` - returns bookings for specific date

### Filtering Logic
When "All" mode is active:
```javascript
const today = bookingLocalDateString();
bookings = bookings.filter(b => b.booking_date >= today);
```

This ensures only bookings from today onwards are displayed, excluding past bookings.

## Files Modified
- `index.html` - Updated JavaScript functions and ensured HTML button structure is in place

## Testing Recommendations
1. Click "All" button and verify it shows all future bookings
2. Click "Today" button and verify it shows only today's bookings
3. Select a specific date and verify it shows bookings for that date
4. Cancel a booking in each mode and verify the view stays the same
5. Verify the active button styling (blue background) appears correctly
