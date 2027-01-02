// 管理画面で保存されたデータを、使いやすい形に整える（ビルドの前に動かす。変わったファイルはそのまま保存される）
// 1. 投稿：「画像（まとめて追加）」の画像を、1枚ずつの「画像」の欄に振り分ける（キャラ・タグ・一言を1枚ずつ付けられるように）
// 2. 作品：登場キャラ（cast）の名前を charas にも写す（投稿の「キャラ名」の候補に使うため）
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const s = (v) => String(v ?? "").trim();
const lines = (v) => String(v ?? "").split(/\r?\n/);
const splitList = (v) => s(v).split(/[,、，]/).map((x) => x.trim()).filter(Boolean);
let changed = [];

async function eachJSON(dir, fn) {
  const d = path.join(ROOT, dir);
  let files = [];
  try { files = (await fs.readdir(d)).filter((f) => f.endsWith(".json")); } catch { return; }
  for (const f of files) {
    const p = path.join(d, f);
    const text = await fs.readFile(p, "utf8");
    let raw; try { raw = JSON.parse(text); } catch { continue; }
    const out = fn(raw, f);
    if (!out) continue;
    const next = JSON.stringify(out, null, 2) + "\n";
    if (next !== text) { await fs.writeFile(p, next); changed.push(`${dir}/${f}`); }
  }
}

// 1. 投稿
await eachJSON("content/posts", (raw) => {
  const bulk = Array.isArray(raw.images_bulk) ? raw.images_bulk.filter((x) => s(typeof x === "string" ? x : x && x.src)) : [];
  const hasOld = ["bulk_captions", "bulk_charas", "bulk_tags", "bulk_cover"].some((k) => k in raw);
  if (!bulk.length && !hasOld && !("images_bulk" in raw)) return null;
  const caps = lines(raw.bulk_captions), chs = lines(raw.bulk_charas), tgs = lines(raw.bulk_tags);
  const coverN = parseInt(raw.bulk_cover, 10);
  const images = Array.isArray(raw.images) ? raw.images.slice() : [];
  bulk.forEach((b, i) => {
    const src = s(typeof b === "string" ? b : b.src);
    if (images.some((x) => s(typeof x === "string" ? x : x && x.src) === src)) return; // すでに1枚ずつの欄にある画像は入れない
    const it = { src };
    if (s(caps[i])) it.caption = s(caps[i]);
    if (coverN === i + 1) it.cover = true;
    if (splitList(chs[i]).length) it.charas = splitList(chs[i]);
    if (splitList(tgs[i]).length) it.tags = splitList(tgs[i]);
    images.push(it);
  });
  const out = { ...raw, images };
  for (const k of ["images_bulk", "bulk_captions", "bulk_charas", "bulk_tags", "bulk_cover"]) delete out[k];
  if (!out.images.length) delete out.images;
  return out;
});

// 2. 作品
await eachJSON("content/characters", (raw) => {
  if (!Array.isArray(raw.cast)) return null;
  const names = raw.cast.map((c) => s(c && c.name)).filter(Boolean);
  if (JSON.stringify(names) === JSON.stringify(raw.charas || [])) return null;
  return { ...raw, charas: names };
});

console.log(changed.length ? `整えたファイル：\n${changed.join("\n")}` : "整えるファイルはありませんでした");
