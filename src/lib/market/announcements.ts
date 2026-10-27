export interface BinanceAnnouncement {
  id: string;
  title: string;
  publishedTs: number | null;
  catalogId: number;
  url: string;
}

const CACHE_MS = 10 * 60_000;
const gAnn = globalThis as unknown as {
  __wg_announcements?: Map<number, { at: number; rows: BinanceAnnouncement[] }>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function findArticleArrays(value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    for (const item of value) findArticleArrays(item, out);
    return out;
  }
  const rec = asRecord(value);
  if (!rec) return out;
  if (typeof rec.title === "string" && rec.title.trim()) out.push(rec);
  for (const child of Object.values(rec)) findArticleArrays(child, out);
  return out;
}

function articleUrl(rec: Record<string, unknown>, catalogId: number): string {
  const direct = [rec.url, rec.link, rec.articleUrl].find((v) => typeof v === "string" && v.startsWith("http"));
  if (typeof direct === "string") return direct;
  const code = [rec.code, rec.articleCode, rec.id].find((v) => typeof v === "string" && /^[a-f0-9]{20,}$/i.test(v));
  if (typeof code === "string") return `https://www.binance.com/en/support/announcement/detail/${code}`;
  return `https://www.binance.com/en/support/announcement?c=${catalogId}`;
}

/**
 * Best-effort Binance announcement list from the same public CMS feed used by
 * Binance's announcement pages. It is not part of the signed trading API;
 * failures deliberately degrade to an empty list instead of breaking tools.
 */
export async function getBinanceAnnouncements(catalogId = 161, pageSize = 30): Promise<BinanceAnnouncement[]> {
  const cache = (gAnn.__wg_announcements ??= new Map());
  const hit = cache.get(catalogId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const safeSize = Math.max(1, Math.min(50, Math.floor(pageSize) || 30));
  const url = `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${catalogId}&pageNo=1&pageSize=${safeSize}`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", lang: "en" },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`announcement ${res.status}`);
    const payload: unknown = await res.json();
    const seen = new Set<string>();
    const rows: BinanceAnnouncement[] = [];
    for (const rec of findArticleArrays(payload)) {
      const title = String(rec.title).trim();
      const rawId = rec.id ?? rec.code ?? rec.articleId ?? title;
      const id = String(rawId);
      if (!title || seen.has(id)) continue;
      seen.add(id);
      const rawTs = rec.releaseDate ?? rec.publishDate ?? rec.publishedAt ?? rec.createTime;
      const tsMs = typeof rawTs === "number" ? rawTs : typeof rawTs === "string" ? Number(rawTs) : NaN;
      rows.push({
        id,
        title,
        publishedTs: Number.isFinite(tsMs) && tsMs > 0 ? Math.floor(tsMs / 1000) : null,
        catalogId,
        url: articleUrl(rec, catalogId),
      });
      if (rows.length >= safeSize) break;
    }
    rows.sort((a, b) => (b.publishedTs ?? 0) - (a.publishedTs ?? 0));
    cache.set(catalogId, { at: Date.now(), rows });
    return rows;
  } catch {
    return hit?.rows ?? [];
  }
}
