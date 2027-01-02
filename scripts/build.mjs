// Min. CREATIVE LOG — サイトを組み立てるスクリプト（GitHub Actionsで自動実行）
// content/ の作品データと images/ の画像から、_site/ に公開用のサイトを作ります。
import { fromNew } from "./chara-format.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "_site");
const CACHE = path.join(ROOT, ".cache", "img");
const SITE_URL = (process.env.SITE_URL || "https://min-illust.github.io").replace(/\/$/, "");
const BASE = (process.env.BASE_PATH || "").replace(/\/$/, ""); // "" か "/repo名"
const ADMIN_URL = "https://min-illust.netlify.app/admin/";

let sharp = null;
try { sharp = (await import("sharp")).default; } catch { console.warn("sharp なし：画像は圧縮せずにコピーします"); }

const readJSON = async (p, fb) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return fb; } };
const exists = async (p) => { try { await fs.access(p); return true; } catch { return false; } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = (d) => String(d || "").slice(0, 10);
const list = (v) => (Array.isArray(v) ? v : v ? String(v).split(/[,、]/) : [])
  .map((x) => (typeof x === "string" ? x : x && (x.src || x.url || x.image)) || "")
  .map((x) => String(x).trim()).filter(Boolean);
const isHttps = (u) => /^https:\/\//i.test(u);
// 画像パス：「/images/〜」と「https://min-illust.github.io/images/〜」のどちらでも images/〜 として読む
const imgRel = (src) => String(src || "").trim().replace(/^https?:\/\/min-illust\.github\.io\/images\//i, "images/").replace(/^\/+/, "");

// ---------- 画像 ----------
const imgDone = new Map();
async function processImage(src) {
  if (imgDone.has(src)) return imgDone.get(src);
  const rel = imgRel(src);
  const file = path.join(ROOT, rel);
  if (!rel.startsWith("images/") || !(await exists(file))) { console.warn("画像が見つかりません:", src); imgDone.set(src, null); return null; }
  const buf = await fs.readFile(file);
  const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12);
  const names = { full: `img/${hash}.webp`, thumb: `img/${hash}-t.webp`, og: `img/${hash}-og.jpg`, meta: `${hash}.json` };
  let meta = await readJSON(path.join(CACHE, names.meta), null);
  if (!meta || !(await exists(path.join(CACHE, path.basename(names.full))))) {
    await fs.mkdir(CACHE, { recursive: true });
    if (sharp) {
      const base = () => sharp(buf, { failOn: "none" }).rotate();
      const full = await base().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
      const thumb = await base().resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
      const og = await base().resize(1200, 630, { fit: "cover", position: "attention" }).jpeg({ quality: 82 }).toBuffer();
      await fs.writeFile(path.join(CACHE, path.basename(names.full)), full.data);
      await fs.writeFile(path.join(CACHE, path.basename(names.thumb)), thumb);
      await fs.writeFile(path.join(CACHE, path.basename(names.og)), og);
      meta = { w: full.info.width, h: full.info.height };
    } else {
      for (const k of ["full", "thumb", "og"]) await fs.writeFile(path.join(CACHE, path.basename(names[k])), buf);
      meta = { w: 0, h: 0 };
    }
    await fs.writeFile(path.join(CACHE, names.meta), JSON.stringify(meta));
  }
  await fs.mkdir(path.join(OUT, "img"), { recursive: true });
  for (const k of ["full", "thumb", "og"]) await fs.copyFile(path.join(CACHE, path.basename(names[k])), path.join(OUT, names[k]));
  const r = { src: `${BASE}/${names.full}`, thumb: `${BASE}/${names.thumb}`, og: `${SITE_URL}/${names.og}`, w: meta.w, h: meta.h };
  imgDone.set(src, r);
  return r;
}

// ---------- 曲・動画 ----------
async function resolveSunoShort(url) {
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(url, { redirect: "manual", signal: ctrl.signal, headers: { "user-agent": "Mozilla/5.0" } });
    clearTimeout(t);
    const loc = r.headers.get("location") || "";
    const m = loc.match(/\/song\/([0-9a-f-]{36})/i);
    return m ? m[1] : null;
  } catch { return null; }
}
async function parseMedia(url) {
  if (!isHttps(url)) return null;
  let u; try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtu.be" || host.endsWith("youtube.com") || host === "youtube-nocookie.com") {
    let id = null, vertical = false;
    if (host === "youtu.be") id = u.pathname.slice(1);
    else if (u.pathname.startsWith("/shorts/")) { id = u.pathname.split("/")[2]; vertical = true; }
    else if (u.pathname.startsWith("/embed/") || u.pathname.startsWith("/live/")) id = u.pathname.split("/")[2];
    else id = u.searchParams.get("v");
    id = (id || "").match(/^[\w-]{6,20}/)?.[0];
    if (id) return { type: "youtube", id, vertical, url, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  }
  if (host.endsWith("suno.com") || host === "suno.ai" || host === "app.suno.ai") {
    let id = u.pathname.match(/\/(?:song|embed)\/([0-9a-f-]{36})/i)?.[1] || null;
    if (!id && u.pathname.startsWith("/s/")) id = await resolveSunoShort(url);
    return { type: "suno", id, url };
  }
  return { type: "link", url };
}

// ---------- データ ----------
const site = Object.assign({ description: "", goatcounter: "", x_handle: "" }, await readJSON(path.join(ROOT, "content/site.json"), {}));
const gc = /^[a-z0-9-]{2,50}$/i.test(String(site.goatcounter || "").trim()) ? String(site.goatcounter).trim() : "";
const xh = String(site.x_handle || "").replace(/^@/, "").match(/^\w{1,15}$/)?.[0] || "";
const catFile = await readJSON(path.join(ROOT, "content/categories.json"), { categories: [] });

