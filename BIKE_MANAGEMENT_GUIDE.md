# Bike Management System - Admin Guide

## Overview

The bicycle management system now allows admins to easily adjust the total number of bikes in the fleet directly from the settings interface.

## Features

### Adjustable Bike Count
- Change the total number of bikes from 1 to 100
- Stored in database (not hardcoded)
- Default: 20 bikes
- Automatic bike addition/removal

### Safe Removal
- System prevents removal of bikes that are:
  - Currently in active rides
  - Booked for future dates
  - Have pending payment bookings
- Warning messages for protected bikes

## How to Use

### Viewing Current Bike Count

1. Login to admin dashboard
2. Click **Settings** ⚙️ button
3. Scroll to **Bicycle Management** section
4. See "Current: X bikes" display

### Increasing Bike Count

**Example: Add 10 more bikes (20 → 30)**

1. Open Settings
2. In "Total Number of Bicycles" field, enter `30`
3. Click "Save Settings"
4. System automatically adds Bikes 21-30 as "Available"
5. Success message shows new total

**Result:**
- Bikes 21-30 created instantly
- All new bikes set to "available" status
- Visible in dashboard immediately

### Decreasing Bike Count

**Example: Remove 5 bikes (20 → 15)**

1. Open Settings
2. In "Total Number of Bicycles" field, enter `15`
3. Click "Save Settings"
4. System attempts to remove Bikes 16-20

**Safety Checks:**
- System checks each bike (16-20) for:
  - Active rides
  - Active bookings
  - Booked status

**Possible Outcomes:**

**Scenario A: All bikes are free**
```
✅ All 5 bikes removed successfully
Bikes 16-20 deleted from database
New total: 15 bikes
```

**Scenario B: Some bikes in use**
```
⚠️ Warning: Bike 18 is in use and cannot be removed
⚠️ Warning: Bike 19 is in use and cannot be removed

Result:
- Bikes 16, 17, 20 removed (3 bikes)
- Bikes 18, 19 kept (in use)
- Actual total: 17 bikes
```

## Settings Interface

### Location
Settings → Bicycle Management section

### Fields

**Total Number of Bicycles**
- Input type: Number
- Range: 1 - 100
- Centered display
- Large, bold font

**Current Bike Count**
- Read-only display
- Shows actual count in database
- Updates after save

**Warning Banner**
- Yellow background
- Appears when bikes can't be removed
- Lists specific bike numbers
- Automatically hidden when not needed

### Visual Design

```
┌─────────────────────────────────────────────┐
│  Total Number of Bicycles                   │
│  ┌─────────────────────────────────────┐   │
│  │            [  20  ]                  │   │
│  └─────────────────────────────────────┘   │
│  Current: 20 bikes                          │
│  💡 Increasing adds new bikes.              │
│      Decreasing removes from end.           │
├─────────────────────────────────────────────┤
│  ⚠️ Warning: Bike 18 is in use             │
│     and cannot be removed                   │
└─────────────────────────────────────────────┘
```

## Technical Details

### Database Storage

**Settings Table:**
```sql
Key: 'total_bikes'
Value: '20'  -- Stored as string, parsed as integer
```

### API Endpoint

```http
PATCH /api/settings/total_bikes
Content-Type: application/json

Body:
{
  "value": "25"
}

Response (Success):
{
  "message": "Total bikes updated to 25"
}

Response (With Warnings):
{
  "message": "Removed 3 bikes. 2 bikes could not be removed.",
  "warning": "Bike 18 is in use and cannot be removed. Bike 19 is in use and cannot be removed.",
  "actual_total": 17
}
```

### Bike Addition Logic

When increasing from N to M:
```javascript
for (let i = N + 1; i <= M; i++) {
  INSERT INTO bikes (number, status) 
  VALUES (i, 'available');
}
```

**Example:** 20 → 25
- Creates bikes: 21, 22, 23, 24, 25
- All set to "available"
- Sequential numbering maintained

### Bike Removal Logic

When decreasing from N to M:
```javascript
bikesToRemove = bikes[M+1] through bikes[N]

for each bike in bikesToRemove {
  if (hasActiveRides || hasActiveBookings || status === 'booked') {
    skip this bike
    add warning
  } else {
    DELETE FROM bikes WHERE number = bike
    increment removedCount
  }
}
```

**Safety Checks:**
1. Active rides: `SELECT * FROM rides WHERE bike = X AND status = 'active'`
2. Active bookings: `SELECT * FROM bookings WHERE bike = X AND status IN ('booked', 'pending_payment')`
3. Bike status: Check if `status = 'booked'`

## Use Cases

### Growing Fleet

**Scenario:** Business is expanding, need more bikes

1. Purchase new bikes
2. Update total in settings: 20 → 30
3. System adds bikes 21-30
4. Mark any bikes under repair
5. Ready for booking!

### Reducing Fleet

**Scenario:** Retiring old bikes, downsizing

1. Ensure bikes to remove are not booked
2. Wait for active rides to complete
3. Update total in settings: 30 → 20
4. System removes bikes 21-30 (if free)
5. Any in-use bikes are protected

