/**
 * Database adapter for Bicycle Ride Manager.
 *
 * Uses PostgreSQL when DATABASE_URL (or PGHOST + PGDATABASE) is set in .env,
 * otherwise falls back to the local SQLite file (bicycle_rides.db).
 *
 * Exposes the same async API for both drivers:
 *   db.all(sql, params) -> Promise<object[]>
 *   db.get(sql, params) -> Promise<object|null>
 *   db.run(sql, params) -> Promise<void|object>
 *   db.close()          -> Promise<void>
 *   db.driver           -> 'postgres' | 'sqlite'
 */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { Pool } = require('pg');

const DB_FILE = path.join(__dirname, 'bicycle_rides.db');

// Load .env when this module is used standalone (real env vars take precedence)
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
})();

let driver = null;
let pool = null;
let sqliteDb = null;
let SQL = null;

function postgresConfigured() {
    const url = (process.env.DATABASE_URL || '').trim();
    if (url) return true;
    return Boolean((process.env.PGHOST || '').trim() && (process.env.PGDATABASE || '').trim());
}

function pgSslOption() {
    const explicit = (process.env.PGSSL || '').trim().toLowerCase();
    if (explicit === 'false' || explicit === 'disable' || explicit === '0') return false;
    if (explicit === 'true' || explicit === 'require' || explicit === '1') {
        return { rejectUnauthorized: false };
    }
    const url = (process.env.DATABASE_URL || '').trim();
    if (/sslmode=require/i.test(url)) return { rejectUnauthorized: false };
    const host = (process.env.PGHOST || '').trim().toLowerCase();
    if (host && !['localhost', '127.0.0.1', '::1'].includes(host)) {
        // Most cloud PostgreSQL providers require TLS (often with self-signed certs)
        return { rejectUnauthorized: false };
    }
    return false;
}

// Convert SQLite-style '?' placeholders to PostgreSQL '$1', '$2', ...
// Skips '?' characters inside single-quoted SQL string literals.
function toPgPlaceholders(sql) {
    let index = 0;
    return sql.replace(/'(?:[^']|'')*'|\?/g, (match) =>
        match === '?' ? `$${++index}` : match
    );
}

function saveSqlite() {
    if (!sqliteDb) return;
    fs.writeFileSync(DB_FILE, Buffer.from(sqliteDb.export()));
}

function sqliteRows(sql, params = []) {
    const result = sqliteDb.exec(sql, params);
    if (!result.length) return [];
    const { columns, values } = result[0];
    return values.map(row => {
        const obj = {};
        columns.forEach((col, i) => { obj[col] = row[i]; });
        return obj;
    });
}

