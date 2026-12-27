# Admin Dashboard Authentication Guide

## Overview

The admin dashboard is now protected with password authentication. Users must login to access the dashboard, and can customize their password and security settings.

## Default Credentials

**Default Password:** `Soja@9198`

**Security Question:** "What is your favorite color?"  
**Security Answer:** "blue"

## Features

### 1. Login Screen
- Beautiful gradient design
- Password input field
- "Forgot password?" link
- Error messages for incorrect passwords
- Session-based authentication (stays logged in during browser session)

### 2. Password Protection
- Required to access admin dashboard
- Minimum 6 characters
- Stored securely in database
- Changeable via Settings

### 3. Security Questions
- Used for password recovery
- Customizable question and answer
- Case-insensitive answer matching
- Changeable via Settings

### 4. Session Management
- Login persists during browser session
- Automatic session check on page load
- Logout button in header
- Session cleared on logout

## How to Use

### First Time Login

1. Navigate to the admin dashboard: `http://localhost:3001`
2. You'll see the login screen
3. Enter the default password: `Soja@9198`
4. Click "Sign In"
5. You're now logged into the dashboard

### Changing Your Password

1. Login to the dashboard
2. Click the **Settings** ⚙️ button in the header
3. Scroll to the **Security** section
4. Enter your new password in "Admin Dashboard Password" field
5. Update your security question and answer
6. Click "Save Settings"
7. Your new password is now active

**Important:** Always update your security question and answer when changing your password!

### Forgot Password Recovery

If you forget your password:

1. On the login screen, click **"Forgot password?"**
2. You'll see your security question
3. Enter your answer (case-insensitive)
4. Enter your new password
5. Click "Reset Password"
6. Success message appears
7. You'll be redirected to login screen
8. Login with your new password

### Logout

1. Click the **Logout** button (🚪 icon) in the header
2. Confirm logout in the popup
3. You'll be redirected to login screen
4. Session is cleared

## Security Settings

Access these in **Settings → Security** section:

### Admin Dashboard Password
- **Purpose:** Protect admin dashboard access
- **Requirements:** Minimum 6 characters
- **Default:** `Soja@9198`
- **Recommendation:** Change immediately after first login

### Security Question
- **Purpose:** Password recovery mechanism
- **Requirements:** Any text
- **Default:** "What is your favorite color?"
- **Recommendation:** Choose a memorable question only you know

### Security Answer
- **Purpose:** Verify identity for password reset
- **Requirements:** Any text
- **Storage:** Automatically converted to lowercase
- **Default:** "blue"
- **Important:** Remember your answer exactly!

## Database Storage

Authentication settings are stored in the `settings` table:

```sql
-- Settings keys
admin_password      -- Hashed password (stores plain text currently)
security_question   -- Custom security question
security_answer     -- Answer for password recovery (lowercase)
```

**Current Implementation Note:** Passwords are stored as plain text in the database. For production use, consider implementing password hashing (bcrypt, argon2, etc.).

## Session Management

### How It Works

1. **Login:** When you login successfully, a flag is set in browser's `sessionStorage`
2. **Session Check:** On page load, the system checks if you're logged in
3. **Auto-Login:** If session exists, dashboard loads automatically
4. **Logout:** Clears the session flag and shows login screen

### Session Persistence

- **Persists:** During browser session (until tab/browser is closed)
- **Cleared:** On logout, browser close, or tab close
- **Not Shared:** Each browser tab has independent session

## Best Practices

### For Security

1. **Change Default Password Immediately**
   - The default password is public in this documentation
   - Change it on first login

2. **Use Strong Passwords**
   - Minimum 6 characters (required)
   - Recommended: 12+ characters with mix of letters, numbers, symbols
   - Example: `Mur@nga2024!Bike$`

3. **Memorable Security Questions**
   - Choose questions only you know the answer to
   - Avoid easily guessable questions
   - Examples:
     - "What street did you grow up on?"
     - "What was your first bike's color?"
     - "What is your mother's maiden name?"

4. **Keep Security Answers Private**
   - Don't share your security answer
   - Write it down in a secure place if needed

5. **Regular Password Updates**
   - Change your password periodically
   - Update security question/answer if compromised

### For Recovery

1. **Remember Your Security Answer**
   - Write it down securely if needed
   - Store in password manager
   - Keep it lowercase (system stores it lowercase)

