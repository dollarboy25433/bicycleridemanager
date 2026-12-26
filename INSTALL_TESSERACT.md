# ✅ Tesseract OCR Installed

Both the Python packages and the Tesseract OCR engine are installed and verified. No further installation is needed.

- Tesseract: `C:\Program Files\Tesseract-OCR\tesseract.exe` (v5.5.6, on PATH, `eng` + `osd` languages)
- Python packages: `pytesseract`, `opencv-python`, `Pillow`, `numpy`
- Verified via `POST /api/ocr` with a sample ID card image.

If OCR ever stops working on another machine, follow the steps below.

## Quick Install (5 minutes)

### Step 1: Download Tesseract
Click here to download the Windows installer:
👉 **[Download Tesseract for Windows](https://github.com/UB-Mannheim/tesseract/wiki)**

**Direct link:** https://digi.bib.uni-mannheim.de/tesseract/tesseract-ocr-w64-setup-5.3.3.20231005.exe

### Step 2: Install
1. Run the downloaded `.exe` file
2. Click "Next" through the installer
3. **Important:** Keep default location: `C:\Program Files\Tesseract-OCR\`
4. Complete the installation

### Step 3: Add to PATH (Critical!)
After installation:

1. Press `Win + R`, type `sysdm.cpl`, press Enter
2. Click "Environment Variables" button
3. Under "System variables", find and select "Path"
4. Click "Edit"
5. Click "New"
6. Add: `C:\Program Files\Tesseract-OCR`
7. Click "OK" on all windows

### Step 4: Verify
Restart PowerShell, then run:
```powershell
tesseract --version
```

You should see:
```
tesseract 5.3.3
```

## Alternative: Manual Path Configuration

If you can't add to PATH, edit `ocr_service.py` line 13:

```python
# Uncomment and set your path:
pytesseract.pytesseract.tesseract_cmd = r'C:\Program Files\Tesseract-OCR\tesseract.exe'
```

## After Installation

1. Restart the server: `Ctrl+C` then `node server.js`
2. Test the scanner with your student ID card
3. OCR should now extract: Name, Reg. No, Phone

## Need Help?

**Check installation location:**
```powershell
Get-ChildItem "C:\Program Files\Tesseract-OCR\tesseract.exe"
```

**If not found, install to default location above.**

## Why Tesseract?

Tesseract is an open-source OCR engine developed by Google. It reads text from images with high accuracy. Without it, the scanner cannot extract data from ID cards.

---

**Current Status:**
- ✅ Python 3.14.7 installed
- ✅ Python packages installed (pytesseract, opencv-python, Pillow, numpy)
- ✅ Tesseract OCR engine v5.5.6 installed at `C:\Program Files\Tesseract-OCR\tesseract.exe`

The OCR scanner is ready to use. `ocr_service.py` also falls back to the Windows install path if Tesseract is removed from PATH, or you can set `TESSERACT_CMD`.
