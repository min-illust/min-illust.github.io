// キャラぷ用素材（表情・スチル）のページと画像を作る（scripts/build.mjs のあとに動かす）
// 出力：_site/sozai/（素材ページ）と _r2/<作品>/<キャラ>-<素材>.webp（R2に上げる画像）
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "_site/sozai"); // 素材ページ
const R2 = path.join(ROOT, "_r2");          // R2（https://k.minillust.com/）に上げる画像
const BASE = "https://k.minillust.com"; // 画像URLの頭（Cloudflare R2。旧URL https://min-illust.github.io/k/ も当面そのまま使えます）
const ADMIN = "https://min-illust.netlify.app/admin/edit/";
const MAX = 1200;

let sharp = null;
try { sharp = (await import("sharp")).default; } catch { console.warn("sharp がないので画像はそのままコピーします"); }

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ok = (s, max) => new RegExp(`^[a-z]{1,${max}}$`).test(String(s || ""));

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });
await fs.rm(R2, { recursive: true, force: true });
await fs.mkdir(R2, { recursive: true });
const cacheDir = path.join(ROOT, ".cache/sozai");
await fs.mkdir(cacheDir, { recursive: true });

// 画像を WebP・長い辺1200pxまで にして出す（同じ画像は前回の結果を使う）
async function putImage(src, dest) {
  const buf = await fs.readFile(src);
  const key = crypto.createHash("sha1").update(buf).digest("hex");
  const cached = path.join(cacheDir, key + ".webp");
  try { await fs.copyFile(cached, dest); return true; } catch {}
  if (sharp) {
    await sharp(buf).rotate().resize({ width: MAX, height: MAX, fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toFile(cached);
    await fs.copyFile(cached, dest);
  } else {
    await fs.writeFile(dest, buf);
  }
  return true;
}

// ── 作品を読む ──
const dir = path.join(ROOT, "content/sozai");
const files = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json"));
const works = [];
for (const f of files) {
  let raw;
  try { raw = JSON.parse(await fs.readFile(path.join(dir, f), "utf8")); } catch (e) { console.warn("読めませんでした:", f, e.message); continue; }
  const code = String(raw.code || "").trim();
  const title = String(raw.title || "").trim() || code;
  const problems = [];
  if (!ok(code, 12)) { console.warn("作品の呼び名が英字ではないので飛ばしました:", f); continue; }
  const charas = [];
  const used = new Map();
  for (const c of Array.isArray(raw.charas) ? raw.charas : []) {
    const cname = String((c && c.name) || "").trim();
    const ccode = String((c && c.code) || "").trim();
    if (ccode && !ok(ccode, 12)) { problems.push(`${cname}：キャラの呼び名は英字の小文字だけにしてください`); continue; }
    const items = [];
    for (const it of Array.isArray(c && c.items) ? c.items : []) {
      const icode = String((it && it.code) || "").trim();
      const name = String((it && it.name) || "").trim() || icode;
      if (!ok(icode, 16)) { problems.push(`${cname}「${name}」：素材の呼び名は英字の小文字だけにしてください`); continue; }
      const file = (ccode ? `${ccode}-` : "") + icode + ".webp";
      const url = `${BASE}/${code}/${file}`;
      if (used.has(file)) { problems.push(`「${used.get(file)}」と「${cname} ${name}」が同じURL（${file}）になっています。呼び名を変えてください`); continue; }
      const img = String((it && it.image) || "").trim().replace(/^\/+/, "");
      let has = false;
      if (img) {
        try {
          await fs.mkdir(path.join(R2, code), { recursive: true });
          has = await putImage(path.join(ROOT, img), path.join(R2, code, file));
        } catch (e) { problems.push(`${cname}「${name}」：画像が見つかりません（${img}）`); }
      } else problems.push(`${cname}「${name}」：画像がまだ入っていません`);
      used.set(file, `${cname} ${name}`);
      items.push({ name, code: icode, kind: String((it && it.kind) || "表情"), when: String((it && it.when) || "").trim(), memo: String((it && it.memo) || "").trim(), file, url, has });
    }
    charas.push({ name: cname, code: ccode, items });
  }
  works.push({ title, code, memo: String(raw.memo || "").trim(), charas, problems });
}
works.sort((a, b) => a.title.localeCompare(b.title, "ja"));

// ── プロンプト用の文 ──
const promptFor = (c) => {
  const lines = [];
  const kinds = ["表情", "スチル", "その他"];
  for (const k of kinds) {
    const its = c.items.filter((i) => i.has && (i.kind === k || (k === "その他" && !kinds.slice(0, 2).includes(i.kind))));
    if (!its.length) continue;
    lines.push(`【${c.name ? c.name + "の" : ""}${k === "その他" ? "画像" : k + "画像"}】`);
    for (const i of its) lines.push(`${i.when || i.name}：![](${i.url})`);
    lines.push("");
  }
  return lines.join("\n").trim();
};

// ── ページの見た目 ──
const head = (title) => `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noimageindex">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Zen+Kaku+Gothic+New:wght@500;700;900&display=swap" rel="stylesheet">
<style>
:root{--ink:#0e0e0e;--paper:#f1ebdd;--red:#e5281e;--yellow:#f5d90a;--muted:#8a8475}
*{box-sizing:border-box}body{margin:0;background:var(--ink);color:var(--paper);font-family:"Zen Kaku Gothic New",sans-serif;-webkit-text-size-adjust:100%}
a{color:inherit}
header{padding:18px 16px 10px;border-bottom:3px solid var(--red)}
.brand{font-family:Anton,sans-serif;font-size:28px;letter-spacing:.02em;line-height:1}.brand small{display:block;font-family:"Zen Kaku Gothic New";font-size:11px;color:var(--yellow);letter-spacing:.1em;margin-top:4px}
.back{display:inline-block;font-size:12px;margin-bottom:8px;color:var(--muted);text-decoration:none}
main{padding:14px 16px 60px;max-width:980px;margin:0 auto}
h1{font-size:20px;margin:6px 0 2px}h1 code{font-size:12px;color:var(--yellow);font-family:monospace;margin-left:6px}
h2{font-family:Anton,sans-serif;font-weight:400;font-size:22px;margin:26px 0 8px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}h2 small{font-family:"Zen Kaku Gothic New";font-size:12px;color:var(--yellow)}
.btn{display:inline-flex;align-items:center;gap:6px;border:2px solid var(--paper);background:transparent;color:var(--paper);font:inherit;font-size:12px;font-weight:700;padding:6px 12px;border-radius:999px;cursor:pointer;text-decoration:none}
.btn.y{background:var(--yellow);color:var(--ink);border-color:var(--yellow)}.btn.done{background:var(--paper);color:var(--ink)}
.bar{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.warn{background:#3a1512;border:2px solid var(--red);padding:8px 12px;font-size:12px;line-height:1.7;margin:10px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.card{background:var(--paper);color:var(--ink);padding:6px 6px 8px;box-shadow:3px 3px 0 var(--red);display:flex;flex-direction:column;min-width:0}
.card .ph{aspect-ratio:1;background:#ddd6c6 center/contain no-repeat;border:2px solid var(--ink);display:block}
.card .ph.none{display:grid;place-items:center;font-size:11px;color:var(--muted)}
.card b{font-size:14px;margin-top:6px}.card .k{font-size:10px;font-weight:900;background:var(--ink);color:var(--yellow);padding:1px 6px;align-self:flex-start;margin-top:4px}
.card .w{font-size:11px;color:#555;margin-top:3px;line-height:1.4}
.card .u{font-family:monospace;font-size:10px;word-break:break-all;color:#333;margin:5px 0;line-height:1.35}
.card .cb{display:flex;flex-wrap:wrap;gap:5px;margin-top:auto}.card .btn{border-color:var(--ink);color:var(--ink);padding:4px 10px;font-size:11px}.card .btn.y2{background:var(--ink);color:var(--yellow)}.card .btn.done{background:var(--ink);color:var(--paper)}
textarea{width:100%;min-height:80px;resize:vertical;background:#1b1a18;color:var(--paper);border:2px solid #3b3934;padding:10px;font-family:monospace;font-size:12px;line-height:1.6}
.list a.work{display:flex;gap:12px;align-items:center;background:var(--paper);color:var(--ink);text-decoration:none;padding:8px;margin:10px 0;box-shadow:3px 3px 0 var(--red)}
.list img{width:64px;height:64px;object-fit:cover;border:2px solid var(--ink);flex:0 0 auto;background:#ddd6c6}
.list b{font-size:15px;display:block}.list small{font-size:11px;color:#555}
.note{font-size:12px;color:var(--muted);line-height:1.7}
img{-webkit-user-drag:none}
</style></head><body>`;

const copyJS = `<script>
document.addEventListener("click",async e=>{const b=e.target.closest("[data-copy]");if(!b)return;
  let t=b.dataset.copy;if(t.startsWith("#"))t=document.querySelector(t).value;
  try{await navigator.clipboard.writeText(t)}catch{const a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();document.execCommand("copy");a.remove()}
  const o=b.textContent;b.classList.add("done");b.textContent="コピーしました";setTimeout(()=>{b.classList.remove("done");b.textContent=o},1400)});
</script>`;

// ── 作品ページ ──
for (const w of works) {
  const all = w.charas.map(promptFor).filter(Boolean).join("\n\n");
  let body = `${head(`${w.title}｜キャラぷ用素材`)}
<header><a class="back" href="../">← 素材の一覧</a><div class="brand">SOZAI<small>キャラぷ用素材</small></div></header><main>
<h1>${esc(w.title)}<code>/${esc(w.code)}/</code></h1>
<div class="bar"><a class="btn" href="${ADMIN}#/collections/sozai/entries/${esc(w.code)}" target="_blank" rel="noopener">管理画面で編集</a></div>
${w.memo ? `<p class="note">${esc(w.memo).replace(/\n/g, "<br>")}</p>` : ""}
${w.problems.length ? `<div class="warn">${w.problems.map(esc).join("<br>")}</div>` : ""}
${w.charas.length > 1 && all ? `<h2>ALL<small>全員分のプロンプト用の文</small></h2><textarea id="p-all" rows="${all.split("\n").length + 1}" readonly>${esc(all)}</textarea><div class="bar"><button class="btn y" data-copy="#p-all">全員分をコピー</button></div>` : ""}`;
  w.charas.forEach((c, ci) => {
    const p = promptFor(c);
    body += `<h2>${esc(c.name || "キャラ")}<small>${c.code ? esc(c.code) + "・" : ""}${c.items.length}枚</small></h2>
<div class="grid">${c.items.map((i) => `<div class="card">
  ${i.has ? `<a class="ph" href="${esc(i.url)}" target="_blank" rel="noopener" style="background-image:url('${esc(i.url)}')"></a>` : `<span class="ph none">画像なし</span>`}
  <b>${esc(i.name)}</b><span class="k">${esc(i.kind)}</span>
  ${i.when ? `<span class="w">${esc(i.when)}</span>` : ""}${i.memo ? `<span class="w">📝 ${esc(i.memo)}</span>` : ""}
  <span class="u">${esc(i.url)}</span>
  <span class="cb"><button class="btn y2" data-copy="![](${esc(i.url)})">表示用をコピー</button><button class="btn" data-copy="${esc(i.url)}">URLだけ</button></span></div>`).join("")}</div>
${p ? `<p class="note" style="margin-top:14px">プロンプト用の文（${esc(c.name || "このキャラ")}）</p><textarea id="p-${ci}" rows="${p.split("\n").length + 1}" readonly>${esc(p)}</textarea><div class="bar"><button class="btn y" data-copy="#p-${ci}">${esc(c.name || "")}の分をコピー</button></div>` : ""}`;
  });
  body += `<p class="note" style="margin-top:28px">画像は登録してから3〜5分で表示されるようになります。呼び名を変えるとURLも変わるので、キャラぷのプロンプトも直してください。</p></main>${copyJS}</body></html>`;
  await fs.mkdir(path.join(OUT, w.code), { recursive: true });
  await fs.writeFile(path.join(OUT, w.code, "index.html"), body);
}

// ── 一覧ページ ──
const thumb = (w) => { for (const c of w.charas) for (const i of c.items) if (i.has) return i.url; return ""; };
const count = (w) => w.charas.reduce((n, c) => n + c.items.length, 0);
await fs.writeFile(path.join(OUT, "index.html"), `${head("キャラぷ用素材")}
<header><div class="brand">SOZAI<small>キャラぷ用素材（表情・スチル）</small></div></header><main>
<div class="bar"><a class="btn y" href="${ADMIN}#/collections/sozai" target="_blank" rel="noopener">素材の管理画面</a></div>
<div class="list">${works.length ? works.map((w) => `<a class="work" href="${esc(w.code)}/">${thumb(w) ? `<img src="${esc(thumb(w))}" alt="">` : `<img alt="">`}<span><b>${esc(w.title)}</b><small>/${esc(w.code)}/・${w.charas.length}人・${count(w)}枚${w.problems.length ? "・⚠️ 直すところあり" : ""}</small></span></a>`).join("") : `<p class="note">まだ作品がありません。管理画面の「キャラぷ用素材」から追加してください。</p>`}</div>
<p class="note">このページは検索には出ません。画像URLはキャラぷのプロンプトに「![](URL)」の形で入れると表示されます。</p>
</main></body></html>`);
console.log(`素材：${works.length}作品・${works.reduce((n, w) => n + count(w), 0)}枚`);
