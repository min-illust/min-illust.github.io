// Min. の素材置き場（R2：minillust-k）の受け付け係
// 合言葉（UPLOAD_KEY）を知っている人だけが、画像・動画を上げたり一覧を見たりできます。
// 見る側（キャラぷ・サイト）は https://k.minillust.com/ から直接読むので、ここは通りません。
const ALLOW = ["https://min-illust.netlify.app", "https://min-illust.github.io"];

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOW.includes(origin) ? origin : ALLOW[0],
      "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "X-Key, Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });

    // 合言葉の確認
    const key = req.headers.get("X-Key") || "";
    if (!env.UPLOAD_KEY || key !== env.UPLOAD_KEY) return json({ ok: false, error: "合言葉が違います" }, 401);

    const url = new URL(req.url);
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, ""));

    // 一覧：GET /list?prefix=v/
    if (req.method === "GET" && name === "list") {
      const prefix = url.searchParams.get("prefix") || "";
      const out = [];
      let cursor;
      do {
        const r = await env.BUCKET.list({ prefix, cursor, limit: 1000 });
        for (const o of r.objects) out.push({ key: o.key, size: o.size, uploaded: o.uploaded });
        cursor = r.truncated ? r.cursor : undefined;
      } while (cursor && out.length < 5000);
      return json({ ok: true, items: out });
    }

    // 名前は英数字・ハイフン・アンダーバー・ドット・スラッシュだけ（URLが崩れないように）
    if (!/^[a-z0-9][a-z0-9_.\/-]*\.[a-z0-9]+$/.test(name) || name.includes("..")) return json({ ok: false, error: "名前は英小文字・数字・ハイフンだけにしてください" }, 400);

    if (req.method === "PUT") {
      await env.BUCKET.put(name, req.body, {
        httpMetadata: { contentType: req.headers.get("Content-Type") || "application/octet-stream", cacheControl: "public, max-age=3600" },
      });
      return json({ ok: true, key: name, url: "https://k.minillust.com/" + name });
    }
    if (req.method === "DELETE") {
      await env.BUCKET.delete(name);
      return json({ ok: true, key: name });
    }
    return json({ ok: false, error: "使えない操作です" }, 405);
  },
};