### Mixed Status

**Scenario:** Some bikes to remove are in use

**Before:**
- Total: 20 bikes
- Bikes 18, 19 have active bookings
- Want to reduce to 15

**Action:**
- Set total to 15
- Save settings

**Result:**
- Bikes 16, 17, 20 removed ✓
- Bikes 18, 19 kept (protected) ⚠️
- Final total: 17 bikes
- Warning message shown

**Next Steps:**
- Wait for bookings on 18, 19 to complete
- Manually mark them as "sold" or "unavailable"
- Or keep them and adjust total later

## Best Practices

### Before Reducing Count

1. **Check Dashboard**
   - Review which bikes are active
   - Note any pending bookings
   - Plan around busy times

2. **Communicate**
   - Inform staff about fleet changes
   - Update marketing materials
   - Adjust booking limits if needed

3. **Timing**
   - Reduce during off-peak hours
   - Avoid reduction on busy days
   - Allow active rides to complete

### After Increasing Count

1. **Inspect New Bikes**
   - Physically verify bike condition
   - Mark any needing repair
   - Update notes if needed

2. **Update Documentation**
   - Inform staff of new bikes
   - Update inventory lists
   - Train on new bike features

### Regular Maintenance

1. **Monitor Count**
   - Verify physical bikes match database
   - Check for discrepancies
   - Regular audits

2. **Status Updates**
   - Mark bikes under repair promptly
   - Update sold bikes immediately
   - Keep notes current

## Validation Rules

### Input Validation

**Range:** 1 - 100 bikes
- Minimum: 1 (at least one bike required)
- Maximum: 100 (business limit)

**Error Messages:**
```
❌ Total bikes must be between 1 and 100
```

**Type Validation:**
- Must be integer
- No decimals allowed
- No negative numbers

### Business Logic Validation

**Protection Rules:**
- Cannot remove bikes with `status = 'active'` in rides table
- Cannot remove bikes with `status IN ('booked', 'pending_payment')` in bookings table
- Cannot remove bikes with `status = 'booked'` in bikes table

**Warning Messages:**
```
⚠️ Bike {number} is in use and cannot be removed
```

## Troubleshooting

### "Total bikes must be between 1 and 100"

**Cause:** Input outside valid range

**Solution:**
- Enter number between 1-100
- Cannot have zero bikes
- 100 is maximum limit

### Bikes not removed as expected

**Cause:** Bikes are protected due to usage

**Check:**
1. Dashboard → Active Rides (look for bikes)
2. Bookings modal → Check pending bookings
3. Bike status → Verify none are "booked"

**Solution:**
- Wait for rides to complete
- Cancel bookings if appropriate
- Change bike status to free it up
- Try reducing count again

### Count doesn't match physical bikes

**Cause:** Database and physical bikes out of sync

**Solution:**
1. Count physical bikes
2. Update database to match
3. Mark missing bikes as "sold" or "unavailable"
4. Add missing bikes to database

### Warning persists after resolving issue

**Cause:** Cache or timing issue

**Solution:**
1. Refresh dashboard
2. Check bike status again
3. Verify rides/bookings cleared
4. Try save again

## Examples

### Example 1: Startup Fleet

**Initial Setup:**
```
Default: 20 bikes (1-20)
Status: All available
```

### Example 2: Expansion

**Before:**
- Total: 20 bikes

**Action:**
- Settings → Set to 50
- Save

**After:**
- Total: 50 bikes
- Bikes 21-50 created as "available"
- Bikes 1-20 unchanged

### Example 3: Partial Reduction

**Before:**
- Total: 50 bikes
- Bike 45: Active ride
- Bike 48: Booked for tomorrow

**Action:**
- Settings → Set to 40
- Save

**After:**
- Bikes 41-44: Removed ✓
- Bike 45: Kept (active ride) ⚠️
- Bikes 46-47: Removed ✓
- Bike 48: Kept (booked) ⚠️
- Bikes 49-50: Removed ✓
- **Final total: 42 bikes**

**Warning Shown:**
```
⚠️ Warning: 
Bike 45 is in use and cannot be removed.
Bike 48 is in use and cannot be removed.
```

## Summary

### Key Points

✅ **Easy to Use:** Single input field in settings  
✅ **Safe:** Protects bikes in use  
✅ **Flexible:** Add or remove bikes anytime  
✅ **Smart:** Automatic numbering and status  
✅ **Persistent:** Saved in database  

### Quick Reference

| Action | Range | Result |
|--------|-------|--------|
| Increase | Current → Higher | Adds new bikes |
| Decrease | Current → Lower | Removes from end |
| Protected | Any bike in use | Cannot be removed |
| Warning | Some can't remove | Shows which bikes |

### Default Value

**Default Total:** 20 bikes  
**Initial Range:** Bikes 1-20  
**Initial Status:** All available  

---

**Version:** 1.0.0  
**Last Updated:** December 2024  
**Feature:** Adjustable Bike Count