2. **Test Password Reset**
   - Try the forgot password flow once to verify it works
   - Ensure you remember your security answer

## Troubleshooting

### Cannot Login

**Problem:** "Incorrect password" error

**Solutions:**
1. Verify you're using the correct password
2. Check if Caps Lock is on
3. Try default password: `Soja@9198`
4. Use forgot password if you changed it

### Forgot Password Not Working

**Problem:** "Incorrect answer to security question" error

**Solutions:**
1. Ensure answer is typed exactly as you set it
2. Try lowercase version (system stores lowercase)
3. Check for typos
4. If you never changed it, try default: "blue"

### Password Reset Failed

**Problem:** "Failed to reset password" error

**Solutions:**
1. Check your internet connection
2. Ensure new password is at least 6 characters
3. Verify security answer is correct
4. Check server console for errors

### Logged Out Unexpectedly

**Problem:** Redirected to login screen unexpectedly

**Causes:**
- Browser tab/window closed
- Browser cache cleared
- Session storage cleared
- Server restarted
- Logout button clicked

**Solution:** Simply login again

## Technical Details

### Authentication Flow

```
1. User enters password → attemptLogin()
2. Compare with stored password → Database lookup
3. If match → Set sessionStorage.adminLoggedIn = 'true'
4. Show dashboard → Hide login screen
5. On page reload → checkSession() verifies login
```

### Password Reset Flow

```
1. User clicks "Forgot password?" → Show reset form
2. Display security question → From database
3. User enters answer + new password → Validation
4. Verify answer → Compare with stored answer (lowercase)
5. If match → Update password in database
6. Success → Redirect to login
```

### Session Storage

```javascript
// Set session
sessionStorage.setItem('adminLoggedIn', 'true')

// Check session
const isLoggedIn = sessionStorage.getItem('adminLoggedIn')

// Clear session
sessionStorage.removeItem('adminLoggedIn')
```

## API Endpoints

### Settings (Used by Auth System)

```http
# Get all settings (includes auth settings)
GET /api/settings
Response: {
  "admin_password": "Soja@9198",
  "security_question": "What is your favorite color?",
  "security_answer": "blue",
  ...
}

# Update admin password
PATCH /api/settings/admin_password
Body: { "value": "NewPassword123" }

# Update security question
PATCH /api/settings/security_question
Body: { "value": "What is your pet's name?" }

# Update security answer
PATCH /api/settings/security_answer
Body: { "value": "fluffy" }
```

## Security Considerations

### Current Implementation

✅ Password protection for dashboard access  
✅ Security question recovery mechanism  
✅ Session management  
✅ Logout functionality  
⚠️ Plain text password storage  
⚠️ No password complexity requirements  
⚠️ No account lockout after failed attempts  
⚠️ No two-factor authentication  

### Future Improvements

For production deployment, consider:

1. **Password Hashing**
   - Use bcrypt, argon2, or similar
   - Never store plain text passwords

2. **Password Complexity**
   - Require uppercase, lowercase, numbers, symbols
   - Minimum 12 characters

3. **Account Lockout**
   - Lock account after 5 failed login attempts
   - Temporary lockout (5-15 minutes)

4. **Two-Factor Authentication (2FA)**
   - SMS or authenticator app
   - Additional security layer

5. **Audit Logging**
   - Log all login attempts
   - Track password changes
   - Monitor suspicious activity

6. **Password Expiry**
   - Force password change every 90 days
   - Notify before expiry

## Default Values Summary

| Setting | Default Value |
|---------|---------------|
| Admin Password | `Soja@9198` |
| Security Question | `What is your favorite color?` |
| Security Answer | `blue` |
| Connection PIN | `9198` |

## Quick Reference

### Login
1. Navigate to `http://localhost:3001`
2. Enter password: `Soja@9198`
3. Click "Sign In"

### Change Password
1. Settings → Security section
2. Enter new password (6+ chars)
3. Update security Q&A
4. Save Settings

### Reset Password
1. Click "Forgot password?"
2. Answer security question
3. Enter new password
4. Click "Reset Password"

### Logout
1. Click logout button (🚪 icon)
2. Confirm logout

---

**Version:** 1.0.0  
**Last Updated:** December 2024  
**Security Level:** Basic (suitable for local/development use)

## Support

For issues:
1. Check this guide
2. Verify server is running
3. Check browser console for errors
4. Clear browser cache if needed
5. Use default credentials if locked out
