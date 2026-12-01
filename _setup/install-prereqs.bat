@echo off
setlocal

cd /d "%~dp0"
if errorlevel 1 (
  echo Could not switch to the folder this script is in.
  goto :fail
)

set "NODE_SUMMARY=not checked"
set "NPM_SUMMARY=not checked"
set "DEPS_SUMMARY=not checked"

echo Checking for Node.js...
where node >nul 2>&1
if errorlevel 1 goto :install_node

echo Node.js is already installed. Skipping the Node.js install.
set "NODE_SUMMARY=skipped, already installed"
goto :check_npm

:install_node
echo Node.js was not found.
echo Checking for winget...
where winget >nul 2>&1
if not errorlevel 1 goto :have_winget

echo winget was not found, so Node.js could not be installed from this script.
echo Install Node.js LTS from https://nodejs.org/ and then run install-prereqs.bat again.
goto :fail

:have_winget
echo Installing Node.js LTS...
winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
if errorlevel 1 (
  echo.
  echo The Node.js install did not succeed.
  echo You can install Node.js LTS from https://nodejs.org/ and then run install-prereqs.bat again.
  goto :fail
)

set "NODE_SUMMARY=installed"
echo Node.js LTS was installed. Checking that this window can see node...
where node >nul 2>&1
if not errorlevel 1 goto :node_ready

echo.
echo Node.js was installed, but this window cannot see it yet.
echo Close this window, open a new terminal in this folder, and run install-prereqs.bat again.
goto :fail

:node_ready
echo Node.js is ready to use.

:check_npm
echo Checking for npm...
where npm >nul 2>&1
if not errorlevel 1 goto :have_npm

echo.
echo npm was not found. Node.js is present, and npm comes with Node.js, so this script will not install npm separately.
echo Close this window, open a new terminal in this folder, and run install-prereqs.bat again.
echo If npm is still missing, reinstall Node.js LTS from https://nodejs.org/
goto :fail

:have_npm
echo npm is already available. Skipping a separate npm install.
set "NPM_SUMMARY=skipped, npm comes with Node.js"

if exist "node_modules\" goto :deps_present

echo Installing app dependencies...
call npm install
set "INSTALL_ERR=%errorlevel%"
if not "%INSTALL_ERR%"=="0" (
  echo.
  echo npm install failed with exit code %INSTALL_ERR%.
  goto :fail
)

set "DEPS_SUMMARY=installed"
echo App dependencies are installed.
goto :summary

:deps_present
echo Dependencies are already installed. Skipping npm install.
set "DEPS_SUMMARY=skipped, already installed"

:summary
echo.
echo Summary
echo -------
echo Checked: Node.js, npm, and the node_modules folder.
echo Node.js: %NODE_SUMMARY%
echo npm: %NPM_SUMMARY%
echo App dependencies: %DEPS_SUMMARY%
echo.
echo What to do next:
if not exist ".env" (
  echo 1. Copy .env.example to .env and fill in your Supabase URL and anon key.
) else (
  echo 1. .env is already in this folder. Make sure your Supabase URL and anon key are filled in.
)
echo 2. Database SQL is still manual. Run supabase\schema.sql, then 02 through 06. See supabase\README.md.
echo 3. Run npm run dev. The dev server uses port 8082.
echo.
pause
endlocal
exit /b 0

:fail
echo.
pause
endlocal
exit /b 1
