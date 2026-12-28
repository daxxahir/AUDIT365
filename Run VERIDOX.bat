@echo off
setlocal
cd /d "%~dp0"

echo Starting VERIDOX services (PostgreSQL/Redis via WSL2, Backend, Worker, Beat, Network Frontend)...

REM 1. Keep WSL2 Ubuntu-24.04 alive and ensure PostgreSQL 16 + Redis 7 are running
start /min "VERIDOX WSL2 DB/Redis" wsl -d Ubuntu-24.04 -u root -- bash -lc "service postgresql start >/dev/null 2>&1; service redis-server start >/dev/null 2>&1; exec sleep infinity"
wsl -d Ubuntu -u root -- service postgresql stop >nul 2>&1

REM 2. Start FastAPI Backend on 0.0.0.0:8000 if not already running
powershell -NoProfile -Command "$c=[Net.Sockets.TcpClient]::new();try{$a=$c.BeginConnect('127.0.0.1',8000,$null,$null);if($a.AsyncWaitHandle.WaitOne(300) -and $c.Connected){exit 0}}catch{};exit 1"
if errorlevel 1 (
  start /min "VERIDOX Backend" cmd /k "cd /d ""%~dp0backend"" && .\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8000"
)

REM 3. Start Celery Worker and Beat Scheduler (auto-sync every 3h & scheduled reports)
start /min "VERIDOX Worker" cmd /k "cd /d ""%~dp0backend"" && .\.venv\Scripts\celery.exe -A app.workers.celery_app.celery_app worker --pool=solo -Q event_processing --loglevel=info"
start /min "VERIDOX Beat" cmd /k "cd /d ""%~dp0backend"" && .\.venv\Scripts\celery.exe -A app.workers.celery_app.celery_app beat --loglevel=info"

REM 4. Start Next.js Frontend natively on 0.0.0.0:3000 (network-accessible) if not already running
powershell -NoProfile -Command "$c=[Net.Sockets.TcpClient]::new();try{$a=$c.BeginConnect('127.0.0.1',3000,$null,$null);if($a.AsyncWaitHandle.WaitOne(300) -and $c.Connected){exit 0}}catch{};exit 1"
if errorlevel 1 (
  start /min "VERIDOX Frontend" cmd /k "cd /d ""%~dp0frontend"" && (if not exist node_modules call npm install) && (if not exist .next (set NEXT_PUBLIC_API_BASE_URL=/api/v1 && call npm run build)) && npm run start -- -H 0.0.0.0 -p 3000"
)

echo Waiting for Backend (8000) and Frontend (3000)...
powershell -NoProfile -Command "$ready=$false; for($i=0;$i -lt 60;$i++){$b=$false;$f=$false;try{$c=[Net.Sockets.TcpClient]::new();$a=$c.BeginConnect('127.0.0.1',8000,$null,$null);if($a.AsyncWaitHandle.WaitOne(400) -and $c.Connected){$b=$true};$c.Close()}catch{};try{$c2=[Net.Sockets.TcpClient]::new();$a2=$c2.BeginConnect('127.0.0.1',3000,$null,$null);if($a2.AsyncWaitHandle.WaitOne(400) -and $c2.Connected){$f=$true};$c2.Close()}catch{};if($b -and $f){$ready=$true;break};Start-Sleep -Seconds 1};if(-not $ready){exit 1}"
if errorlevel 1 (
  echo One of the services did not start in time. Check the minimized VERIDOX windows.
  pause
  exit /b 1
)

for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notlike '*WSL*' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1 -ExpandProperty IPAddress)"`) do set LAN_IP=%%i

if "%LAN_IP%"=="" (
  set "LAN_URL=http://127.0.0.1:3000/"
) else (
  set "LAN_URL=http://%LAN_IP%:3000/"
)

start "" "%LAN_URL%"
echo VERIDOX Local:   http://127.0.0.1:3000/
echo VERIDOX Network: %LAN_URL%
exit /b 0
