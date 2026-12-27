# Booking Payment Failure Handling Fix

## Problem
When a customer tried to book a bike and pay via M-Pesa but had insufficient balance:
1. Payment would fail silently
2. Payment confirmation modal disappeared immediately
3. Booking status remained "pending_payment"
4. Customer couldn't see why payment failed
5. No option to retry payment
6. Customer had to start over from scratch

## Impact
- Poor user experience
- Lost bookings
- Confusion about payment status
- Bikes appeared available but had pending bookings blocking time slots
- No feedback about insufficient balance or other payment errors

## Solution

### 1. Keep Modal Open on Payment Failure
**Before**: Modal closed immediately on any payment result
**After**: Modal stays open and shows detailed error when payment fails

### 2. Display Exact Payment Failure Reason
Show clear error messages from Paystack/M-Pesa:
- "Insufficient funds in M-Pesa wallet"
- "Wrong PIN entered"
- "Transaction cancelled by user"
- "Network timeout"

### 3. Add Retry Payment Option
When payment fails, user sees:
- ✅ **Retry Payment** button (green) - initiates new payment attempt
- ❌ **Cancel Booking** button (red) - abandons the booking

### 4. Only Mark Bike as Booked on Successful Payment
**Server Logic** (already correct, now documented):
```javascript
// Bike status updated ONLY in finalizeBookingPayment()
// Which is ONLY called when payment.status === 'success'
if (txStatus !== 'success') {
    // Payment failed - bike stays available
    return res.json({ status: 'failed', message: ... });
}
// Only if success:
await finalizeBookingPayment(bookingId, mpesaCode, amount);
// ^ This marks bike as 'booked'
```

## Implementation Details

### Client-Side Changes (`book.html`)

#### Enhanced Payment Polling
```javascript
async function pollForPayment(reference, amount, phone) {
    while (!timeout && !userCancelled) {
        const result = await verifyPayment(reference);
        
        if (result.status === 'success') {
            // Success - close modal and show ticket
            closeWaiting();
            return result;
        }
        
        if (result.status === 'failed') {
            // KEEP MODAL OPEN - show error with retry option
            showPaymentError(result);
            return await waitForUserAction(); // Retry or cancel
        }
    }
}
```

#### Error Display with Actions
```javascript
// When payment fails, show:
document.getElementById('waitingMessage').innerHTML = `
    <div style="background: #fee2e2; ...">
        <div>❌ Payment Failed</div>
        <div>${errorMessage}</div>
    </div>
    <div>
        <strong>Possible reasons:</strong><br>
        • Insufficient M-Pesa balance<br>
        • Wrong M-Pesa PIN entered<br>
        • Transaction was cancelled<br>
        • Network timeout
    </div>
`;

// Add retry button
<button onclick="retryPayment()">Retry Payment</button>
<button onclick="cancelBooking()">Cancel Booking</button>
```

#### Retry Logic
```javascript
async function retryPayment() {
    // Initiate new payment charge
    const chargeRes = await fetch(`/api/bookings/${pendingBookingId}/charge`, { 
        method: 'POST' 
    });
    const charge = await chargeRes.json();
    
    // Restart polling with new reference
    const result = await pollForPayment(charge.reference, amount, phone);
    await showTicketModal(result);
}
```

### Server-Side Changes (`server.js`)

#### Enhanced Error Response
```javascript
if (txStatus !== 'success') {
    await db.run("UPDATE payments SET status = ? WHERE reference = ?", 
        [txStatus || 'failed', reference]);
    
    return res.json({ 
        status: txStatus || 'failed', 
        reference, 
        message: verification.message || gatewayResponse,
        gateway_response: verification.gateway_response,
        reason: verification.message || 'Unknown reason'
    });
}
```

**Example Error Responses**:
```json
{
  "status": "failed",
  "reference": "BKG_123_abc",
  "message": "Insufficient funds",
  "gateway_response": "Insufficient funds in customer account",
  "reason": "Customer does not have enough balance"
}
```

## User Flow

### Scenario 1: Insufficient M-Pesa Balance

1. **User fills booking form**
   - Name: John Doe
   - Phone: 0712345678
   - Bike: 005
   - Duration: 2 hours
   - Amount: Ksh 120

2. **User clicks "Pay and Confirm Booking"**
   - Modal opens: "M-Pesa prompt sent to 0712345678"
   - User receives M-Pesa prompt on phone
   - User enters PIN but has only Ksh 50 balance

3. **Payment fails**
   - ❌ Modal shows error:
     ```
     ❌ Payment Failed
     Insufficient funds in M-Pesa wallet
     
     Possible reasons:
     • Insufficient M-Pesa balance
     • Wrong M-Pesa PIN entered
     • Transaction was cancelled
     • Network timeout
     ```

