@echo off
echo ========================================
echo Installing OCR Dependencies
echo ========================================
echo.

REM Check if Python is installed
python --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Python is not installed or not in PATH
    echo Please install Python from https://www.python.org/downloads/
    pause
    exit /b 1
)

echo Python is installed
python --version
echo.

REM Check if pip is available
python -m pip --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: pip is not available
    echo Please reinstall Python with pip enabled
    pause
    exit /b 1
)

echo Installing Python packages...
echo.
python -m pip install -r requirements.txt

echo.
echo ========================================
echo Checking Tesseract OCR Installation
echo ========================================
echo.

REM Check if tesseract is in PATH
tesseract --version >nul 2>&1
if errorlevel 1 (
    echo.
    echo WARNING: Tesseract OCR is not installed or not in PATH
    echo.
    echo Please install Tesseract OCR:
    echo 1. Download from: https://github.com/UB-Mannheim/tesseract/wiki
    echo 2. Install to: C:\Program Files\Tesseract-OCR\
    echo 3. Add to PATH or update ocr_service.py with the installation path
    echo.
    pause
    exit /b 1
) else (
    echo Tesseract OCR is installed
    tesseract --version
)

echo.
echo ========================================
echo Installation Complete!
echo ========================================
echo.
echo You can now use the OCR scanner feature.
echo.
pause
