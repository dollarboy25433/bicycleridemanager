const path = require("path");
const express = require("express");
const fs = require("fs");
const db = require("./db");
const WebSocket = require('ws');
const QRCode = require('qrcode');
const os = require('os');
const { spawn } = require('child_process');

// Load variables from .env (real environment variables take precedence)
(function loadEnvFile() {
    const envPath = path.join(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;
    const content = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
    for (const rawLine of content.split(/\r?\n/)) {
        let line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        if (line.startsWith('export ')) line = line.slice(7).trim();
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
        let value = line.slice(eq + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            const quote = value[0];
            value = value.slice(1, -1);
            if (quote === '"') value = value.replace(/\\n/g, '\n');
        } else {
            const commentIndex = value.indexOf(' #');
            if (commentIndex !== -1) value = value.slice(0, commentIndex).trim();
        }
        if (process.env[key] === undefined) process.env[key] = value;
    }
    console.log('Loaded configuration from .env');
})();

const app = express();
const PORT = process.env.PORT || 3001;

// Get local IP address
function getLocalIPAddress() {
    const interfaces = os.networkInterfaces();
    const addresses = [];

    for (const name of Object.keys(interfaces)) {
        // Skip virtual adapters (Hyper-V, WSL, Bluetooth)
        if (name.includes('vEthernet') || name.includes('WSL') ||
            name.toLowerCase().includes('bluetooth') ||
            name.toLowerCase().includes('loopback')) {
            continue;
        }

        for (const iface of interfaces[name]) {
            // Skip internal and non-IPv4 addresses
            if (iface.family === 'IPv4' && !iface.internal) {
                addresses.push({
                    name: name,
                    address: iface.address,
                    // Detect if it's a mobile hotspot connection
                    isHotspot: iface.address.startsWith('192.168.43.') ||
                               iface.address.startsWith('192.168.137.') ||
                               name.toLowerCase().includes('hotspot') ||
                               name.toLowerCase().includes('mobile'),
                    // Prioritize WiFi and physical Ethernet
                    isWiFi: name.toLowerCase().includes('wi-fi') ||
                            name.toLowerCase().includes('wireless'),
                    isEthernet: name.toLowerCase().includes('ethernet') &&
                                !name.includes('vEthernet')
                });
            }
        }
    }

    // Prioritize hotspot connections if found
    const hotspot = addresses.find(a => a.isHotspot);
    if (hotspot) {
        return {
            ip: hotspot.address,
            isHotspot: true,
            phoneIP: hotspot.address.replace(/\.\d+$/, '.1') // Usually .1 is the phone
        };
    }

    // Prioritize WiFi
    const wifi = addresses.find(a => a.isWiFi);
    if (wifi) {
        return {
            ip: wifi.address,
            isHotspot: false,
            phoneIP: null
        };
    }

    // Then physical Ethernet
    const ethernet = addresses.find(a => a.isEthernet);
    if (ethernet) {
        return {
            ip: ethernet.address,
            isHotspot: false,
            phoneIP: null
        };
    }

    // Return first available IP (non-virtual)
    if (addresses.length > 0) {
        return {
            ip: addresses[0].address,
            isHotspot: false,
            phoneIP: null
        };
    }

    return { ip: 'localhost', isHotspot: false, phoneIP: null };
}

// Middleware
app.use(express.json());
app.use(express.static(__dirname));

// API Routes

// Helper to map a ride row from an explicit column select
function mapRideRow(row) {
    if (!row) return null;
    return {
        id: Number(row.id),
        name: row.name,
        phone: row.phone,
        national_id: row.national_id,
        bike: row.bike,
        bike_number: row.bike,
        start: Number(row.start),
        end: row.end === null || row.end === undefined ? null : Number(row.end),
        payment: Number(row.payment) || 0,
        status: row.status,
        created_at: row.created_at,
        email: row.email,
        payment_method: row.payment_method,
        payment_reference: row.payment_reference
    };
}

const RIDE_COLUMNS = '"id", "name", "phone", "national_id", "bike", "start", "end", "payment", "status", "created_at", "email", "payment_method", "payment_reference", "booked_duration_hours", "booking_start_time", "overtime_minutes", "overtime_fine"';

async function getSetting(key) {
    const row = await db.get('SELECT "value" FROM settings WHERE "key" = ?', [key]);
    return row ? row.value : null;
}

async function getAuthPin() {
    try {
        const row = await db.get('SELECT "value" FROM settings WHERE "key" = \'auth_pin\'');
        return row ? String(row.value).trim() : '9198';
    } catch (error) {
        return '9198';
    }
}

async function isAdminRequest(req) {
    const provided = String(req.get('x-admin-pin') || req.query.admin_pin || '').trim();
    return Boolean(provided) && provided === await getAuthPin();
}

function requireAdmin(req, res) {
    return isAdminRequest(req).then(ok => {
        if (!ok) {
            res.status(401).json({ error: 'Admin PIN required for this action' });
            return false;
        }
        return true;
    });
}

async function getPaystackSecretKey() {
    return (process.env.PAYSTACK_SECRET_KEY || (await getSetting('paystack_secret_key')) || '').trim();
}

// Fixed business email used for all Paystack Charge requests
const DEFAULT_PAYSTACK_EMAIL = (process.env.PAYSTACK_DEFAULT_EMAIL || 'mcokothtechnologies@gmail.com').trim();

async function getRideById(rideId) {
    const row = await db.get(`SELECT ${RIDE_COLUMNS} FROM rides WHERE "id" = ?`, [rideId]);
    return mapRideRow(row);
}

async function getRatePerHour() {
    const rate = Number(await getSetting('rate_per_hour'));
    return Number.isFinite(rate) && rate > 0 ? rate : 50;
}

async function calculateRideAmount(start, end) {
    const minutes = Math.max(0, Math.ceil((Number(end) - Number(start)) / 60000));
    return Math.round(minutes * ((await getRatePerHour()) / 60));
}

function generateReference(prefix, rideId) {
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `${prefix}-${rideId}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

// ===== Booking helpers =====
const BOOKING_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function localDateString(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function isValidDateString(value) {
    if (!BOOKING_DATE_RE.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    const parsed = new Date(y, m - 1, d);
    return parsed.getFullYear() === y && parsed.getMonth() === m - 1 && parsed.getDate() === d;
}

function normalizeBikeNumber(bike) {
    const digits = String(bike || '').replace(/\D/g, '');
    return digits ? digits.padStart(3, '0') : '';
}

function formatBookingDuration(hours) {
    const totalMinutes = Math.round(Number(hours) * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    const hourText = h ? `${h}hr${h === 1 ? '' : 's'}` : '';
    const minText = m ? `${m}min` : '';
    return [hourText, minText].filter(Boolean).join(' ') || '0min';
}

function mapBookingRow(row) {
    if (!row) return null;
    const durationHours = Number(row.duration_hours) || 0;
    return {
        id: Number(row.id),
        bike: row.bike,
        bike_number: row.bike,
        rider_name: row.rider_name,
        phone: row.phone || '',
        booking_date: row.booking_date,
        start_time: row.start_time || null,
        duration_hours: durationHours,
        duration_label: `Booked for ${formatBookingDuration(durationHours)}`,
        amount: Number(row.amount) || 0,
        payment_reference: row.payment_reference || null,
        ticket_code: row.ticket_code || null,
        status: row.status,
        created_at: row.created_at
    };
}

function normalizePhoneForMpesa(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith('0')) return `+254${digits.slice(1)}`;
    if (digits.startsWith('254')) return `+${digits}`;
    return `+${digits}`;
}

function generateTicketCode(bike, bookingDate) {
    const datePart = String(bookingDate || '').replace(/-/g, '');
    const bikePart = String(parseInt(bike, 10) || 0).padStart(3, '0');
    const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
    return `TKT-${datePart}-${bikePart}-${rand}`;
}

async function ticketQrDataUrl(booking) {
    try {
        const payload = `TICKET:${booking.ticket_code}|BIKE:${booking.bike}|DATE:${booking.booking_date}|MPESA:${booking.payment_reference || ''}`;
        return await QRCode.toDataURL(payload, { width: 240, margin: 1, errorCorrectionLevel: 'M' });
    } catch (err) {
        console.error('Failed to generate ticket QR:', err);
        return null;
    }
}

function parseDatabaseTimestamp(value) {
    if (value instanceof Date) return value;
    const s = String(value || '').trim();
    if (!s) return new Date(NaN);
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') : s;
    return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
}

// Abandoned unpaid bookings stop reserving a bicycle after 15 minutes
async function expireStalePendingBookings() {
    const cutoff = Date.now() - 15 * 60 * 1000;
    const pending = await db.all('SELECT "id", created_at FROM bookings WHERE status = \'pending_payment\'');
    for (const row of pending) {
        const created = parseDatabaseTimestamp(row.created_at);
        if (!Number.isNaN(created.getTime()) && created.getTime() < cutoff) {
            await db.run('UPDATE bookings SET status = \'expired\' WHERE "id" = ?', [row.id]);
        }
    }
}

function createBookingChargePayload(booking, reference, req) {
    const email = resolvePaystackEmail();
    const mobileMoneyProvider = (process.env.PAYSTACK_MOBILE_MONEY_PROVIDER || 'mpesa').trim().toLowerCase();
    const mobilePhone = normalizePhoneForMpesa(booking.phone);
    return {
        email,
        amount: Math.round(Number(booking.amount) * 100),
        currency: 'KES',
        reference,
        callback_url: buildCallbackUrl(req),
        metadata: {
            booking_id: Number(booking.id),
            rider_name: booking.rider_name,
            phone: booking.phone || '',
            bike: booking.bike,
            booking_date: booking.booking_date,
            duration_hours: Number(booking.duration_hours),
            custom_fields: [
                { display_name: 'Booking ID', variable_name: 'booking_id', value: String(booking.id) },
                { display_name: 'Bicycle', variable_name: 'bike', value: String(booking.bike) },
                { display_name: 'Rider', variable_name: 'rider', value: String(booking.rider_name) },
                { display_name: 'Booking Date', variable_name: 'booking_date', value: String(booking.booking_date) }
            ]
        },
        mobile_money: { phone: mobilePhone, provider: mobileMoneyProvider }
    };
}

// Finalize an active ride with payment details
async function finalizeRide(rideId, end, payment, method = 'cash', reference = null) {
    const ride = await getRideById(rideId);
    if (!ride) return { error: 'Ride not found', code: 404 };
    if (ride.status !== 'active') return { error: 'Ride is not active', code: 400 };

    const paymentMethod = method === 'paystack' ? 'paystack' : 'cash';
    const paymentRef = reference || (paymentMethod === 'cash'
        ? generateReference('CASH', rideId)
        : generateReference('PAYSTACK', rideId));

    // Calculate overtime fine if ride was from a booking
    let overtimeMinutes = 0;
    let overtimeFine = 0;
    
    if (ride.booked_duration_hours && ride.booking_start_time) {
        // Get overtime fine rate from settings
        const fineRateSetting = await getSetting('overtime_fine_rate');
        const overtimeFineRate = parseFloat(fineRateSetting) || 5;
        
        // Parse booking start time
        const [startHour, startMin] = ride.booking_start_time.split(':').map(Number);
        const bookingStartTime = new Date(ride.start);
        bookingStartTime.setHours(startHour, startMin, 0, 0);
        
        // Calculate expected end time
        const expectedEndTime = bookingStartTime.getTime() + (ride.booked_duration_hours * 60 * 60 * 1000);
        
        // Calculate actual overtime
        if (end > expectedEndTime) {
            overtimeMinutes = Math.ceil((end - expectedEndTime) / (60 * 1000));
            overtimeFine = overtimeMinutes * overtimeFineRate;
        }
    }

    // Add overtime fine to payment
    const totalPayment = Number(payment) + overtimeFine;

    await db.run(
        'UPDATE rides SET "end" = ?, "payment" = ?, "status" = \'completed\', "payment_method" = ?, "payment_reference" = ?, "overtime_minutes" = ?, "overtime_fine" = ? WHERE "id" = ?',
        [end, totalPayment, paymentMethod, paymentRef, overtimeMinutes, overtimeFine, rideId]
    );
    
    return { 
        ride: await getRideById(rideId), 
        overtime_minutes: overtimeMinutes,
        overtime_fine: overtimeFine
    };
}

// Confirm a paid booking and issue its ride ticket
async function finalizeBookingPayment(bookingId, mpesaCode, amount) {
    const booking = await db.get('SELECT * FROM bookings WHERE "id" = ?', [bookingId]);
    if (!booking) return { error: 'Booking not found', code: 404 };

    const paymentRef = mpesaCode || null;
    const ticketCode = booking.ticket_code || generateTicketCode(booking.bike, booking.booking_date);
    await db.run(
        'UPDATE bookings SET status = \'booked\', amount = ?, payment_reference = ?, ticket_code = ? WHERE "id" = ?',
        [Number(amount), paymentRef, ticketCode, bookingId]
    );

    // Changing the bicycle state to "booked" on its booked day
    if (booking.booking_date === localDateString()) {
        const note = `Booked by ${booking.rider_name} for ${formatBookingDuration(booking.duration_hours)}`;
        await db.run(
            'UPDATE bikes SET status = \'booked\', note = ? WHERE CAST("number" AS INTEGER) = ?',
            [note, Number(booking.bike)]
        );
    }

    const mapped = mapBookingRow(await db.get('SELECT * FROM bookings WHERE "id" = ?', [bookingId]));
    return {
        booking: mapped,
        ticket: { ...mapped, qr_data_url: await ticketQrDataUrl(mapped) }
    };
}

// Paystack API helper
async function paystackRequest(endpoint, options = {}) {
    const secretKey = await getPaystackSecretKey();
    if (!secretKey) {
        throw new Error('PAYSTACK_NOT_CONFIGURED');
    }

    const response = await fetch(`https://api.paystack.co/${endpoint}`, {
        ...options,
        headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
            ...(options.headers || {})
        }
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.status === false) {
        const message = data.message || `Paystack request failed (${response.status})`;
        const err = new Error(message);
        err.status = response.status;
        throw err;
    }
    return data.data || data;
}

