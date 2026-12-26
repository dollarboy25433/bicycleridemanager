#!/usr/bin/env node
/**
 * One-time import of local SQLite (bicycle_rides.db) data into PostgreSQL.
 *
 * Run only after configuring DATABASE_URL (or PG*) in .env:
 *   node migrate-to-postgres.js
 *
 * Existing PostgreSQL rows are preserved; rides/settings/bikes/payments are
 * inserted with ON CONFLICT DO NOTHING and the ride id sequence is advanced.
 */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
    // Load .env the same way as db.js/server.js
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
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
    }

    const db = require('./db');
    await db.initDatabase();
    if (db.driver !== 'postgres') {
        throw new Error('PostgreSQL is not configured. Add DATABASE_URL or PG* variables to .env first.');
    }

    const sqliteFile = path.join(__dirname, 'bicycle_rides.db');
    if (!fs.existsSync(sqliteFile)) {
        throw new Error(`Local SQLite file not found: ${sqliteFile}`);
    }

    const SQL = await initSqlJs();
    const sqlite = new SQL.Database(fs.readFileSync(sqliteFile));
    const readTable = (table) => {
        const res = sqlite.exec(`SELECT * FROM "${table}"`);
        if (!res.length) return [];
        const { columns, values } = res[0];
        return values.map(row => {
            const obj = {};
            columns.forEach((c, i) => { obj[c] = row[i]; });
            return obj;
        });
    };

    const counts = {};
    for (const table of ['settings', 'bikes', 'rides', 'payments']) {
        const rows = readTable(table);
        counts[table] = 0;
        for (const row of rows) {
            const cols = Object.keys(row).filter(c => row[c] !== undefined);
            const quoted = cols.map(c => `"${c}"`).join(', ');
            const placeholders = cols.map(() => '?').join(', ');
            // SQLite column order matches db.js schema; PostgreSQL column names are identical.
            await db.run(
                `INSERT INTO "${table}" (${quoted}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
                cols.map(c => row[c])
            );
            counts[table]++;
        }
    }

    // Advance the PostgreSQL serial sequence past the highest imported ride id
    const maxRow = await db.get('SELECT COALESCE(MAX("id"), 0) AS max_id FROM rides');
    const maxId = Number(maxRow?.max_id) || 0;
    if (maxId > 0) {
        await db.run("SELECT setval(pg_get_serial_sequence('rides', 'id'), $1, true)", [maxId]);
    }

    sqlite.close();
    await db.close();
    console.log('Import complete:', JSON.stringify(counts), '| ride id sequence set to', maxId);
})().catch(err => {
    console.error('Migration failed:', err.message);
    process.exit(1);
});
