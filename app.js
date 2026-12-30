const $ = (id) => document.getElementById(id);

const params = new URLSearchParams(location.search);
let papers = [];
let texts = {};
let editable = false; // 로컬 서버일 때만 true. 정적으로 배포하면 읽기 전용이 된다.
let query = params.get("q") || "";
let activeTag = params.get("tag") || "";
let listMode = params.get("view") === "list";
let entries = []; // 대화상자에 열린 논문들: { id?, file?, fieldset }

async function load() {
  const get = (url) => fetch(url, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  });
  [papers, texts] = await Promise.all([get("papers.json"), get("search.json"), loadNotes()]);
  if (activeTag && !papers.some((p) => p.tags.includes(activeTag))) activeTag = "";
  render();
}

/* ---------- 보기와 검색 ---------- */

// "약칭 · 설명"이나 "약칭: 설명"인 제목은 둘로 나눠 크기를 달리해 보여 준다.
function splitTitle(title) {
  const at = title.match(/ [·|–—-] |: /);
  return at ? [title.slice(0, at.index).trim(), title.slice(at.index + at[0].length).trim()] : [title, ""];
}

// 부제 없이 긴 제목은 글자를 줄여 여러 줄로 싣는다.
const sizeOf = (name) => (name.length > 14 ? "long" : "");

// 학회 이름에 연도가 이미 있으면 다시 붙이지 않는다.
function published(p) {
  if (!p.venue || !p.year || p.venue.includes(p.year)) return p.venue || p.year;
  return p.venue + (/\d/.test(p.venue) ? ", " : " ") + p.year;
}