4. **User options**:
   - Option A: Click **"Retry Payment"**
     - User tops up M-Pesa
     - New payment prompt sent
     - User pays successfully
     - ✅ Ticket modal shows with booking confirmation
   
   - Option B: Click **"Cancel Booking"**
     - Modal closes
     - Booking remains `pending_payment` (expires after 15 mins)
     - Bike remains available for others
     - User can try again later

### Scenario 2: Wrong PIN Entered

1. User submits booking
2. M-Pesa prompt arrives
3. User enters wrong PIN 3 times
4. Payment fails: "Transaction declined - Wrong PIN"
5. Modal shows error with **Retry** button
6. User clicks **Retry**
7. New prompt sent
8. User enters correct PIN
9. ✅ Success - ticket displayed

### Scenario 3: User Cancels M-Pesa Prompt

1. User submits booking
2. M-Pesa prompt arrives
3. User clicks "Cancel" on phone
4. Payment fails: "Transaction cancelled by user"
5. Modal shows error with **Retry** button
6. User realizes they want to continue
7. Clicks **Retry Payment**
8. Completes payment
9. ✅ Success

## Status Flow

### Booking Status States
```
pending_payment → (payment fails) → pending_payment
                → (payment succeeds) → booked
                → (15 min timeout) → expired
```

### Bike Status States
```
available → (booking created) → available (stays available!)
         → (payment succeeds) → booked (only now!)
         → (payment fails) → available (unchanged)
```

**Key Point**: Bike is ONLY marked as `booked` when payment is confirmed successful.

## Error Messages

### From Paystack/M-Pesa
- "Insufficient funds"
- "Transaction declined"
- "Wrong PIN"
- "Transaction timeout"
- "Network error"
- "Transaction cancelled"

### User-Friendly Display
```
❌ Payment Failed

[Specific error from gateway]

Possible reasons:
• Insufficient M-Pesa balance
• Wrong M-Pesa PIN entered
• Transaction was cancelled
• Network timeout

[Retry Payment] [Cancel Booking]
```

## Testing

### Test Case 1: Insufficient Balance
1. Create booking for Ksh 100
2. Use phone with less than Ksh 100 balance
3. Enter correct PIN
4. ✅ Expect: Error modal shows "Insufficient funds" with retry option

### Test Case 2: Wrong PIN
1. Create booking
2. Enter wrong PIN on M-Pesa prompt
3. ✅ Expect: Error shows "Wrong PIN" with retry option

### Test Case 3: Cancelled by User
1. Create booking
2. Cancel M-Pesa prompt on phone
3. ✅ Expect: Error shows "Cancelled" with retry option

### Test Case 4: Successful Retry
1. First payment fails (insufficient balance)
2. Top up M-Pesa
3. Click "Retry Payment"
4. ✅ Expect: New prompt sent, payment succeeds, ticket shows

### Test Case 5: Cancel After Failure
1. Payment fails
2. Click "Cancel Booking"
3. ✅ Expect: Modal closes, bike stays available

## Benefits

### For Customers
- ✅ See exact reason for payment failure
- ✅ Can retry without starting over
- ✅ Clear options (retry or cancel)
- ✅ No confusion about booking status

### For Business
- ✅ Higher conversion rate (retry instead of abandon)
- ✅ Fewer lost bookings
- ✅ Better customer experience
- ✅ Clearer payment tracking

### Technical
- ✅ Bike availability accurate (not blocked by failed payments)
- ✅ Payment state transparent
- ✅ Easy troubleshooting (error messages logged)
- ✅ No orphaned "pending" bookings blocking time slots

## Edge Cases Handled

### 1. User Closes Browser During Payment
- Booking stays `pending_payment`
- Expires after 15 minutes
- Bike remains available
- User can retrieve ticket using M-Pesa code if payment succeeded

### 2. Network Issues During Verification
- Polling continues for 5 minutes
- Shows timeout message
- Suggests using "Lost Ticket" feature
- Payment can be verified later via M-Pesa code

### 3. Multiple Retry Attempts
- Each retry creates new payment reference
- Old references remain in database for audit
- Only successful payment finalizes booking

### 4. Payment Succeeds After User Cancels
- If payment completes while user cancels
- Final verification check catches it
- User is notified of success
- Ticket is shown

## Files Modified
- `book.html`: Enhanced payment polling with retry logic
- `server.js`: Enhanced error responses with detailed messages

## Related Features
- Lost Ticket Retrieval: User can get ticket using M-Pesa code
- Pending Booking Expiry: Unpaid bookings expire after 15 minutes
- Bike Status Management: Only marks booked on payment success
