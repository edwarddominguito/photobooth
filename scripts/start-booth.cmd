@echo off
rem Starts the Kodak print service and booth web server. Used by the Windows sign-in task.
cd /d "%~dp0.."
call npm.cmd run booth
