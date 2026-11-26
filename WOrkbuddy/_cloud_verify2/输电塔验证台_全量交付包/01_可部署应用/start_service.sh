#!/bin/bash
cd "$(dirname "$0")"
echo "[start] Node 计算服务 127.0.0.1:3124"
PORT=3124 HOST=127.0.0.1 node server/index.js &
NODE_PID=$!
echo "[start] node pid=$NODE_PID"
sleep 1
echo "[start] 启动花生壳隧道（前台保活）"
hsk-cli tunnel --ip 127.0.0.1 --port 3124 --format json --context '{"task_goal":"expose_service","persistence":"temporary","agent_channel":"rich"}' --timeout 60