async function initPostgres() {
    const options = {
        ssl: pgSslOption(),
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
    };
    const url = (process.env.DATABASE_URL || '').trim();
    if (url) {
        // Strip sslmode from the URL so pg-connection-string doesn't override
        // our explicit ssl option with verify-full semantics.
        try {
            const parsed = new URL(url);
            parsed.searchParams.delete('sslmode');
            options.connectionString = parsed.toString();
        } catch {
            options.connectionString = url.replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '');
        }
    }

    pool = new Pool(options);
    driver = 'postgres';

    // Batch DDL + seeds into two round trips (important for high-latency cloud DBs)
    await pool.query(`
        CREATE TABLE IF NOT EXISTS rides (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            phone TEXT,
            national_id TEXT,
            bike TEXT NOT NULL,
            "start" BIGINT NOT NULL,
            "end" BIGINT,
            payment DOUBLE PRECISION DEFAULT 0,
            status TEXT DEFAULT 'active',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            email TEXT,
            payment_method TEXT DEFAULT 'cash',
            payment_reference TEXT
        );
        ALTER TABLE rides
            ADD COLUMN IF NOT EXISTS national_id TEXT,
            ADD COLUMN IF NOT EXISTS email TEXT,
            ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT 'cash',
            ADD COLUMN IF NOT EXISTS payment_reference TEXT,
            ADD COLUMN IF NOT EXISTS booked_duration_hours DOUBLE PRECISION,
            ADD COLUMN IF NOT EXISTS booking_start_time TEXT,
            ADD COLUMN IF NOT EXISTS overtime_minutes INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS overtime_fine DOUBLE PRECISION DEFAULT 0;
        UPDATE rides SET payment_method = 'cash' WHERE payment_method IS NULL;
        UPDATE rides SET payment_reference = 'CASH-LEGACY-' || id WHERE status = 'completed' AND payment_reference IS NULL;
        CREATE TABLE IF NOT EXISTS settings (
            "key" TEXT PRIMARY KEY,
            "value" TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS bikes (
            "number" TEXT PRIMARY KEY,
            status TEXT DEFAULT 'available',
            note TEXT
        );
        CREATE TABLE IF NOT EXISTS payments (
            reference TEXT PRIMARY KEY,
            ride_id INTEGER NOT NULL DEFAULT 0,
            booking_id INTEGER,
            amount DOUBLE PRECISION NOT NULL,
            currency TEXT DEFAULT 'KES',
            status TEXT DEFAULT 'pending',
            method TEXT DEFAULT 'paystack',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            paid_at TIMESTAMP
        );
        ALTER TABLE payments ADD COLUMN IF NOT EXISTS booking_id INTEGER;
        ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_type TEXT;
        ALTER TABLE payments ADD COLUMN IF NOT EXISTS customer_name TEXT;
        ALTER TABLE payments ADD COLUMN IF NOT EXISTS customer_phone TEXT;
        ALTER TABLE payments ADD COLUMN IF NOT EXISTS mpesa_code TEXT;
        CREATE TABLE IF NOT EXISTS bookings (
            id SERIAL PRIMARY KEY,
            bike TEXT NOT NULL,
            rider_name TEXT NOT NULL,
            phone TEXT,
            booking_date TEXT NOT NULL,
            start_time TEXT,
            duration_hours DOUBLE PRECISION NOT NULL,
            status TEXT DEFAULT 'booked',
            amount DOUBLE PRECISION DEFAULT 0,
            payment_reference TEXT,
            ticket_code TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE bookings
            ADD COLUMN IF NOT EXISTS amount DOUBLE PRECISION DEFAULT 0,
            ADD COLUMN IF NOT EXISTS payment_reference TEXT,
            ADD COLUMN IF NOT EXISTS ticket_code TEXT,
            ADD COLUMN IF NOT EXISTS start_time TEXT;
        CREATE INDEX IF NOT EXISTS idx_bookings_bike_date ON bookings (bike, booking_date);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_unique_active 
            ON bookings (LOWER(TRIM(bike)), booking_date, status) 
            WHERE status IN ('booked', 'pending_payment');
        CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings (status);
        CREATE INDEX IF NOT EXISTS idx_bookings_payment_ref ON bookings (payment_reference);
        CREATE INDEX IF NOT EXISTS idx_bookings_created ON bookings (created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_rides_status ON rides (status);
        CREATE INDEX IF NOT EXISTS idx_rides_bike ON rides (bike);
        CREATE INDEX IF NOT EXISTS idx_rides_created ON rides (created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_payments_status ON payments (status);
        CREATE INDEX IF NOT EXISTS idx_payments_created ON payments (created_at DESC);
        CREATE TABLE IF NOT EXISTS students (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            reg_number TEXT NOT NULL UNIQUE,
            phone TEXT NOT NULL,
            course TEXT,
            qr_code TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_students_reg ON students (reg_number);
        CREATE INDEX IF NOT EXISTS idx_students_phone ON students (phone);
        INSERT INTO settings ("key", "value") VALUES 
            ('rate_per_hour', '50'), 
            ('overtime_fine_rate', '5'),
            ('auth_pin', '9198'),
            ('admin_password', 'Soja@9198'),
            ('security_question', 'What is your favorite color?'),
            ('security_answer', 'blue'),
            ('total_bikes', '20')
            ON CONFLICT ("key") DO NOTHING;
    `);

    const bikeParams = [];
    const bikeTuples = [];
    for (let i = 1; i <= 20; i++) {
        bikeParams.push(String(i));
        bikeTuples.push(`($${i}, 'available')`);
    }
    await pool.query(
        `INSERT INTO bikes ("number", status) VALUES ${bikeTuples.join(', ')} ON CONFLICT ("number") DO NOTHING`,
        bikeParams
    );

    console.log('Database: PostgreSQL (cloud) connected and ready');
}

