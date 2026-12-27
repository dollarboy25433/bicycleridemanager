# Bike Count Display Fix

## Problem
Dashboard showed only 20 bikes in the bike selector grid, even though settings correctly showed 30 bikes were configured in the database.

## Root Cause
The bike selector initialization used a hardcoded constant:
```javascript
const TOTAL_BIKES = 20; // Line 3808
```

This constant was never updated from the settings, so the bike grid always showed only 20 bikes regardless of the database value.

## Solution

### 1. Changed Constant to Variable
```javascript
// Before:
const TOTAL_BIKES = 20;

// After:
let TOTAL_BIKES = 20; // Default value, will be loaded from settings
```

### 2. Made initializeBikeSelector() Async and Fetch Settings
```javascript
async function initializeBikeSelector() {
    // Fetch total bikes from settings
    try {
        const settingsRes = await fetch('/api/settings');
        const settings = await settingsRes.json();
        TOTAL_BIKES = parseInt(settings.total_bikes) || 20;
    } catch (error) {
        console.error('Failed to load bike count from settings:', error);
        TOTAL_BIKES = 20; // Fallback to default
    }

    const bikeGrid = document.getElementById('bikeGrid');
    bikeGrid.innerHTML = '';

    for (let i = 1; i <= TOTAL_BIKES; i++) {
        // ... create bike items
    }
    
    updateBikeStatuses();
}
```

### 3. Added Reinitialization After Settings Save
When admin updates the total bikes in settings, the bike selector is now reinitialized:
```javascript
// In saveSettings() function after successful save:
await initializeBikeSelector();
```

## Flow

### Page Load
1. `initializeBikeSelector()` is called
2. Fetches `/api/settings` to get `total_bikes` value
3. Creates bike items from 1 to `TOTAL_BIKES` (now 30)
4. Updates bike statuses from server

### Settings Update
1. Admin changes total bikes to 30 in settings modal
2. Saves settings via PATCH `/api/settings/total_bikes`
3. `saveSettings()` completes successfully
4. Calls `await initializeBikeSelector()` to refresh grid
5. Bike grid now shows all 30 bikes

## Verification

### Database Check
```bash
GET /api/settings
{
  "total_bikes": "30",
  ...
}
```

### Expected Result
- Dashboard bike selector grid now displays all 30 bikes (001-030)
- Settings modal shows 30 bikes
- Both views are consistent

### Files Modified
- `index.html`:
  - Line ~3808: Changed `const TOTAL_BIKES = 20` to `let TOTAL_BIKES = 20`
  - Line ~3812: Made `initializeBikeSelector()` async
  - Line ~3813-3821: Added settings fetch logic
  - Line ~5768: Added `await initializeBikeSelector()` after settings save

## Testing
1. Open application at http://localhost:3001
2. Check bike selector grid - should show 30 bikes (001-030)
3. Open settings modal - should show 30 bikes
4. Try changing total bikes to different value (e.g., 25)
5. Save settings
6. Verify bike grid updates to show 25 bikes
7. Verify settings modal shows 25 bikes

## Notes
- Default fallback is 20 bikes if settings fetch fails
- The function gracefully handles errors
- Uses `parseInt()` to ensure value is a number
- Maintains backward compatibility with existing code
