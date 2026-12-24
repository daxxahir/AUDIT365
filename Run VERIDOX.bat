@echo off
setlocal
cd /d "%~dp0"

echo Starting VERIDOX services (PostgreSQL/Redis via WSL2, Backend, Worker, Frontend)...

REM 1. Keep WSL2 Ubuntu-24.04 alive for PostgreSQL 16 and Redis 7
start /min "VERIDOX WSL2 DB/Redis" wsl -d Ubuntu-24.04 -- sleep infinity

REM 2. Start FastAPI Backend on port 8000 if not already running
powershell -NoProfile -Command "$c=[Net.Sockets.TcpClient]::new();try{$a=$c.BeginConnect('127.0.0.1',8000,$null,$null);if($a.AsyncWaitHandle.WaitOne(300) -and $c.Connected){exit 0}}catch{};exit 1"
if errorlevel 1 (
  start /min "VERIDOX Backend" cmd /k "cd /d ""%~dp0backend"" && .\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8000"
)

REM 3. Start Celery Worker + Beat Scheduler (auto-sync every 3h & scheduled reports)
start /min "VERIDOX Worker" cmd /k "cd /d ""%~dp0backend"" && .\.venv\Scripts\celery.exe -A app.workers.celery_app.celery_app worker -B --pool=solo -Q event_processing --loglevel=info"

REM 4. Start Next.js Frontend on port 3000 if not already running
powershell -NoProfile -Command "$c=[Net.Sockets.TcpClient]::new();try{$a=$c.BeginConnect('127.0.0.1',3000,$null,$null);if($a.AsyncWaitHandle.WaitOne(300) -and $c.Connected){exit 0}}catch{};exit 1"
if errorlevel 1 (
  start /min "VERIDOX Frontend" wsl -d Ubuntu-24.04 -- bash -lc "export PATH=/usr/local/bin:/usr/bin:/bin && if [ ! -d ~/.veridox-frontend/.next ]; then mkdir -p ~/.veridox-frontend && cp -r /mnt/f/projects/company_auditlog/frontend/src /mnt/f/projects/company_auditlog/frontend/package.json /mnt/f/projects/company_auditlog/frontend/tsconfig.json /mnt/f/projects/company_auditlog/frontend/next.config.mjs /mnt/f/projects/company_auditlog/frontend/tailwind.config.ts /mnt/f/projects/company_auditlog/frontend/postcss.config.mjs ~/.veridox-frontend/ && cd ~/.veridox-frontend && npm install && NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000/api/v1 npm run build; fi && cd ~/.veridox-frontend && npm run start -- -H 0.0.0.0 -p 3000"
)

echo Waiting for Backend (8000) and Frontend (3000)...
powershell -NoProfile -Command "$ready=$false; for($i=0;$i -lt 45;$i++){$b=$false;$f=$false;try{$c=[Net.Sockets.TcpClient]::new();$a=$c.BeginConnect('127.0.0.1',8000,$null,$null);if($a.AsyncWaitHandle.WaitOne(400) -and $c.Connected){$b=$true};$c.Close()}catch{};try{$c2=[Net.Sockets.TcpClient]::new();$a2=$c2.BeginConnect('127.0.0.1',3000,$null,$null);if($a2.AsyncWaitHandle.WaitOne(400) -and $c2.Connected){$f=$true};$c2.Close()}catch{};if($b -and $f){$ready=$true;break};Start-Sleep -Seconds 1};if(-not $ready){exit 1}"
if errorlevel 1 (
  echo One of the services did not start in time. Check the minimized VERIDOX windows.
  pause
  exit /b 1
)

start "" "http://127.0.0.1:3000/"
echo VERIDOX Dashboard opened at http://127.0.0.1:3000/
exit /b 0
