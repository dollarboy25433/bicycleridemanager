# ⚙️ Settings Feature + Camera Fix + Rate Update

## ✅ What's New

### 1. **Settings Page with Gear Icon** ⚙️
- Gear icon in header (top-right)
- Click to open comprehensive settings modal
- Three main sections:
  - 💰 Pricing
  - 🔐 Security  
  - 🚴 Bicycle Management

### 2. **Updated Rate: Ksh 50/hour** 💰
- Changed from previous rate to **Ksh 50 per hour**
- Auto-calculates to **Ksh 0.83 per minute**
- Stored in database, can be changed in settings

### 3. **Camera Permission Fixed** 📷
- Properly triggers browser permission prompt
- Clear error messages for all scenarios
- Better fallback with simplified constraints

### 4. **Bike Management System** 🚴
- Mark bikes as unavailable (repair, sold, etc.)
- Bikes marked unavailable won't be selectable
- Add optional notes for each bike

---

## 🎯 Settings Features

### 💰 Pricing Settings
**What you can do:**
- Change hourly rate (default: Ksh 50/hour)
- System auto-calculates per-minute rate
- Shows current rate while editing

**Example:**
```
Rate per Hour: [50] Ksh
Current: Ksh 50/hour (0.83/min)
```

### 🔐 Security Settings
**What you can do:**
- Change the 4-digit connection PIN
- Must be exactly 4 numeric digits
- All devices need to reconnect with new PIN

**Example:**
```
Connection PIN: [9198]
⚠️ All devices will need to reconnect with the new PIN
```

### 🚴 Bicycle Management
**What you can do:**
- View all 20 bicycles in grid
- Change status for each bike:
  - ✅ Available
  - 🔧 Under Repair
  - 💰 Sold
  - ❌ Unavailable
- Add optional notes (e.g., "Broken chain", "Reserved for John")

**Features:**
- Unavailable bikes are grayed out in main selector
- Can't be selected for new rides
- Tooltip shows status and note
- Real-time updates

---

## 📱 How to Use Settings

### Opening Settings
1. Look at top-right of page
2. Click the **⚙️ gear icon**
3. Settings modal opens

### Changing Rate
1. Open settings (⚙️)
2. Find "Pricing" section
3. Enter new rate (e.g., 60 for Ksh 60/hour)
4. Click **"💾 Save Settings"**
5. ✅ Done! New rate applies immediately

### Changing PIN
1. Open settings (⚙️)
2. Find "Security" section
3. Enter new 4-digit PIN (e.g., 1234)
4. Click **"💾 Save Settings"**
5. ⚠️ **Important**: All phones must reconnect with new PIN

### Managing Bikes
1. Open settings (⚙️)
2. Scroll to "Bicycle Management"
3. Find the bike you want to update
4. Change dropdown:
   - **Available**: Ready for use
   - **Under Repair**: Broken, being fixed
   - **Sold**: No longer in inventory
   - **Unavailable**: Other reason
5. (Optional) Add note in text field
6. Changes save automatically per bike
7. Click **"💾 Save Settings"** to close

---

## 🔧 Technical Details

### Database Structure

**New Tables:**
```sql
-- Settings table
CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Bikes table
CREATE TABLE bikes (
    number TEXT PRIMARY KEY,
    status TEXT DEFAULT 'available',
    note TEXT
);
```

**Default Data:**
```sql
INSERT INTO settings VALUES ('rate_per_hour', '50');
INSERT INTO settings VALUES ('auth_pin', '9198');

-- 20 bikes initialized as available
INSERT INTO bikes (number, status) VALUES ('1', 'available');
-- ... through 20
```

### API Endpoints

**Settings:**
```javascript
GET  /api/settings          // Get all settings
PATCH /api/settings/:key    // Update specific setting
```

**Bikes:**
```javascript
GET  /api/bikes             // Get all bikes with status
PATCH /api/bikes/:number    // Update bike status/note
```

