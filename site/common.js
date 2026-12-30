// 책장(index.html)과 읽기 화면(read.html)이 함께 쓰는 것들.

// 문자열은 항상 텍스트로 넣어 제목 등에 든 HTML이 실행되지 않게 한다.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c != null && c !== ""));
  return node;
}

// 분야마다 잉크 한 색을 정한다. 먼저 생긴 분류부터 정해서, 논문이 늘어도 바뀌지 않게 한다.
const INKS = ["#c03a22", "#12614a", "#2846a8", "#7a2e5c", "#7a5200", "#0e5f73", "#45484a"];
const NO_TAG = "분류 없음";
const shelfOf = (p) => p.tags[0] || NO_TAG;
function inkIn(papers, name) {
  const born = [...new Set([...papers].reverse().map(shelfOf))];
  return INKS[born.indexOf(name) % INKS.length];
}

/* ---------- 내 노트 ---------- */

let notes = null; // { 논문 id: 노트 }. 로컬 서버가 아니면 null이고 노트 화면도 나오지 않는다.
const drafts = new Map(); // 아직 저장되지 않은 노트: id → { timer, busy, again, failed }

const noteOf = (id) => notes?.[id] || { rev: 0, thought: "", opinion: "", questions: [] };
const openQuestions = (id) => noteOf(id).questions.filter((q) => q.text.trim() && !q.done).length;
const noteText = (id) => {
  const n = noteOf(id);
  return [n.thought, n.opinion, ...n.questions.flatMap((q) => [q.text, q.answer])].filter((t) => t.trim()).join(" ");
};

// 저장하지 않은 글이 있으면 덮어쓰지 않도록 그 논문은 건너뛴다.
async function loadNotes() {
  try {
    const response = await fetch("api/notes", { cache: "no-store" });
    if (!response.ok) return;
    const fresh = await response.json();
    for (const id of drafts.keys()) fresh[id] = notes[id];
    notes = fresh;
  } catch { /* 서버가 꺼졌거나 정적 배포 */ }
}

function showSaving(id, text, ...actions) {
  for (const node of document.querySelectorAll(`.n-state[data-id="${id}"]`)) node.replaceChildren(text, ...actions);
}

async function saveNote(id, leaving = false) {
  const draft = drafts.get(id);
  if (!draft) return;
  clearTimeout(draft.timer);
  if (draft.busy) { draft.again = true; return; }
  draft.busy = true;
  draft.again = false;
  let response, data;
  try {
    response = await fetch(`api/notes/${id}`, {
      method: "PUT", keepalive: leaving, headers: { "Content-Type": "application/json" }, body: JSON.stringify(notes[id]),
    });
    data = await response.json();
  } catch { /* 아래에서 실패로 처리 */ }
  draft.busy = false;
  setTimeout(guardLeaving);
  if (response?.ok) {
    notes[id].rev = data.rev;
    if (draft.again) return saveNote(id);
    drafts.delete(id);
    showSaving(id, "저장됨");
    document.dispatchEvent(new CustomEvent("notesaved", { detail: id }));
  } else if (response?.status === 409) {
    draft.failed = "conflict";
    const pick = (label, mine) => el("button", { type: "button", onclick: () => {
      if (mine) { notes[id].rev = data.note.rev; draft.failed = false; saveNote(id); }
      else { notes[id] = data.note; drafts.delete(id); guardLeaving(); document.dispatchEvent(new CustomEvent("notereplaced", { detail: id })); }
    } }, label);
    showSaving(id, "다른 창에서 이 노트를 고쳤습니다. ", pick("지금 글로 저장", true), " ", pick("다른 창의 글 불러오기", false));
  } else {
    draft.failed = true;
    showSaving(id, data?.error || "저장하지 못했습니다. start.bat이 실행 중인지 확인해 주세요. ",
      el("button", { type: "button", onclick: () => { draft.failed = false; saveNote(id); } }, "다시 저장"));
  }
}

function noteChanged(id) {
  const draft = drafts.get(id) || {};
  drafts.set(id, draft);
  if (draft.failed === "conflict") return; // 어느 글을 남길지 고를 때까지 안내를 남겨 둔다.
  draft.failed = false;
  clearTimeout(draft.timer);
  draft.timer = setTimeout(() => saveNote(id), 700);
  showSaving(id, "저장하는 중");
}
// 떠나기 전에 남은 글을 보낸다.
addEventListener("pagehide", () => { for (const [id, d] of drafts) if (!d.failed) saveNote(id, true); });
// 저장하지 못한 글이 있을 때만 떠나기 전에 묻는다.
const warnLeaving = (e) => e.preventDefault();
function guardLeaving() {
  if ([...drafts.values()].some((d) => d.failed)) addEventListener("beforeunload", warnLeaving);
  else removeEventListener("beforeunload", warnLeaving);
}

// 글 길이에 맞춰 늘어나는 한 줄 입력칸
function growing(props) {
  const area = el("textarea", { rows: 1, ...props });
  const fit = () => { area.style.height = "auto"; if (area.scrollHeight) area.style.height = `${area.scrollHeight}px`; };
  area.addEventListener("input", fit);
  new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (w !== area.seenWidth) { area.seenWidth = w; fit(); }
  }).observe(area);
  return area;
}

// 노트의 세 칸. 놓는 곳에 따라 두 면으로 나누거나 한 줄로 쌓는다.
function noteParts(id) {
  notes[id] ||= noteOf(id);
  const note = notes[id];
  const changed = () => noteChanged(id);

  const essay = (key, title, hint) => {
    const area = el("textarea", { value: note[key], placeholder: hint, spellcheck: false });
    area.addEventListener("input", () => { note[key] = area.value; changed(); });
    return el("label", { className: `n-essay n-${key}` }, el("span", { className: "n-title" }, title), area);
  };

  const list = el("ul", { className: "n-questions" });
  const addItem = (q) => {
    const done = el("input", { type: "checkbox", checked: q.done, "aria-label": "해결함" });
    const text = growing({ value: q.text, className: "n-q", placeholder: "무엇이 궁금한가요?", "aria-label": "의문", spellcheck: false });
    const answer = growing({ value: q.answer, className: "n-a", placeholder: "찾은 답 적기", "aria-label": "찾은 답", spellcheck: false });
    const item = el("li", { className: q.done ? "done" : "" }, done, el("div", {}, text, answer),
      el("button", { type: "button", "aria-label": "이 의문 지우기", onclick: () => {
        if ((q.text + q.answer).trim() && !confirm("이 의문을 지울까요? 적어 둔 답도 함께 지워집니다.")) return;
        note.questions.splice(note.questions.indexOf(q), 1);
        item.remove();
        changed();
      } }, "지우기"));
    done.addEventListener("change", () => { q.done = done.checked; item.classList.toggle("done", q.done); changed(); });
    text.addEventListener("input", () => { q.text = text.value; changed(); });
    answer.addEventListener("input", () => { q.answer = answer.value; changed(); });
    list.append(item);
    return text;
  };
  note.questions.forEach(addItem);
  const add = el("button", { type: "button", className: "n-add", onclick: () => {
    const q = { text: "", answer: "", done: false };
    note.questions.push(q);
    addItem(q).focus();
  } }, "의문 추가");

  const state = el("p", { className: "n-state", role: "status", "data-id": id });
  return {
    thought: essay("thought", "생각", "읽으면서 떠오른 것을 자유롭게 적어 보세요."),
    opinion: essay("opinion", "견해", "다 읽고 내린 내 결론을 적어 보세요."),
    questions: el("section", { className: "n-asks" }, el("h3", { className: "n-title" }, "의문"), list, add),
    state,
  };
}
