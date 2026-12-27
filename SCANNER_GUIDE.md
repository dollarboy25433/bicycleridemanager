# Student ID Scanner - Complete Guide

## Overview

The Student ID Scanner is a comprehensive system for scanning and managing student identification cards at Murang'a University of Technology. It uses OCR (Optical Character Recognition) technology to automatically extract student information from ID cards.

## Features

### 🎯 Core Features

1. **Camera-based ID Scanning**
   - Real-time camera preview with auto-capture
   - Manual capture option for better control
   - Frame detection to ensure ID card is properly positioned
   - Image preprocessing for better OCR accuracy

2. **OCR Processing**
   - Automatic extraction of:
     - Student name
     - Registration number (e.g., EN201/3096/2023)
     - Phone number (Kenyan format)
     - Course/program (optional)
   - Python-based Tesseract OCR backend
   - Image enhancement for better accuracy

3. **Student Management**
   - Save scanned students to database
   - View history of scanned students
   - Edit and re-save student information
   - Delete student records
   - Export data as CSV

4. **QR Code Generation**
   - Automatic QR code generation for each student
   - QR codes contain student verification data
   - Can be used for quick verification

5. **Bulk Scanning Mode**
   - Scan multiple IDs in succession
   - Auto-save after each successful scan
   - Perfect for registration events

6. **Statistics Dashboard**
   - Total scans counter
   - Today's scans
   - Success rate tracking

7. **History & Search**
   - View recently scanned students
   - Local storage backup
   - Persistent across sessions

## How to Use

### 1. Starting the Scanner

1. Open the scanner page: `http://localhost:3001/scanner.html`
2. You'll see three tabs:
   - **Scanner**: Main scanning interface
   - **History**: View all scanned students
   - **Statistics**: View scanning statistics

### 2. Scanning a Student ID

**Method 1: Auto-Capture (Recommended)**
1. Click **"Start Camera"** button
2. Position the student ID card within the green frame
3. Hold steady for 3 consecutive frames
4. The system will automatically capture and process

**Method 2: Manual Capture**
1. Click **"Start Camera"** button
2. Position the ID card in view
3. Click **"Capture"** button when ready
4. Wait for OCR processing

**Method 3: Manual Entry**
1. Click **"Manual Entry"** button
2. Fill in the form fields manually
3. Click **"Save Student"**

### 3. Reviewing & Saving Data

After scanning:
1. Review the extracted information in the form
2. Edit any incorrect fields
3. Add optional course information
4. Click **"Save Student"** to store in database
5. QR code will be generated automatically

### 4. Bulk Scanning Mode

For scanning multiple students:
1. Click **"Bulk Mode"** button
2. Yellow banner appears indicating bulk mode is active
3. Scan ID cards one by one
4. Data is auto-saved after each scan
5. Continue scanning without manual intervention
6. Click **"Exit Bulk Mode"** when done

### 5. Viewing History

1. Click **"History"** tab
2. See all scanned students with:
   - Name, registration number, phone
   - Scan date and time
3. Actions available:
   - **View**: Load student data back into form
   - **Delete**: Remove student record

### 6. Statistics

1. Click **"Statistics"** tab
2. View:
   - Total scans (all time)
   - Today's scans
   - Success rate percentage

## Technical Details

### OCR Processing Pipeline

```
Camera → Capture Image → Enhance Image → Send to Python OCR → Extract Text → Parse Data → Display Results
```

**Image Enhancement Steps:**
1. Scale up 2x for better resolution
2. Convert to grayscale
3. Apply contrast enhancement
4. Threshold to make text crisp
5. Send to Tesseract OCR

### Supported ID Formats

The scanner recognizes Murang'a University ID cards with:
- **Name Format**: Full name in UPPERCASE (e.g., "OKOTH OYOO BYRON")
- **Registration Format**: XX000/0000/0000 (e.g., "EN201/3096/2023")
- **Phone Format**: 
  - 07XXXXXXXX
  - 01XXXXXXXX
  - +254XXXXXXXXX

### Database Schema

**Students Table:**
```sql
CREATE TABLE students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    reg_number TEXT NOT NULL UNIQUE,
    phone TEXT NOT NULL,
    course TEXT,
    qr_code TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### API Endpoints

**1. OCR Processing**
```http
POST /api/ocr
Content-Type: application/json

{
  "image": "data:image/jpeg;base64,..."
}

Response:
{
  "success": true,
  "data": {
    "name": "OKOTH OYOO BYRON",
    "national_id": "EN201/3096/2023",
    "phone": "0742041208"
  }
}
```

**2. QR Code Generation**
```http
POST /api/generate-qr
Content-Type: application/json

{
  "data": "{\"name\":\"...\",\"reg\":\"...\",\"phone\":\"...\"}"
}

Response:
{
  "success": true,
  "qr": "data:image/png;base64,..."
}
```

**3. Student Management**
```http
# Get all students
GET /api/students

# Save new student
POST /api/students
{
  "name": "OKOTH OYOO BYRON",
  "reg_number": "EN201/3096/2023",
  "phone": "0742041208",
  "course": "Computer Science"
}