**Example Usage:**
```javascript
// Change rate
await fetch('/api/settings/rate_per_hour', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: '60' })
});

// Mark bike as under repair
await fetch('/api/bikes/5', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
        status: 'repair', 
        note: 'Broken chain' 
    })
});
```

---

## 📷 Camera Fix Details

### Problem
- Phone said "Camera permission denied"
- No browser prompt appeared
- Users couldn't use scanner

### Solution
```javascript
// Before: Complex permission checking prevented prompt
if (navigator.permissions) {
    // This checked first and blocked the actual request
}

// After: Direct request triggers browser prompt
navigator.mediaDevices.getUserMedia({
    video: { 
        facingMode: 'environment',
        width: { min: 640, ideal: 1280 },
        height: { min: 480, ideal: 720 }
    }
})
.then(stream => {
    // Camera opens
})
.catch(err => {
    // Show specific error message
});
```

### Error Handling
```javascript
// Permission denied
"❌ Camera permission denied. Please:
1. Click 'Allow' when browser asks
2. Or enable camera in browser settings"

// No camera found
"❌ No camera found on this device. Use Manual Entry instead."

// Camera in use
"❌ Camera is being used by another app. Please close it and try again."

// Constraints not supported
"❌ Camera constraints not supported. Trying again..."
// Automatically retries with simpler constraints
```

---

## 💰 Rate Calculation

### How It Works
```javascript
// Settings
RATE_PER_HOUR = 50;  // Ksh
RATE_PER_MINUTE = RATE_PER_HOUR / 60;  // 0.833 Ksh

// When ride stops
const minutes = Math.ceil((end - start) / 60000);
const amount = minutes * RATE_PER_MINUTE;

// Example: 90 minutes
// Payment = 90 × 0.833 = Ksh 75
```

### In Receipt
```
Duration: 90 minutes
Rate: Ksh 0.83/min
Total Payment: Ksh 75
```

---

## 🚴 Bike Status System

### Status Flow
```
Available (default)
    ↓
  In Use (during active ride)
    ↓
  Available (after ride ends)

OR

Available
    ↓
  Under Repair (marked in settings)
    ↓
  Available (fixed, marked back)

OR

Available
    ↓
  Sold (removed from inventory)
```

### Visual Indicators

**Main Selector:**
- 🟢 Green border = Available
- 🔴 Red border = Busy/In Use
- 🔵 Blue border = Selected
- ⚫ Gray/Faded = Unavailable (repair/sold)

**Settings Page:**
- Green background = Available
- Red background = Not available

**Tooltips:**
- "Bike 5 - Available"
- "Bike 7 - In Use"
- "Bike 10 - Under Repair: Broken chain"
- "Bike 15 - Sold"

---

## 🔄 Real-time Updates

### When Bike Status Changes
1. User changes status in settings
2. API call updates database
3. `updateBikeStatuses()` called
4. Main bike selector refreshes
5. Unavailable bikes become unclickable

### Auto-refresh
```javascript
// Bike statuses refresh every 30 seconds
setInterval(() => {
    updateBikeStatuses();
}, 30000);
```

---

## 📋 Usage Scenarios

### Scenario 1: Bike Needs Repair
1. Click ⚙️ settings
2. Find bike (e.g., Bike 8)
3. Change to "🔧 Under Repair"
4. Add note: "Flat tire"
5. Save settings
6. ✅ Bike 8 now grayed out, can't be selected

### Scenario 2: Increase Prices
1. Click ⚙️ settings
2. Change rate: 50 → 75
3. Save settings
4. ✅ All new rides use Ksh 75/hour

### Scenario 3: Change Security PIN
1. Click ⚙️ settings
2. Change PIN: 9198 → 5678
3. Save settings
4. ⚠️ Tell all phone users new PIN
5. ✅ More secure

