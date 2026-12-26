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

const RIDE_COLUMNS = '"id", "name", "phone", "national_id", "bike", "start", "end", "payment", "status", "created_at", "email", "payment_method", "payment_reference"';

async function getSetting(key) {
    const row = await db.get('SELECT "value" FROM settings WHERE "key" = ?', [key]);
    return row ? row.value : null;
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
        rider_name: row.rider_name,
        phone: row.phone || '',
        booking_date: row.booking_date,
        duration_hours: durationHours,
        duration_label: `Booked for ${formatBookingDuration(durationHours)}`,
        status: row.status,
        created_at: row.created_at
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

    await db.run(
        'UPDATE rides SET "end" = ?, "payment" = ?, "status" = \'completed\', "payment_method" = ?, "payment_reference" = ? WHERE "id" = ?',
        [end, Number(payment), paymentMethod, paymentRef, rideId]
    );
    return { ride: await getRideById(rideId) };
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

        res.json(result.ride);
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

// Step 2: Verify Paystack Charge and finalize the ride on success
app.get("/api/payments/verify/:reference", async (req, res) => {
    try {
        const reference = String(req.params.reference || '').trim();
        const paymentRow = await db.get(
            'SELECT "ride_id", amount, currency, status FROM payments WHERE reference = ?',
            [reference]
        );
        if (!paymentRow) {
            return res.status(404).json({ error: "Payment reference not found" });
        }

        const rideId = paymentRow.ride_id;
        const expectedAmount = paymentRow.amount;
        const currency = paymentRow.currency;
        const savedStatus = paymentRow.status;

        if (savedStatus === 'success') {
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
            return res.json({ status: txStatus || 'failed', reference, message: verification.gateway_response || 'Payment was not completed' });
        }

        if (Math.abs(paidAmount - Number(expectedAmount)) > 0.01 || paidCurrency !== currency) {
            return res.status(400).json({ error: "Payment amount or currency mismatch" });
        }

        const mpesaCode = extractMpesaCode(verification);
        const receiptNumber = mpesaCode || reference;

        await db.run("UPDATE payments SET status = 'success', paid_at = CURRENT_TIMESTAMP WHERE reference = ?", [reference]);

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
    document.getElementById('msg').textContent = ok ? 'Your ride payment has been confirmed. You can close this window and return to the dashboard.' : (data.message || data.error || 'Payment was not completed. You may retry or pay cash.');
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

        await db.run(
            'INSERT INTO settings ("key", "value") VALUES (?, ?) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"',
            [key, value]
        );

        res.json({ message: "Setting updated successfully" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get all bikes with status (optionally for a specific booking date)
app.get("/api/bikes", async (req, res) => {
    try {
        const date = String(req.query.date || localDateString()).trim();
        const [rows, bookings] = await Promise.all([
            db.all('SELECT "number", status, note FROM bikes ORDER BY CAST("number" AS INTEGER)'),
            isValidDateString(date)
                ? db.all('SELECT "id", bike, rider_name, booking_date, duration_hours FROM bookings WHERE status = \'booked\' AND booking_date = ?', [date])
                : Promise.resolve([])
        ]);
        const bookedByBike = new Map();
        bookings.forEach(b => bookedByBike.set(normalizeBikeNumber(b.bike), mapBookingRow(b)));

        res.json(rows.map(row => {
            const booking = bookedByBike.get(normalizeBikeNumber(row.number)) || null;
            let status = row.status;
            if (status === 'booked' && !booking) status = 'available'; // self-heal stale status
            if (booking && (status === 'available' || status === 'booked')) status = 'booked';
            return {
                number: row.number,
                status,
                base_status: row.status,
                note: booking ? `Booked by ${booking.rider_name} for ${formatBookingDuration(booking.duration_hours)}` : row.note,
                booking
            };
        }));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update bike status
app.patch("/api/bikes/:number", async (req, res) => {
    try {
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

        res.json({ message: "Bike status updated successfully" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ===== Bookings =====

// List booked bikes (optionally filtered by date)
app.get("/api/bookings", async (req, res) => {
    try {
        const date = String(req.query.date || '').trim();
        let rows;
        if (date) {
            if (!isValidDateString(date)) {
                return res.status(400).json({ error: "Invalid date format (use YYYY-MM-DD)" });
            }
            rows = await db.all(
                'SELECT * FROM bookings WHERE status = \'booked\' AND booking_date = ? ORDER BY booking_date DESC, "id" DESC',
                [date]
            );
        } else {
            rows = await db.all('SELECT * FROM bookings WHERE status = \'booked\' ORDER BY booking_date DESC, "id" DESC');
        }
        res.json(rows.map(mapBookingRow));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Create a booking
app.post("/api/bookings", async (req, res) => {
    try {
        const riderName = String(req.body.rider_name || '').trim();
        const phone = String(req.body.phone || '').trim();
        let bike = normalizeBikeNumber(req.body.bike);
        const bookingDate = String(req.body.booking_date || localDateString()).trim();
        const durationHours = Number(req.body.duration_hours);

        if (!riderName) return res.status(400).json({ error: "Rider name is required" });
        if (!bike) return res.status(400).json({ error: "Bicycle is required" });
        if (!isValidDateString(bookingDate)) return res.status(400).json({ error: "Invalid booking date (use YYYY-MM-DD)" });
        if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24) {
            return res.status(400).json({ error: "Duration must be between 0 and 24 hours" });
        }
        const today = localDateString();
        if (bookingDate < today) {
            return res.status(400).json({ error: "Booking date cannot be in the past" });
        }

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

        // One active booking per bicycle per day
        const existing = await db.get(
            'SELECT "id" FROM bookings WHERE status = \'booked\' AND booking_date = ? AND LOWER(TRIM(bike)) IN (?, ?) LIMIT 1',
            [bookingDate, bike, normalizeBikeNumber(bike)]
        );
        if (existing) {
            return res.status(400).json({ error: "This bicycle is already booked for that date." });
        }

        const inserted = await db.get(
            'INSERT INTO bookings (bike, rider_name, phone, booking_date, duration_hours, status) VALUES (?, ?, ?, ?, ?, \'booked\') RETURNING "id"',
            [bike, riderName, phone || null, bookingDate, durationHours]
        );
        if (!inserted || inserted.id === undefined) {
            return res.status(500).json({ error: "Failed to create booking" });
        }

        // Changing the bicycle state to "booked" for the day it is booked
        if (bookingDate === today) {
            const note = `Booked by ${riderName} for ${formatBookingDuration(durationHours)}`;
            await db.run('UPDATE bikes SET status = \'booked\', note = ? WHERE "number" = ?', [note, bike]);
        }

        const bookingRow = await db.get('SELECT * FROM bookings WHERE "id" = ?', [inserted.id]);
        res.status(201).json(mapBookingRow(bookingRow));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Cancel a booking (restores the bicycle state if it was booked for today)
app.delete("/api/bookings/:id", async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid booking id" });

        const booking = await db.get('SELECT * FROM bookings WHERE "id" = ? AND status = \'booked\'', [id]);
        if (!booking) return res.status(404).json({ error: "Booking not found" });

        await db.run('UPDATE bookings SET status = \'cancelled\' WHERE "id" = ?', [id]);

        if (booking.booking_date === localDateString()) {
            const other = await db.get(
                'SELECT "id" FROM bookings WHERE status = \'booked\' AND booking_date = ? AND LOWER(TRIM(bike)) IN (?, ?) LIMIT 1',
                [booking.booking_date, booking.bike, normalizeBikeNumber(booking.bike)]
            );
            if (!other) {
                await db.run('UPDATE bikes SET status = \'available\', note = NULL WHERE status = \'booked\' AND CAST("number" AS INTEGER) = ?', [Number(booking.bike)]);
            }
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

// Mobile scanner page
app.get("/scanner", (req, res) => {
    res.sendFile(path.join(__dirname, "scanner.html"));
});

// Booking page
app.get("/book", (req, res) => {
    res.sendFile(path.join(__dirname, "book.html"));
});

// OCR endpoint using Python
app.post("/api/ocr", express.json({ limit: '10mb' }), (req, res) => {
    try {
        const { image } = req.body;

        if (!image) {
            return res.status(400).json({ error: 'No image data provided' });
        }

        // Spawn Python process (respect PYTHON_BIN; prefer python3 on Linux)
        const pythonBin = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
        const python = spawn(pythonBin, ['ocr_service.py'], { cwd: __dirname });

        let outputData = '';
        let errorData = '';

        // Send image data to Python script
        python.stdin.write(JSON.stringify({ image }));
        python.stdin.end();

        // Collect output
        python.stdout.on('data', (data) => {
            outputData += data.toString();
        });

        python.stderr.on('data', (data) => {
            errorData += data.toString();
            console.error('Python OCR stderr:', data.toString());
        });

        // Handle completion
        python.on('close', (code) => {
            if (code !== 0) {
                console.error('Python OCR error:', errorData);
                return res.status(500).json({
                    error: 'OCR processing failed',
                    details: errorData
                });
            }

            try {
                const result = JSON.parse(outputData);
                res.json(result);
            } catch (parseError) {
                console.error('Failed to parse Python output:', outputData);
                res.status(500).json({
                    error: 'Failed to parse OCR result',
                    details: parseError.message
                });
            }
        });

        // Handle errors
        python.on('error', (err) => {
            console.error('Failed to start Python process:', err);
            res.status(500).json({
                error: 'Failed to start OCR service',
                details: err.message
            });
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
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

        if (ipInfo.isHotspot) {
            console.log(`\n🔥 HOTSPOT DETECTED!`);
            console.log(`📱 Phone is sharing internet via hotspot`);
            console.log(`📱 Phone can access scanner at:`);
            console.log(`   http://${ipInfo.phoneIP}:${PORT}/scanner`);
            console.log(`   (Phone's browser uses: ${ipInfo.phoneIP})`);
        } else {
            console.log(`\n📱 For mobile scanner, use:`);
            console.log(`   http://${ipInfo.ip}:${PORT}/scanner`);
        }

        console.log(`\n💾 Database: ${db.driver === 'postgres' ? 'PostgreSQL (cloud)' : 'SQLite (local)'}`);
        console.log(`${'='.repeat(60)}\n`);
    });

    // WebSocket Server for QR Code Scanner
    const wss = new WebSocket.Server({
        server,
        // Allow connections from any origin
        verifyClient: (info) => {
            return true; // Accept all connections
        }
    });

    // Get AUTH_PIN from database
    async function getAuthPin() {
        try {
            const row = await db.get('SELECT "value" FROM settings WHERE "key" = \'auth_pin\'');
            return row ? String(row.value) : '9198';
        } catch (error) {
            return '9198';
        }
    }

    let pcConnection = null;
    const phoneConnections = new Set();

    wss.on('connection', (ws, req) => {
        console.log('New WebSocket connection from:', req.socket.remoteAddress);

        ws.on('message', async (message) => {
            try {
                const data = JSON.parse(message);

                if (data.type === 'register_pc') {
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
            if (ws.isPC) {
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
