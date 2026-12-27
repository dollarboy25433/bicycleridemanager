# Test Cases: Bike Count Change Protection

## Setup
- Server: http://localhost:3001
- Endpoint: PATCH `/api/settings/total_bikes`
- Current State: Check via GET `/api/bikes`

## Test Suite

### Test 1: Block Change - Bike Under Repair ❌
**Scenario**: One or more bikes are under repair

**Setup**:
```bash
# Current: Bike 6 is under repair
GET /api/bikes
# Shows: { number: "6", status: "repair" }
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "25" }
```

**Expected Result**:
```json
Status: 400 Bad Request
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 6 (repair)",
  "protected_bikes": [
    { "number": "6", "status": "repair" }
  ]
}
```

**✅ Result**: BLOCKED as expected

---

### Test 2: Block Change - Bike in Active Ride ❌
**Scenario**: One or more bikes are on active rides

**Setup**:
```bash
# Start a ride on bike 5
POST /api/rides
Body: { "name": "Test User", "bike": "5" }

# Verify bike is busy
GET /api/bikes
# Shows: { number: "5", status: "busy" }
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "20" }
```

**Expected Result**:
```json
Status: 400 Bad Request
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 5 (busy)",
  "protected_bikes": [
    { "number": "5", "status": "busy" }
  ]
}
```

---

### Test 3: Block Change - Bike Booked ❌
**Scenario**: One or more bikes are booked for today

**Setup**:
```bash
# Create a booking for bike 10
POST /api/bookings
Body: {
  "rider_name": "Test Customer",
  "phone": "0712345678",
  "bike": "10",
  "booking_date": "2025-01-23",
  "start_time": "14:00",
  "duration_hours": 2
}

# Pay the booking
POST /api/bookings/:id/charge
# Complete M-Pesa payment

# Verify bike is booked
GET /api/bikes
# Shows: { number: "10", status: "booked" }
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "15" }
```

**Expected Result**:
```json
Status: 400 Bad Request
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 10 (booked)",
  "protected_bikes": [
    { "number": "10", "status": "booked" }
  ]
}
```

---

### Test 4: Block Change - Multiple Protected Bikes ❌
**Scenario**: Mix of busy, booked, and repair

**Setup**:
```bash
Current State:
- Bike 3: busy (active ride)
- Bike 7: booked
- Bike 12: repair
- Rest: available
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "20" }
```

**Expected Result**:
```json
Status: 400 Bad Request
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 3 (busy), Bike 7 (booked), Bike 12 (repair)",
  "protected_bikes": [
    { "number": "3", "status": "busy" },
    { "number": "7", "status": "booked" },
    { "number": "12", "status": "repair" }
  ]
}
```

---

### Test 5: Allow Change - All Available ✅
**Scenario**: All bikes are available

**Setup**:
```bash
# Ensure no protected bikes
GET /api/bikes
# All bikes show: status: "available"
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "25" }
```

**Expected Result**:
```json
Status: 200 OK
{
  "message": "Total bikes updated to 25",
  "note": "All bikes must be available, sold, or unavailable to change bike count. Bikes in use, booked, or under repair will prevent changes."
}
```

**Verify**:
```bash
GET /api/bikes
# Returns 25 bikes (001-025)
```

**✅ Result**: ALLOWED

---

### Test 6: Allow Change - With Sold Bikes ✅
**Scenario**: Some bikes are sold (should be removed)

**Setup**:
```bash
# Mark bikes 26-30 as sold
PATCH /api/bikes/26/status
Body: { "status": "sold" }
# Repeat for 27, 28, 29, 30

GET /api/bikes
# Shows: 25 available, 5 sold
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "25" }
```

**Expected Result**:
```json
Status: 200 OK
{
  "message": "Total bikes updated to 25",
  "note": "All bikes must be available, sold, or unavailable to change bike count. Bikes in use, booked, or under repair will prevent changes."
}
```

**Verify**:
```bash
GET /api/bikes
# Returns 25 bikes (bikes 26-30 removed)
# All remaining bikes are available
```

**✅ Result**: ALLOWED - Sold bikes removed

---

### Test 7: Allow Change - With Unavailable Bikes ✅
**Scenario**: Some bikes are marked unavailable

**Setup**:
```bash
# Mark bikes 28-30 as unavailable
PATCH /api/bikes/28/status
Body: { "status": "unavailable" }
# Repeat for 29, 30

GET /api/bikes
# Shows: 27 available, 3 unavailable
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "25" }
```

