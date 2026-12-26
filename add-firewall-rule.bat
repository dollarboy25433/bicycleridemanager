@echo off
echo ============================================
echo Bicycle Manager - Add Firewall Rule
echo ============================================
echo.
echo This will add a Windows Firewall rule to allow
echo incoming connections on port 3000.
echo.
echo You will be prompted for Administrator access.
echo.
pause

netsh advfirewall firewall add rule name="Bicycle Manager - Port 3000 TCP" dir=in action=allow protocol=TCP localport=3000
netsh advfirewall firewall add rule name="Bicycle Manager - Port 3000 UDP" dir=in action=allow protocol=UDP localport=3000

echo.
echo ============================================
echo Firewall rules added successfully!
echo ============================================
echo.
echo Your phone should now be able to connect.
echo Try accessing: http://YOUR-PC-IP:3000/scanner
echo.
pause
