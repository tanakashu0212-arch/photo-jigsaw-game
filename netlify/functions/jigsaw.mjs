// 写真ジグソーのランキング（Netlify Functions + Netlify Blobs）
// ピース数ごとに、完成までの時間が速い順。1人1件、ピース数ごとの自己ベストだけを残す。
// GET  /api/jigsaw?count=48&id=<プレイヤーID>           … そのピース数の上位50人と自分の順位
// POST /api/jigsaw {id, name, count, ms, moves}         … 記録を送る（自己ベストのときだけ保存）
// POST /api/jigsaw {id, name, nameOnly:true}            … 名前だけ変える
import { getStore } from "@netlify/blobs";

const ID_RE = /^[A-Za-z0-9-]{16,64}$/;
const COUNTS = ["12", "24", "48", "80", "120"];
const MAX_MS = 24 * 60 * 60 * 1000; // 24時間

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

export default async (req) => {
  const store = getStore({ name: "photo-jigsaw-scores", consistency: "strong" });

  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    const me = q.get("id") || "";
    const count = q.get("count") || "48";
    if (!COUNTS.includes(count)) return json({ error: "bad_count" }, 400);
    const { blobs } = await store.list();
    const all = (await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })))).filter(Boolean);
    const list = all
      .filter((r) => r.best && r.best[count])
      .map((r) => ({ id: r.id, name: r.name, ms: r.best[count].ms, moves: r.best[count].moves, at: r.best[count].at }))
      .sort((a, b) => a.ms - b.ms || a.at - b.at); // 速い順、同タイムなら先に出した人が上
    const myIndex = list.findIndex((r) => r.id === me);
    const rows = list.slice(0, 50).map((r) => ({ name: r.name, ms: r.ms, moves: r.moves, me: r.id === me }));
    return json({ rows, total: list.length, myRank: myIndex >= 0 ? myIndex + 1 : 0 });
  }

  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
    const id = String(body.id || "");
    const name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 12);
    if (!ID_RE.test(id)) return json({ error: "bad_id" }, 400);
    if (!name) return json({ error: "no_name" }, 400);

    const cur = await store.get(id, { type: "json" });

    if (body.nameOnly) {
      if (cur && cur.name !== name) await store.setJSON(id, { ...cur, name });
      return json({ ok: true, updated: false });
    }

    const count = String(body.count || "");
    const ms = Number(body.ms), moves = Number(body.moves);
    if (!COUNTS.includes(count)) return json({ error: "bad_count" }, 400);
    // ありえない速さ（1ピースあたり0.25秒未満）や手数ははじく
    if (!Number.isInteger(ms) || ms < Number(count) * 250 || ms > MAX_MS) return json({ error: "bad_time" }, 400);
    if (!Number.isInteger(moves) || moves < 1 || moves > 100000) return json({ error: "bad_moves" }, 400);

    const best = { ...((cur && cur.best) || {}) };
    if (best[count] && best[count].ms <= ms) {
      if (cur.name !== name) await store.setJSON(id, { ...cur, name });
      return json({ ok: true, updated: false });
    }
    best[count] = { ms, moves, at: Date.now() };
    await store.setJSON(id, { id, name, best });
    return json({ ok: true, updated: true });
  }

  return json({ error: "method_not_allowed" }, 405);
};

export const config = { path: "/api/jigsaw" };