async function initSqlite() {
    SQL = await initSqlJs();
    driver = 'sqlite';
    sqliteDb = fs.existsSync(DB_FILE)
        ? new SQL.Database(fs.readFileSync(DB_FILE))
        : new SQL.Database();

    sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS rides (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            phone TEXT,
            national_id TEXT,
            bike TEXT NOT NULL,
            "start" INTEGER NOT NULL,
            "end" INTEGER,
            payment REAL DEFAULT 0,
            status TEXT DEFAULT 'active',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            email TEXT,
            payment_method TEXT DEFAULT 'cash',
            payment_reference TEXT
        )
    `);

    // Migration: add newer columns to existing SQLite databases
    try {
        const tableInfo = sqliteDb.exec("PRAGMA table_info(rides)");
        const existingCols = (tableInfo[0]?.values || []).map(col => col[1]);
        const migrations = [
            ['national_id', 'TEXT'],
            ['email', 'TEXT'],
            ['payment_method', "TEXT DEFAULT 'cash'"],
            ['payment_reference', 'TEXT'],
            ['booked_duration_hours', 'REAL'],
            ['booking_start_time', 'TEXT'],
            ['overtime_minutes', 'INTEGER DEFAULT 0'],
            ['overtime_fine', 'REAL DEFAULT 0']
        ];
        for (const [col, definition] of migrations) {
            if (!existingCols.includes(col)) {
                console.log(`Migrating database: Adding ${col} column...`);
                sqliteDb.run(`ALTER TABLE rides ADD COLUMN "${col}" ${definition}`);
            }
        }
        sqliteDb.run("UPDATE rides SET payment_method = 'cash' WHERE payment_method IS NULL");
        sqliteDb.run("UPDATE rides SET payment_reference = 'CASH-LEGACY-' || id WHERE status = 'completed' AND payment_reference IS NULL");
    } catch (error) {
        console.error('Migration error:', error);
    }

    sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS settings (
            "key" TEXT PRIMARY KEY,
            "value" TEXT NOT NULL
        )
    `);
    sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS bikes (
            "number" TEXT PRIMARY KEY,
            status TEXT DEFAULT 'available',
            note TEXT
        )
    `);
    sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS payments (
            reference TEXT PRIMARY KEY,
            ride_id INTEGER NOT NULL DEFAULT 0,
            booking_id INTEGER,
            amount REAL NOT NULL,
            currency TEXT DEFAULT 'KES',
            status TEXT DEFAULT 'pending',
            method TEXT DEFAULT 'paystack',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            paid_at DATETIME
        )
    `);
    sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bike TEXT NOT NULL,
            rider_name TEXT NOT NULL,
            phone TEXT,
            booking_date TEXT NOT NULL,
            duration_hours REAL NOT NULL,
            status TEXT DEFAULT 'booked',
            amount REAL DEFAULT 0,
            payment_reference TEXT,
            ticket_code TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    try {
        const paymentsInfo = sqliteDb.exec("PRAGMA table_info(payments)");
        const paymentCols = (paymentsInfo[0]?.values || []).map(col => col[1]);
        if (!paymentCols.includes('booking_id')) sqliteDb.run('ALTER TABLE payments ADD COLUMN booking_id INTEGER');
        if (!paymentCols.includes('payment_type')) sqliteDb.run('ALTER TABLE payments ADD COLUMN payment_type TEXT');
        if (!paymentCols.includes('customer_name')) sqliteDb.run('ALTER TABLE payments ADD COLUMN customer_name TEXT');
        if (!paymentCols.includes('customer_phone')) sqliteDb.run('ALTER TABLE payments ADD COLUMN customer_phone TEXT');
        if (!paymentCols.includes('mpesa_code')) sqliteDb.run('ALTER TABLE payments ADD COLUMN mpesa_code TEXT');
        const bookingsInfo = sqliteDb.exec("PRAGMA table_info(bookings)");
        const bookingCols = (bookingsInfo[0]?.values || []).map(col => col[1]);
        for (const [col, def] of [['amount', 'REAL DEFAULT 0'], ['payment_reference', 'TEXT'], ['ticket_code', 'TEXT'], ['start_time', 'TEXT']]) {
            if (!bookingCols.includes(col)) sqliteDb.run(`ALTER TABLE bookings ADD COLUMN "${col}" ${def}`);
        }
    } catch (err) {
        console.error('Booking migration error:', err);
    }
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_bookings_bike_date ON bookings (bike, booking_date)');
    sqliteDb.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_unique_active 
        ON bookings (LOWER(TRIM(bike)), booking_date, status) 
        WHERE status IN ('booked', 'pending_payment')`);
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings (status)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_bookings_payment_ref ON bookings (payment_reference)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_bookings_created ON bookings (created_at DESC)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_rides_status ON rides (status)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_rides_bike ON rides (bike)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_rides_created ON rides (created_at DESC)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_payments_status ON payments (status)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_payments_created ON payments (created_at DESC)');

    sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            reg_number TEXT NOT NULL UNIQUE,
            phone TEXT NOT NULL,
            course TEXT,
            qr_code TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_students_reg ON students (reg_number)');
    sqliteDb.run('CREATE INDEX IF NOT EXISTS idx_students_phone ON students (phone)');

    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('rate_per_hour', '50')");
    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('overtime_fine_rate', '5')");
    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('auth_pin', '9198')");
    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('admin_password', 'Soja@9198')");
    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('security_question', 'What is your favorite color?')");
    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('security_answer', 'blue')");
    sqliteDb.run("INSERT OR IGNORE INTO settings (\"key\", \"value\") VALUES ('total_bikes', '20')");

    const bikesCheck = sqliteDb.exec("SELECT COUNT(*) as count FROM bikes");
    if (bikesCheck[0].values[0][0] === 0) {
        for (let i = 1; i <= 20; i++) {
            sqliteDb.run("INSERT INTO bikes (\"number\", status) VALUES (?, 'available')", [String(i)]);
        }
    }

    saveSqlite();
    console.log(`Database: SQLite (${DB_FILE})`);
}

async function initDatabase() {
    if (driver) return driver;
    if (postgresConfigured()) {
        try {
            await initPostgres();
        } catch (error) {
            console.error('PostgreSQL connection failed:', error.message);
            if ((process.env.DB_FALLBACK_SQLITE || '').trim() === 'true') {
                console.warn('DB_FALLBACK_SQLITE=true: falling back to local SQLite');
                await initSqlite();
            } else {
                throw error;
            }
        }
    } else {
        await initSqlite();
    }
    return driver;
}

async function all(sql, params = []) {
    if (driver === 'postgres') {
        const result = await pool.query(toPgPlaceholders(sql), params);
        return result.rows;
    }
    return sqliteRows(sql, params);
}

async function get(sql, params = []) {
    const rows = await all(sql, params);
    return rows.length > 0 ? rows[0] : null;
}

async function run(sql, params = []) {
    if (driver === 'postgres') {
        const result = await pool.query(toPgPlaceholders(sql), params);
        return result;
    }
    sqliteDb.run(sql, params);
    saveSqlite();
    return { rowCount: sqliteDb.getRowsModified() };
}

async function close() {
    if (pool) await pool.end();
    if (sqliteDb) { saveSqlite(); sqliteDb.close(); }
    pool = null;
    sqliteDb = null;
    driver = null;
}

module.exports = {
    initDatabase,
    all,
    get,
    run,
    close,
    DB_FILE,
    postgresConfigured,
    get driver() { return driver; }
};
