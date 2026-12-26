#!/usr/bin/env python3
"""
OCR Service for Student ID Card Recognition
Handles image preprocessing and text extraction using Tesseract and OpenCV
"""

import sys
import os
import shutil
import json
import base64
import re
from io import BytesIO
from PIL import Image
import pytesseract
import cv2
import numpy as np

# Configure Tesseract path: env override > PATH > common Windows install location
tesseract_cmd = (
    os.environ.get('TESSERACT_CMD')
    or shutil.which('tesseract')
    or (r'C:\Program Files\Tesseract-OCR\tesseract.exe'
        if os.path.isfile(r'C:\Program Files\Tesseract-OCR\tesseract.exe') else None)
)
if tesseract_cmd:
    pytesseract.pytesseract.tesseract_cmd = tesseract_cmd

def preprocess_image(image):
    """
    Preprocess image for better OCR accuracy
    """
    # Convert PIL Image to OpenCV BGR format (handle RGBA, LA, grayscale)
    rgb = image.convert('RGB')
    img = cv2.cvtColor(np.array(rgb), cv2.COLOR_RGB2BGR)
    
    # Resize for better OCR (if too small)
    height, width = img.shape[:2]
    if width < 800:
        scale = 800 / width
        img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    
    # Convert to grayscale
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    
    # Apply bilateral filter to reduce noise while keeping edges sharp
    denoised = cv2.bilateralFilter(gray, 9, 75, 75)
    
    # Apply adaptive thresholding for better contrast
    thresh = cv2.adaptiveThreshold(
        denoised, 
        255, 
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C, 
        cv2.THRESH_BINARY, 
        11, 
        2
    )
    
    # Optional: Morphological operations to clean up text
    kernel = np.ones((1, 1), np.uint8)
    processed = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, kernel)
    
    return processed

def extract_name(text):
    """Extract student name from OCR text"""
    # Look for "Name:" pattern
    name_match = re.search(r'Name:\s*([A-Z][A-Z\s]+?)(?=\s+Reg|Phone|Course|$)', text, re.IGNORECASE)
    if name_match:
        return name_match.group(1).strip()
    
    # Look for capitalized full names (2-4 words)
    lines = text.split('\n')
    for line in lines:
        line = line.strip()
        if re.match(r'^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}$', line):
            return line
    
    return ''

def extract_registration_number(text):
    """Extract registration number (e.g., EN201/3096/2023)"""
    # Look for "Reg. No:" or "Reg No:" pattern
    reg_match = re.search(r'Reg\.?\s*No:?\s*([A-Z]{2}\d{3,4}/\d{3,5}/\d{4})', text, re.IGNORECASE)
    if reg_match:
        return reg_match.group(1)
    
    # Look for standalone registration pattern
    reg_match = re.search(r'([A-Z]{2}\d{3,4}/\d{3,5}/\d{4})', text)
    if reg_match:
        return reg_match.group(1)
    
    # Fallback: look for general ID patterns
    id_match = re.search(r'(?:ID|REG|NO)[\s:]*([A-Z0-9\-/]+)', text, re.IGNORECASE)
    if id_match:
        return id_match.group(1)
    
    return ''

def extract_phone_number(text):
    """Extract phone number (Kenyan format)"""
    # Look for "Phone No:" pattern
    phone_match = re.search(r'Phone\s*No:?\s*((?:\+?254|0)[17]\d{8})', text, re.IGNORECASE)
    if phone_match:
        return phone_match.group(1)
    
    # Look for standalone Kenyan phone number
    phone_match = re.search(r'((?:\+?254|0)[17]\d{8})', text)
    if phone_match:
        phone = phone_match.group(1)
        # Normalize to 0XXXXXXXXX format
        if phone.startswith('+254'):
            phone = '0' + phone[4:]
        elif phone.startswith('254'):
            phone = '0' + phone[3:]
        return phone
    
    return ''

def perform_ocr(image_data):
    """
    Perform OCR on the image and extract student information
    
    Args:
        image_data: Base64 encoded image string
        
    Returns:
        dict: Extracted information (name, national_id, phone)
    """
    try:
        # Decode base64 image
        image_bytes = base64.b64decode(image_data.split(',')[1] if ',' in image_data else image_data)
        image = Image.open(BytesIO(image_bytes))
        
        # Preprocess image
        processed_image = preprocess_image(image)
        
        # Perform OCR with custom configuration
        custom_config = r'--oem 3 --psm 6 -c preserve_interword_spaces=1'
        text = pytesseract.image_to_string(processed_image, config=custom_config)
        
        # Log raw OCR text for debugging
        print("OCR Raw Text:", file=sys.stderr)
        print(text, file=sys.stderr)
        print("-" * 50, file=sys.stderr)
        
        # Extract information
        name = extract_name(text)
        national_id = extract_registration_number(text)
        phone = extract_phone_number(text)
        
        result = {
            'success': True,
            'data': {
                'name': name,
                'national_id': national_id,
                'phone': phone
            },
            'raw_text': text
        }
        
        return result
        
    except Exception as e:
        return {
            'success': False,
            'error': str(e)
        }

if __name__ == '__main__':
    # Read base64 image from stdin
    input_data = sys.stdin.read()
    
    try:
        # Parse JSON input
        data = json.loads(input_data)
        image_data = data.get('image', '')
        
        if not image_data:
            result = {
                'success': False,
                'error': 'No image data provided'
            }
        else:
            result = perform_ocr(image_data)
        
        # Output JSON result
        print(json.dumps(result))
        
    except json.JSONDecodeError:
        result = {
            'success': False,
            'error': 'Invalid JSON input'
        }
        print(json.dumps(result))
    except Exception as e:
        result = {
            'success': False,
            'error': str(e)
        }
        print(json.dumps(result))
