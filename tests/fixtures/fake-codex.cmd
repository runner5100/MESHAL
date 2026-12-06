@ECHO off
REM Windows stand-in for the codex CLI in MESHAL tests (started through node by spawnbin.mjs)
node "%~dp0\fake-codex.mjs" %*
