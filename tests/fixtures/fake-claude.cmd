@ECHO off
REM Windows stand-in for the claude CLI in MESHAL tests (started through node by spawnbin.mjs)
node "%~dp0\fake-claude.mjs" %*
