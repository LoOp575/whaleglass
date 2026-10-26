import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { kickScanner } from "@/lib/market/scanner";
import { pushAlert, store, type AlertItem } from "@/lib/market/store";
import { PRO_COOKIE, demoToolsAllowed, verifyProCookie } from "@/lib/market/pro";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type PublicAlert = AlertItem & { usdLocked?: boolean };

async function requesterIsPro(): Promise<boolean> {
  try {
    const jar = await cookies();
    return !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    return false;
  }
}

/**
 * Paywall server-side untuk nominal USD: tamu tidak boleh menerima nilai
 * presisi — baik lewat field `usd` maupun lewat teks alert (teks cetakan &
 * likuidasi memuat nominal, mis. "Cetakan whale BELI $1.42M …"). Nominal
 * diganti penanda terkunci; UI hanya menampilkan tombol Pro.
 */
function sanitizeForGuest(rows: AlertItem[]): PublicAlert[] {
  return rows.map((r) => {
    if (r.usd == null) return r;
    return {
      ...r,
      usd: null,
      usdLocked: true,
      text: r.text.replace(/\$[0-9][0-9.,]*\s*[KMB]?/gi, "$•••"),
    };
  });
}

const gDemo = globalThis as unknown as { __wg_demoAlertRate?: Map<string, number> };

function allowDemo(req: NextRequest): boolean {
  const key =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const map = (gDemo.__wg_demoAlertRate ??= new Map());
  const now = Date.now();
  if (now - (map.get(key) ?? 0) < 60_000) return false;
  map.set(key, now);
  if (map.size > 1000) {
    for (const [k, t] of map) if (now - t >= 60_000) map.delete(k);
  }
  return true;
}

/**
 * Alert feed (app-wide "timeline"): whale flips, sharp position moves,
 * whale entries with USD size. DB adalah sumber global; memory hanya
 * fallback DB-down/DB-kosong atau pelengkap demo/alert yang sangat baru.
 */
export async function GET() {
  kickScanner();
  const byId = new Map<string, AlertItem>();
  const now = Math.floor(Date.now() / 1000);
  let dbOk = false;
  let dbCount = 0;

  try {
    const dbRows = await db.alert.findMany({
      orderBy: { ts: "desc" },
      take: 100,
      // Outcome struk tidak dipakai feed ini dan dapat sangat besar.
      select: {
        id: true,
        symbol: true,
        type: true,
        text: true,
        side: true,
        usd: true,
        price: true,
        ts: true,
      },
    });
    dbOk = true;
    dbCount = dbRows.length;
    for (const r of dbRows) {
      byId.set(r.id, {
        id: r.id,
        symbol: r.symbol,
        type: r.type as AlertItem["type"],
        text: r.text,
        side: r.side as AlertItem["side"],
        usd: r.usd ?? null,
        price: r.price,
        ts: r.ts,
      });
    }
  } catch {
    /* fallback memory di bawah */
  }

  let memorySupplement = 0;
  for (const row of store().alerts) {
    if (byId.has(row.id)) continue;
    const maySupplement =
      !dbOk ||
      dbCount === 0 ||
      row.id.startsWith("demo-") ||
      row.ts >= now - 5 * 60;
    if (!maySupplement) continue;
    byId.set(row.id, row);
    memorySupplement += 1;
  }

  const seenSemantic = new Set<string>();
  const rows = [...byId.values()]
    .sort((a, b) => b.ts - a.ts || b.id.localeCompare(a.id))
    .filter((row) => {
      // Jaring pengaman terhadap duplikat historis lintas instance dengan
      // ID berbeda tetapi isi alert yang persis sama.
      const key = [row.symbol, row.type, row.side, row.ts, row.price, row.usd, row.text].join("|");
      if (seenSemantic.has(key)) return false;
      seenSemantic.add(key);
      return true;
    })
    .slice(0, 100);
  const isPro = await requesterIsPro();
  return NextResponse.json({
    rows: isPro ? rows : sanitizeForGuest(rows),
    ts: now,
    source: dbOk ? (memorySupplement ? "db+memory" : "db") : "memory",
  });
}

/**
 * Insert clearly-labeled demo alerts so the feed can be tested before the
 * scanner accumulates real signals (e.g. while Binance rate-limit cooldown).
 * Demo items live in memory only — they never touch the database.
 */
export async function POST(req: NextRequest) {
  // Server adalah penjaga terakhir: menyembunyikan tombol demo di browser
  // tidak boleh menjadi satu-satunya perlindungan feed publik.
  if (!demoToolsAllowed()) {
    return NextResponse.json({ error: "demo-disabled" }, { status: 404 });
  }
  kickScanner();
  let body: { demo?: boolean } = {};
  try {
    body = (await req.json()) as { demo?: boolean };
  } catch {
    /* empty body ok */
  }
  if (!body.demo) {
    return NextResponse.json({ error: "only demo inserts allowed" }, { status: 400 });
  }
  if (!allowDemo(req)) {
    return NextResponse.json({ error: "rate-limited" }, { status: 429 });
  }
  const now = Math.floor(Date.now() / 1000);
  const demos: Omit<AlertItem, "id">[] = [
    {
      symbol: "BTCUSDT",
      type: "whale_flip_long",
      side: "long",
      usd: null,
      price: 82977.7,
      ts: now - 40,
      text: "DEMO · Whale berbalik LONG — 63.4% posisi long (sebelumnya 46.2%)",
    },
    {
      symbol: "SOLUSDT",
      type: "whale_entry",
      side: "long",
      usd: 12_400_000,
      price: 109.97,
      ts: now - 300,
      text: "DEMO · Whale entry LONG terdeteksi (delta taker 15 menit)",
    },
    {
      symbol: "ETHUSDT",
      type: "whale_add",
      side: "long",
      usd: null,
      price: 2508.5,
      ts: now - 900,
      text: "DEMO · Whale tambah long tajam +9.6 poin → 71.3% long · OI ikut naik",
    },
    {
      symbol: "SOLUSDT",
      type: "whale_print",
      side: "long",
      usd: 1_420_000,
      price: 109.97,
      ts: now - 60,
      text: "DEMO · Cetakan whale BELI $1.42M sekali eksekusi @ 109.97",
    },
    {
      symbol: "BTCUSDT",
      type: "whale_liq",
      side: "long",
      usd: 850_000,
      price: 82977.7,
      ts: now - 150,
      text: "DEMO · Likuidasi LONG $850K @ 82,977.7",
    },
  ];
  for (const d of demos) {
    pushAlert({ ...d, id: `demo-${d.symbol}-${d.ts}` });
  }
  const isPro = await requesterIsPro();
  const rows = store().alerts.slice(0, 20);
  return NextResponse.json({ ok: true, rows: isPro ? rows : sanitizeForGuest(rows) });
}
