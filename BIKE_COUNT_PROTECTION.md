# Bike Count Change Protection

## Overview
Added strict protection rules to prevent changing total bike count when bikes are in active use, booked, or under repair. This ensures that critical bike statuses are not affected by administrative changes.

## Protection Rules

### 🔒 PROTECTED STATUSES (Changes Blocked)
When ANY bike has these statuses, changing total bike count is **BLOCKED**:

1. **`busy`** - Bike is currently on an active ride
   - Reason: Customer is using the bike right now
   - Impact: Removing would affect active revenue and customer experience

2. **`booked`** - Bike is booked for today
   - Reason: Customer has paid and expects this specific bike
   - Impact: Removing would breach the booking contract

3. **`repair`** - Bike is under repair/maintenance
   - Reason: Bike is being worked on and tracked
   - Impact: Removing would lose repair tracking and history

### ✅ ALLOWED STATUSES (Changes Permitted)
Bikes with these statuses DO NOT block changes:

1. **`available`** - Bike is ready for use
   - Can be added or removed freely

2. **`sold`** - Bike has been sold
   - Should be removed from inventory
   - No longer part of rental fleet

3. **`unavailable`** - Bike is marked unavailable
   - Temporary or permanent unavailability
   - Can be removed and replaced

## Behavior

### Scenario 1: Protected Bikes Present
```
Current: 30 bikes (1 busy, 2 booked, 1 repair, 26 available)
Admin tries: Change to 25 bikes
Result: ❌ BLOCKED

Error Response:
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 5 (busy), Bike 12 (booked), Bike 18 (booked), Bike 23 (repair)",
  "protected_bikes": [
    { "number": "5", "status": "busy" },
    { "number": "12", "status": "booked" },
    { "number": "18", "status": "booked" },
    { "number": "23", "status": "repair" }
  ]
}
```

### Scenario 2: Only Available/Sold/Unavailable Bikes
```
Current: 30 bikes (25 available, 3 sold, 2 unavailable)
Admin tries: Change to 25 bikes
Result: ✅ ALLOWED

Success Response:
{
  "message": "Total bikes updated to 25",
  "note": "All bikes must be available, sold, or unavailable to change bike count. Bikes in use, booked, or under repair will prevent changes."
}
```

### Scenario 3: Adding Bikes (Always Allowed)
```
Current: 30 bikes (any status mix)
Admin tries: Change to 35 bikes
Result: ✅ ALLOWED (no bikes are removed)

Success Response:
{
  "message": "Total bikes updated to 35",
  "note": "All bikes must be available, sold, or unavailable to change bike count. Bikes in use, booked, or under repair will prevent changes."
}
```

## Implementation

### Server-Side Check (server.js)
```javascript
// Get current bikes
const currentBikes = await db.all('SELECT "number", status FROM bikes ORDER BY CAST("number" AS INTEGER)');

// Check if any bikes are in protected states
const protectedBikes = currentBikes.filter(bike => 
    ['busy', 'booked', 'repair'].includes(bike.status)
);

if (protectedBikes.length > 0) {
    return res.status(400).json({ 
        error: `Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: ${protectedList}`,
        protected_bikes: protectedBikes.map(b => ({
            number: b.number,
            status: b.status
        }))
    });
}
```

### Add Bikes (Fills Gaps First)
```javascript
if (newTotal > currentTotal) {
    const existingNumbers = new Set(currentBikes.map(b => parseInt(b.number)));
    const bikesNeeded = newTotal - currentTotal;
    
    for (let i = 1; i <= newTotal && addedCount < bikesNeeded; i++) {
        if (!existingNumbers.has(i)) {
            await db.run(
                'INSERT INTO bikes ("number", status) VALUES (?, ?) ON CONFLICT("number") DO NOTHING',
                [String(i), 'available']
            );
        }
    }
}
```

### Remove Bikes (Only Non-Protected)
```javascript
if (newTotal < currentTotal) {
    const bikesToRemove = currentBikes.slice(newTotal);
    
    // Double-check protection
    const protectedInRemoval = bikesToRemove.filter(bike => 
        ['busy', 'booked', 'repair'].includes(bike.status)
    );
    
    if (protectedInRemoval.length > 0) {
        return res.status(400).json({ 
            error: "Cannot remove bikes that are in use, booked, or under repair" 
        });
    }
    
    // Safe to remove (available, sold, unavailable only)
    for (const bike of bikesToRemove) {
        await db.run('DELETE FROM bikes WHERE "number" = ?', [bike.number]);
    }
}
```