// Extract the M-Pesa confirmation code (Paystack often exposes it as receipt_number)
function extractMpesaCode(verification) {
    if (!verification || typeof verification !== 'object') return null;
    const metadata = (verification.metadata && typeof verification.metadata === 'object') ? verification.metadata : {};
    const candidates = [
        verification.receipt_number,
        verification.mpesa_receipt_number,
        verification.mpesa_code,
        verification.mpesa_transaction_id,
        verification.provider_reference,
        metadata.mpesa_receipt_number,
        metadata.mpesa_code,
        metadata.receipt_number
    ];

    for (const value of candidates) {
        const cleaned = String(value == null ? '' : value).trim();
        if (cleaned && cleaned.toLowerCase() !== 'null' && /^[A-Za-z0-9-]{6,32}$/.test(cleaned)) {
            return cleaned.toUpperCase();
        }
    }

    const history = (verification.log && Array.isArray(verification.log.history)) ? verification.log.history : [];
    for (const entry of history) {
        const match = String(entry && entry.message || '').match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{10}\b/);
        if (match) return match[0];
    }
    return null;
}

// Get all rides
app.get("/api/rides", async (req, res) => {
    try {
        const rows = await db.all(`SELECT ${RIDE_COLUMNS} FROM rides ORDER BY "start" DESC`);
        res.json(rows.map(mapRideRow));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get dashboard stats
app.get("/api/stats", async (req, res) => {
    try {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();

        const totalRow = await db.get("SELECT COUNT(*) as count FROM rides");
        const activeRow = await db.get("SELECT COUNT(*) as count FROM rides WHERE status = 'active'");
        const revenueRow = await db.get('SELECT COALESCE(SUM("payment"), 0) as total FROM rides');

        const todayRidesRow = await db.get(
            'SELECT COUNT(*) as count FROM rides WHERE "start" >= ? AND "start" < ?',
            [startOfToday, startOfTomorrow]
        );
        const todayRevenueRow = await db.get(
            'SELECT COALESCE(SUM("payment"), 0) as total FROM rides WHERE "start" >= ? AND "start" < ?',
            [startOfToday, startOfTomorrow]
        );
        const todayActiveRow = await db.get(
            'SELECT COUNT(*) as count FROM rides WHERE status = \'active\' AND "start" >= ? AND "start" < ?',
            [startOfToday, startOfTomorrow]
        );

        // Last 7 days analytics (including today), based on ride start date
        const analytics = [];
        for (let i = 6; i >= 0; i--) {
            const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).getTime();
            const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1).getTime();
            const dayLabelDate = new Date(dayStart);

            const ridesRow = await db.get(
                'SELECT COUNT(*) as count FROM rides WHERE "start" >= ? AND "start" < ?',
                [dayStart, dayEnd]
            );
            const revRow = await db.get(
                'SELECT COALESCE(SUM("payment"), 0) as total FROM rides WHERE "start" >= ? AND "start" < ?',
                [dayStart, dayEnd]
            );

            analytics.push({
                date: dayLabelDate.toISOString().slice(0, 10),
                label: dayLabelDate.toLocaleDateString('en-KE', { weekday: 'short' }),
                rides: Number(ridesRow?.count) || 0,
                revenue: Number(revRow?.total) || 0
            });
        }

        res.json({
            totalRides: Number(totalRow?.count) || 0,
            activeRiders: Number(activeRow?.count) || 0,
            revenue: Number(revenueRow?.total) || 0,
            todayRides: Number(todayRidesRow?.count) || 0,
            todayRevenue: Number(todayRevenueRow?.total) || 0,
            todayActiveRides: Number(todayActiveRow?.count) || 0,
            analytics
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Create a new ride
app.post("/api/rides", async (req, res) => {
    try {
        const { name, phone, national_id, bike } = req.body;

        if (!name || !String(name).trim()) {
            return res.status(400).json({ error: "Name is required" });
        }
        if (!bike || !String(bike).trim()) {
            return res.status(400).json({ error: "Bicycle is required" });
        }

        const normalizedName = String(name).trim();
        const normalizedPhone = phone ? String(phone).trim() : "";
        const normalizedNationalId = national_id ? String(national_id).trim() : "";
        const normalizedBike = normalizeBikeNumber(bike) || String(bike).trim();

        // Check if bike is already in use
        const bikeCheck = await db.get(
            'SELECT "id" FROM rides WHERE LOWER(TRIM("bike")) = LOWER(?) AND status = \'active\'',
            [normalizedBike.toLowerCase()]
        );
        if (bikeCheck) {
            return res.status(400).json({ error: "This bicycle is currently in use!" });
        }

        // Block rides on booked or out-of-service bicycles
        const bikeStatusRow = await db.get('SELECT status, note FROM bikes WHERE CAST("number" AS INTEGER) = ?', [Number(normalizedBike) || -1]);
        if (bikeStatusRow && bikeStatusRow.status !== 'available') {
            const messages = {
                booked: "This bicycle is booked for today. Choose another bicycle.",
                repair: "This bicycle is under repair. Choose another bicycle.",
                sold: "This bicycle has been sold. Choose another bicycle.",
                unavailable: "This bicycle is unavailable. Choose another bicycle."
            };
            return res.status(400).json({ error: messages[bikeStatusRow.status] || "This bicycle is not available." });
        }
        const todayBooking = await db.get(
            'SELECT "id" FROM bookings WHERE status = \'booked\' AND booking_date = ? AND LOWER(TRIM(bike)) IN (?, ?) LIMIT 1',
            [localDateString(), normalizedBike, String(parseInt(normalizedBike, 10))]
        );
        if (todayBooking) {
            return res.status(400).json({ error: "This bicycle is booked for today. Choose another bicycle." });
        }

        // Prevent same phone number from having multiple active rides
        if (normalizedPhone) {
            const phoneForCompare = normalizedPhone.replace(/[\s-]/g, '');
            const phoneCheck = await db.get(
                'SELECT "id" FROM rides WHERE status = \'active\' AND REPLACE(REPLACE(TRIM("phone"), \' \', \'\'), \'-\', \'\') = ? LIMIT 1',
                [phoneForCompare]
            );
            if (phoneCheck) {
                return res.status(400).json({ error: "This phone number already has an active ride. Stop the active ride before starting another." });
            }
        }

        // Prevent same national ID from having multiple active rides
        if (normalizedNationalId) {
            const idCheck = await db.get(
                'SELECT "id" FROM rides WHERE status = \'active\' AND LOWER(TRIM("national_id")) = LOWER(?) LIMIT 1',
                [normalizedNationalId]
            );
            if (idCheck) {
                return res.status(400).json({ error: "This national ID already has an active ride. Stop the active ride before starting another." });
            }
        }

        const start = Date.now();
        const inserted = await db.get(
            'INSERT INTO rides ("name", "phone", "national_id", "bike", "start", status, payment_method) VALUES (?, ?, ?, ?, ?, \'active\', \'cash\') RETURNING "id"',
            [normalizedName, normalizedPhone || null, normalizedNationalId || null, normalizedBike, start]
        );
        if (!inserted || inserted.id === undefined) {
            return res.status(500).json({ error: "Failed to retrieve created ride" });
        }
        const newRide = await getRideById(inserted.id);
        if (!newRide) {
            return res.status(500).json({ error: "Failed to retrieve created ride" });
        }

        // Broadcast to all admin dashboards
        if (app.locals.broadcastToAdmins) {
            app.locals.broadcastToAdmins({
                type: 'ride_started',
                data: newRide
            });
        }

        res.status(201).json(newRide);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Stop a ride (cash or pre-authorized completion)
app.patch("/api/rides/:id/stop", async (req, res) => {
    try {
        const { id } = req.params;
        const end = Number(req.body.end);
        const payment = Number(req.body.payment);
        const paymentMethod = req.body.payment_method === 'paystack' ? 'paystack' : 'cash';
        const paymentReference = req.body.payment_reference ? String(req.body.payment_reference).trim() : null;
        const rideId = parseInt(id, 10);

        if (!Number.isFinite(rideId)) {
            return res.status(400).json({ error: "Invalid ride id" });
        }
        if (!Number.isFinite(end)) {
            return res.status(400).json({ error: "Invalid end time" });
        }
        if (!Number.isFinite(payment) || payment < 0) {
            return res.status(400).json({ error: "Invalid payment amount" });
        }

        const result = await finalizeRide(rideId, end, payment, paymentMethod, paymentReference);
        if (result.error) {
            return res.status(result.code || 400).json({ error: result.error });
        }

        // Broadcast to all admin dashboards
        if (app.locals.broadcastToAdmins) {
            app.locals.broadcastToAdmins({
                type: 'ride_completed',
                data: result.ride
            });
        }

        res.json({ 
            ...result.ride, 
            overtime_minutes: result.overtime_minutes,
            overtime_fine: result.overtime_fine
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ===== Paystack Charge Payment Gateway =====

function buildCallbackUrl(req) {
    const publicUrl = (process.env.PUBLIC_URL || '').trim();
    if (publicUrl) return `${publicUrl.replace(/\/$/, '')}/payment/callback`;
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0];
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${proto}://${host}/payment/callback`;
}

function resolvePaystackEmail() {
    return DEFAULT_PAYSTACK_EMAIL;
}

// Step 1: Create a Paystack Charge for an active ride
app.post("/api/payments/charge", async (req, res) => {
    try {
        if (!(await getPaystackSecretKey())) {
            return res.status(503).json({
                error: "Paystack is not configured. Add your Paystack Secret Key in Settings or set PAYSTACK_SECRET_KEY.",
                code: "PAYSTACK_NOT_CONFIGURED"
            });
        }

        const rideId = parseInt(req.body.ride_id, 10);
        if (!Number.isFinite(rideId)) {
            return res.status(400).json({ error: "Invalid ride id" });
        }

        const ride = await getRideById(rideId);
        if (!ride) return res.status(404).json({ error: "Ride not found" });
        if (ride.status !== 'active') return res.status(400).json({ error: "Ride is not active" });

        const end = Date.now();
        const amount = await calculateRideAmount(ride.start, end);
        if (amount <= 0) {
            return res.status(400).json({ error: "Payment amount must be greater than zero" });
        }

        const reference = generateReference('RIDE', rideId);
        const currency = 'KES';
        const email = resolvePaystackEmail();

        // Record the charge attempt before calling Paystack
        await db.run(
            'INSERT INTO payments (reference, "ride_id", amount, currency, status, method) VALUES (?, ?, ?, ?, \'pending\', \'paystack\')',
            [reference, rideId, amount, currency]
        );

        const chargePayload = {
            email,
            amount: Math.round(amount * 100), // Paystack expects minor units (kobo for KES)
            currency,
            reference,
            callback_url: buildCallbackUrl(req),
            metadata: {
                ride_id: rideId,
                customer_name: ride.name,
                phone: ride.phone || '',
                bike: ride.bike,
                custom_fields: [
                    { display_name: "Ride ID", variable_name: "ride_id", value: String(rideId) },
                    { display_name: "Bicycle", variable_name: "bike", value: String(ride.bike) },
                    { display_name: "Customer", variable_name: "customer", value: String(ride.name) }
                ]
            }
        };

        // M-Pesa mobile money charge (Paystack requires both phone and provider).
        // If the ride has no phone, fall back to hosted checkout so the customer can choose a channel.
        const mobileMoneyProvider = (process.env.PAYSTACK_MOBILE_MONEY_PROVIDER || 'mpesa').trim().toLowerCase();
        const phone = (ride.phone || '').replace(/[^\d]/g, '');
        let mobilePhone = null;
        if (mobileMoneyProvider && phone) {
            mobilePhone = phone.startsWith('0') ? `+254${phone.slice(1)}` : phone.startsWith('254') ? `+${phone}` : phone;
            chargePayload.mobile_money = { phone: mobilePhone, provider: mobileMoneyProvider };
        }

        try {
            const charge = await paystackRequest('charge', {
                method: 'POST',
                body: JSON.stringify(chargePayload)
            });

            const authorizationUrl = charge.authorization_url ||
                (charge.access_code ? `https://checkout.paystack.com/${charge.access_code}` : null);

            return res.json({
                reference,
                authorization_url: authorizationUrl,
                amount,
                currency,
                email,
                provider: chargePayload.mobile_money ? mobileMoneyProvider : null,
                phone: mobilePhone
            });
        } catch (paystackError) {
            if (paystackError.message === 'PAYSTACK_NOT_CONFIGURED') {
                return res.status(503).json({ error: "Paystack is not configured" });
            }
            await db.run("UPDATE payments SET status = 'failed' WHERE reference = ?", [reference]);
            return res.status(502).json({
                error: `Paystack Charge failed: ${paystackError.message}`,
                reference
            });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Step 2: Verify Paystack Charge and finalize the ride or booking on success
app.get("/api/payments/verify/:reference", async (req, res) => {
    try {
        const reference = String(req.params.reference || '').trim();
        const paymentRow = await db.get(
            'SELECT "ride_id", "booking_id", amount, currency, status FROM payments WHERE reference = ?',
            [reference]
        );
        if (!paymentRow) {
            return res.status(404).json({ error: "Payment reference not found" });
        }

        const rideId = paymentRow.ride_id;
        const bookingId = paymentRow.booking_id;
        const expectedAmount = paymentRow.amount;
        const currency = paymentRow.currency;
        const savedStatus = paymentRow.status;

        if (savedStatus === 'success') {
            if (bookingId) {
                const booking = mapBookingRow(await db.get('SELECT * FROM bookings WHERE "id" = ?', [bookingId]));
                return res.json({
                    status: 'success',
                    already_finalized: true,
                    reference,
                    receipt_number: (booking && booking.payment_reference) || reference,
                    mpesa_code: (booking && booking.payment_reference) || reference,
                    amount: Number(expectedAmount),
                    payment_method: 'paystack',
                    booking,
                    ticket: booking ? { ...booking, qr_data_url: await ticketQrDataUrl(booking) } : null
                });
            }
            const finalizedRide = await getRideById(rideId);
            const receiptNumber = (finalizedRide && finalizedRide.payment_reference) || reference;
            return res.json({
                status: 'success',
                already_finalized: true,
                reference,
                receipt_number: receiptNumber,
                mpesa_code: receiptNumber,
                amount: Number(expectedAmount),
                payment_method: 'paystack',
                ride: finalizedRide
            });
        }

        if (!(await getPaystackSecretKey())) {
            return res.status(503).json({ error: "Paystack is not configured" });
        }

        let verification;
        try {
            verification = await paystackRequest(`transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' });
        } catch (paystackError) {
            return res.status(502).json({ error: `Paystack verification failed: ${paystackError.message}` });
        }

        const txStatus = verification.status;
        const paidAmount = Number(verification.amount) / 100;
        const paidCurrency = verification.currency;

        if (txStatus !== 'success') {
            await db.run("UPDATE payments SET status = ? WHERE reference = ?", [txStatus || 'failed', reference]);
            
            // Extract detailed error message
            const gatewayResponse = verification.gateway_response || 'Payment was not completed';
            const detailedMessage = verification.message || gatewayResponse;
            
            return res.json({ 
                status: txStatus || 'failed', 
                reference, 
                message: detailedMessage,
                gateway_response: gatewayResponse,
                reason: verification.message || 'Unknown reason'
            });
        }

        if (Math.abs(paidAmount - Number(expectedAmount)) > 0.01 || paidCurrency !== currency) {
            return res.status(400).json({ error: "Payment amount or currency mismatch" });
        }

        const mpesaCode = extractMpesaCode(verification);
        const receiptNumber = mpesaCode || reference;

        await db.run("UPDATE payments SET status = 'success', paid_at = CURRENT_TIMESTAMP WHERE reference = ?", [reference]);

        if (bookingId) {
            const finalized = await finalizeBookingPayment(bookingId, receiptNumber, paidAmount);
            if (finalized.error) {
                return res.status(404).json({ error: finalized.error });
            }
            return res.json({
                status: 'success',
                reference,
                receipt_number: receiptNumber,
                mpesa_code: mpesaCode,
                amount: paidAmount,
                payment_method: 'paystack',
                booking: finalized.booking,
                ticket: finalized.ticket
            });
        }

        const finalized = await finalizeRide(rideId, Date.now(), paidAmount, 'paystack', receiptNumber);
        if (finalized.error) {
            // Payment succeeded but ride already closed by cash: avoid double-charging confusion
            return res.json({
                status: 'success',
                reference,
                receipt_number: receiptNumber,
                mpesa_code: mpesaCode,
                amount: paidAmount,
                payment_method: 'paystack',
                ride: await getRideById(rideId),
                note: finalized.error
            });
        }

        return res.json({
            status: 'success',
            reference,
            receipt_number: receiptNumber,
            mpesa_code: mpesaCode,
            amount: paidAmount,
            payment_method: 'paystack',
            ride: finalized.ride
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Paystack redirect callback landing page
app.get("/payment/callback", (req, res) => {
    const reference = String(req.query.reference || req.query.trxref || '').trim();
    const safeRef = reference.replace(/[<>"'`]/g, '');
    res.type('html').send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Payment Status</title>
<style>body{font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f1f5f9;color:#0f172a}
.box{background:#fff;padding:32px;border-radius:14px;box-shadow:0 4px 16px rgba(0,0,0,.1);text-align:center;max-width:420px;width:90%}
h2{margin:0 0 10px;font-size:20px}p{color:#64748b;font-size:14px;line-height:1.5}
button{margin-top:16px;padding:11px 20px;border:none;border-radius:8px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer}
</style></head><body><div class="box">
<h2 id="title">Verifying Payment...</h2><p id="msg">Please wait while we confirm your Paystack payment.</p>
<p style="font-size:12px">Reference: <strong>${safeRef || 'N/A'}</strong></p>
<button id="backBtn" style="display:none" onclick="window.close()">Close Window</button>
</div><script>
(function(){
  const ref = ${JSON.stringify(safeRef)};
  function notify(status){ try{ if(window.opener) window.opener.postMessage({type:'PAYSTACK_CALLBACK',reference:ref,status:status},'*'); }catch(e){} }
  if(!ref){ document.getElementById('title').textContent='Missing Reference'; document.getElementById('msg').textContent='No payment reference was returned.'; document.getElementById('backBtn').style.display='inline-block'; notify('failed'); return; }
  fetch('/api/payments/verify/'+encodeURIComponent(ref)).then(r=>r.json()).then(data=>{
    const ok = data.status==='success';
    document.getElementById('title').textContent = ok ? 'Payment Successful' : 'Payment Not Completed';
    document.getElementById('msg').textContent = ok ? 'Your payment has been confirmed. You can close this window and return to the app.' : (data.message || data.error || 'Payment was not completed. You may retry.');
    document.getElementById('backBtn').style.display='inline-block';
    notify(ok ? 'success' : (data.status || 'failed'));
  }).catch(err=>{
    document.getElementById('title').textContent='Verification Error';
    document.getElementById('msg').textContent=err.message;
    document.getElementById('backBtn').style.display='inline-block';
    notify('error');
  });
})();
</script></body></html>`);
});

// Settings API endpoints

// Get all settings (secrets are never exposed)
app.get("/api/settings", async (req, res) => {
    try {
        const rows = await db.all('SELECT "key", "value" FROM settings');
        const settings = {};
        rows.forEach(row => {
            if (row.key === 'paystack_secret_key') return;
            settings[row.key] = row.value;
        });
        const secret = await getPaystackSecretKey();
        settings.paystack_configured = Boolean(secret);
        settings.paystack_mode = secret.startsWith('sk_live_') ? 'live' : secret.startsWith('sk_test_') ? 'test' : secret ? 'custom' : 'unconfigured';
        settings.database = db.driver;
        res.json(settings);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update setting
app.patch("/api/settings/:key", async (req, res) => {
    try {
        const { key } = req.params;
        const value = req.body.value == null ? '' : String(req.body.value).trim();

        if (key === 'paystack_secret_key') {
            if (value && !value.startsWith('sk_')) {
                return res.status(400).json({ error: "Paystack secret key must start with sk_test_ or sk_live_" });
            }
            if (value) {
                await db.run(
                    'INSERT INTO settings ("key", "value") VALUES (?, ?) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"',
                    [key, value]
                );
            } else {
                await db.run('DELETE FROM settings WHERE "key" = ?', [key]);
            }
            return res.json({ message: "Paystack secret key updated successfully", paystack_configured: Boolean(await getPaystackSecretKey()) });
        }

        // Handle total_bikes setting - add or remove bikes
        // Handle total_bikes setting - add or remove bikes
        if (key === 'total_bikes') {
            const newTotal = parseInt(value);
            if (isNaN(newTotal) || newTotal < 1 || newTotal > 100) {
                return res.status(400).json({ error: "Total bikes must be between 1 and 100" });
            }

            // Get current bikes
            const currentBikes = await db.all('SELECT "number", status FROM bikes ORDER BY CAST("number" AS INTEGER)');
            const currentTotal = currentBikes.length;
            
            // Check if any bikes are in protected states (busy, booked, repair)
            const protectedBikes = currentBikes.filter(bike => 
                ['busy', 'booked', 'repair'].includes(bike.status)
            );
            
            if (protectedBikes.length > 0) {
                const protectedList = protectedBikes.map(b => 
                    `Bike ${b.number} (${b.status})`
                ).join(', ');
                
                return res.status(400).json({ 
                    error: `Cannot change total bikes while some bikes are in use, booked, or under repair. Protected bikes: ${protectedList}`,
                    protected_bikes: protectedBikes.map(b => ({
                        number: b.number,
                        status: b.status
                    }))
                });
            }
            
            // Get existing bike numbers
            const existingNumbers = new Set(currentBikes.map(b => parseInt(b.number)));

            if (newTotal > currentTotal) {
                // Add new bikes - check for gaps first
                const bikesNeeded = newTotal - currentTotal;
                let addedCount = 0;
                
                for (let i = 1; i <= newTotal && addedCount < bikesNeeded; i++) {
                    if (!existingNumbers.has(i)) {
                        // This number is missing, add it
                        await db.run(
                            'INSERT INTO bikes ("number", status) VALUES (?, ?) ON CONFLICT("number") DO NOTHING',
                            [String(i), 'available']
                        );
                        addedCount++;
                    }
                }
            } else if (newTotal < currentTotal) {
                // Remove bikes from the end (only available, sold, or unavailable)
                const bikesToRemove = currentBikes.slice(newTotal);
                
                // Double-check: should not happen since we checked above, but be safe
                const protectedInRemoval = bikesToRemove.filter(bike => 
                    ['busy', 'booked', 'repair'].includes(bike.status)
                );
                
                if (protectedInRemoval.length > 0) {
                    return res.status(400).json({ 
                        error: "Cannot remove bikes that are in use, booked, or under repair" 
                    });
                }
                
                // Remove bikes (only available, sold, or unavailable are left)
                for (const bike of bikesToRemove) {
                    await db.run('DELETE FROM bikes WHERE "number" = ?', [bike.number]);
                }
            }

            // Save the setting
            await db.run(
                'INSERT INTO settings ("key", "value") VALUES (?, ?) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"',
                [key, value]
            );

            return res.json({ 
                message: `Total bikes updated to ${newTotal}`,
                note: 'All bikes must be available, sold, or unavailable to change bike count. Bikes in use, booked, or under repair will prevent changes.'
            });
        }

        await db.run(
            'INSERT INTO settings ("key", "value") VALUES (?, ?) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"',
            [key, value]
        );

        res.json({ message: "Setting updated successfully" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get all bikes with status (optionally for a specific booking date and time slot)
// Riders only receive statuses; booking details (rider names) are admin-only.
app.get("/api/bikes", async (req, res) => {
    try {
        await expireStalePendingBookings();
        const date = String(req.query.date || localDateString()).trim();
        const startTime = String(req.query.start_time || '').trim();
        const durationHours = Number(req.query.duration_hours) || 3;
        const admin = await isAdminRequest(req);
        
        const [rows, bookings] = await Promise.all([
            db.all('SELECT "number", status, note FROM bikes ORDER BY CAST("number" AS INTEGER)'),
            isValidDateString(date)
                ? db.all(
                    // ONLY show confirmed bookings (status = 'booked'), NOT pending_payment
                    'SELECT * FROM bookings WHERE status = \'booked\' AND booking_date = ?',
                    [date]
                )
                : Promise.resolve([])
        ]);
        
        // Calculate requested time slot
        let requestedStart = null;
        let requestedEnd = null;
        if (startTime && /^\d{2}:\d{2}$/.test(startTime)) {
            const [hours, mins] = startTime.split(':').map(Number);
            requestedStart = hours * 60 + mins;
            requestedEnd = requestedStart + (durationHours * 60);
        }
        
        const bookedByBike = new Map();
        bookings.forEach(b => {
            const bikeNum = normalizeBikeNumber(b.bike);
            
            // Check if this booking conflicts with the requested time slot
            let conflicts = false;
            if (requestedStart !== null && b.start_time) {
                const [existingStartHour, existingStartMin] = b.start_time.split(':').map(Number);
                const existingStart = existingStartHour * 60 + existingStartMin;
                const existingEnd = existingStart + (b.duration_hours * 60);
                
                // Check for overlap
                conflicts = !(requestedEnd <= existingStart || requestedStart >= existingEnd);
            } else if (!b.start_time) {
                // Old bookings without start_time block the entire day
                conflicts = true;
            }
            
            // Only mark as booked if there's a conflict or no time specified (admin view)
            if (conflicts || !startTime) {
                if (!bookedByBike.has(bikeNum) || bookedByBike.get(bikeNum).status !== 'booked') {
                    bookedByBike.set(bikeNum, { ...mapBookingRow(b), conflicts });
                }
            }
        });

        res.json(rows.map(row => {
            const booking = bookedByBike.get(normalizeBikeNumber(row.number)) || null;
            let status = row.status;
            if (status === 'booked' && !booking) status = 'available'; // self-heal stale status
            // Only a paid booking that conflicts with the requested time changes status to "booked"
            if (booking && booking.status === 'booked' && booking.conflicts && (status === 'available' || status === 'booked')) {
                status = 'booked';
            }
            const publicNote = booking && booking.status === 'booked' && booking.start_time
                ? `Booked ${booking.start_time}-${Math.floor((Number(booking.start_time.split(':')[0]) * 60 + Number(booking.start_time.split(':')[1]) + booking.duration_hours * 60) / 60)}:${String(Math.floor((Number(booking.start_time.split(':')[0]) * 60 + Number(booking.start_time.split(':')[1]) + booking.duration_hours * 60) % 60)).padStart(2, '0')}`
                : booking && booking.status === 'booked'
                ? `Booked for ${formatBookingDuration(booking.duration_hours)}`
                : row.note;
            return {
                number: row.number,
                status,
                base_status: row.status,
                reserved: false, // No longer track pending_payment as reserved
                note: admin && booking
                    ? `Booked by ${booking.rider_name} ${booking.start_time ? booking.start_time + '-' + Math.floor((Number(booking.start_time.split(':')[0]) * 60 + Number(booking.start_time.split(':')[1]) + booking.duration_hours * 60) / 60) + ':' + String(Math.floor((Number(booking.start_time.split(':')[0]) * 60 + Number(booking.start_time.split(':')[1]) + booking.duration_hours * 60) % 60)).padStart(2, '0') : ''} for ${formatBookingDuration(booking.duration_hours)}`
                    : publicNote,
                booking: admin ? booking : null
            };
        }));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update bike status (admin only)
app.patch("/api/bikes/:number", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        const { number } = req.params;
        const { status, note } = req.body;
        const allowed = ['available', 'repair', 'sold', 'unavailable'];
        if (!allowed.includes(status)) {
            return res.status(400).json({ error: "Invalid bike status. Cancel the booking to release a booked bicycle." });
        }
        const normalized = normalizeBikeNumber(number) || String(number).trim();
        const today = localDateString();
        const todayBooking = await db.get(
            'SELECT "id" FROM bookings WHERE status = \'booked\' AND booking_date = ? AND LOWER(TRIM(bike)) IN (?, ?) LIMIT 1',
            [today, normalized, String(parseInt(normalized, 10))]
        );
        if (todayBooking && status !== 'available') {
            return res.status(400).json({ error: "Cancel today's booking before changing this bicycle's status." });
        }

        await db.run('UPDATE bikes SET status = ?, note = ? WHERE CAST("number" AS INTEGER) = ?', [status, note || null, parseInt(normalized, 10) || -1]);

        // Broadcast to all admin dashboards
        if (app.locals.broadcastToAdmins) {
            app.locals.broadcastToAdmins({
                type: 'bike_status_changed',
                data: { number: normalized, status, note }
            });
        }

        res.json({ message: "Bike status updated successfully" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ===== Bookings =====

// List booked bikes (admin only, optionally filtered by date)
app.get("/api/bookings", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        await expireStalePendingBookings();
        const date = String(req.query.date || '').trim();
        let rows;
        if (date) {
            if (!isValidDateString(date)) {
                return res.status(400).json({ error: "Invalid date format (use YYYY-MM-DD)" });
            }
            rows = await db.all(
                'SELECT * FROM bookings WHERE status IN (\'booked\', \'pending_payment\') AND booking_date = ? ORDER BY booking_date DESC, "id" DESC',
                [date]
            );
        } else {
            rows = await db.all('SELECT * FROM bookings WHERE status IN (\'booked\', \'pending_payment\') ORDER BY booking_date DESC, "id" DESC');
        }
        res.json(rows.map(mapBookingRow));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ===== Payments =====

// List all payment transactions (admin only, optionally filtered by date)
app.get("/api/payments", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        const date = String(req.query.date || '').trim();
        let payments = [];
        
        if (date) {
            if (!isValidDateString(date)) {
                return res.status(400).json({ error: "Invalid date format (use YYYY-MM-DD)" });
            }
            // Get payments from payments table
            const paymentRows = await db.all(
                `SELECT * FROM payments WHERE DATE(created_at) = ? ORDER BY created_at DESC`,
                [date]
            );
            
            // Get completed rides for the date (cash payments not in payments table)
            const rideRows = await db.all(
                `SELECT * FROM rides WHERE status = 'completed' AND DATE(created_at) = ? ORDER BY created_at DESC`,
                [date]
            );
            
            // Get booked bookings for the date
            const bookingRows = await db.all(
                `SELECT * FROM bookings WHERE status = 'booked' AND DATE(created_at) = ? ORDER BY created_at DESC`,
                [date]
            );
            
            payments = [...paymentRows, ...rideRows.map(r => ({
                reference: r.payment_reference || `RIDE-${r.id}`,
                ride_id: r.id,
                amount: r.payment,
                payment_type: 'ride',
                customer_name: r.name,
                customer_phone: r.phone,
                payment_method: r.payment_method || 'cash',
                mpesa_code: r.payment_reference,
                status: 'completed',
                created_at: r.created_at
            })), ...bookingRows.map(b => ({
                reference: b.payment_reference || b.ticket_code || `BOOK-${b.id}`,
                booking_id: b.id,
                amount: b.amount,
                payment_type: 'booking',
                customer_name: b.rider_name,
                customer_phone: b.phone,
                payment_method: 'mpesa',
                mpesa_code: b.payment_reference,
                status: 'completed',
                created_at: b.created_at
            }))];
        } else {
            // Get all payments from payments table
            const paymentRows = await db.all('SELECT * FROM payments ORDER BY created_at DESC');
            
            // Get all completed rides (cash payments not in payments table)
            const rideRows = await db.all(
                `SELECT * FROM rides WHERE status = 'completed' ORDER BY created_at DESC`
            );
            
            // Get all booked bookings
            const bookingRows = await db.all(
                `SELECT * FROM bookings WHERE status = 'booked' ORDER BY created_at DESC`
            );
            
            payments = [...paymentRows, ...rideRows.map(r => ({
                reference: r.payment_reference || `RIDE-${r.id}`,
                ride_id: r.id,
                amount: r.payment,
                payment_type: 'ride',
                customer_name: r.name,
                customer_phone: r.phone,
                payment_method: r.payment_method || 'cash',
                mpesa_code: r.payment_reference,
                status: 'completed',
                created_at: r.created_at
            })), ...bookingRows.map(b => ({
                reference: b.payment_reference || b.ticket_code || `BOOK-${b.id}`,
                booking_id: b.id,
                amount: b.amount,
                payment_type: 'booking',
                customer_name: b.rider_name,
                customer_phone: b.phone,
                payment_method: 'mpesa',
                mpesa_code: b.payment_reference,
                status: 'completed',
                created_at: b.created_at
            }))];
        }
        
        // Sort by date descending
        payments.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        
        res.json(payments);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Verify booking by ticket code or M-Pesa code (admin only)
app.get("/api/bookings/verify-code/:code", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        const code = String(req.params.code || '').trim().toUpperCase();
        if (!code) return res.status(400).json({ error: "Code is required" });
        
        const row = await db.get(
            'SELECT * FROM bookings WHERE status = \'booked\' AND (UPPER(ticket_code) = ? OR UPPER(payment_reference) = ?) LIMIT 1',
            [code, code]
        );
        
        if (!row) {
            return res.status(404).json({ error: "Invalid code or booking not found" });
        }
        
        const booking = mapBookingRow(row);
        res.json({ success: true, booking });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Look up a booking ticket by ticket code or M-Pesa code (admin only)
app.get("/api/bookings/ticket/:code", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        const code = String(req.params.code || '').trim().toUpperCase();
        if (!code) return res.status(400).json({ error: "Ticket code is required" });
        const row = await db.get(
            'SELECT * FROM bookings WHERE status = \'booked\' AND (UPPER(ticket_code) = ? OR UPPER(payment_reference) = ?) LIMIT 1',
            [code, code]
        );
        if (!row) return res.status(404).json({ error: "No paid booking found for that ticket or M-Pesa code" });
        const booking = mapBookingRow(row);
        res.json({ booking, ticket: { ...booking, qr_data_url: await ticketQrDataUrl(booking) } });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Retrieve booking by M-Pesa code (public endpoint for lost tickets)
app.get("/api/bookings/retrieve/:mpesaCode", async (req, res) => {
    try {
        const mpesaCode = String(req.params.mpesaCode || '').trim().toUpperCase();
        if (!mpesaCode) return res.status(400).json({ error: "M-Pesa code is required" });
        
        // Look up booking by M-Pesa payment reference
        const row = await db.get(
            'SELECT * FROM bookings WHERE status = \'booked\' AND UPPER(payment_reference) = ? LIMIT 1',
            [mpesaCode]
        );
        
        if (!row) {
            return res.status(404).json({ 
                error: "No booking found with that M-Pesa code. Please check the code and try again." 
            });
        }

        const booking = mapBookingRow(row);
        const ticket = { ...booking, qr_data_url: await ticketQrDataUrl(booking) };
        
        res.json({ 
            booking,
            ticket,
            amount: booking.amount,
            mpesa_code: booking.payment_reference
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Create a pending booking (phone required); payment is completed via Paystack Charge before confirmation
app.post("/api/bookings", async (req, res) => {
    try {
        if (!(await getPaystackSecretKey())) {
            return res.status(503).json({
                error: "Paystack is not configured. Add your Paystack Secret Key in Settings or set PAYSTACK_SECRET_KEY.",
                code: "PAYSTACK_NOT_CONFIGURED"
            });
        }

        const riderName = String(req.body.rider_name || '').trim();
        const phone = String(req.body.phone || '').trim();
        let bike = normalizeBikeNumber(req.body.bike);
        const bookingDate = String(req.body.booking_date || localDateString()).trim();
        const startTime = String(req.body.start_time || '').trim();
        const durationHours = Number(req.body.duration_hours);

        if (!riderName) return res.status(400).json({ error: "Rider name is required" });
        if (!phone || phone.replace(/\D/g, '').length < 9) {
            return res.status(400).json({ error: "Phone number is required for M-Pesa payment" });
        }
        if (!bike) return res.status(400).json({ error: "Bicycle is required" });
        if (!isValidDateString(bookingDate)) return res.status(400).json({ error: "Invalid booking date (use YYYY-MM-DD)" });
        if (!startTime || !/^\d{2}:\d{2}$/.test(startTime)) {
            return res.status(400).json({ error: "Start time is required (format: HH:MM)" });
        }
        if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24) {
            return res.status(400).json({ error: "Duration must be between 0 and 24 hours" });
        }
        const today = localDateString();
        if (bookingDate < today) {
            return res.status(400).json({ error: "Booking date cannot be in the past" });
        }

        const amount = Math.round(durationHours * (await getRatePerHour()));
        if (amount <= 0) return res.status(400).json({ error: "Booking amount must be greater than zero" });

        await expireStalePendingBookings();

        // Verify bicycle exists and is not out of service (bikes.number may be "1" or "001")
        const bikeRow = await db.get('SELECT "number", status FROM bikes WHERE CAST("number" AS INTEGER) = ?', [Number(bike)]);
        if (!bikeRow) return res.status(404).json({ error: "Bicycle not found" });
        bike = bikeRow.number;
        if (['repair', 'sold', 'unavailable'].includes(bikeRow.status)) {
            return res.status(400).json({ error: `This bicycle is ${bikeRow.status === 'repair' ? 'under repair' : bikeRow.status}. Choose another bicycle.` });
        }

        // If booking for today, make sure the bicycle is not on an active ride
        if (bookingDate === today) {
            const activeRide = await db.get(
                'SELECT "id" FROM rides WHERE status = \'active\' AND LOWER(TRIM("bike")) IN (?, ?) LIMIT 1',
                [bike, normalizeBikeNumber(bike)]
            );
            if (activeRide) return res.status(400).json({ error: "This bicycle is currently in use. Stop the active ride first." });
        }

        // Check for time slot conflicts with other bookings
        const [startHour, startMin] = startTime.split(':').map(Number);
        const startMinutes = startHour * 60 + startMin;
        const endMinutes = startMinutes + (durationHours * 60);
        
        const conflictingBooking = await db.get(
            `SELECT * FROM bookings WHERE bike = ? AND booking_date = ? AND status IN ('booked', 'pending_payment')`,
            [bike, bookingDate]
        );
        
        if (conflictingBooking && conflictingBooking.start_time) {
            const [existingStartHour, existingStartMin] = conflictingBooking.start_time.split(':').map(Number);
            const existingStart = existingStartHour * 60 + existingStartMin;
            const existingEnd = existingStart + (conflictingBooking.duration_hours * 60);
            
            // Check if time slots overlap
            if (!(endMinutes <= existingStart || startMinutes >= existingEnd)) {
                return res.status(400).json({ 
                    error: `This bicycle is already booked from ${conflictingBooking.start_time} to ${Math.floor(existingEnd/60).toString().padStart(2,'0')}:${(existingEnd%60).toString().padStart(2,'0')}. Choose a different time.` 
                });
            }
        }

        // Atomic insert with unique constraint check
        try {
            const inserted = await db.get(
                'INSERT INTO bookings (bike, rider_name, phone, booking_date, start_time, duration_hours, amount, status) VALUES (?, ?, ?, ?, ?, ?, ?, \'pending_payment\') RETURNING "id"',
                [bike, riderName, phone, bookingDate, startTime, durationHours, amount]
            );
            if (!inserted || inserted.id === undefined) {
                return res.status(500).json({ error: "Failed to create booking" });
            }

            const bookingRow = await db.get('SELECT * FROM bookings WHERE "id" = ?', [inserted.id]);
            const bookingData = mapBookingRow(bookingRow);

            // Broadcast to all admin dashboards
            if (app.locals.broadcastToAdmins) {
                app.locals.broadcastToAdmins({
                    type: 'booking_created',
                    data: bookingData
                });
            }

            res.status(201).json({ ...bookingData, payment_required: true });
        } catch (error) {
            // Check if it's a unique constraint violation (double-booking)
            if (error.message && (error.message.includes('UNIQUE') || error.message.includes('unique'))) {
                return res.status(400).json({ error: "This bicycle is already booked for that date." });
            }
            throw error; // Re-throw other errors
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Initiate a Paystack M-Pesa Charge for a pending booking
app.post("/api/bookings/:id/charge", async (req, res) => {
    try {
        if (!(await getPaystackSecretKey())) {
            return res.status(503).json({ error: "Paystack is not configured" });
        }

        const id = parseInt(req.params.id, 10);
        if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid booking id" });
        const row = await db.get('SELECT * FROM bookings WHERE "id" = ?', [id]);
        if (!row) return res.status(404).json({ error: "Booking not found" });
        if (row.status !== 'pending_payment') {
            return res.status(400).json({ error: row.status === 'booked' ? "This booking is already paid" : "This booking is no longer active" });
        }

        const booking = mapBookingRow(row);
        const mobilePhone = normalizePhoneForMpesa(booking.phone);
        if (!mobilePhone) return res.status(400).json({ error: "Phone number is required for M-Pesa payment" });
        if (booking.booking_date === localDateString()) {
            const activeRide = await db.get(
                'SELECT "id" FROM rides WHERE status = \'active\' AND LOWER(TRIM("bike")) IN (?, ?) LIMIT 1',
                [booking.bike, normalizeBikeNumber(booking.bike)]
            );
            if (activeRide) {
                return res.status(400).json({ error: "This bicycle is currently in use. Ask the admin to cancel your booking before paying." });
            }
        }

        // Reuse a fresh pending payment if the user retries the same charge
        const existingPayment = await db.get(
            'SELECT reference, amount, status, created_at FROM payments WHERE booking_id = ? AND status = \'pending\' ORDER BY "created_at" DESC LIMIT 1',
            [id]
        );
        const recentlyCreated = existingPayment &&
            Date.now() - parseDatabaseTimestamp(existingPayment.created_at).getTime() < 2 * 60 * 1000;
        if (recentlyCreated) {
            return res.json({
                reference: existingPayment.reference,
                amount: Number(existingPayment.amount),
                currency: 'KES',
                provider: (process.env.PAYSTACK_MOBILE_MONEY_PROVIDER || 'mpesa').trim().toLowerCase(),
                phone: mobilePhone,
                booking_id: id,
                reused: true
            });
        }

        const reference = generateReference('BOOK', id);
        await db.run(
            'INSERT INTO payments (reference, "ride_id", booking_id, amount, currency, status, method) VALUES (?, 0, ?, ?, \'KES\', \'pending\', \'paystack\')',
            [reference, id, booking.amount]
        );

        const chargePayload = createBookingChargePayload(booking, reference, req);
        try {
            const charge = await paystackRequest('charge', {
                method: 'POST',
                body: JSON.stringify(chargePayload)
            });
            const authorizationUrl = charge.authorization_url ||
                (charge.access_code ? `https://checkout.paystack.com/${charge.access_code}` : null);
            return res.json({
                reference,
                authorization_url: authorizationUrl,
                amount: booking.amount,
                currency: 'KES',
                email: chargePayload.email,
                provider: chargePayload.mobile_money.provider,
                phone: mobilePhone,
                booking_id: id
            });
        } catch (paystackError) {
            await db.run("UPDATE payments SET status = 'failed' WHERE reference = ?", [reference]);
            return res.status(502).json({
                error: `Paystack Charge failed: ${paystackError.message}`,
                reference
            });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Start a ride from a verified booking (admin only)
app.post("/api/bookings/:id/start-ride", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        const id = parseInt(req.params.id, 10);
        if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid booking id" });

        const booking = await db.get('SELECT * FROM bookings WHERE "id" = ? AND status = \'booked\'', [id]);
        if (!booking) return res.status(404).json({ error: "Booking not found or not paid" });

        const { name, phone, bike, booked_duration_hours, start_time } = req.body;
        
        if (!name || !bike) {
            return res.status(400).json({ error: "Name and bike are required" });
        }

        // Check if booking time has arrived
        const today = localDateString();
        if (booking.booking_date !== today) {
            return res.status(400).json({ error: "Cannot start ride - booking is not for today" });
        }

        if (booking.start_time) {
            const now = new Date();
            const currentMinutes = now.getHours() * 60 + now.getMinutes();
            const [startHour, startMin] = booking.start_time.split(':').map(Number);
            const bookingStartMinutes = startHour * 60 + startMin;
            
            if (currentMinutes < bookingStartMinutes) {
                return res.status(400).json({ error: "Cannot start ride - booking time has not arrived yet" });
            }
        }

        // Check if bike is already on an active ride
        const activeRide = await db.get(
            'SELECT "id" FROM rides WHERE status = \'active\' AND LOWER(TRIM("bike")) IN (?, ?) LIMIT 1',
            [bike, normalizeBikeNumber(bike)]
        );
        if (activeRide) {
            return res.status(400).json({ error: "This bicycle is already on an active ride" });
        }

        // Start the ride
        const startTimestamp = Date.now();
        const inserted = await db.get(
            'INSERT INTO rides ("name", "phone", "bike", "start", status, payment_method, booked_duration_hours, booking_start_time) VALUES (?, ?, ?, ?, \'active\', \'cash\', ?, ?) RETURNING "id"',
            [name, phone || null, bike, startTimestamp, booked_duration_hours || null, start_time || null]
        );

        if (!inserted || inserted.id === undefined) {
            return res.status(500).json({ error: "Failed to start ride" });
        }

        // Mark booking as used
        await db.run('UPDATE bookings SET status = \'used\' WHERE "id" = ?', [id]);

        // Update bike status to in-use
        await db.run('UPDATE bikes SET status = \'available\' WHERE CAST("number" AS INTEGER) = ?', [Number(bike)]);

        const rideRow = await db.get(`SELECT ${RIDE_COLUMNS} FROM rides WHERE "id" = ?`, [inserted.id]);
        const rideData = mapRideRow(rideRow);

        // Broadcast to all admin dashboards
        if (app.locals.broadcastToAdmins) {
            app.locals.broadcastToAdmins({
                type: 'ride_started',
                data: rideData
            });
        }

        res.json({ ...rideData, message: "Ride started successfully from booking" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Cancel a booking (admin only; restores the bicycle state if it was booked for today)
app.delete("/api/bookings/:id", async (req, res) => {
    try {
        if (!await requireAdmin(req, res)) return;
        const id = parseInt(req.params.id, 10);
        if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid booking id" });

        const booking = await db.get('SELECT * FROM bookings WHERE "id" = ? AND status IN (\'booked\', \'pending_payment\')', [id]);
        if (!booking) return res.status(404).json({ error: "Booking not found" });

        await db.run('UPDATE bookings SET status = \'cancelled\' WHERE "id" = ?', [id]);
        await db.run("UPDATE payments SET status = 'cancelled' WHERE booking_id = ? AND status = 'pending'", [id]);

        if (booking.booking_date === localDateString()) {
            const other = await db.get(
                'SELECT "id" FROM bookings WHERE status = \'booked\' AND booking_date = ? AND LOWER(TRIM(bike)) IN (?, ?) LIMIT 1',
                [booking.booking_date, booking.bike, normalizeBikeNumber(booking.bike)]
            );
            if (!other) {
                await db.run('UPDATE bikes SET status = \'available\', note = NULL WHERE status = \'booked\' AND CAST("number" AS INTEGER) = ?', [Number(booking.bike)]);
            }
        }

        // Broadcast to all admin dashboards
        if (app.locals.broadcastToAdmins) {
            app.locals.broadcastToAdmins({
                type: 'booking_cancelled',
                data: { 
                    id, 
                    bike: booking.bike, 
                    bike_number: booking.bike,
                    rider_name: booking.rider_name,
                    booking_date: booking.booking_date 
                }
            });
        }

        res.json({ message: "Booking cancelled successfully" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Delete a ride (optional - for cleanup)
app.delete("/api/rides/:id", async (req, res) => {
    try {
        const { id } = req.params;
        await db.run('DELETE FROM rides WHERE "id" = ?', [parseInt(id)]);
        res.json({ message: "Ride deleted successfully" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Serve the front end file
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

// Demo page for modal showcase
app.get("/demo", (req, res) => {
    res.sendFile(path.join(__dirname, "demo.html"));
});

// Demo page for stats cards showcase
app.get("/cards", (req, res) => {
    res.sendFile(path.join(__dirname, "cards-demo.html"));
});

// Booking page
app.get("/book", (req, res) => {
    res.sendFile(path.join(__dirname, "book.html"));
});

// Generate QR code endpoint
app.post("/api/generate-qr", express.json(), async (req, res) => {
    try {
        const { data } = req.body;
        
        if (!data) {
            return res.status(400).json({ success: false, error: 'No data provided' });
        }
        
        // Generate QR code as data URL
        const qrDataUrl = await QRCode.toDataURL(data, {
            width: 300,
            margin: 2,
            color: {
                dark: '#000000',
                light: '#ffffff'
            }
        });
        
        res.json({
            success: true,
            qr: qrDataUrl
        });
    } catch (error) {
        console.error('QR generation error:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Student management endpoints
app.get("/api/students", async (req, res) => {
    try {
        const students = await db.all("SELECT * FROM students ORDER BY created_at DESC LIMIT 100", []);
        res.json({ success: true, students });
    } catch (error) {
        console.error('Get students error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post("/api/students", express.json(), async (req, res) => {
    try {
        const { name, reg_number, phone, course } = req.body;
        
        if (!name || !reg_number || !phone) {
            return res.status(400).json({ success: false, error: 'Name, reg_number, and phone are required' });
        }
        
        const result = await db.run(
            "INSERT INTO students (name, reg_number, phone, course, created_at) VALUES (?, ?, ?, ?, ?)",
            [name, reg_number, phone, course || null, new Date().toISOString()]
        );
        
        res.json({ success: true, id: result.lastID || result.rows?.[0]?.id });
    } catch (error) {
        console.error('Save student error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.delete("/api/students/:id", async (req, res) => {
    try {
        const { id } = req.params;
        await db.run("DELETE FROM students WHERE id = ?", [id]);
        res.json({ success: true });
    } catch (error) {
        console.error('Delete student error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Get server IP address for QR code
app.get("/api/server-ip", (req, res) => {
    const ipInfo = getLocalIPAddress();
    res.json({
        ip: ipInfo.ip,
        port: PORT,
        isHotspot: ipInfo.isHotspot,
        phoneIP: ipInfo.phoneIP
    });
});

// Auto-cancel bookings that are 30+ minutes past start time without verification
async function startBookingMonitor() {
    setInterval(async () => {
        try {
            const today = localDateString();
            const now = new Date();
            const currentMinutes = now.getHours() * 60 + now.getMinutes();
            
            // Get all booked bookings for today
            const bookings = await db.all(
                'SELECT * FROM bookings WHERE status = \'booked\' AND booking_date = ?',
                [today]
            );
            
            for (const booking of bookings) {
                if (!booking.start_time) continue; // Skip bookings without start time
                
                const [startHour, startMin] = booking.start_time.split(':').map(Number);
                const bookingStartMinutes = startHour * 60 + startMin;
                const minutesPastStart = currentMinutes - bookingStartMinutes;
                
                // If 30+ minutes past start time, auto-cancel
                if (minutesPastStart >= 30) {
                    console.log(`⏰ Auto-cancelling no-show booking #${booking.id} (${booking.rider_name}, Bike ${booking.bike})`);
                    
                    await db.run('UPDATE bookings SET status = \'cancelled\' WHERE "id" = ?', [booking.id]);
                    
                    // Release the bike if no other bookings today
                    const other = await db.get(
                        'SELECT "id" FROM bookings WHERE status = \'booked\' AND booking_date = ? AND LOWER(TRIM(bike)) IN (?, ?) AND "id" != ? LIMIT 1',
                        [booking.booking_date, booking.bike, normalizeBikeNumber(booking.bike), booking.id]
                    );
                    
                    if (!other) {
                        await db.run('UPDATE bikes SET status = \'available\', note = NULL WHERE CAST("number" AS INTEGER) = ?', [Number(booking.bike)]);
                    }
                    
                    // Broadcast cancellation
                    if (app.locals.broadcastToAdmins) {
                        app.locals.broadcastToAdmins({
                            type: 'booking_auto_cancelled',
                            data: { 
                                id: booking.id, 
                                bike: booking.bike,
                                bike_number: booking.bike,
                                rider_name: booking.rider_name,
                                reason: 'No-show (30+ minutes past start time)'
                            }
                        });
                    }
                }
            }
        } catch (error) {
            console.error('Booking monitor error:', error);
        }
    }, 60000); // Check every minute
    
    console.log('✅ Booking monitor started (auto-cancel no-shows after 30min)');
}

// Graceful shutdown
process.on("SIGINT", async () => {
    await db.close();
    process.exit(0);
});

// Start server
db.initDatabase().then(() => {
    const server = app.listen(PORT, '0.0.0.0', () => {
        const ipInfo = getLocalIPAddress();
        console.log(`\n${'='.repeat(60)}`);
        console.log(`🚴 Bicycle Ride Manager Live!`);
        console.log(`${'='.repeat(60)}`);
        console.log(`📍 Local:   http://localhost:${PORT}`);
        console.log(`📱 Network: http://${ipInfo.ip}:${PORT}`);

        console.log(`\n💾 Database: ${db.driver === 'postgres' ? 'PostgreSQL (cloud)' : 'SQLite (local)'}`);
        console.log(`${'='.repeat(60)}\n`);
        
        // Start background job to auto-cancel no-show bookings
        startBookingMonitor();
    });

    // WebSocket Server for QR Code Scanner and Real-time Dashboard Updates
    const wss = new WebSocket.Server({
        server,
        // Allow connections from any origin
        verifyClient: (info) => {
            return true; // Accept all connections
        }
    });

    let pcConnection = null;
    const phoneConnections = new Set();
    const adminDashboardClients = new Set();

    // Broadcast to all admin dashboard clients
    function broadcastToAdmins(message) {
        const payload = JSON.stringify(message);
        adminDashboardClients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(payload);
            }
        });
    }

    // Export broadcast function for use in API endpoints
    app.locals.broadcastToAdmins = broadcastToAdmins;

    wss.on('connection', (ws, req) => {
        console.log('New WebSocket connection from:', req.socket.remoteAddress);

        ws.on('message', async (message) => {
            try {
                const data = JSON.parse(message);

                if (data.type === 'register_admin') {
                    // Admin dashboard connecting
                    adminDashboardClients.add(ws);
                    ws.isAdmin = true;
                    ws.send(JSON.stringify({ type: 'admin_registered' }));
                    console.log('✅ Admin dashboard connected. Total admins:', adminDashboardClients.size);
                }
                else if (data.type === 'register_pc') {
                    // PC connecting with auth pin
                    const AUTH_PIN = await getAuthPin();
                    if (data.authPin === AUTH_PIN) {
                        pcConnection = ws;
                        ws.isPC = true;
                        ws.send(JSON.stringify({ type: 'registered' }));
                        console.log('✅ PC registered with correct PIN');

                        // Notify all connected phones
                        phoneConnections.forEach(phone => {
                            if (phone.readyState === WebSocket.OPEN) {
                                phone.send(JSON.stringify({ type: 'pc_connected' }));
                            }
                        });
                    } else {
                        ws.send(JSON.stringify({ type: 'error', message: 'Invalid AUTH PIN' }));
                        console.log('❌ PC registration failed: Invalid PIN');
                    }
                }
                else if (data.type === 'register_phone') {
                    // Phone connecting - validate PIN
                    const AUTH_PIN = await getAuthPin();
                    if (data.authPin === AUTH_PIN) {
                        phoneConnections.add(ws);
                        ws.isPhone = true;
                        ws.send(JSON.stringify({
                            type: 'connected',
                            hasPCConnection: pcConnection && pcConnection.readyState === WebSocket.OPEN
                        }));
                        console.log('✅ Phone connected with correct PIN. Total phones:', phoneConnections.size);

                        // Notify PC if it's connected
                        if (pcConnection && pcConnection.readyState === WebSocket.OPEN) {
                            pcConnection.send(JSON.stringify({
                                type: 'phone_connected',
                                totalPhones: phoneConnections.size
                            }));
                        }
                    } else {
                        ws.send(JSON.stringify({ type: 'error', message: 'Invalid PIN. Please enter 9198' }));
                        console.log('❌ Phone connection failed: Invalid PIN');
                    }
                }
                else if (data.type === 'scan_data') {
                    // Phone sending scanned data to PC
                    if (pcConnection && pcConnection.readyState === WebSocket.OPEN) {
                        pcConnection.send(JSON.stringify({
                            type: 'scan_data',
                            data: data.data
                        }));
                        console.log('📤 Scan data forwarded to PC:', data.data);

                        // Confirm to phone
                        ws.send(JSON.stringify({ type: 'data_sent' }));
                    } else {
                        ws.send(JSON.stringify({ type: 'error', message: 'PC not connected' }));
                    }
                }
            } catch (error) {
                console.error('WebSocket message error:', error);
            }
        });

        ws.on('close', () => {
            if (ws.isAdmin) {
                adminDashboardClients.delete(ws);
                console.log('Admin dashboard disconnected. Remaining admins:', adminDashboardClients.size);
            } else if (ws.isPC) {
                console.log('PC disconnected');
                pcConnection = null;

                // Notify all phones
                phoneConnections.forEach(phone => {
                    if (phone.readyState === WebSocket.OPEN) {
                        phone.send(JSON.stringify({ type: 'pc_disconnected' }));
                    }
                });
            } else if (ws.isPhone) {
                phoneConnections.delete(ws);
                console.log('Phone disconnected. Remaining phones:', phoneConnections.size);

                // Notify PC
                if (pcConnection && pcConnection.readyState === WebSocket.OPEN) {
                    pcConnection.send(JSON.stringify({
                        type: 'phone_disconnected',
                        totalPhones: phoneConnections.size
                    }));
                }
            }
        });

        ws.on('error', (error) => {
            console.error('WebSocket error:', error);
        });
    });

}).catch(err => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
});
