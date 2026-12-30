// 논문 파일은 건드리지 않고 왼쪽에 그대로 띄운 채, 옆에서 노트를 쓴다.
const byId = (id) => document.getElementById(id);
const wanted = new URLSearchParams(location.search).get("id") || "";
const side = byId("side");
const toggle = byId("toggle");

function fill() {
  const { thought, opinion, questions, state } = noteParts(wanted);
  side.replaceChildren(state, questions, thought, opinion);
}

function showSide(open, focus) {
  side.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.textContent = open ? "노트 닫기" : "내 노트";
  try { localStorage.setItem("note-side", open ? "open" : ""); } catch { /* 이번 방문에만 적용 */ }
  if (focus) (open ? side.querySelector("textarea, button") : byId("paper")).focus();
}

byId("paper").addEventListener("load", () => {
  // 논문 안의 바깥 링크가 이 틀 안에서 열리지 않게 한다.
  byId("paper").contentDocument?.addEventListener("click", (e) => {
    const link = e.target.closest?.("a[href]");
    if (link && link.origin !== location.origin && !link.target) { link.target = "_blank"; link.rel = "noopener"; }
  }, true);
  if (!side.contains(document.activeElement)) byId("paper").focus();
});
toggle.addEventListener("click", () => showSide(side.hidden, true));
addEventListener("keydown", (e) => { if (e.key === "Escape" && !side.hidden && !e.isComposing) showSide(false, true); });
document.addEventListener("notereplaced", fill);
addEventListener("focus", async () => {
  if (!notes || drafts.size || side.contains(document.activeElement)) return;
  await loadNotes();
  if (!drafts.size) fill();
});

(async () => {
  const papers = await fetch("papers.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => []);
  const paper = papers.find((p) => p.id === wanted);
  if (!paper) return location.replace("./");
  document.title = paper.title;
  document.body.style.setProperty("--ink-now", inkIn(papers, shelfOf(paper)));
  byId("back").href = `./#${paper.id}`;
  await loadNotes();
  if (notes) {
    fill();
    toggle.hidden = false;
    let open = "";
    try { open = localStorage.getItem("note-side"); } catch { /* 저장소를 못 쓰는 환경 */ }
    if (open && innerWidth > 760) showSide(true);
  }
  byId("paper").src = `papers/${paper.id}/index.html`;
})();