// ---------- キャラリンク集の作品（投稿との紐づけに先に使う） ----------
const CHARA_CATS = ["1:1ロールプレイ", "シミュレーション"];
const CHARA_GENRES = ["恋愛", "日常・現代", "ファンタジー", "BL", "その他"];
const isKyarapu = (u) => {
  try { const x = new URL(String(u).trim()); return x.protocol === "https:" && (x.hostname === "kyarapu.com" || x.hostname.endsWith(".kyarapu.com")); }
  catch { return false; }
};
const urlKey = (u) => { try { const x = new URL(String(u).trim()); return (x.hostname + x.pathname).replace(/\/+$/, "").toLowerCase(); } catch { return ""; } };
// ひらがな・カタカナ、全角・半角、スペースの違いを同じものとして扱う
const normName = (s) => String(s || "").normalize("NFKC").toLowerCase()
  .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60)).replace(/\s/g, "");
const uniqTags = (arr) => { const seen = new Set(), out = []; for (const t of arr) { const v = String(t || "").replace(/^#/, "").trim(); const k = normName(v); if (v && !seen.has(k)) { seen.add(k); out.push(v); } } return out; };

const charaDir = path.join(ROOT, "content/characters");
const charaFiles = (await exists(charaDir)) ? (await fs.readdir(charaDir)).filter((f) => f.endsWith(".json")) : [];
const works = []; // { id, f, raw, title, charas, keys, names }
for (const f of charaFiles) {
  const raw = fromNew(await readJSON(path.join(charaDir, f), null)); // 新しい形のデータは古い形に直して使う（scripts/chara-format.mjs）
  if (!raw || !raw.title || !day(raw.published)) { console.warn("読み込めないキャラ:", f); continue; }
  const title = String(raw.title).trim();
  works.push({
    id: f.replace(/\.json$/, "").replace(/[^\w-]/g, "-"), f, raw, title,
    hidden: String(raw.visibility || "").trim() === "非表示",
    charas: uniqTags(list(raw.charas)),
    keys: [raw.story, ...(Array.isArray(raw.stories_more) ? raw.stories_more.map((t) => t && t.url) : []), raw.talk, ...(Array.isArray(raw.talks) ? raw.talks.map((t) => t && t.url) : [])].filter((u) => u && isKyarapu(u)).map(urlKey),
    names: [title, ...list(raw.illust_tags)].map(normName).filter(Boolean),
  });
}
const KNOWN_CHARAS = new Set(works.flatMap((w) => w.charas.map(normName)));
// 投稿 → 作品：キャラぷのURLが同じ > 作品名（または別名）が同じ > 旧データのタグが作品名と同じ
function findWork(charapu, names, oldTags) {
  const k = charapu ? urlKey(charapu) : "";
  let w = k && works.find((x) => x.keys.includes(k));
  if (w) return w;
  const ns = names.map(normName).filter(Boolean);
  w = ns.length && works.find((x) => x.names.some((n) => ns.includes(n)));
  if (w) return w;
  const ts = oldTags.map(normName);
  return works.find((x) => x.names.some((n) => ts.includes(n))) || null;
}

// 分類（旧名も同じものとして扱う）
const ORIG_CATS = ["ORIGINAL", "オリジナル"];
const AI_CATS = ["AI CHARACTERS", "キャラぷ"];
const MUSIC_CATS = ["MUSIC & MV", "MV・音楽"];

const postDir = path.join(ROOT, "content/posts");
const files = (await exists(postDir)) ? (await fs.readdir(postDir)).filter((f) => f.endsWith(".json")) : [];
const posts = [];
for (const f of files) {
  const raw = await readJSON(path.join(postDir, f), null);
  if (!raw || !day(raw.date)) { console.warn("読み込めない作品:", f); continue; }
  const slug = f.replace(/\.json$/, "").replace(/[^\w-]/g, "-");
  // 画像は「画像だけ（文字列）」と「画像＋一言＋表紙」の両方に対応
  const rawImgs = Array.isArray(raw.images) ? raw.images : raw.images ? [raw.images] : raw.image ? [raw.image] : [];
  const images = [];
  let coverIdx = -1;
  for (const it of rawImgs) {
    const src = typeof it === "string" ? it : it && (it.src || it.url || it.image);
    if (!src) continue;
    const r = await processImage(String(src).trim());
    if (!r) continue;
    const obj = it && typeof it === "object";
    if (obj && it.cover && coverIdx < 0) coverIdx = images.length;
    images.push({ ...r, caption: obj ? String(it.caption || "").trim() : "", ownCharas: obj ? list(it.charas) : [], ownTags: obj ? list(it.tags) : [] });
  }
  // まとめて追加した画像は、1枚ずつの画像のあとに並べる。一言は「上から順に1行ずつ」、表紙は「何枚目か」
  const bulkCaps = String(raw.bulk_captions || "").split(/\r?\n/);
  const bulkTags = String(raw.bulk_tags || "").split(/\r?\n/);
  const bulkCharas = String(raw.bulk_charas || "").split(/\r?\n/);
  const bulkCover = parseInt(raw.bulk_cover, 10);
  let bi = 0;
  for (const src of list(raw.images_bulk)) {
    const n = bi++;
    const r = await processImage(src);
    if (!r || images.some((x) => x.src === r.src)) continue;
    if (coverIdx < 0 && bulkCover === n + 1) coverIdx = images.length;
    images.push({ ...r, caption: String(bulkCaps[n] || "").trim(), ownCharas: String(bulkCharas[n] || "").split(/[,、，]/), ownTags: String(bulkTags[n] || "").split(/[,、，]/) });
  }
  const media = [];
  for (const m of list(raw.media)) { const r = await parseMedia(m); if (r) media.push(r); }
  const title = String(raw.title || "").trim();
  const category = String(raw.category || "その他");
  const isOrig = ORIG_CATS.includes(category);
  const tags = uniqTags(list(raw.tags));
  const charapu = isHttps(String(raw.charapu || "").trim()) ? String(raw.charapu).trim() : "";
  const workSel = String(raw.work || "").trim(), workName = String(raw.work_name || "").trim();
  const w = isOrig ? null : findWork(charapu, [workSel, workName].filter(Boolean), tags);
  const work = w ? w.title : workSel || workName || (isOrig ? "オリジナル" : "");
  // コラボ：一緒に出ている作品（メインの作品以外）
  const coWorks = [];
  for (const n of list(raw.works_with)) { const cw = findWork("", [n], []); if (cw && (!w || cw.id !== w.id) && !coWorks.some((x) => x.id === cw.id)) coWorks.push({ id: cw.id, title: cw.title }); }
  if (isOrig) coWorks.length = 0;
  let charas = uniqTags([...list(raw.charas), ...list(raw.charas_any), ...list(raw.charas_free)]);
  if (!charas.length && w && w.charas.length === 1) charas = [w.charas[0]]; // 1人だけの作品はキャラ名を自動で
  // 旧データ：作品名・キャラ名がタグに入っている場合は、属性タグから外す
  const attr = uniqTags([...(coWorks.length ? ["コラボ"] : []), ...tags]).filter((t) => normName(t) !== normName(work) && !coWorks.some((x) => normName(x.title) === normName(t)) && !charas.some((c) => normName(c) === normName(t)) && !(w && w.names.includes(normName(t))));
  // 画像ごと：キャラ（空なら投稿のキャラ名）と、属性タグ（投稿全体のタグ＋その画像のタグ）
  // コラボ相手のキャラは、画像ごとにキャラを選んでいても全部の画像に付ける。
  // 画像のタグにキャラ名（登録済みのキャラ）が入っていたら、タグではなくキャラとして扱う。
  const partners = uniqTags(list(raw.charas_any));
  for (const im of images) {
    const own = uniqTags(im.ownCharas);
    const tagCh = uniqTags(im.ownTags).filter((t) => KNOWN_CHARAS.has(normName(t)));
    im.ownTags = uniqTags(im.ownTags).filter((t) => !KNOWN_CHARAS.has(normName(t)));
    const mine = uniqTags([...own, ...tagCh]);
    im.charas = mine.length ? uniqTags([...mine, ...partners]) : charas;
    im.tags = uniqTags([...attr, ...im.ownTags]).filter((t) => !im.charas.some((c) => normName(c) === normName(t)) && normName(t) !== normName(work));
    delete im.ownCharas; delete im.ownTags;
  }
  const allCharas = uniqTags([...charas, ...images.flatMap((im) => im.charas)]);
  const allAttrs = uniqTags([...attr, ...images.flatMap((im) => im.tags)]);
  const [, mm, dd] = day(raw.date).split("-");
  posts.push({
    slug, title, date: day(raw.date),
    label: (isOrig ? charas[0] || "オリジナル" : work || charas[0] || attr[0]) || `${+mm}/${+dd}の作品`, // 表示名は作品名・キャラ名（タイトルは管理用でサイトには出さない）
    category, images, media, coverIdx: coverIdx < 0 ? 0 : coverIdx,
    music: MUSIC_CATS.includes(category) || (!images.length && media.length > 0), // 曲・動画の投稿（新着やカードに♪）
    comment: String(raw.comment || ""),
    work, workId: w ? w.id : "", coWorks, charas: allCharas,
    tags: uniqTags([work, ...coWorks.map((x) => x.title), ...allCharas, ...allAttrs]), // 表示するタグ：作品名 → キャラ名 → 属性の順
    attrs: attr,
    unmatched: !w && !isOrig && (workSel || AI_CATS.includes(category)) ? (workSel || workName || "（作品名なし）") : "",
    charapu, pickup: !!raw.pickup,
    url: `${BASE}/w/${slug}/`,
  });
}
posts.sort((a, b) => b.date.localeCompare(a.date) || b.slug.localeCompare(a.slug));

const catNames = [...new Set([...(catFile.categories || []).map((c) => String(c.name || "").trim()).filter(Boolean), ...posts.map((p) => p.category)])];
const catSub = Object.fromEntries((catFile.categories || []).map((c) => [String(c.name || "").trim(), String(c.sub || "")]));
const catDesc = Object.fromEntries((catFile.categories || []).map((c) => [String(c.name || "").trim(), String(c.description || "")]));
const coverOf = (p) => p.images[p.coverIdx]?.thumb || p.images[0]?.thumb || p.media.find((m) => m.thumb)?.thumb || "";
const categories = catNames.map((name) => {
  const ps = posts.filter((p) => p.category === name);
  return { name, sub: catSub[name] || "", description: catDesc[name] || "", count: ps.length, cover: ps.map(coverOf).find(Boolean) || "", music: MUSIC_CATS.includes(name) };
}).filter((c) => c.count > 0 || catDesc[c.name] !== undefined);

// ---------- 非表示の作品のイラストは CREATIVE LOG に出さない ----------
{
  const hiddenIds = new Set(works.filter((w) => w.hidden).map((w) => w.id));
  for (let i = posts.length - 1; i >= 0; i--) {
    const p = posts[i];
    if (p.workId && hiddenIds.has(p.workId)) { posts.splice(i, 1); continue; }
    if (p.coWorks.some((x) => hiddenIds.has(x.id))) {
      const hid = p.coWorks.filter((x) => hiddenIds.has(x.id)).map((x) => normName(x.title));
      p.coWorks = p.coWorks.filter((x) => !hiddenIds.has(x.id));
      p.tags = p.tags.filter((t) => !hid.includes(normName(t)));
    }
  }
}

// ---------- 書き出し ----------
await fs.mkdir(path.join(OUT, "data"), { recursive: true });

const template = await fs.readFile(path.join(ROOT, "site/app.html"), "utf8");
const siteTitle = "Min. CREATIVE LOG";
const defaultOg = posts.find((p) => p.images[0])?.images[0].og || "";
function page({ title, desc, url, og, post }) {
  const head = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="${post ? "article" : "website"}">`,
    `<meta property="og:site_name" content="${siteTitle}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    og ? `<meta property="og:image" content="${esc(og)}">` : "",
    `<meta name="twitter:card" content="${og ? "summary_large_image" : "summary"}">`,
    xh ? `<meta name="twitter:site" content="@${xh}">` : "",
  ].filter(Boolean).join("\n");
  const boot = `<script>window.__BOOT=${JSON.stringify({ base: BASE, site: SITE_URL, post: post || null, x: xh, admin: ADMIN_URL }).replace(/</g, "\\u003c")};</script>`;
  const analytics = gc ? `<script data-goatcounter="https://${gc}.goatcounter.com/count" data-goatcounter-settings='{"no_onload":true}' async src="https://gc.zgo.at/count.js"></script>` : "";
  return template.replace("<!--HEAD-->", head).replace("<!--BOOT-->", boot + analytics).replaceAll("__BASE__", BASE);
}

await fs.writeFile(path.join(OUT, "index.html"), page({ title: siteTitle, desc: site.description || "Min.のイラストアーカイブ", url: `${SITE_URL}/`, og: defaultOg }));
for (const p of posts) {
  const dir = path.join(OUT, "w", p.slug);
  await fs.mkdir(dir, { recursive: true });
  const desc = (p.comment || `${p.category}｜${p.tags.map((t) => "#" + t).join(" ")}`).replace(/\s+/g, " ").slice(0, 120);
  await fs.writeFile(path.join(dir, "index.html"), page({ title: `${p.label}｜${siteTitle}`, desc, url: `${SITE_URL}/w/${p.slug}/`, og: (p.images[p.coverIdx] || p.images[0])?.og || defaultOg, post: p.slug }));
}

// ---------- キャラリンク集（/chara/・キャラぷに貼る用） ----------
// キャラぷ以外へのリンクは出さない。イラストは ILLUST LOG の作品から自動で紐づけ（リンクはせず画像だけ）。
// サムネ：正方形に切り抜き（顔が入りやすいよう注目領域を優先）
const thumbDone = new Map();
async function charaThumb(src) {
  if (!src) return "";
  if (thumbDone.has(src)) return thumbDone.get(src);
  const rel = imgRel(src);
  const file = path.join(ROOT, rel);
  if (!rel.startsWith("images/") || !(await exists(file))) { console.warn("キャラのサムネが見つかりません:", src); thumbDone.set(src, ""); return ""; }
  const buf = await fs.readFile(file);
  const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12);
  const name = sharp ? `img/c-${hash}.webp` : `img/c-${hash}${path.extname(rel) || ".jpg"}`;
  const cached = path.join(CACHE, path.basename(name));
  if (!(await exists(cached))) {
    await fs.mkdir(CACHE, { recursive: true });
    if (sharp) {
      const out = await sharp(buf).rotate().resize({ width: 480, height: 480, fit: "cover", position: sharp.strategy.attention }).webp({ quality: 80 }).toBuffer();
      await fs.writeFile(cached, out);
    } else await fs.writeFile(cached, buf);
  }
  await fs.mkdir(path.join(OUT, "img"), { recursive: true });
  await fs.copyFile(cached, path.join(OUT, name));
  const r = `${BASE}/${name}`;
  thumbDone.set(src, r);
  return r;
}

const characters = [];
for (const w of works) {
  const { raw, f } = w;
  const story = isKyarapu(raw.story || "") ? String(raw.story).trim() : "";
  const talk1 = isKyarapu(raw.talk || "") ? String(raw.talk).trim() : "";
  if (raw.story && !story) console.warn("キャラぷ以外のURLなので外しました:", f, raw.story);
  if (raw.talk && !talk1) console.warn("キャラぷ以外のURLなので外しました:", f, raw.talk);
  // トーク：キャラごと（talks）＋1つだけのトーク（talk）。1人だけの作品はキャラ名を自動で付ける
  const talks = [];
  for (const t of Array.isArray(raw.talks) ? raw.talks : []) {
    const url = String((t && t.url) || "").trim();
    if (!isKyarapu(url)) { if (url) console.warn("キャラぷ以外のURLなので外しました:", f, url); continue; }
    if (!talks.some((x) => x.url === url)) talks.push({ name: String((t && t.name) || "").trim(), url, early: !!(t && t.early) });
  }
  if (talk1 && !talks.some((x) => x.url === talk1)) talks.unshift({ name: w.charas.length === 1 ? w.charas[0] : "", url: talk1, early: !!raw.talk_early });
  // ストーリー：1つ目（story）＋2つ目から（stories_more）
  // 先行公開・サイト限定のときは、ストーリー・トークごとのチェックで「どれが特別か」を選べる（チェックなし＝全部）
  const isEarlyW = ["先行公開", "サイト限定"].includes(String(raw.visibility || "").trim());
  const stories = story ? [{ name: String(raw.story_name || "").trim(), url: story, early: isEarlyW && !!raw.story_early }] : [];
  for (const t of Array.isArray(raw.stories_more) ? raw.stories_more : []) {
    const url = String((t && t.url) || "").trim();
    if (!isKyarapu(url)) { if (url) console.warn("キャラぷ以外のURLなので外しました:", f, url); continue; }
    if (!stories.some((x) => x.url === url)) stories.push({ name: String((t && t.name) || "").trim(), url, early: isEarlyW && !!(t && t.early) });
  }
  const story1 = stories[0] ? stories[0].url : "";
  const talk = talks[0] ? talks[0].url : "";
  if (!isEarlyW) talks.forEach((t) => { t.early = false; });
  const genres = list(raw.genres).filter((g) => CHARA_GENRES.includes(g));
  const updates = (Array.isArray(raw.updates) ? raw.updates : [])
    .map((u) => ({ date: day(u && u.date), text: String((u && u.text) || "").trim() }))
    .filter((u) => u.date && u.text).sort((a, b) => b.date.localeCompare(a.date));
  const illusts = [];
  for (const p of posts) if (p.workId === w.id || p.coWorks.some((x) => x.id === w.id)) {
    const ws = [...(p.workId ? [{ id: p.workId, title: p.work }] : []), ...p.coWorks]; // コラボ絵は両方の作品に出す
    for (const im of p.images) illusts.push({ src: im.src, thumb: im.thumb, title: im.caption || p.label, date: p.date, charas: im.charas, tags: im.tags, works: ws.length > 1 ? ws : undefined });
  }
  // タグ：作品名 → 登場キャラ名 → 属性（旧データで作品名・キャラ名がタグにあっても二重にしない）
  const attr = uniqTags(list(raw.tags)).filter((t) => normName(t) !== normName(w.title) && !w.charas.some((c) => normName(c) === normName(t)));
  characters.push({
    id: w.id,
    title: w.title,
    category: CHARA_CATS.includes(raw.category) ? raw.category : CHARA_CATS[0],
    genres: genres.length ? genres : ["その他"],
    tagline: String(raw.tagline || "").trim(),
    synopsis: String(raw.synopsis || "").trim(),
    // キャラプロフィール：空の項目は出さない。誕生日は「月/日」に読み替える（「3/14」「3月14日」「03-14」など）
    profiles: (Array.isArray(raw.profiles) ? raw.profiles : []).map((pf) => {
      const bt = String((pf && pf.birthday) || "").normalize("NFKC").trim();
      const m = bt.match(/(\d{1,2})\s*[\/月\-.]\s*(\d{1,2})/);
      const items = (Array.isArray(pf && pf.items) ? pf.items : []).map((it) => ({ label: String((it && it.label) || "").trim(), value: String((it && it.value) || "").trim() })).filter((it) => it.label && it.value);
      return { name: String((pf && pf.name) || "").trim(), birthday: bt, bm: m ? +m[1] : 0, bd: m ? +m[2] : 0, items };
    }).filter((pf) => pf.name && (pf.birthday || pf.items.length)),
    charas: w.charas,
    tags: uniqTags([w.title, ...w.charas, ...attr]),
    featured: !!raw.featured,
    visibility: ["サイト限定", "先行公開", "非表示"].includes(String(raw.visibility || "").trim()) ? String(raw.visibility).trim() : "通常",
    releasePlan: String(raw.visibility || "").trim() === "先行公開" ? String(raw.release_plan || "").trim() : "",
    // 先行公開するのはどれか：ストーリー・各トークのチェック。どれにもチェックがなければ全部が先行公開
    earlyStory: stories.some((x) => x.early),
    // 紹介動画（YouTube）・テーマ曲（Suno）：作品ページでその場で再生する
    video: await (async () => {
      const u = String(raw.intro_video || "").trim();
      // R2に置いた動画ファイル（チャンネル名などが出ない）
      if (/^https:\/\/k\.minillust\.com\/.+\.(mp4|webm|mov|m4v)$/i.test(u)) {
        const p = raw.intro_video_poster ? await processImage(raw.intro_video_poster) : null;
        return { type: "file", src: u, poster: p ? p.src : "" };
      }
      const m = await parseMedia(u);
      return m && m.type === "youtube" ? { type: "youtube", id: m.id, vertical: m.vertical, thumb: m.thumb } : null;
    })(),
    song: await (async () => { const m = await parseMedia(String(raw.theme_song || "").trim()); return m && m.type === "suno" ? { id: m.id, url: m.url } : null; })(),
    remake: !!raw.remake,
    published: day(raw.published),
    thumb: await charaThumb(raw.thumb),
    story: story1, stories, talk, talks, updates, illusts,
  });
}
characters.sort((a, b) => b.published.localeCompare(a.published) || b.id.localeCompare(a.id));

{
  const tpl = await fs.readFile(path.join(ROOT, "site/chara.html"), "utf8");
  const ctitle = "Min. | Characters";
  const cdesc = "Min.がキャラぷで公開しているキャラクターの一覧";
  const abs = (u) => (u ? SITE_URL + u.replace(BASE, "") : "");
  const cog = characters.find((c) => c.thumb)?.thumb;
  const headOf = ({ title, desc, url, og }) => [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    og ? `<meta property="og:image" content="${esc(og)}">` : "",
  ].filter(Boolean).join("\n");
  const analytics = gc ? `<script data-goatcounter="https://${gc}.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>` : "";
  const bootOf = (data) => `<script>window.__CHARA=${JSON.stringify({ updated: new Date().toISOString(), base: BASE, categories: CHARA_CATS, genres: CHARA_GENRES, ...data }).replace(/</g, "\\u003c")};</script>` + analytics;

  // 最新データ（ページが古く覚えられていても、開くたびにこちらを読む）
  await fs.mkdir(path.join(OUT, "data"), { recursive: true });
  const listed = characters.filter((c) => c.visibility !== "非表示");
  // コラボ相手のキャラ名の候補：全作品のキャラ名を重複なしで（同じキャラを複数作品に出すと管理画面がエラーになるため）
  {
    const names = [...new Set(characters.flatMap((c) => c.charas || []).map((n) => String(n).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
    const file = path.join(ROOT, "content/chara_names.json");
    const next = JSON.stringify({ names }, null, 2) + "\n";
    const prev = await fs.readFile(file, "utf8").catch(() => "");
    if (prev !== next) await fs.writeFile(file, next);
  }
  // 今後の予定：日付・時期の判定は見たときの日付で行うので、ここでは材料だけ渡す
  const schedRaw = await fs.readFile(path.join(ROOT, "content/schedule.json"), "utf8").then(JSON.parse).catch(() => ({}));
  const ymd = (v) => { const m = String(v || "").match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : ""; };
  const schedule = [];
  for (const it of Array.isArray(schedRaw.items) ? schedRaw.items : []) {
    const text = String((it && it.text) || "").trim();
    if (!text) continue;
    const w = it.work ? characters.find((c) => c.title === String(it.work).trim()) : null;
    const showWork = w && w.visibility !== "非表示";
    schedule.push({ text, date: ymd(it.date), period: String(it.period || "時期未定").trim(), added: ymd(it.added), work: showWork ? { id: w.id, title: w.title } : null });
  }
  // 先行公開の「一般公開の予定」から日付が読めるものも入れる（例：12/15、11/27 21時頃）
  for (const c of listed) {
    if (c.visibility !== "先行公開" || !c.releasePlan) continue;
    const m = c.releasePlan.match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/);
    if (!m) continue;
    const base = new Date((c.published || new Date().toISOString().slice(0, 10)) + "T00:00:00+09:00");
    let y = base.getFullYear();
    const mm = +m[1], dd = +m[2];
    if (mm < base.getMonth() + 1 - 6) y++; // 年をまたぐ予定（12月に公開して1月に一般公開など）
    schedule.push({ text: "キャラぷで一般公開", date: `${y}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`, period: "", added: "", note: c.releasePlan, work: { id: c.id, title: c.title } });
  }
  await fs.writeFile(path.join(OUT, "data/chara.json"), JSON.stringify({ updated: new Date().toISOString(), characters: listed, schedule }));

  // 一覧ページ（/chara/）
  await fs.mkdir(path.join(OUT, "chara"), { recursive: true });
  await fs.writeFile(path.join(OUT, "chara/index.html"),
    tpl.replace("<!--HEAD-->", headOf({ title: ctitle, desc: cdesc, url: `${SITE_URL}/chara/`, og: abs(cog) }))
      .replace("<!--BOOT-->", bootOf({ characters: listed })));

  // 作品ごとのページ（/chara/w/作品ID/・その作品だけを表示。キャラぷの作品ページに貼る用）
  for (const c of characters) {
    const hidden = c.visibility === "非表示";
    const dir = path.join(OUT, "chara", "w", c.id);
    await fs.mkdir(dir, { recursive: true });
    const desc = (c.tagline || `${c.category}｜${c.genres.join(" / ")}`).replace(/\s+/g, " ").slice(0, 120);
    await fs.writeFile(path.join(dir, "index.html"),
      tpl.replace("<!--HEAD-->", (hidden ? `<meta name="robots" content="noindex,nofollow">\n` : "") + headOf({ title: `${c.title}｜Min.`, desc, url: `${SITE_URL}/chara/w/${c.id}/`, og: abs(c.thumb || c.illusts[0]?.thumb) }))
        .replace("<!--BOOT-->", bootOf({ single: c.id, characters: hidden ? [...listed, c] : listed })));  // 「同じタグの作品」用に一覧に出る作品を渡す（非表示の作品は自分だけ）
  }
  console.log(`キャラリンク集：${characters.length} 作品（作品ページ ${characters.length} 件）／イラスト紐づけ ${characters.reduce((n, c) => n + c.illusts.length, 0)} 枚`);
}

// ---------- ILLUST LOG：作品ごとのまとめ ----------
// キャラぷの作品は作品単位（シミュも1つ）。オリジナルはキャラ名ごと（名前なしは「オリジナル」）。それ以外は作品名（MVは曲名）。
const origFile = await readJSON(path.join(ROOT, "content/originals.json"), { covers: [] });
const origCovers = new Map();
for (const c of origFile.covers || []) { const n = normName(c && c.name); if (n && c.image) origCovers.set(n, await charaThumb(c.image)); }
const groupMap = new Map();
const addToGroup = (p, key, name) => {
  let g = groupMap.get(key);
  if (!g) groupMap.set(key, g = { key, name, updated: p.date, first: p.date, cover: "", cats: [], posts: [], pics: 0, charapu: "" });
  g.posts.push(p.slug);
  g.pics += p.images.length;
  g.first = p.date;                    // いちばん古い投稿の日付（NEW/UPの判定用）
  const cv = coverOf(p); if (cv) g.cover = cv; // 表紙はいちばん古い投稿の表紙で固定（下で上書きあり）
  if (!g.charapu && p.charapu) g.charapu = p.charapu;
  if (!g.cats.includes(p.category)) g.cats.push(p.category);
};
for (const p of posts) { // posts は新しい順
  let key, name;
  if (p.workId) { key = `w:${p.workId}`; name = p.work; }
  else if (ORIG_CATS.includes(p.category)) { key = `o:${normName(p.charas[0] || "")}`; name = p.charas[0] || "オリジナル"; }
  else if (p.work) { key = `n:${normName(p.work)}`; name = p.work; }
  else if (p.attrs[0]) { key = `t:${normName(p.attrs[0])}`; name = p.attrs[0]; }
  else { key = `c:${p.category}`; name = p.category; }
  p.group = key;
  addToGroup(p, key, name);
  for (const cw of p.coWorks) addToGroup(p, `w:${cw.id}`, cw.title); // コラボ：もう一方の作品のページにも並べる
}
for (const g of groupMap.values()) {
  if (g.key.startsWith("w:")) { const c = characters.find((x) => `w:${x.id}` === g.key); if (c && c.thumb) g.cover = c.thumb; if (c) { g.story = c.story; g.talks = c.talks; } }      // キャラぷ：キャラリンク集の顔・ストーリー・トーク
  if (g.key.startsWith("o:")) { const cv = origCovers.get(normName(g.name)); if (cv) g.cover = cv; }                                  // オリジナル：専用の表紙
}
const groups = [...groupMap.values()].sort((a, b) => b.updated.localeCompare(a.updated));
await fs.writeFile(path.join(OUT, "data/site.json"), JSON.stringify({ updated: new Date().toISOString(), categories, posts, groups }));
console.log(`作品まとめ：${groups.length} 件`);

// ---------- 自分用：作品名のチェック（/check/・どこからもリンクしない） ----------
{
  const lev = (a, b) => { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
  const suggest = (name) => { const n = normName(name); let best = null;
    for (const w of works) { const dist = lev(n, normName(w.title)); if (!best || dist < best.dist) best = { title: w.title, dist }; }
    return best && best.dist <= Math.max(2, Math.ceil(n.length * 0.3)) ? best.title : ""; };
  const bad = posts.filter((p) => p.unmatched);
  const noIll = characters.filter((c) => !c.illusts.length);
  // リクエストの数（1時間ごとに GitHub Actions が GoatCounter から集めて content/requests.json に保存）
  const reqFile = await readJSON(path.join(ROOT, "content/requests.json"), null);
  const reqRows = new Map();
  for (const r of Object.values((reqFile && reqFile.counts) || {})) {
    const row = reqRows.get(r.title) || { title: r.title, story: 0, talk: 0, illust: 0 };
    row[r.type] = (row[r.type] || 0) + r.count; reqRows.set(r.title, row);
  }
  const reqList = [...reqRows.values()].sort((a, b) => (b.story + b.talk + b.illust) - (a.story + a.talk + a.illust) || a.title.localeCompare(b.title, "ja"));
  // 「最後に確認した時刻」は GitHub から直接読んで出す（数が変わらない回はファイルを書き換えないので、ここで分かるようにする）
  const REPO = "min-illust/min-illust.github.io";
  const reqCheckedHTML = `<p class="reqchk"><small>最後に確認した時刻：<b id="reqChecked">読み込み中…</b><br>だいたい1時間ごとに自動で確認します（GitHubが混んでいると数時間あくこともあります）。数が変わっていなければ上の表と時刻はそのままです。</small></p>
<p><a class="reqbtn" href="https://github.com/${REPO}/actions/workflows/requests.yml" target="_blank" rel="noopener">今すぐ確認する</a><br><small>開いたページの右にある「Run workflow」→ 緑の「Run workflow」を押すと、1〜2分で集計して、増えていればこのページも数分後に更新されます。</small></p>
<script>fetch("https://api.github.com/repos/${REPO}/actions/workflows/requests.yml/runs?per_page=10").then(r=>r.json()).then(j=>{const r=(j.workflow_runs||[]).find(x=>x.status==="completed"&&x.conclusion==="success");const e=document.getElementById("reqChecked");if(!r){e.textContent="まだありません";return}const d=new Date(r.updated_at);const m=Math.round((Date.now()-d)/60000);e.textContent=d.toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})+"（"+(m<60?m+"分前":Math.floor(m/60)+"時間"+(m%60)+"分前")+"）";const run=(j.workflow_runs||[])[0];if(run&&run.status!=="completed")e.textContent+="　※いま確認中…"}).catch(()=>{document.getElementById("reqChecked").textContent="読み込めませんでした"})</script>`;
  const cell = (n) => n ? `<b>${n}</b>` : `<span style="opacity:.35">0</span>`;
  const reqHTML = !reqFile ? `<p><small>まだ集計していません（GoatCounterのAPIキーを設定すると、1時間ごとに自動で集まります）。</small></p>`
    : reqList.length ? `<table><tr><th>作品</th><th>ストーリー版</th><th>トーク版</th><th>イラスト</th></tr>${reqList.map((r) => `<tr><td>${esc(r.title)}</td><td>${cell(r.story)}</td><td>${cell(r.talk)}</td><td>${cell(r.illust)}</td></tr>`).join("")}</table><p><small>押した人の数です（同じ人が同じボタンを何度押しても1回）。<br>数が最後に増えた（変わった）のは ${esc(new Date(reqFile.updated).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }))}。</small></p>${reqCheckedHTML}`
    : `<p class="ok">まだリクエストはありません</p>`;
  const order = { "非表示": 0, "先行公開": 1, "サイト限定": 2 };
  const special = characters.filter((c) => c.visibility !== "通常").sort((a, b) => order[a.visibility] - order[b.visibility] || b.published.localeCompare(a.published));
  const row = (p) => { const s = suggest(p.unmatched); return `<tr><td>${esc(p.date)}</td><td>${esc(p.label)}</td><td><b>${esc(p.unmatched)}</b></td><td>${s ? `もしかして「${esc(s)}」？` : "似た作品なし（まだ登録していない？）"}</td></tr>`; };
  const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>作品名チェック</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:20px 16px 48px;max-width:760px;margin-inline:auto;line-height:1.6;background:#f6f4ef;color:#141312}h1{font-size:22px}h2{font-size:16px;margin-top:28px;border-bottom:2px solid #141312}table{width:100%;border-collapse:collapse;font-size:13px}td,th{border-bottom:1px solid #ccc;padding:6px 4px;text-align:left;vertical-align:top}.ok{color:#1a7f37;font-weight:700}small{color:#666}.reqbtn{display:inline-block;margin:4px 0;padding:8px 16px;border-radius:999px;background:#141312;color:#fff;text-decoration:none;font-weight:700;font-size:14px}@media(prefers-color-scheme:dark){body{background:#121110;color:#efece4}h2{border-color:#efece4}td,th{border-color:#444}small{color:#aaa}.ok{color:#5fd07d}.reqbtn{background:#efece4;color:#141312}}</style>
<h1>作品名チェック（自分用）</h1><p><small>${esc(new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }))} 時点。作品名の結びつき、公開の範囲が特別な作品（非表示・先行公開・サイト限定）のURL、イラストがまだない作品の確認用です。このページはどこからもリンクしていません。</small></p><p><a class="reqbtn" href="https://min-illust.netlify.app/admin/" target="_blank" rel="noopener">管理画面のホーム</a> <a class="reqbtn" href="https://min-illust.github.io/sozai/" target="_blank" rel="noopener">キャラぷ用素材の一覧</a></p>
<h2>リクエスト</h2>${reqHTML}
<h2>結びついていないイラスト投稿（${bad.length}件）</h2>${bad.length ? `<table><tr><th>日付</th><th>投稿</th><th>入力した作品名</th><th>候補</th></tr>${bad.map(row).join("")}</table><p><small>直し方：投稿の「キャラぷの作品」を一覧から選び直すか、作品名をキャラ（リンク集）と同じにする。キャラぷのURLを入れても結びつきます。</small></p>` : `<p class="ok">すべて結びついています</p>`}
<h2>公開の範囲が「通常」以外の作品（${special.length}件）</h2>${special.length ? `<table><tr><th>範囲</th><th>作品</th><th>公開日</th><th>作品ページ</th></tr>${special.map((c) => `<tr><td><b>${["先行公開", "サイト限定"].includes(c.visibility) && (c.earlyStory || c.talks.some((t) => t.early)) ? [...c.stories.filter((t) => t.early).map((t, i) => `ストーリー${t.name ? `（${t.name}）` : c.stories.length > 1 ? `（${c.stories.indexOf(t) + 1}つ目）` : ""}`), ...c.talks.filter((t) => t.early).map((t) => `トーク${t.name ? `（${t.name}）` : ""}`)].filter(Boolean).join("・") + "だけ" : ""}${esc(c.visibility)}</b>${c.remake ? "<br><small>リメイク予定</small>" : ""}${c.releasePlan ? `<br><small>${esc(c.releasePlan)} 一般公開予定</small>` : ""}</td><td>${esc(c.title)}</td><td>${esc(c.published)}</td><td><a href="${esc(SITE_URL)}/chara/w/${esc(c.id)}/" target="_blank" rel="noopener">開く</a> <button onclick="navigator.clipboard.writeText('${esc(SITE_URL)}/chara/w/${esc(c.id)}/').then(()=>this.textContent='コピー済み')">URLをコピー</button></td></tr>`).join("")}</table><p><small>非表示の作品は、このURLを知っている人だけが見られます。公開するときは、管理画面で公開の範囲を変え、公開日を実際に公開する日にしてください。</small></p>` : `<p class="ok">なし</p>`}
<h2>イラストがまだない作品（${noIll.length}件）</h2>${noIll.length ? `<table>${noIll.map((c) => `<tr><td>${esc(c.published)}</td><td>${esc(c.title)}</td></tr>`).join("")}</table>` : `<p class="ok">なし</p>`}
</html>`;
  await fs.mkdir(path.join(OUT, "check"), { recursive: true });
  await fs.writeFile(path.join(OUT, "check/index.html"), html);
  // 管理画面のホーム用（同じ内容をデータで）
  const earlyLabel = (c) => ["先行公開", "サイト限定"].includes(c.visibility) && (c.earlyStory || c.talks.some((t) => t.early)) ? [...c.stories.filter((t) => t.early).map((t) => `ストーリー${t.name ? `（${t.name}）` : c.stories.length > 1 ? `（${c.stories.indexOf(t) + 1}つ目）` : ""}`), ...c.talks.filter((t) => t.early).map((t) => `トーク${t.name ? `（${t.name}）` : ""}`)].filter(Boolean).join("・") + "だけ" : "";
  await fs.writeFile(path.join(OUT, "check/data.json"), JSON.stringify({
    built: new Date().toISOString(),
    requests: reqFile ? { updated: reqFile.updated, rows: reqList } : null,
    special: special.map((c) => ({ id: c.id, title: c.title, visibility: c.visibility, part: earlyLabel(c), remake: !!c.remake, releasePlan: c.releasePlan || "", published: c.published, url: `${SITE_URL}/chara/w/${c.id}/`, thumb: !c.thumb ? "" : /^https?:/.test(c.thumb) ? c.thumb : SITE_URL + c.thumb.replace(BASE, "") })),
    unmatched: bad.map((p) => ({ date: p.date, label: p.label, name: p.unmatched, suggest: suggest(p.unmatched) })),
    noIllust: noIll.map((c) => ({ title: c.title, published: c.published })),
  }));
  console.log(`作品名チェック：結びついていない投稿 ${bad.length} 件`);
}

// 管理画面はNetlify側へ案内（ログインの仕組みがNetlifyのため）
await fs.mkdir(path.join(OUT, "admin"), { recursive: true });
await fs.writeFile(path.join(OUT, "admin/index.html"), `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${ADMIN_URL}"><a href="${ADMIN_URL}">管理画面へ</a>`);
// Netlifyの管理画面で画像を確認できるよう、元の画像を /images/ に置く（サイト本体は軽くした img/ を使う）
// 公開するサイトを軽く保つため、管理画面の確認用には小さくした画像を同じファイル名で置く（元画像は公開しない）
if (await exists(path.join(ROOT, "images"))) {
  await fs.mkdir(path.join(OUT, "images"), { recursive: true });
  const cacheDir = path.join(ROOT, ".cache/admin-img");
  await fs.mkdir(cacheDir, { recursive: true });
  for (const name of await fs.readdir(path.join(ROOT, "images"))) {
    const src = path.join(ROOT, "images", name), dest = path.join(OUT, "images", name);
    if (!(await fs.stat(src)).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    if (!sharp || ![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) { await fs.copyFile(src, dest); continue; }
    const buf = await fs.readFile(src);
    const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16);
    const cached = path.join(cacheDir, hash + ext);
    if (!(await exists(cached))) {
      try {
        let im = sharp(buf, { failOn: "none" }).rotate().resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true });
        im = ext === ".png" ? im.png({ compressionLevel: 9, palette: true }) : ext === ".webp" ? im.webp({ quality: 70 }) : im.jpeg({ quality: 72, mozjpeg: true });
        await fs.writeFile(cached, await im.toBuffer());
      } catch { await fs.copyFile(src, cached); }
    }
    await fs.copyFile(cached, dest);
  }
}

// 自分用：透かしツール（/tool/・どこからもリンクしない）
await fs.mkdir(path.join(OUT, "tool"), { recursive: true });
await fs.copyFile(path.join(ROOT, "site/tool.html"), path.join(OUT, "tool/index.html"));
await fs.copyFile(path.join(ROOT, "site/sign.png"), path.join(OUT, "tool/sign.png"));
// 管理画面のホーム（/kanri/）と道具：動画を上げる・文章メーカー・差分の表示内容
for (const [src, dir] of [["index.html", ""], ["upload.html", "upload"], ["text.html", "text"], ["sabun.html", "sabun"]]) {
  await fs.mkdir(path.join(OUT, "kanri", dir), { recursive: true });
  await fs.copyFile(path.join(ROOT, "site/kanri", src), path.join(OUT, "kanri", dir, "index.html"));
}

// AI学習用クローラーへのお断り
const aiBots = ["GPTBot", "ChatGPT-User", "OAI-SearchBot", "CCBot", "Google-Extended", "anthropic-ai", "ClaudeBot", "Claude-Web", "PerplexityBot", "Bytespider", "Applebot-Extended", "meta-externalagent", "FacebookBot", "cohere-ai", "Diffbot", "ImagesiftBot", "Omgilibot", "Timpibot", "img2dataset", "Amazonbot"];
await fs.writeFile(path.join(OUT, "robots.txt"), aiBots.map((b) => `User-agent: ${b}\nDisallow: /`).join("\n\n") + `\n\nUser-agent: *\nDisallow: /admin/\nDisallow: /images/\nDisallow: /check/\nDisallow: /tool/\nDisallow: /k/\nDisallow: /sozai/\nDisallow: /kanri/\nAllow: /\n`);
await fs.writeFile(path.join(OUT, ".nojekyll"), "");
await fs.writeFile(path.join(OUT, "404.html"), `<!doctype html><meta charset="utf-8"><title>ページが見つかりません</title><meta http-equiv="refresh" content="3;url=${BASE}/"><p style="font-family:sans-serif;padding:24px">ページが見つかりませんでした。トップに戻ります…</p>`);

console.log(`完了：作品 ${posts.length} 件／分類 ${categories.length} 件／画像 ${[...imgDone.values()].filter(Boolean).length} 枚`);
