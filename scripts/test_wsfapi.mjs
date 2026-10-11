// Tes ws-fapi (WebSocket API futures, request/response) — jalur alternatif stream.
const ws = new WebSocket("wss://ws-fapi.binance.com/ws-fapi/v1/ws-fapi");
let n = 0;
ws.onopen = () => {
  console.log("OPEN");
  ws.send(
    JSON.stringify({ id: 1, method: "aggregateTrades", params: { symbol: "BTCUSDT", limit: 5 } })
  );
};
ws.onerror = (e) => console.log("ERROR", e.message || e);
ws.onclose = (ev) => console.log("CLOSED", ev.code, ev.reason);
ws.onmessage = (ev) => {
  n++;
  console.log("MSG", String(ev.data).slice(0, 220));
  if (n >= 1) {
    // tes kedua: ping
    ws.send(JSON.stringify({ id: 2, method: "ping", params: {} }));
  }
  if (n >= 2) {
    console.log("OK — ws-fapi hidup");
    process.exit(0);
  }
};
setTimeout(() => {
  console.log("TIMEOUT, pesan:", n);
  process.exit(n > 0 ? 0 : 1);
}, 12000);
