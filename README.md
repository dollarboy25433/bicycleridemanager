# Bicycle Ride Manager - Full Stack Application

A comprehensive bicycle rental management system with SQLite database backend.

## Features

- ✅ Customer registration with name, phone, and bicycle assignment
- ✅ Real-time ride tracking with start/stop functionality
- ✅ Automatic payment calculation (Ksh 5 per minute)
- ✅ Dashboard with total rides, active riders, and revenue stats
- ✅ Receipt printing functionality
- ✅ SQLite database for persistent data storage
- ✅ RESTful API backend
- ✅ Responsive design for mobile and desktop
- ✨ **NEW: Stylish custom modals with animations**
- ✨ **NEW: Enhanced UI with smooth transitions and hover effects**
- ✨ **NEW: Beautiful confirmation dialogs**
- 🎨 **NEW: Stylish stats cards with lucid gradient icons**
- 💫 **NEW: Pulsing animations for active riders**
- 🌈 **NEW: Color-coded gradient backgrounds**

## Fixed Issues

### JavaScript Errors Fixed:
1. ✅ `<meta lang="en">` → `<html lang="en">` (incorrect HTML tag)
2. ✅ `id="card"` → `class="card"` (duplicate IDs)
3. ✅ `dataStyle` → `dateStyle` (typo in Date formatting)
4. ✅ `date.now()` → `Date.now()` (capitalization)
5. ✅ `rides.start` → `ride.start` (incorrect variable reference)
6. ✅ `r,status` → `r.status` (comma instead of dot)
7. ✅ `"Active"` → `"active"` (case sensitivity)
8. ✅ `&{variable}` → `${variable}` (template literal syntax)
9. ✅ `windows.open` → `window.open` (typo)
10. ✅ `formatTme` → `formatTime` (typo)
11. ✅ Missing spaces in string concatenation

## Tech Stack

- **Frontend**: HTML5, CSS3, Vanilla JavaScript
- **Backend**: Node.js, Express.js
- **Database**: SQLite (via sql.js)
- **Data Persistence**: File-based SQLite database

## Installation

1. Install dependencies:
```bash
npm install
```

2. Start the server:
```bash
npm start
```

3. Open your browser and navigate to:
```
http://localhost:3000
```

## API Endpoints

### GET `/api/rides`
Retrieve all ride records.

**Response:**
```json
[
  {
    "id": 1,
    "name": "John Doe",
    "phone": "0712345678",
    "bike": "BIKE-001",
    "start": 1734192000000,
    "end": 1734195600000,
    "payment": 300,
    "status": "completed"
  }
]
```

### GET `/api/stats`
Get dashboard statistics.

**Response:**
```json
{
  "totalRides": 10,
  "activeRiders": 2,
  "revenue": 1500
}
```

### POST `/api/rides`
Create a new ride (register customer and start ride).

**Request Body:**
```json
{
  "name": "John Doe",
  "phone": "0712345678",
  "bike": "BIKE-001"
}
```

**Response:**
```json
{
  "id": 1,
  "name": "John Doe",
  "phone": "0712345678",
  "bike": "BIKE-001",
  "start": 1734192000000,
  "end": null,
  "payment": 0,
  "status": "active"
}
```

### PATCH `/api/rides/:id/stop`
Stop an active ride.

**Request Body:**
```json
{
  "end": 1734195600000,
  "payment": 300
}
```

**Response:**
```json
{
  "id": 1,
  "name": "John Doe",
  "phone": "0712345678",
  "bike": "BIKE-001",
  "start": 1734192000000,
  "end": 1734195600000,
  "payment": 300,
  "status": "completed"
}
```

### DELETE `/api/rides/:id`
Delete a ride record.

**Response:**
```json
{
  "message": "Ride deleted successfully"
}
```

## Database Schema

```sql
CREATE TABLE rides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    bike TEXT NOT NULL,
    start INTEGER NOT NULL,
    end INTEGER,
    payment REAL DEFAULT 0,
    status TEXT DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)
```

## Usage

1. **Register a Customer**: Fill in the customer name, phone number, and bicycle number, then click "REGISTER & START RIDE"

2. **Stop a Ride**: Click the "STOP RIDE" button in the ride record table. A beautiful modal will show the duration and payment calculation.

3. **Print Receipt**: After completing a ride, click the "RECEIPT" button to print a receipt.

4. **View Statistics**: The dashboard shows real-time statistics for total rides, active riders, and total revenue.

5. **Demo Page**: Visit `http://localhost:3000/demo` to see all the stylish modal examples!

## Files Structure

```
ride/
├── index.html              # Main frontend (with API, modals & stylish cards)
├── demo.html               # Modal showcase page
├── cards-demo.html         # Stats cards showcase page
├── server.js               # Express backend with SQLite
├── package.json            # Dependencies
├── bicycle_rides.db        # SQLite database (auto-generated)
├── README.md              # Main documentation
├── STYLISH_FEATURES.md    # Modal style guide
├── STATS_CARDS_GUIDE.md   # Stats cards documentation
└── FIXED_ERRORS.md        # Error fixes documentation
```

## Pricing

- Rate: **Ksh 5 per minute**
- Minimum charge: 1 minute
- Duration is rounded up to the nearest minute

## Browser Compatibility

- Modern browsers (Chrome, Firefox, Safari, Edge)
- Mobile responsive design
- Requires JavaScript enabled
- Pop-up blocker should allow receipts

## Development

The application runs on port 3000 by default. To change the port:

```bash
PORT=8080 npm start
```

## Data Persistence

All ride data is stored in `bicycle_rides.db` SQLite file. The database is automatically:
- Created on first run
- Saved after each operation
- Loaded on server restart

## Pages

### Main Application
```
http://localhost:3000
```
Full-featured bicycle management system with stylish stats cards

### Modal Demo
```
http://localhost:3000/demo
```
Interactive showcase of all custom modal dialogs and animations

### Stats Cards Demo
```
http://localhost:3000/cards
```
Full showcase of 6 different stat cards with lucid icons, animations, and live updates

## License

ISC