### Scenario 4: Bike Sold
1. Click ⚙️ settings
2. Find bike (e.g., Bike 15)
3. Change to "💰 Sold"
4. Add note: "Sold to John - Jan 15"
5. Save settings
6. ✅ Bike removed from available pool

---

## 🎨 UI Elements

### Settings Modal
```
┌─────────────────────────────────────┐
│ ⚙️ Settings                      × │
├─────────────────────────────────────┤
│                                     │
│ 💰 Pricing                          │
│ Rate per Hour (Ksh)                 │
│ [     50     ]                      │
│ Current: Ksh 50/hour (0.83/min)     │
│                                     │
│ 🔐 Security                         │
│ Connection PIN (4 digits)           │
│ [ 9 1 9 8 ]                        │
│ ⚠️ All devices will reconnect       │
│                                     │
│ 🚴 Bicycle Management               │
│ ┌──────┐ ┌──────┐ ┌──────┐         │
│ │Bike 1│ │Bike 2│ │Bike 3│         │
│ │  ✅  │ │  ✅  │ │  🔧  │         │
│ └──────┘ └──────┘ └──────┘         │
│                                     │
├─────────────────────────────────────┤
│        [Cancel]  [💾 Save Settings] │
└─────────────────────────────────────┘
```

### Gear Icon in Header
```
┌────────────────────────────────────┐
│ BICYCLE RIDE MANAGER          ⚙️   │
│ Customer Registration System       │
└────────────────────────────────────┘
```

---

## ✅ Testing Checklist

### Rate Change
- [ ] Open settings
- [ ] Change rate to 60
- [ ] Save settings
- [ ] Stop a ride
- [ ] Confirm payment calculated with new rate
- [ ] Check receipt shows Ksh 60/hour

### PIN Change
- [ ] Open settings
- [ ] Change PIN to 1234
- [ ] Save settings
- [ ] Try connecting phone with old PIN (should fail)
- [ ] Connect with new PIN 1234 (should work)

### Bike Management
- [ ] Open settings
- [ ] Mark Bike 5 as "Under Repair"
- [ ] Add note "Broken brake"
- [ ] Save and close settings
- [ ] Check Bike 5 is grayed out
- [ ] Try clicking Bike 5 (should not work)
- [ ] Mark Bike 5 back to Available
- [ ] Confirm Bike 5 is clickable again

### Camera Permission
- [ ] Open scanner on phone
- [ ] Enter PIN
- [ ] Click "Start Camera"
- [ ] Browser asks: "Allow camera?" ✅
- [ ] Click "Allow"
- [ ] Camera opens successfully
- [ ] Point at QR code
- [ ] Data scans properly

---

## 🔐 Security Notes

### PIN Storage
- Stored in database: `settings.auth_pin`
- Not visible in UI (except settings page)
- Can be changed anytime
- All devices must use new PIN after change

### Rate Storage
- Stored in database: `settings.rate_per_hour`
- Applied to all new rides immediately
- Old rides keep their original payment
- History preserved

### Bike Status
- Stored per bike in database
- Prevents selection of unavailable bikes
- Notes stored privately (not shown to customers)

---

## 📊 Summary

**Added:**
- ⚙️ Settings page with 3 sections
- 💰 Configurable hourly rate (default: Ksh 50)
- 🔐 Changeable 4-digit PIN
- 🚴 Bike status management (20 bikes)
- 📷 Fixed camera permission prompt
- 🗄️ Database tables: settings, bikes

**Benefits:**
- ✅ Flexible pricing
- ✅ Better security control
- ✅ Track bike maintenance
- ✅ Camera actually works
- ✅ Professional admin panel

**Files Modified:**
- `server.js` - API endpoints, database tables
- `index.html` - Settings UI, rate calculation
- `scanner.html` - Camera permission fix

---

**Version**: 5.0 (Settings + Camera Fix)  
**Rate**: Ksh 50/hour (configurable)  
**Date**: 2026-12-14  
**New Features**: 4  
**Bug Fixes**: 1 (camera)  
