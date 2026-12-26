# 🌐 Public URL Configuration

> **Production note:** The public URL is now hosted on Render (`https://bicycleridemanager.onrender.com`) and is also configured as `PUBLIC_URL` for Paystack Charge callbacks. Ngrok is no longer required. Historical ngrok instructions below are kept for local tunneling only.

## ✅ Setup Complete

The QR code now uses your public URL by default:
```
https://bicycleridemanager.onrender.com
```

---

## 📱 How It Works

### QR Code
When you click "Register with QR Scanner", the QR code contains:
```
https://bicycleridemanager.onrender.com/scanner
```

### Phone Access
Users can scan the QR or manually type:
```
https://bicycleridemanager.onrender.com/scanner
```

### Benefits
✅ Works from anywhere (not just local WiFi)  
✅ HTTPS enabled (camera will work)  
✅ Fixed URL (no need to check IP address)  
✅ Professional domain name  

---

## 🔄 When Ngrok URL Changes

Ngrok URLs change when:
- Ngrok restarts
- Free tier timeout
- New ngrok session

### How to Update

**Option 1: Edit Configuration (Easy)**

1. Open `index.html` in editor
2. Find the configuration section at the top (around line 1424):
   ```javascript
   // ========================================
   // 🌐 CONFIGURATION
   // ========================================
   const NGROK_URL = 'https://your-new-url.ngrok-free.dev';
   // ========================================
   ```
3. Replace with your new URL
4. Save file
5. Refresh browser

**Option 2: Search & Replace**

1. Open `index.html`
2. Search for: `https://bicycleridemanager.onrender.com`
3. Replace with: `your-new-url.ngrok-free.dev`
4. Save file
5. Refresh browser

---

## 🧪 Testing

### PC Side
1. Open `http://localhost:3000` or ngrok URL
2. Click "Register with QR Scanner"
3. **Check QR code URL**: Should show your ngrok domain
4. **Check text URL**: Should show `https://your-domain.ngrok-free.dev/scanner`

### Phone Side
1. Scan QR code or type URL manually
2. Enter PIN: 9198
3. Connect
4. Camera should work (HTTPS enabled!)

---

## 🔐 Ngrok Configuration

### Your Current Setup
```
URL: https://bicycleridemanager.onrender.com
Port: 3000
Protocol: HTTPS (secure)
```

### Ngrok Command
```bash
ngrok http 3000
```

This creates a tunnel from ngrok → localhost:3000

### Free vs Paid Ngrok

**Free Tier:**
- ⏰ URLs change on restart
- 🔄 2 hour session timeout
- 🌐 Random subdomain

**Paid Tier:**
- ✅ Fixed domain
- ⏱️ No timeout
- 🎯 Custom subdomain

---

## 📊 Connection Flow

```
Phone
  │
  │ 1. Scan QR or type URL
  ↓
Public Domain
(bicycleridemanager.onrender.com)
  │
  │ 2. Forward to Node server
  ↓
Node server
(Render / Localhost:3001)
  │
  │ 3. WebSocket connection
  ↓
Connected!
```

---

## 🌍 Access From Anywhere

### Local Network (Before)
❌ Only works on same WiFi  
❌ Need to know PC's IP  
❌ IP changes frequently  
❌ HTTP only (camera issues)  

### Ngrok (Now)
✅ Works from anywhere with internet  
✅ Fixed domain name  
✅ No IP address needed  
✅ HTTPS enabled (camera works!)  

---

## 🛠️ Configuration File Location

**File:** `index.html`  
**Line:** ~1424  
**Section:**
```javascript
// ========================================
// 🌐 CONFIGURATION
// ========================================
const NGROK_URL = 'https://bicycleridemanager.onrender.com';
// ========================================
```

**Used By:**
```javascript
function initializeQRScanner() {
    const scannerUrl = `${NGROK_URL}/scanner`;
    generateQRCode(scannerUrl);
}
```

---

## 🔄 Dynamic vs Static URL

### Why Not Dynamic?
Previously, the system detected local IP:
```javascript
// OLD WAY (removed)
fetch('/api/server-ip')
    .then(res => res.json())
    .then(serverInfo => {
        const url = `http://${serverInfo.ip}:3000/scanner`;
        // Problem: Changes with network, no HTTPS
    });
```

### Why Static ngrok?
Now uses fixed ngrok URL:
```javascript
// NEW WAY (current)
const NGROK_URL = 'https://bicycleridemanager.onrender.com';
const scannerUrl = `${NGROK_URL}/scanner`;
// Benefits: Fixed URL, HTTPS enabled, works anywhere
```

---

## 🚨 Troubleshooting

### QR Code Shows Wrong URL
**Problem:** Still showing old IP address  
**Solution:** 
1. Clear browser cache (Ctrl+Shift+Delete)
2. Hard refresh (Ctrl+F5)
3. Check configuration in `index.html` line 1427

### Phone Can't Connect
**Problem:** "Site not reachable"  
**Check:**
1. Ngrok is running: `ngrok http 3000`
2. URL matches configuration
3. Server is running: `node server.js`
4. No typos in URL

### Camera Doesn't Work
**Problem:** Camera permission denied  
**Solution:** Ngrok provides HTTPS which is required  
**Verify:** URL starts with `https://` not `http://`

---

## 📱 Sharing with Users

### For Staff/Users
Share this URL with your staff:
```
https://bicycleridemanager.onrender.com/scanner
```

They can:
1. Bookmark it
2. Add to home screen
3. Share via WhatsApp/SMS

### Professional Approach
**Short URL Service:**
```
bit.ly/bike-scanner
↓
https://bicycleridemanager.onrender.com/scanner
```

**QR Code Sticker:**
Print QR code and stick it at registration desk.

---

## 🔮 Future: Custom Domain

### With Paid Ngrok
```
URL: https://bike-scanner.yourbusiness.com
Fixed forever, no changes needed
```

### Setup Steps:
1. Subscribe to ngrok paid plan
2. Configure custom domain
3. Update `NGROK_URL` in configuration
4. Never change again!

---

## ✅ Summary

**What Changed:**
- 🌐 QR code uses ngrok URL (not local IP)
- 🔒 HTTPS enabled for camera support
- 🌍 Access from anywhere
- 📌 Fixed URL (easy to share)

**To Update URL:**
- Edit line 1427 in `index.html`
- Change `NGROK_URL` constant
- Refresh browser

**Current URL:**
```
https://bicycleridemanager.onrender.com/scanner
```

**PIN:** 9198

---

**Version:** 7.0 (Ngrok Integration)  
**Date:** 2026-12-14  
**Breaking Change:** Yes (from local IP to ngrok)  
**Benefit:** Global access + HTTPS  
