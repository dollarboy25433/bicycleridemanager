import sqlite3

conn = sqlite3.connect('bicycle_rides.db')
cursor = conn.cursor()

print("=== RIDES TABLE STRUCTURE ===")
cursor.execute('PRAGMA table_info(rides)')
for row in cursor.fetchall():
    print(f"Column {row[0]}: {row[1]} ({row[2]})")

print("\n=== SAMPLE DATA ===")
cursor.execute('SELECT * FROM rides LIMIT 3')
rows = cursor.fetchall()
if rows:
    for row in rows:
        print(row)
else:
    print("No data in table")

print("\n=== TOTAL RIDES ===")
cursor.execute('SELECT COUNT(*) FROM rides')
print(f"Total: {cursor.fetchone()[0]}")

conn.close()
