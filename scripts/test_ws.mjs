// Tes WS Binance langsung (di luar Next.js) — diagnosis kenapa tidak ada pesan.
const url = process.argv[2] || "wss://fstream.binance.com/stream?streams=btcusdt@aggTrade";
console.log("connecting:", url.slice(0, 80) + "...");
const ws = new WebSocket(url);
let n = 0;
ws.onopen = () => console.log("OPEN");
ws.onerror = (e) => console.log("ERROR", e.message || e);
ws.onclose = (ev) => console.log("CLOSED code=", ev.code, "reason=", ev.reason);
ws.onmessage = (ev) => {
  n++;
  if (n <= 3) console.log("MSG", String(ev.data).slice(0, 140));
  if (n === 3) {
    console.log("OK — pesan mengalir, tutup.");
    ws.close();
    process.exit(0);
  }
};
setTimeout(() => {
  console.log(`TIMEOUT — total pesan: ${n}`);
  process.exit(n > 0 ? 0 : 1);
}, 15000);