# Delete student
DELETE /api/students/:id
```

## Configuration

### Camera Settings

Default camera constraints:
```javascript
{
  video: { 
    facingMode: 'environment',  // Back camera
    width: { min: 640, ideal: 1920 },
    height: { min: 480, ideal: 1080 }
  }
}
```

### Auto-Capture Settings

- **Capture Interval**: 3 seconds minimum between captures
- **Stable Frames Required**: 3 consecutive frames with valid content
- **Frame Detection**: Checks brightness and edge density

### OCR Settings

- **Image Quality**: 95% JPEG
- **Resolution Scale**: 2x upscaling
- **Contrast Enhancement**: 40% reduction for darks, 40% for lights
- **Threshold**: 140 (0-255 scale)

## Troubleshooting

### Camera Not Working

**Problem**: "Camera not supported" error

**Solutions**:
1. Use HTTPS connection (required for camera access)
2. Grant camera permissions in browser
3. Try different browser (Chrome, Firefox recommended)
4. Check if camera is used by another app

**Problem**: "Permission denied" error

**Solutions**:
1. Click "Allow" when browser asks for camera permission
2. Check browser settings → Site permissions → Camera
3. Clear browser cache and reload

### OCR Not Extracting Data

**Problem**: "No data found" message

**Solutions**:
1. Ensure good lighting (not too bright, not too dark)
2. Hold ID card steady and flat
3. Use manual capture for better control
4. Make sure text on ID is clear and readable
5. Try repositioning the ID card

**Problem**: Wrong data extracted

**Solutions**:
1. Edit the fields manually after scanning
2. Use manual entry mode for difficult IDs
3. Ensure ID card is not damaged or faded

### Python OCR Service Issues

**Problem**: "OCR service failed" error

**Check**:
1. Python is installed: `python --version`
2. Tesseract is installed: `tesseract --version`
3. Required packages: `pip install pytesseract opencv-python Pillow numpy`
4. See `OCR_SETUP.md` for detailed setup

## Best Practices

### For Single Scans
1. Start camera
2. Position ID within green frame
3. Wait for auto-capture (recommended)
4. Review extracted data
5. Edit if necessary
6. Save student

### For Bulk Registration Events
1. Enable bulk mode
2. Have students line up
3. Scan each ID (auto-saves)
4. System counts total scanned
5. Exit bulk mode when done
6. Export history as CSV

### For Best OCR Accuracy
1. **Lighting**: Use natural light or bright indoor lighting
2. **Stability**: Hold phone/camera steady
3. **Distance**: Keep ID card 6-10 inches from camera
4. **Angle**: Keep ID card flat and perpendicular to camera
5. **Focus**: Wait for camera to auto-focus
6. **Cleanliness**: Clean ID card if dirty or smudged

## Data Management

### Local Storage
- History is saved in browser localStorage
- Maximum 100 recent scans stored
- Persists across browser sessions
- Clear browser data to reset

### Database Storage
- Students table in SQLite/PostgreSQL
- Unique constraint on registration number
- Prevents duplicate entries
- Indexed for fast lookups

### Export Data
1. Navigate to History tab
2. Click export button (if implemented)
3. Data exports as CSV file
4. Opens in Excel or Google Sheets

## Security & Privacy

- Camera access requires user permission
- No images stored on server (processed in memory)
- Student data stored locally in database
- No external API calls for OCR (Python local service)
- QR codes contain only necessary verification data

## Performance

### Expected Performance
- **Camera startup**: < 2 seconds
- **Auto-capture detection**: 3-6 seconds
- **OCR processing**: 2-4 seconds
- **Total scan time**: 5-10 seconds per student

### Optimization Tips
1. Use bulk mode for multiple students
2. Close unnecessary browser tabs
3. Ensure good internet connection (for database operations)
4. Clear localStorage if history becomes large

## Browser Compatibility

### Supported Browsers
✅ Chrome 90+ (Recommended)
✅ Firefox 88+
✅ Safari 14+
✅ Edge 90+

### Mobile Browsers
✅ Chrome Mobile
✅ Safari iOS
✅ Firefox Mobile
⚠️ Opera Mobile (limited camera support)

## Future Enhancements

Planned features:
- [ ] Facial recognition verification
- [ ] Batch QR code printing
- [ ] Integration with student database API
- [ ] Advanced search and filters
- [ ] Multi-language OCR support
- [ ] Cloud backup and sync
- [ ] Real-time collaboration

## Support

For issues or questions:
1. Check this guide first
2. Review `OCR_SETUP.md` for setup issues
3. Check server logs for errors
4. Verify Python and Tesseract installation

## License & Credits

Built with:
- Tesseract OCR (Apache 2.0)
- OpenCV (Apache 2.0)
- QRCode.js (MIT)
- Python 3.x
- Node.js + Express

---

**Version**: 1.0.0  
**Last Updated**: December 2024  
**Author**: Bicycle Ride Manager Team