**Expected Result**:
```json
Status: 200 OK
{
  "message": "Total bikes updated to 25"
}
```

**Verify**:
```bash
GET /api/bikes
# Returns 25 bikes (unavailable bikes removed)
```

**✅ Result**: ALLOWED - Unavailable bikes removed

---

### Test 8: Allow Change - Increase Count (Always Allowed) ✅
**Scenario**: Increasing bike count with ANY status mix

**Setup**:
```bash
Current: 25 bikes
Mix: 20 available, 2 busy, 2 booked, 1 repair
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "30" }
```

**Expected Result**:
```json
Status: 200 OK
{
  "message": "Total bikes updated to 30"
}
```

**Verify**:
```bash
GET /api/bikes
# Returns 30 bikes
# Original bikes unchanged (including protected ones)
# New bikes 26-30 added as "available"
```

**✅ Result**: ALLOWED - No bikes removed, only added

---

### Test 9: Gap Filling When Adding Bikes ✅
**Scenario**: Adding bikes when there are gaps in bike numbers

**Setup**:
```bash
Current: 25 bikes
Numbers: 1-20, 23-27 (missing 21, 22)
All available
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "30" }
```

**Expected Result**:
```json
Status: 200 OK
{
  "message": "Total bikes updated to 30"
}
```

**Verify**:
```bash
GET /api/bikes
# Returns 30 bikes
# Numbers: 1-30 (gaps 21, 22 filled first)
# Then 28, 29, 30 added
```

**✅ Result**: ALLOWED - Gaps filled before adding new

---

### Test 10: Block Mixed Status - Cannot Remove Protected ❌
**Scenario**: Mix of available and protected, trying to reduce count

**Setup**:
```bash
Current: 30 bikes
- Bikes 1-25: available
- Bike 26: busy
- Bikes 27-30: available
```

**Test**:
```bash
PATCH /api/settings/total_bikes
Body: { "value": "25" }
```

**Expected Result**:
```json
Status: 400 Bad Request
{
  "error": "Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: Bike 26 (busy)"
}
```

**Reason**: Even though we're only removing bikes 26-30, bike 26 is protected and blocks the entire operation.

**✅ Result**: BLOCKED - Must wait for bike 26 to finish ride

---

## Summary Matrix

| Scenario | Protected Bikes | Action | Result |
|----------|----------------|--------|--------|
| All available | 0 | Reduce to 25 | ✅ ALLOWED |
| All available | 0 | Increase to 35 | ✅ ALLOWED |
| 1 busy | 1 | Reduce to 20 | ❌ BLOCKED |
| 1 busy | 1 | Increase to 35 | ✅ ALLOWED |
| 2 booked | 2 | Reduce to 20 | ❌ BLOCKED |
| 1 repair | 1 | Reduce to 20 | ❌ BLOCKED |
| 5 sold + rest available | 0 | Reduce to 20 | ✅ ALLOWED |
| 3 unavailable + rest available | 0 | Reduce to 20 | ✅ ALLOWED |
| 5 available + 5 busy | 5 | Any change down | ❌ BLOCKED |
| Mix (busy + booked + repair) | 3+ | Any change down | ❌ BLOCKED |

## Key Takeaways

1. **Adding bikes**: Always allowed, regardless of current statuses
2. **Reducing bikes**: Only allowed when NO bikes are busy/booked/repair
3. **Sold bikes**: Can be removed anytime (not protected)
4. **Unavailable bikes**: Can be removed anytime (not protected)
5. **Protection is strict**: Even 1 protected bike blocks reduction
6. **Clear feedback**: Error shows which bikes are blocking and why

## Running Tests

### Manual Testing
1. Open browser to http://localhost:3001
2. Login to admin dashboard
3. Open Settings modal
4. Try changing "Total Number of Bicycles"
5. If blocked, error message shows protected bikes

### API Testing
```bash
# Check current status
curl http://localhost:3001/api/bikes

# Try to change total bikes
curl -X PATCH http://localhost:3001/api/settings/total_bikes \
  -H "Content-Type: application/json" \
  -d '{"value":"25"}'
```

### Expected Behavior
- With protected bikes: Returns 400 error with list of protected bikes
- Without protected bikes: Returns 200 success with confirmation message
