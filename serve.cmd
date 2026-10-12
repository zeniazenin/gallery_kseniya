@echo off
rem Serve the gallery locally on http://localhost:8080
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel%==0 (
  echo Serving on http://localhost:8080  (Ctrl+C to stop)
  start "" http://localhost:8080
  python -m http.server 8080
  goto :eof
)
where npx >nul 2>nul
if %errorlevel%==0 (
  echo Serving with npx serve ...
  start "" http://localhost:3000
  npx --yes serve -l 3000 .
  goto :eof
)
echo Neither Python nor Node was found. Install one, or open this folder with any static server.
pause
