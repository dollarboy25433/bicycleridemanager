/**
 * Test script to verify double-booking prevention
 * 
 * This script simulates two users trying to book the same bike
 * at the same time to verify the race condition is handled correctly.
 */

const http = require('http');

const TEST_BOOKING = {
    rider_name: "Test User",
    phone: "0712345678",
    bike: "1",
    booking_date: new Date().toISOString().split('T')[0], // Today
    duration_hours: 2
};

function createBooking(bookingNumber) {
    return new Promise((resolve, reject) => {
        const data = JSON.stringify(TEST_BOOKING);
        
        const options = {
            hostname: 'localhost',
            port: 3001,
            path: '/api/bookings',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': data.length
            }
        };

        const req = http.request(options, (res) => {
            let responseBody = '';
            
            res.on('data', (chunk) => {
                responseBody += chunk;
            });
            
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(responseBody);
                    resolve({
                        bookingNumber,
                        statusCode: res.statusCode,
                        success: res.statusCode === 201,
                        response: parsed
                    });
                } catch (e) {
                    resolve({
                        bookingNumber,
                        statusCode: res.statusCode,
                        success: false,
                        response: { error: 'Failed to parse response' }
                    });
                }
            });
        });

        req.on('error', (error) => {
            reject({ bookingNumber, error: error.message });
        });

        req.write(data);
        req.end();
    });
}

async function testDoubleBooking() {
    console.log('═══════════════════════════════════════════════════');
    console.log('Testing Double-Booking Prevention');
    console.log('═══════════════════════════════════════════════════\n');
    
    console.log('Test Parameters:');
    console.log(`  Bike: #${TEST_BOOKING.bike}`);
    console.log(`  Date: ${TEST_BOOKING.booking_date}`);
    console.log(`  Duration: ${TEST_BOOKING.duration_hours} hours\n`);
    
    console.log('Sending two simultaneous booking requests...\n');
    
    try {
        // Send two booking requests simultaneously
        const results = await Promise.all([
            createBooking(1),
            createBooking(2)
        ]);
        
        console.log('Results:');
        console.log('─────────────────────────────────────────────────\n');
        
        let successCount = 0;
        let failureCount = 0;
        
        results.forEach((result) => {
            console.log(`Booking Request #${result.bookingNumber}:`);
            console.log(`  Status: ${result.statusCode}`);
            console.log(`  Success: ${result.success}`);
            
            if (result.success) {
                console.log(`  Booking ID: ${result.response.id}`);
                console.log(`  Status: ${result.response.status}`);
                successCount++;
            } else {
                console.log(`  Error: ${result.response.error}`);
                failureCount++;
            }
            console.log('');
        });
        
        console.log('═══════════════════════════════════════════════════');
        console.log('Test Summary:');
        console.log('═══════════════════════════════════════════════════');
        console.log(`Successful bookings: ${successCount}`);
        console.log(`Failed bookings: ${failureCount}\n`);
        
        if (successCount === 1 && failureCount === 1) {
            console.log('✅ TEST PASSED: Race condition prevented!');
            console.log('   Only one booking succeeded as expected.');
            console.log('   The database unique constraint is working correctly.\n');
        } else if (successCount === 2) {
            console.log('❌ TEST FAILED: Double-booking occurred!');
            console.log('   Both requests succeeded - race condition not prevented.\n');
        } else if (successCount === 0) {
            console.log('⚠️  TEST INCONCLUSIVE: Both requests failed.');
            console.log('   This might mean:');
            console.log('   - Paystack is not configured');
            console.log('   - Bike is already booked');
            console.log('   - Other validation error\n');
        }
        
    } catch (error) {
        console.error('❌ Test Error:', error);
    }
}

// Run the test
testDoubleBooking().catch(console.error);