## User Workflow

### Admin Wants to Reduce Fleet from 30 to 25

#### Step 1: Check Bike Statuses
```
Admin opens Settings → Bike Management
Sees: 
  - 20 available
  - 5 busy (active rides)
  - 3 booked
  - 2 repair
```

#### Step 2: Clear Protected Statuses
Admin must wait until:
- ✅ All active rides complete (busy → available)
- ✅ All bookings complete or cancel (booked → available)
- ✅ All repairs finish (repair → available)

#### Step 3: Try Again
```
Now: 30 bikes (all available)
Admin changes: total_bikes = 25
Result: ✅ Success - bikes 26-30 removed
```

### Admin Wants to Replace Sold Bikes

```
Current: 30 bikes (25 available, 5 sold)
Admin changes: total_bikes = 25, then back to 30
Result: 
  1. Removes 5 sold bikes (26-30)
  2. Adds 5 new available bikes (26-30)
Effect: Old sold bikes replaced with new available bikes
```

## Error Messages

### Protected Bikes Error
```json
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 3 (busy), Bike 7 (booked), Bike 15 (repair)",
  "protected_bikes": [
    { "number": "3", "status": "busy" },
    { "number": "7", "status": "booked" },
    { "number": "15", "status": "repair" }
  ]
}
```

### Client-Side Display
```
❌ Cannot change total bikes

The following bikes are currently protected:
• Bike 3 (in use)
• Bike 7 (booked)
• Bike 15 (under repair)

Please wait until all rides complete, bookings finish, 
and repairs are done before changing the bike count.
```

## Benefits

### 1. Data Integrity
- Active rides are never interrupted
- Booking commitments are honored
- Repair tracking is preserved

### 2. Business Continuity
- Customers on active rides unaffected
- Pre-paid bookings remain valid
- Maintenance records stay intact

### 3. Financial Protection
- No revenue loss from interrupted rides
- No refunds needed for cancelled bookings
- Repair costs properly tracked

### 4. Clear Communication
- Admin sees exactly which bikes block the change
- Error message lists all protected bikes with reasons
- Admin knows what to do (wait for status changes)

## Edge Cases Handled

### Case 1: All Bikes Protected
```
Current: 10 bikes (all busy)
Admin tries: Change to any number
Result: ❌ BLOCKED - must wait for all rides to complete
```

### Case 2: Mixed Protected and Sold
```
Current: 20 bikes (5 busy, 10 available, 5 sold)
Admin tries: Reduce to 15
Result: ❌ BLOCKED - busy bikes prevent any change
Solution: Wait for 5 busy bikes to become available
```

### Case 3: Only Adding (Never Blocked)
```
Current: 20 bikes (any status mix)
Admin tries: Increase to 30
Result: ✅ ALLOWED - no bikes removed, only added
```

## Testing

### Test 1: Block on Busy
1. Start a ride on bike 1
2. Try to change total bikes to 25
3. ✅ Expect: Blocked with "Bike 1 (busy)" in error

### Test 2: Block on Booked
1. Create a booking for bike 2
2. Try to change total bikes to 20
3. ✅ Expect: Blocked with "Bike 2 (booked)" in error

### Test 3: Block on Repair
1. Set bike 3 to repair status
2. Try to change total bikes to 15
3. ✅ Expect: Blocked with "Bike 3 (repair)" in error

### Test 4: Allow on Available
1. Ensure all bikes are available
2. Try to change total bikes to 25
3. ✅ Expect: Success

### Test 5: Allow on Sold
1. Set 5 bikes to sold status
2. Try to change total bikes to 20
3. ✅ Expect: Success (sold bikes removed)

### Test 6: Allow on Unavailable
1. Set 3 bikes to unavailable
2. Try to change total bikes to 25
3. ✅ Expect: Success (unavailable bikes removed)

## Files Modified
- `server.js` (line ~980-1050): Updated `PATCH /api/settings/:key` for `total_bikes`

## Related Documentation
- `BIKE_COUNT_FIX.md` - Dashboard display fix
- `TOTAL_BIKES_FIX.md` - Duplicate key error fix
