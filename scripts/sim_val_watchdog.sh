#!/bin/bash
# Watchdog: tunggu ban Binance lepas (probe 1x/3menit, weight 1), lalu start collector.
cd /home/z/my-project
ok=0
for i in $(seq 1 14); do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 8 "https://fapi.binance.com/fapi/v1/time")
  echo "[$(date +%H:%M:%S)] probe $i: $code"
  if [ "$code" = "200" ]; then
    ok=$((ok+1))
  else
    ok=0
  fi
  if [ "$ok" -ge 2 ]; then
    echo "IP LEPAS — start collector"
    rm -f scripts/sim_val_collect.log download/cmf_validasi_events.csv
    setsid nohup python3 -u scripts/sim_val_collect.py > scripts/sim_val_collect.log 2>&1 < /dev/null &
    echo "COLLECTOR_STARTED pid=$!"
    exit 0
  fi
  sleep 180
done
echo "BAN_BANDel_45MENIT — perlu fallback"