function words() {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

// 내 노트가 있으면 옆에 노트를 쓸 수 있는 읽기 화면으로 연다.
const readHref = (p) => (notes ? `read.html?id=${p.id}` : `papers/${p.id}/index.html`);
const bodyText = (p) => [noteText(p.id), texts[p.id]].filter(Boolean).join(" ");

function metaText(p) {
  return [p.title, p.authors, p.venue, p.year, p.note, ...p.tags].join(" ").toLowerCase();
}

function highlight(text, terms) {
  const out = [];
  const lower = text.toLowerCase();
  let pos = 0;
  while (pos < text.length) {
    let start = -1;
    let length = 0;
    for (const term of terms) {
      const i = lower.indexOf(term, pos);
      if (i >= 0 && (start < 0 || i < start || (i === start && term.length > length))) {
        start = i;
        length = term.length;
      }
    }
    if (start < 0) break;
    out.push(text.slice(pos, start), el("mark", {}, text.slice(start, start + length)));
    pos = start + length;
  }
  out.push(text.slice(pos));
  return out;
}

function snippet(p, terms) {
  const meta = metaText(p);
  const term = terms.find((t) => !meta.includes(t));
  if (!term) return null;
  const text = bodyText(p);
  const at = text.toLowerCase().indexOf(term);
  const from = Math.max(0, at - 50);
  const to = at + term.length + 90;
  return el("p", { className: "snippet" },
    from ? "…" : "", ...highlight(text.slice(from, to), terms), to < text.length ? "…" : "");
}

function tagCounts() {
  const counts = new Map();
  for (const p of papers) for (const t of p.tags) counts.set(t, (counts.get(t) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"));
}

function setFilter(changes) {
  if ("query" in changes) query = changes.query;
  if ("tag" in changes) activeTag = changes.tag;
  if ("list" in changes) listMode = changes.list;
  const next = new URLSearchParams();
  if (query) next.set("q", query);
  if (activeTag) next.set("tag", activeTag);
  if (listMode) next.set("view", "list");
  history.replaceState(null, "", next.size ? `?${next}` : location.pathname);
  render();
}

// 둘러볼 때는 책장, 찾을 때는 본문 일부까지 보이는 목록을 쓴다.
function render() {
  const list = listMode || query || activeTag;
  $("listview").hidden = !list;
  $("shelves").hidden = !!list;
  $("feature").hidden = !!list || !papers.length;
  $("view").textContent = list ? "책장 보기" : "목록 보기";
  $("view").hidden = false;
  if (list) renderList(); else renderShelves();
  showMotion();
}

/* ---------- 책장 ---------- */

// 책마다 바탕만 세 가지(잉크, 옅은 색지, 흰 종이)로 바꿔 인쇄한다.
const PRINTS = [
  (ink) => [ink, "#fff"],
  (ink) => [`color-mix(in srgb, ${ink} 24%, #fff)`, `color-mix(in srgb, ${ink}, #000 28%)`],
  (ink) => ["#fcfdfc", ink],
];

const inkOf = (name) => inkIn(papers, name);

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}

// 가리킨 책의 소개를 선반 위에 크게 보여 준다. 처음에는 가장 최근 책이 나온다.
function feature(p, ink) {
  const [name, sub] = splitTitle(p.title);
  $("feature").style.setProperty("--ink-now", ink);
  $("feature").replaceChildren(
    el("p", { className: `name ${sizeOf(name)}` }, name),
    el("div", { className: "about" }, sub && el("p", { className: "sub" }, sub), el("p", {}, p.note),
      openQuestions(p.id) ? el("p", { className: "asks" }, `안 풀린 의문 ${openQuestions(p.id)}개`) : null));
}

function makeSpine(p, ink, print) {
  const h = hash(p.id);
  const [name, sub] = splitTitle(p.title);
  const [cloth, foil] = PRINTS[print](ink);
  const spine = el("button", { type: "button", className: "spine", "aria-label": `${p.title} 펼치기` },
    el("span", { className: "s-text" }, el("b", { className: sizeOf(name) }, name), sub && el("span", { className: "s-sub" }, sub)),
    el("i", {}, p.year));
  // 본문이 길수록 두꺼운 책이 된다.
  spine.style.setProperty("--w", `${Math.round(58 + Math.max(0, Math.min(30, ((texts[p.id] || "").length - 3000) / 80)))}px`);
  spine.style.setProperty("--h", `${308 + (h % 5) * 8}px`);
  spine.style.setProperty("--cloth", cloth);
  spine.style.setProperty("--foil", foil);
  spine.style.setProperty("--ink-now", ink);
  spine.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") feature(p, ink); });
  spine.addEventListener("focus", () => feature(p, ink));
  spine.addEventListener("click", () => openBook(p, spine));
  spine.dataset.id = p.id;
  markSpine(spine, p);
  return spine;
}

// 노트를 쓴 책에는 책갈피 끈이 보이고, 안 풀린 의문이 있으면 끈이 노랗다.
function markSpine(node, p) {
  node.classList.toggle("noted", !!noteText(p.id));
  node.classList.toggle("asking", openQuestions(p.id) > 0);
  if (node !== tome) {
    const left = openQuestions(p.id);
    node.setAttribute("aria-label", `${p.title} 펼치기${left ? `, 안 풀린 의문 ${left}개` : noteText(p.id) ? ", 노트 있음" : ""}`);
  }
}

function renderShelves() {
  const shelves = new Map();
  for (const p of papers) shelves.set(shelfOf(p), [...(shelves.get(shelfOf(p)) || []), p]);
  const ordered = [...shelves].sort((a, b) => (a[0] === NO_TAG) - (b[0] === NO_TAG) || b[1].length - a[1].length);
  if (papers.length) feature(papers[0], inkOf(shelfOf(papers[0])));
  $("shelves").replaceChildren(...(ordered.length
    ? ordered.map(([name, books]) => el("section", { className: "shelf" },
        el("h2", {}, name, el("small", {}, `${books.length}권`)),
        el("ul", {}, ...books.map((p, i) => el("li", {}, makeSpine(p, inkOf(name), (books.length - 1 - i) % PRINTS.length))))))
    : [el("section", { className: "shelf" }, el("ul", {}, el("li", { className: "none" }, editable
        ? "책장이 비어 있습니다. 정리한 HTML 파일을 이 창에 끌어다 놓으면 첫 책이 꽂힙니다."
        : "아직 꽂힌 책이 없습니다.")))]));
  leanBooks();
}

// 세 권 넘게 꽂힌 분야는 마지막 책을 옆 책에 기대어 둔다. 줄이 바뀌어 기댈 책이 없으면 세워 둔다.
const LEAN = 4;
function leanBooks() {
  for (const ul of document.querySelectorAll(".shelf ul")) {
    const last = ul.lastElementChild;
    last.classList.remove("lean");
    if (ul.children.length < 3) continue;
    last.classList.add("lean");
    if (last.offsetTop !== last.previousElementSibling.offsetTop) last.classList.remove("lean");
  }
}
addEventListener("resize", leanBooks);

/* ---------- 책 꺼내어 펼치기 ---------- */

let book = null; // { p, spine }
let turning = false;
const tome = $("tome");
const part = (name) => tome.querySelector(`.t-${name}`);
// 기기에서 애니메이션을 껐으면 따르되, 방문자가 이 사이트에서만 켤 수 있다.
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let motionOn = false;
try { motionOn = localStorage.getItem("shelf-motion") === "on"; } catch { /* 저장소를 못 쓰는 환경 */ }
const moving = () => motionOn || !reduced.matches;
const showMotion = () => {
  document.documentElement.classList.toggle("motion", motionOn);
  $("motion").hidden = moving() || $("shelves").hidden || !papers.length;
};
$("motion").querySelector("button").addEventListener("click", () => {
  motionOn = true;
  try { localStorage.setItem("shelf-motion", "on"); } catch { /* 이번 방문에만 적용 */ }
  showMotion();
});
const pose = (x, y, s, r, z = 0) => `translate3d(${x}px, ${y}px, 0) rotate(${z}deg) scale(${s}) rotateY(${r}deg)`;

async function move(node, to, duration) {
  const from = node.style.transform;
  node.style.transform = to;
  if (duration && moving()) {
    await node.animate([{ transform: from }, { transform: to }], { duration, easing: "cubic-bezier(.45, .05, .2, 1)" }).finished.catch(() => {});
  }
}

function bookSize() {
  const narrow = innerWidth <= 760;
  const h = Math.min(innerHeight - 48, 640);
  const w = narrow ? innerWidth - 32 : Math.min(h * 0.82, (innerWidth - 64) / 2);
  const y = (innerHeight - h) / 2;
  return { narrow, w, h, y, closedX: (innerWidth - w) / 2, openX: narrow ? 16 : innerWidth / 2 };
}

function fillBook({ p, spine }) {
  const { narrow, w, h } = bookSize();
  tome.style.width = `${w}px`;
  tome.style.height = `${h}px`;
  for (const name of ["--cloth", "--foil", "--ink-now"]) tome.style.setProperty(name, spine.style.getPropertyValue(name));
  const href = readHref(p);
  const [name, sub] = splitTitle(p.title);
  part("front").replaceChildren(el("b", { className: sizeOf(name) }, name), el("span", {}, sub), el("small", {}, published(p)));
  const acts = el("div", { className: "acts" },
    el("a", { className: "go", href }, "읽기"),
    notes && !narrow ? el("button", { type: "button", className: "to-note", onclick: () => turnLeaf(true) }, "내 노트") : null,
    editable ? el("button", { type: "button", onclick: async () => { await closeBook(); openEdit(p); } }, "수정") : null,
    el("button", { type: "button", onclick: closeBook }, "덮기"));
  const intro = [
    el("h2", { id: "reader-title", className: sizeOf(name) }, name, sub && el("span", {}, sub)),
    el("p", { className: "note" }, p.note),
    acts].filter(Boolean);
  const fact = (name, value) => (value ? [el("dt", {}, name), el("dd", {}, value)] : []);
  const rest = [
    el("a", { className: "peek", href, tabIndex: -1, "aria-hidden": "true" }),
    el("dl", {}, ...fact("저자", p.authors), ...fact("발표", published(p)), ...fact("태그", p.tags.join(", ")),
      ...fact("정리한 날", p.added.replaceAll("-", ". ")),
      ...fact("원문", p.link && el("a", { href: p.link, target: "_blank", rel: "noopener" }, p.link.replace(/^https?:\/\//, ""))))];
  part("inside").replaceChildren(...(narrow ? [] : intro));
  part("recto").replaceChildren(...(narrow ? intro : []), ...rest);
  part("verso").replaceChildren();
  part("page").replaceChildren();
  if (notes) {
    const { thought, opinion, questions, state } = noteParts(p.id);
    if (narrow) part("recto").append(el("div", { className: "n-stack" }, el("h3", {}, "내 노트"), state, thought, questions, opinion));
    else {
      part("verso").append(thought, opinion, el("button", { type: "button", className: "to-intro", onclick: () => turnLeaf(false) }, "소개로 넘기기"));
      part("page").append(questions, state);
    }
  }
  markSpine(tome, p);
  setLeaf(turned && !!notes && !narrow);
}

// 소개 면과 노트 면 사이의 낱장. 보이지 않는 면에는 초점이 가지 않게 한다.
let turned = false;
const leafPose = (on) => `rotateY(${on ? -180 : 0}deg) translateZ(.5px)`;
function setLeaf(on) {
  turned = on;
  part("leaf").style.transform = leafPose(on);
  part("inside").inert = part("recto").inert = on;
  part("verso").inert = part("page").inert = !on;
}
async function turnLeaf(on) {
  if (!book || turning || turned === on || !notes || bookSize().narrow) return;
  turning = true;
  await move(part("leaf"), leafPose(on), 700);
  setLeaf(on);
  turning = false;
  (on ? part("verso").querySelector("textarea") : part("inside").querySelector(".to-note")).focus({ preventScroll: true });
}

// 논문의 실제 첫 화면을 줄여서 보여 준다. 넘기는 동작이 끊기지 않게 다 펼친 뒤 불러온다.
function showPeek(p) {
  const peek = tome.querySelector(".peek");
  const frame = el("iframe", { src: `papers/${p.id}/index.html`, tabIndex: -1, title: "" });
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.style.transform = `scale(${peek.clientWidth / 1280})`;
  peek.replaceChildren(frame);
}

// 선반에 꽂힌 책등과 정확히 겹치는 자세. 책등의 오른쪽 모서리가 표지의 경첩이다.
function onShelf(spine) {
  const lean = spine.parentElement.classList.contains("lean") ? -LEAN : 0;
  spine.style.rotate = "none"; // 기울기 전 크기를 잰다.
  const r = spine.getBoundingClientRect();
  spine.style.rotate = "";
  const s = r.height / tome.offsetHeight;
  const copy = spine.cloneNode(true);
  copy.className = spine.className.replace(" out", "");
  copy.tabIndex = -1;
  copy.style.transform = `scale(${1 / s})`;
  part("spine").style.width = `${r.width / s}px`;
  part("spine").replaceChildren(copy);
  const sin = Math.sin(lean * Math.PI / 180);
  const cos = Math.cos(lean * Math.PI / 180);
  return pose(r.left + r.width * cos + r.height * sin, r.bottom + r.width * sin - r.height * cos, s, 90, lean);
}

async function openBook(p, spine, instant) {
  if (book || turning) return;
  turning = true;
  book = { p, spine };
  turned = false;
  $("reader").showModal();
  fillBook(book);
  const { y, closedX, openX } = bookSize();
  if (drafts.has(p.id)) saveNote(p.id); // 지난번에 저장하지 못한 글
  part("cover").style.transform = "rotateY(0deg) translateZ(1px)";
  tome.style.transform = onShelf(spine);
  spine.classList.add("out");
  await move(tome, pose(closedX, y, 1, 0), instant ? 0 : 650);
  await Promise.all([move(tome, pose(openX, y, 1, 0), instant ? 0 : 800), move(part("cover"), "rotateY(-180deg) translateZ(1px)", instant ? 0 : 800)]);
  history.replaceState(null, "", `#${p.id}`);
  tome.querySelector(".go").focus({ preventScroll: true });
  showPeek(p);
  turning = false;
}

async function closeBook() {
  if (!book || turning) return;
  if (turned) await turnLeaf(false);
  turning = true;
  const { p, spine } = book;
  if (drafts.has(p.id)) saveNote(p.id);
  markSpine(spine, p);
  const { y, closedX } = bookSize();
  tome.querySelector(".peek").replaceChildren();
  await Promise.all([move(tome, pose(closedX, y, 1, 0), 600), move(part("cover"), "rotateY(0deg) translateZ(1px)", 600)]);
  await move(tome, onShelf(spine), 500);
  spine.classList.remove("out");
  $("reader").close();
  history.replaceState(null, "", location.pathname + location.search);
  book = null;
  turning = false;
  spine.focus({ preventScroll: true });
}

$("reader").addEventListener("cancel", (e) => { e.preventDefault(); closeBook(); });
$("reader").addEventListener("click", (e) => { if (e.target === $("reader")) closeBook(); });
addEventListener("keydown", (e) => {
  if (!book || e.target.matches("textarea, input") || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowRight") turnLeaf(true);
  if (e.key === "ArrowLeft") turnLeaf(false);
});
document.addEventListener("notesaved", ({ detail: id }) => {
  const p = papers.find((x) => x.id === id);
  if (book?.p === p) markSpine(tome, p);
  for (const spine of document.querySelectorAll("#shelves .spine")) if (spine.dataset.id === id) markSpine(spine, p);
});
document.addEventListener("notereplaced", () => { if (book) { fillBook(book); showPeek(book.p); } });
// 읽기 화면에서 쓴 노트가 뒤로 가기로 돌아왔을 때도 보이게 한다.
addEventListener("pageshow", async (e) => {
  if (!e.persisted || !notes) return;
  await loadNotes();
  if (book) { fillBook(book); showPeek(book.p); } else render();
});
let lastWidth = innerWidth;
addEventListener("resize", () => {
  if (!book || turning) return;
  // 휴대폰에서 자판이 올라와 높이만 바뀐 경우에는 쓰던 글을 건드리지 않는다.
  if (lastWidth === innerWidth && document.activeElement.matches("textarea")) return;
  lastWidth = innerWidth;
  fillBook(book);
  const { y, openX } = bookSize();
  tome.style.transform = pose(openX, y, 1, 0);
  showPeek(book.p);
});

function renderList() {
  const counts = tagCounts();
  const tagButton = (label, tag, count) => {
    const button = el("button", { type: "button", onclick: () => setFilter({ tag }) }, label, el("small", {}, String(count)));
    button.setAttribute("aria-pressed", String(activeTag === tag));
    return button;
  };
  $("tags").replaceChildren(...(counts.length
    ? [tagButton("전체", "", papers.length), ...counts.map(([t, n]) => tagButton(t, t, n))]
    : []));

  const terms = words();
  const shown = papers.filter((p) => {
    if (activeTag && !p.tags.includes(activeTag)) return false;
    const all = `${metaText(p)} ${terms.length ? bodyText(p).toLowerCase() : ""}`;
    return terms.every((t) => all.includes(t));
  });

  $("count").textContent = papers.length
    ? (shown.length === papers.length ? `${papers.length}편` : `${papers.length}편 중 ${shown.length}편`)
    : "";

  if (!shown.length) {
    $("list").replaceChildren(papers.length
      ? el("div", { className: "empty" },
          el("h2", {}, "조건에 맞는 논문이 없습니다"),
          el("p", {}, "다른 단어로 찾거나 필터를 지워 보세요."),
          el("p", {}, el("button", { type: "button", onclick: () => { $("search").value = ""; setFilter({ query: "", tag: "" }); } }, "필터 지우기")))
      : el("div", { className: "empty" },
          el("h2", {}, "아직 올린 논문이 없습니다"),
          el("p", {}, editable
            ? "정리한 HTML 파일을 이 창에 끌어다 놓으세요. 여러 개를 한꺼번에 올려도 됩니다."
            : "곧 정리한 논문이 올라올 예정입니다.")));
    return;
  }

  const nodes = [];
  let month = "";
  for (const p of shown) {
    const [y, m] = p.added.split("-");
    if (`${y}-${m}` !== month) {
      month = `${y}-${m}`;
      nodes.push(el("h2", { className: "month" }, `${y}년 ${Number(m)}월`));
    }
    const [name, sub] = splitTitle(p.title);
    const row = el("article", { className: "paper" },
      el("h3", {}, el("a", { href: readHref(p) },
        ...highlight(name, terms), sub && el("span", {}, ...highlight(sub, terms)))),
      el("div", { className: "body" },
        p.note && el("p", {}, ...highlight(p.note, terms)),
        terms.length ? snippet(p, terms) : null),
      el("div", { className: "by" },
        p.authors && el("p", {}, ...highlight(p.authors, terms)),
        published(p) && el("p", {}, ...highlight(published(p), terms)),
        p.tags.length ? el("p", {}, ...highlight(p.tags.join(", "), terms)) : null,
        p.link && el("p", {}, el("a", { href: p.link, target: "_blank", rel: "noopener" }, "원문 보기")),
        editable ? el("button", { type: "button", className: "edit", "aria-label": `${p.title} 수정`, onclick: () => openEdit(p) }, "수정") : null));
    row.style.setProperty("--ink-now", inkOf(shelfOf(p)));
    nodes.push(row);
  }
  $("list").replaceChildren(...nodes);
}

/* ---------- 올리기와 수정 ---------- */

async function guessMeta(file) {
  const bytes = await file.arrayBuffer();
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    source = new TextDecoder("euc-kr").decode(bytes);
  }
  const doc = new DOMParser().parseFromString(source, "text/html");
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const link = [...doc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href").trim())
    .find((h) => /^https?:\/\/([\w-]+\.)*(arxiv\.org|doi\.org|openreview\.net)\//i.test(h)) || "";
  const arxivYear = link.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d\d)\d\d\.\d/i);
  const d = new Date(file.lastModified);
  const pad = (n) => String(n).padStart(2, "0");
  const missing = [...doc.querySelectorAll("img[src], script[src], video[src], source[src], iframe[src], link[rel~=stylesheet][href]")]
    .map((n) => (n.getAttribute("src") || n.getAttribute("href")).trim())
    .filter((u) => u && !/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(u));
  return {
    missing,
    meta: {
      title: clean(doc.title) || clean(doc.querySelector("h1")?.textContent) || file.name.replace(/\.html?$/i, ""),
      note: clean(doc.querySelector('meta[name="description" i]')?.content),
      link,
      year: arxivYear ? `20${arxivYear[1]}` : "",
      added: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      tags: activeTag ? [activeTag] : [],
    },
  };
}

const splitTags = (s) => s.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean);

function buildFields(meta) {
  const field = (name, label, className = "", props = {}) => el("label", { className }, label,
    el(name === "note" ? "textarea" : "input", { name, value: meta[name] || "", ...props }));
  const tags = el("input", { name: "tags", value: (meta.tags || []).join(", "), placeholder: "쉼표로 구분 (예: 센서 융합, BEV)" });
  const chips = tagCounts().slice(0, 12).map(([t]) => el("button", {
    type: "button",
    onclick: () => {
      const now = splitTags(tags.value);
      tags.value = (now.includes(t) ? now.filter((x) => x !== t) : [...now, t]).join(", ");
      sync();
    },
  }, t));
  const sync = () => {
    const now = splitTags(tags.value);
    for (const c of chips) c.setAttribute("aria-pressed", String(now.includes(c.textContent)));
  };
  tags.addEventListener("input", sync);
  sync();
  return el("div", { className: "grid" },
    field("title", "제목"),
    field("note", "한 줄 요약"),
    el("label", {}, "태그", tags),
    chips.length ? el("div", { className: "suggest" }, ...chips) : null,
    field("authors", "저자", "half"),
    field("venue", "학회·저널", "half", { placeholder: "예: CVPR" }),
    field("link", "원문 링크", "", { type: "url", placeholder: "https://" }),
    field("year", "발표 연도", "third", { inputMode: "numeric" }),
    field("added", "정리한 날짜", "third", { type: "date" }));
}

function openDialog(title, isEdit) {
  $("dialog-title").textContent = title;
  $("delete").hidden = !isEdit;
  $("error").textContent = "";
  $("entries").replaceChildren(...entries.map((e) => e.fieldset));
  updateSave();
  if (!$("dialog").open) $("dialog").showModal();
}

function updateSave() {
  $("save").textContent = entries.length > 1 ? `${entries.length}편 저장` : "저장";
}

async function openUpload(fileList) {
  const files = [...fileList].filter((f) => /\.html?$/i.test(f.name));
  if (!files.length) {
    alert("HTML 파일(.html, .htm)만 올릴 수 있습니다.");
    return;
  }
  entries = await Promise.all(files.map(async (file) => {
    const { meta, missing } = await guessMeta(file);
    const entry = { file };
    entry.fieldset = el("fieldset", {},
      el("div", { className: "file" }, file.name, files.length > 1
        ? el("button", {
            type: "button",
            onclick: () => {
              entries = entries.filter((e) => e !== entry);
              entry.fieldset.remove();
              if (entries.length) updateSave(); else $("dialog").close();
            },
          }, "빼기")
        : null),
      papers.some((p) => p.title === meta.title)
        ? el("p", { className: "warn" }, "같은 제목의 논문이 이미 있습니다. 새 버전으로 바꾸려면 목록의 ‘수정’에서 HTML 파일을 교체하세요.") : null,
      missing.length
        ? el("p", { className: "warn" }, `이 HTML이 불러오는 별도 파일은 함께 올라가지 않습니다: ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` 외 ${missing.length - 3}개` : ""}`) : null,
      buildFields(meta));
    return entry;
  }));
  openDialog(files.length > 1 ? `논문 ${files.length}편 올리기` : "논문 올리기", false);
}

function openEdit(p) {
  const entry = { id: p.id };
  const input = el("input", { type: "file", accept: ".html,.htm", onchange: () => { entry.file = input.files[0]; } });
  const fields = buildFields(p);
  fields.append(el("label", {}, "HTML 파일 교체 (선택)", input));
  entry.fieldset = el("fieldset", {}, fields);
  entries = [entry];
  openDialog("논문 정보 수정", true);
}

const toBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
  reader.onerror = () => reject(new Error(`${file.name} 파일을 읽지 못했습니다.`));
  reader.readAsDataURL(file);
});

async function api(method, path, body) {
  let response;
  try {
    response = await fetch(`api/papers${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("서버에 연결할 수 없습니다. start.bat이 실행 중인지 확인해 주세요.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
}

async function run(task) {
  const buttons = $("dialog").querySelectorAll("button");
  buttons.forEach((b) => { b.disabled = true; });
  $("error").textContent = "";
  try {
    await task();
    $("dialog").close();
  } catch (error) {
    $("error").textContent = error.message;
  }
  buttons.forEach((b) => { b.disabled = false; });
  await load().catch((error) => { $("error").textContent = error.message; });
}

$("form").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    // 저장된 항목은 바로 빼서, 중간에 실패해도 다시 저장할 때 중복되지 않게 한다.
    while (entries.length) {
      const { id, file, fieldset } = entries[0];
      const meta = {};
      for (const input of fieldset.querySelectorAll("[name]")) meta[input.name] = input.value;
      meta.tags = splitTags(meta.tags);
      try {
        const html = file ? await toBase64(file) : undefined;
        await api(id ? "PUT" : "POST", id ? `/${id}` : "", { meta, html });
      } catch (error) {
        fieldset.scrollIntoView({ block: "start" });
        updateSave();
        throw new Error(entries.length > 1 ? `${meta.title || file.name}: ${error.message}` : error.message);
      }
      entries.shift();
      fieldset.remove();
    }
  });
});

$("delete").addEventListener("click", () => {
  if (!confirm("이 논문을 목록에서 삭제할까요? 파일은 trash 폴더에 보관됩니다.")) return;
  run(() => api("DELETE", `/${entries[0].id}`));
});
// 저장 중에 Esc로 닫히지 않게 한다.
$("dialog").addEventListener("cancel", (e) => { if ($("save").disabled) e.preventDefault(); });
$("cancel").addEventListener("click", () => $("dialog").close());
$("add").addEventListener("click", () => $("files").click());
$("files").addEventListener("change", async () => {
  const files = [...$("files").files];
  $("files").value = "";
  if (files.length) await openUpload(files);
});
$("view").addEventListener("click", () => {
  if ($("listview").hidden) return setFilter({ list: true });
  $("search").value = "";
  setFilter({ query: "", tag: "", list: false });
});
$("search").value = query;
$("search").addEventListener("input", () => setFilter({ query: $("search").value }));

function enableEditing() {
  editable = true;
  $("add").hidden = false;
  const accepts = (e) => e.dataTransfer?.types.includes("Files");
  addEventListener("dragover", (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    $("drop").hidden = $("dialog").open || $("reader").open;
  });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").hidden = true; });
  addEventListener("drop", (e) => {
    if (!accepts(e)) return;
    $("drop").hidden = true;
    // 파일 입력 칸 위에 놓은 경우는 브라우저의 기본 동작에 맡긴다.
    if (e.target.type === "file") return;
    e.preventDefault();
    if (!$("dialog").open && !$("reader").open) openUpload(e.dataTransfer.files);
  });
}

(async () => {
  try {
    const status = await fetch("api/status").then((r) => (r.ok ? r.json() : null));
    if (status?.app === "paper-archive") enableEditing();
  } catch { /* 정적 배포: 읽기 전용 */ }
  try {
    const wanted = decodeURIComponent(location.hash.slice(1));
    await load();
    const spine = [...document.querySelectorAll("#shelves .spine")].find((s) => s.dataset.id === wanted);
    if (spine) openBook(papers.find((p) => p.id === wanted), spine, true);
  } catch {
    $("listview").hidden = false;
    $("count").textContent = "목록을 불러오지 못했습니다. start.bat으로 사이트를 열었는지 확인해 주세요.";
  }
})();
