import sqlite3
import shutil
from datetime import datetime

# Backup the database first
backup_name = f'bicycle_rides_backup_{datetime.now().strftime("%Y%m%d_%H%M%S")}.db'
shutil.copy2('bicycle_rides.db', backup_name)
print(f"✅ Backup created: {backup_name}")

conn = sqlite3.connect('bicycle_rides.db')
cursor = conn.cursor()

print("\n🔧 Fixing database structure...")

# Create new table with correct column order
cursor.execute('''
    CREATE TABLE IF NOT EXISTS rides_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        national_id TEXT,
        bike TEXT NOT NULL,
        start INTEGER NOT NULL,
        end INTEGER,
        payment REAL DEFAULT 0,
        status TEXT DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
''')

# Copy data from old table to new table
cursor.execute('''
    INSERT INTO rides_new (id, name, phone, national_id, bike, start, end, payment, status, created_at)
    SELECT id, name, phone, national_id, bike, start, end, payment, status, created_at
    FROM rides
''')

# Drop old table
cursor.execute('DROP TABLE rides')

# Rename new table to rides
cursor.execute('ALTER TABLE rides_new RENAME TO rides')

conn.commit()

print("✅ Table structure fixed!")

# Verify
print("\n=== NEW TABLE STRUCTURE ===")
cursor.execute('PRAGMA table_info(rides)')
for row in cursor.fetchall():
    print(f"Column {row[0]}: {row[1]} ({row[2]})")

print("\n=== DATA PRESERVED ===")
cursor.execute('SELECT COUNT(*) FROM rides')
print(f"Total rides: {cursor.fetchone()[0]}")

cursor.execute('SELECT id, name, bike, status FROM rides LIMIT 3')
for row in cursor.fetchall():
    print(f"ID {row[0]}: {row[1]} - {row[2]} ({row[3]})")

conn.close()
print("\n✅ Database fixed successfully!")
