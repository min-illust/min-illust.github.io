// 作品（キャラ）データの形の変換
// 新しい形（2027-01〜）：cast（登場キャラ＋プロフィール）・story_links・talk_links（URLごとに限定・先行・一般公開の予定）
// 古い形：charas・profiles・story/stories_more・talk/talks・visibility（サイト限定/先行公開）・release_plan
// build.mjs は古い形で読むので、新しい形のファイルは fromNew() で古い形に直してから使う。

const s = (v) => String(v ?? "").trim();
const arr = (v) => (Array.isArray(v) ? v : []);

export const isNewFormat = (raw) => raw && (Array.isArray(raw.story_links) || Array.isArray(raw.talk_links) || Array.isArray(raw.cast));

// 新しい形 → 古い形（ビルド用。ファイルは書き換えない）
export function fromNew(raw) {
  if (!isNewFormat(raw)) return raw;
  const out = { ...raw };
  const cast = arr(raw.cast).filter((c) => c && s(c.name));
  out.charas = cast.map((c) => s(c.name));
  out.profiles = cast
    .filter((c) => c.profile && (s(c.profile.birthday) || arr(c.profile.items).some((it) => it && s(it.value))))
    .map((c) => ({ name: s(c.profile.display_name) || s(c.name), birthday: s(c.profile.birthday), items: arr(c.profile.items) }));
  out.tagline = "";

  const links = [...arr(raw.story_links).map((l) => ({ ...l, kind: "story" })), ...arr(raw.talk_links).map((l) => ({ ...l, kind: "talk" }))].filter((l) => l && s(l.url));
  const anyEarly = links.some((l) => l.early), anyLimited = links.some((l) => l.limited);
  out.visibility = s(raw.visibility) === "非表示" ? "非表示" : anyEarly ? "先行公開" : anyLimited ? "サイト限定" : "通常";
  // 印を付けるURL：先行公開の作品なら先行にチェックしたもの、サイト限定なら限定にチェックしたもの
  const pick = (l) => (out.visibility === "先行公開" ? !!l.early : out.visibility === "サイト限定" ? !!l.limited : false);
  // 全部のURLにチェック → 作品まるごと（個別の印は出さない）
  const all = links.length > 0 && links.every(pick);
  const flag = (l) => !all && pick(l);
  const rel = links.find((l) => l.early && s(l.release));
  out.release_plan = rel ? s(rel.release) : "";

  const st = arr(raw.story_links).filter((l) => l && s(l.url));
  out.story = st[0] ? s(st[0].url) : "";
  out.story_name = st[0] ? s(st[0].name) : "";
  out.story_early = st[0] ? flag(st[0]) : false;
  out.stories_more = st.slice(1).map((l) => ({ name: s(l.name), url: s(l.url), early: flag(l) }));
  const tk = arr(raw.talk_links).filter((l) => l && s(l.url));
  out.talk = "";
  out.talk_early = false;
  out.talks = tk.map((l) => ({ name: s(l.name) || (tk.length === 1 && cast.length === 1 ? s(cast[0].name) : ""), url: s(l.url), early: flag(l) }));
  return out;
}

// 古い形 → 新しい形（1回だけの移し替え用）
export function toNew(raw) {
  if (isNewFormat(raw)) return raw;
  const vis = s(raw.visibility);
  const special = vis === "サイト限定" || vis === "先行公開";
  const oldLinks = [];
  if (s(raw.story)) oldLinks.push({ kind: "story", name: s(raw.story_name), url: s(raw.story), f: !!raw.story_early });
  for (const l of arr(raw.stories_more)) if (l && s(l.url)) oldLinks.push({ kind: "story", name: s(l.name), url: s(l.url), f: !!l.early });
  if (s(raw.talk)) oldLinks.push({ kind: "talk", name: "", url: s(raw.talk), f: !!raw.talk_early });
  for (const l of arr(raw.talks)) if (l && s(l.url) && !oldLinks.some((x) => x.url === s(l.url))) oldLinks.push({ kind: "talk", name: s(l.name), url: s(l.url), f: !!l.early });
  const anyFlag = oldLinks.some((l) => l.f);
  const mk = (l) => {
    const on = special && (anyFlag ? l.f : true);
    const o = { name: l.name, url: l.url, limited: vis === "サイト限定" && on, early: vis === "先行公開" && on };
    o.release = o.early ? s(raw.release_plan) : "";
    return o;
  };
  // 登場キャラ：名前の順は charas、プロフィールは同じ名前のものをくっつける
  // 「大原 望」「柳 周（やなぎ あまね）」のように、スペースや読み仮名が違っても同じキャラとしてくっつける
  const norm = (v) => s(v).replace(/[（(][^）)]*[）)]\s*$/, "").normalize("NFKC").replace(/\s/g, "").toLowerCase();
  const profs = arr(raw.profiles).filter((p) => p && s(p.name));
  const names = [...arr(raw.charas).map(s).filter(Boolean)];
  for (const p of profs) if (!names.some((n) => norm(n) === norm(p.name))) names.push(s(p.name));
  const cast = names.map((n) => {
    const p = profs.find((x) => norm(x.name) === norm(n));
    if (!p) return { name: n };
    const profile = { birthday: s(p.birthday), items: arr(p.items) };
    if (s(p.name) !== n) profile.display_name = s(p.name);
    return { name: n, profile };
  });

  const out = {};
  // 並び順（管理画面と同じ順）
  for (const k of ["title", "published", "category", "genres"]) if (k in raw) out[k] = raw[k];
  out.synopsis = s(raw.synopsis) || s(raw.tagline);
  out.cast = cast;
  out.charas = names;
  out.story_links = oldLinks.filter((l) => l.kind === "story").map(mk);
  out.talk_links = oldLinks.filter((l) => l.kind === "talk").map(mk);
  out.visibility = vis === "非表示" ? "非表示" : "通常";
  const drop = new Set(["tagline", "synopsis", "profiles", "charas", "story", "story_name", "story_early", "stories_more", "talk", "talk_early", "talks", "visibility", "release_plan", "early_target"]);
  for (const [k, v] of Object.entries(raw)) if (!(k in out) && !drop.has(k)) out[k] = v;
  return out;
}
