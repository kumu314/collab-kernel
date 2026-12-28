@echo off
cd /d D:\AgentHub\blackboard\collab-kernel
"D:\node.js\node.exe" cli.mjs serve --port 4321 --watch-legacy off >> "D:\AgentHub\_cold\kernel-backups\serve.log" 2>&1
