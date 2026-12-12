// review-light page. Plain browser JavaScript, no libraries, no outside requests.

const IDLE_AFTER_MS = 30_000; // Time on screen stops counting after this long without activity.
const TICK_MS = 500;

const state = {
  data: null,
  reviewer: localStorage.getItem("review-light.reviewer") ?? "",
  dwell: loadDwell(), // blockId -> seconds on screen
  onScreen: new Set(),
  lastActivity: Date.now(),
  openForms: new Set(),
};

// ── tiny DOM helper ────────────────────────────────────────────────────────

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function seconds(value) {
  const s = Math.round(value);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function loadDwell() {
  try {
    return JSON.parse(sessionStorage.getItem("review-light.dwell") ?? "{}");
  } catch {
    return {};
  }
}

const saveDwell = () => sessionStorage.setItem("review-light.dwell", JSON.stringify(state.dwell));

// ── data ───────────────────────────────────────────────────────────────────

/** fetch, with a plain message when the page's server cannot be reached or answers with an error. */
async function request(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error("Could not reach the review-light server. Check that it is still running, then try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || body === null) throw new Error(body?.error ?? "That did not work.");
  return body;
}

async function load() {
  const files = document.getElementById("files");
  files.replaceChildren(h("p", { class: "empty", role: "status", text: "Loading the change…" }));
  try {
    state.data = await request("/api/view");
    showIdentity(state.data.identity);
    render();
  } catch (error) {
    files.replaceChildren(
      h(
        "div",
        { class: "error", role: "alert" },
        h("p", { text: error.message }),
        h("button", { class: "btn", type: "button", onclick: load, text: "Try again" })
      )
    );
  }
}

async function act(blockId, action, extra = {}) {
  const body = await request("/api/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ blockId, action, reviewer: state.reviewer, ...extra }),
  });
  state.data.reviews[body.blockId] = body.record;
  state.data.summary = body.summary;
  renderSummary();
  refreshBlock(body.blockId);
}

const blocksOf = (file) => file.blocks.map((b) => ({ block: b, record: state.data.reviews[b.id] }));

// ── summary ────────────────────────────────────────────────────────────────

function renderSummary() {
  const s = state.data.summary;
  document.getElementById("lamp").className = `lamp ${s.level}`;
  document.title = `${s.level === "warn" ? `(${s.unreviewed}) ` : ""}review-light: ${state.data.project}`;

  const tag = { warn: "Warning", caution: "Caution", ok: "Clear", none: "Info" }[s.level];
  const banner = h(
    "div",
    { class: `banner ${s.level}` },
    h("span", { class: "tag", text: tag }),
    h("div", {}, h("h2", { text: s.message }), s.notes.length ? h("ul", {}, s.notes.map((n) => h("li", { text: n }))) : null)
  );

  const stat = (n, label, cls) => h("div", { class: `stat ${cls}` }, h("div", { class: "l", text: label }), h("div", { class: "n", text: String(n) }));
  const stats = h(
    "div",
    { class: "stats" },
    stat(s.added, "Lines added", "added"),
    stat(s.reviewed, "AI-written, reviewed", "reviewed"),
    stat(s.unreviewed, "AI-written, pending", "pending"),
    stat(s.ai, "AI-written lines", "generated")
  );

  document.getElementById("stats").replaceChildren(stats);
  const parts = [banner];
  if (s.ai > 0) {
    const fill = h("div", { class: "fill" });
    fill.style.setProperty("--pct", `${Math.round((s.reviewed / s.ai) * 100)}%`);
    parts.push(
      h(
        "div",
        { class: "progress" },
        h("div", { class: "bar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": s.ai, "aria-valuenow": s.reviewed, "aria-label": "AI-written lines reviewed" }, fill),
        h(
          "div",
          { class: "cap" },
          h("span", { text: `${s.blocksReviewed} of ${plural(s.blocks, "AI-written block")} reviewed` }),
          s.unreviewed > 0 ? h("span", { class: "keys" }, "Press ", h("kbd", { text: "n" }), " for the next unreviewed block, ", h("kbd", { text: "p" }), " for the previous one") : null
        )
      )
    );
  }
  document.getElementById("summary").replaceChildren(...parts);
  document.getElementById("review-actions").hidden = state.data.view.files.length === 0;
  renderOverview();
  updateNextButton();
}

// ── files ──────────────────────────────────────────────────────────────────

/** AI-written lines in this file that sit in blocks nobody has marked as read or commented on. */
const unreviewedLines = (file) =>
  blocksOf(file)
    .filter(({ record }) => record.status === "unreviewed")
    .reduce((n, { block }) => n + block.lines, 0);

function fileChips(file) {
  const ai = file.counts.ai;
  const unreviewed = unreviewedLines(file);
  const chips = [h("span", { class: "chip", text: `+${file.counts.added}` })];
  if (ai > 0) chips.push(h("span", { class: "chip", text: `${ai} AI-written` }));
  if (unreviewed > 0) chips.push(h("span", { class: "chip pending", text: `${unreviewed} not reviewed` }));
  else if (ai > 0) chips.push(h("span", { class: "chip green", text: "all reviewed" }));
  if (file.counts.unrecorded > 0) chips.push(h("span", { class: "chip", text: `${file.counts.unrecorded} unrecorded` }));
  return chips;
}

// Highlight common single-line tokens for the code languages shown in the diff.
// The result is presentation only, and unfamiliar extensions stay as plain text.
const pythonTokens = /(?<comment>#.*)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<number>\b(?:0[xob][a-f\d]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b)|(?<keyword>\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|match|None|not|or|pass|raise|return|True|try|while|with|yield)\b)|(?<call>\b[A-Za-z_]\w*(?=\s*\())/g;
const javascriptTokens = /(?<comment>\/\/.*|\/\*.*?(?:\*\/|$))|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(?<number>\b(?:0[xob][a-f\d]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b)|(?<keyword>\b(?:as|async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|interface|let|new|null|of|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|yield)\b)|(?<call>\b[A-Za-z_$][\w$]*(?=\s*\())/g;

function syntaxFor(path) {
  if (/\.pyi?$/i.test(path)) return pythonTokens;
  if (/\.(?:[cm]?[jt]sx?|json)$/i.test(path)) return javascriptTokens;
  return null;
}

function codeText(text, syntax) {
  if (!text || !syntax) return text || " ";
  const parts = [];
  let offset = 0;
  for (const match of text.matchAll(syntax)) {
    const token = Object.keys(match.groups).find((name) => match.groups[name] !== undefined);
    parts.push(text.slice(offset, match.index), h("span", { class: `syntax-${token}`, text: match[0] }));
    offset = match.index + match[0].length;
  }
  parts.push(text.slice(offset));
  return parts;
}

function lineRow(line, syntax) {
  const mark = line.type === "add" ? "+" : line.type === "del" ? "−" : "";
  const cls = line.type === "add" ? `add ${line.kind}` : line.type;
  return h(
    "tr",
    { class: cls },
    h("td", { class: "no old", text: line.old ?? "" }),
    h("td", { class: "no new", text: line.n ?? "" }),
    h("td", { class: "mark", text: mark }),
    h("td", { class: "code" }, codeText(line.text, syntax))
  );
}

function blockHead(block) {
  const record = state.data.reviews[block.id];
  const status = record.status;
  const label = { unreviewed: "AI-written, not reviewed", read: "AI-written, marked as read", discussed: "AI-written, discussed" }[status];

  const row = h("div", { class: "bh" }, h("span", { class: "label", text: label }), h("span", { class: "meta", text: plural(block.lines, "line") }));

  if (record.ticked) {
    if (record.ticked.fast) {
      row.append(h("span", { class: "chip amber", text: `Quick: under ${seconds(record.expectedSeconds)} for ${plural(block.lines, "line")}` }));
    }
  }
  row.append(h("span", { class: "spacer" }));

  if (!record.ticked) {
    row.append(h("span", { class: "dwell", dataset: { dwell: block.id }, text: `On screen ${seconds(state.dwell[block.id] ?? 0)}` }));
    row.append(h("button", { class: "btn primary", type: "button", onclick: () => tick(block), text: "Mark as read" }));
  } else {
    row.append(h("button", { class: "btn quiet", type: "button", onclick: () => guarded(block, () => act(block.id, "untick")), text: "Undo" }));
  }
  row.append(h("button", { class: "btn", type: "button", onclick: () => toggleForm(block), text: "Comment" }));

  const cell = h("td", { colspan: 4 }, row);

  if (record.ticked) {
    cell.append(h("p", { class: "reviewer-meta", text: `Read by ${nameOf(record.ticked)} after ${seconds(record.ticked.seconds)} on screen` }));
  }

  if (record.comments.length) {
    cell.append(
      h("ul", { class: "comments" }, record.comments.map((c) => h("li", {}, h("span", { class: "by", text: `${nameOf(c)}: ` }), c.text)))
    );
  }
  if (state.openForms.has(block.id)) {
    const area = h("textarea", { placeholder: "What did you notice in this block?", maxlength: 2000, "aria-label": "Comment on this block" });
    const save = () =>
      guarded(block, async () => {
        if (!area.value.trim()) return area.focus();
        await act(block.id, "comment", { text: area.value });
        state.openForms.delete(block.id);
        refreshBlock(block.id);
      });
    cell.append(
      h(
        "div",
        { class: "comment-form" },
        area,
        h("button", { class: "btn primary", type: "button", onclick: save, text: "Save" }),
        h("button", { class: "btn quiet", type: "button", onclick: () => toggleForm(block), text: "Cancel" })
      )
    );
    queueMicrotask(() => area.focus());
  }
  cell.append(h("div", { class: "hint", dataset: { hint: block.id }, hidden: true }));
  return h("tr", { class: "block-head" }, cell);
}

function renderFile(file) {
  const name = file.path.split("/").at(-1);
  const syntax = syntaxFor(file.path);
  const blocks = new Map(file.blocks.map((b) => [b.id, b]));
  const table = h("table", { class: "diff" });

  for (const hunk of file.hunks) {
    table.append(h("tbody", { class: "sep" }, h("tr", {}, h("td", { colspan: 4, text: hunk.header ? `⋯ ${hunk.header}` : "⋯" }))));
    let body = null;
    let bodyBlock = null;
    for (const line of hunk.lines) {
      const id = line.block ?? null;
      if (!body || id !== bodyBlock) {
        bodyBlock = id;
        if (id) {
          const record = state.data.reviews[id];
          body = h("tbody", { class: `block ${record.status}`, dataset: { block: id } }, blockHead(blocks.get(id)));
          observer.observe(body);
        } else {
          body = h("tbody", { class: "plain" });
        }
        table.append(body);
      }
      body.append(lineRow(line, syntax));
    }
  }

  return h(
    "article",
    { class: "file", dataset: { file: file.path } },
    h(
      "header",
      { class: "file-head" },
      h(
        "div",
        { class: "file-identity" },
        h("span", { class: "file-icon", "aria-hidden": "true", text: "</>" }),
        h("div", {}, h("h3", { text: name }), file.path !== name ? h("p", { class: "file-path", text: file.path }) : null)
      ),
      h("div", { class: "chips" }, fileChips(file))
    ),
    h("div", { class: "scroll" }, table)
  );
}

function render() {
  const { data } = state;
  document.getElementById("range").textContent = `${data.project} · ${data.range.base}..${data.range.head}`;
  renderSummary();
  observer.disconnect();
  state.onScreen.clear();
  const files = document.getElementById("files");
  if (data.view.files.length === 0) {
    files.replaceChildren(h("p", { class: "empty", text: "No lines were added between these two points." }));
    return;
  }
  files.replaceChildren(...data.view.files.map(renderFile));
}

/** Redraw one block's header, colour and its file's chips after a change. */
function refreshBlock(id) {
  const body = document.querySelector(`tbody.block[data-block="${CSS.escape(id)}"]`);
  if (!body) return;
  const file = state.data.view.files.find((f) => f.blocks.some((b) => b.id === id));
  const block = file.blocks.find((b) => b.id === id);
  body.className = `block ${state.data.reviews[id].status}`;
  body.querySelector("tr.block-head").replaceWith(blockHead(block));
  const article = body.closest("article.file");
  article.querySelector(".chips").replaceChildren(...fileChips(file));
}

// ── actions ────────────────────────────────────────────────────────────────

function showHint(blockId, message) {
  const hint = document.querySelector(`[data-hint="${CSS.escape(blockId)}"]`);
  if (!hint) return;
  hint.textContent = message;
  hint.hidden = false;
}

/**
 * Run an action only once the reviewer is known (a GitHub login, or else a
 * typed name), and show any error next to the block.
 */
async function guarded(block, fn) {
  const input = document.getElementById("reviewer");
  if (!signedInAs && !state.reviewer.trim()) {
    input.classList.add("needed");
    input.focus();
    showHint(block.id, "Enter your name at the top first, so the sign-off has a name on it.");
    return;
  }
  try {
    await fn();
  } catch (error) {
    showHint(block.id, error.message);
  }
}

const tick = (block) => guarded(block, () => act(block.id, "tick", { seconds: state.dwell[block.id] ?? 0 }));

function toggleForm(block) {
  if (state.openForms.has(block.id)) state.openForms.delete(block.id);
  else state.openForms.add(block.id);
  refreshBlock(block.id);
}

// ── changed files overview ─────────────────────────────────────────────────

function renderOverview() {
  const nav = document.getElementById("overview");
  const files = state.data.view.files;
  if (files.length === 0) return nav.replaceChildren();

  const rows = files.map((file) => {
    const ai = file.counts.ai;
    const left = unreviewedLines(file);
    const status =
      ai === 0
        ? h("span", { class: "chip", text: "no AI-written lines" })
        : left > 0
          ? h("span", { class: "chip pending", text: `${left} not reviewed` })
          : h("span", { class: "chip green", text: "all reviewed" });
    return h(
      "tr",
      {},
      h("td", {}, h("button", { class: "file-link", type: "button", onclick: () => scrollToFile(file.path), text: file.path })),
      h("td", { class: "n", text: ai > 0 ? `${ai} AI-written` : "" }),
      h("td", {}, status)
    );
  });
  nav.replaceChildren(
    h("h2", { text: `Changed files (${files.length})` }),
    h(
      "table",
      {},
      h("thead", { class: "visually-hidden" }, h("tr", {}, h("th", { text: "File" }), h("th", { text: "AI-written lines" }), h("th", { text: "Review" }))),
      h("tbody", {}, rows)
    )
  );
}

// ── moving between unreviewed blocks ───────────────────────────────────────

const SLACK_PX = 4;
let lastJump = null; // { body, scrollY, at }: where "next" last took the reviewer

const scrollBehaviour = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
/** The file header is the only content that sticks above a code block. */
function coveredAbove(el) {
  const head = el.closest("article.file")?.querySelector(".file-head");
  return head?.offsetHeight ?? 0;
}

/** Scroll the window so `top` (a position in the page) lands just below what sticks at the top. */
function scrollPageTo(top) {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const y = Math.max(0, Math.min(max, Math.round(top)));
  window.scrollTo({ top: y, behavior: scrollBehaviour() });
  return y;
}

function scrollToFile(path) {
  const article = document.querySelector(`article.file[data-file="${CSS.escape(path)}"]`);
  if (!article) return;
  scrollPageTo(window.scrollY + article.getBoundingClientRect().top - 8);
  const heading = article.querySelector(".file-head h3");
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

function scrollToBlock(body) {
  const scrollY = scrollPageTo(window.scrollY + body.getBoundingClientRect().top - coveredAbove(body));
  lastJump = { body, scrollY, at: Date.now() };
  body.querySelector("tr.block-head .btn.primary")?.focus({ preventScroll: true });
}

const onScreen = (el) => {
  const rect = el.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
};

/**
 * Which block the reviewer is on, as an index into `bodies`: the block holding
 * keyboard focus, else the one "next" last went to (if the page has not been
 * scrolled since), else the last block whose top has reached the top of the
 * reading area. -1 means above the first block.
 */
function currentIndex(bodies) {
  const focused = document.activeElement?.closest?.("tbody.block");
  if (focused && onScreen(focused)) return bodies.indexOf(focused);

  if (lastJump && bodies.includes(lastJump.body)) {
    const stillThere = Math.abs(window.scrollY - lastJump.scrollY) <= SLACK_PX;
    const stillScrolling = Date.now() - lastJump.at < 1000;
    if (stillThere || stillScrolling) return bodies.indexOf(lastJump.body);
  }

  let index = -1;
  bodies.forEach((body, i) => {
    if (body.getBoundingClientRect().top - coveredAbove(body) <= SLACK_PX) index = i;
  });
  return index;
}

const isUnreviewed = (body) => state.data.reviews[body.dataset.block]?.status === "unreviewed";

/** Go to the next (step 1) or previous (step -1) unreviewed block, in page order, wrapping around. */
function goToUnreviewed(step) {
  if (!state.data) return;
  const bodies = [...document.querySelectorAll("tbody.block")];
  const open = bodies.map((body, i) => ({ body, i })).filter(({ body }) => isUnreviewed(body));
  if (open.length === 0) return;
  const here = currentIndex(bodies);
  const target =
    step > 0
      ? (open.find(({ i }) => i > here) ?? open[0])
      : (open.findLast(({ i }) => i < here) ?? open.at(-1));
  scrollToBlock(target.body);
}

function updateNextButton() {
  const button = document.getElementById("next");
  const card = document.getElementById("next-card");
  const left = Object.values(state.data.reviews).filter((r) => r.status === "unreviewed").length;
  button.hidden = card.hidden = Object.keys(state.data.reviews).length === 0;
  button.disabled = card.disabled = left === 0;
  button.replaceChildren(...(left > 0 ? ["Next unreviewed", h("kbd", { text: "n" })] : ["All reviewed"]));
  document.getElementById("next-card-label").textContent = left > 0 ? "Next unreviewed" : "All reviewed";
  document.getElementById("next-card-detail").textContent = left > 0
    ? "Jump to a block that needs review"
    : "Every AI-written block has a review";
}

document.getElementById("next").addEventListener("click", () => goToUnreviewed(1));
document.getElementById("next-card").addEventListener("click", () => goToUnreviewed(1));

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (event.target.closest?.("input, textarea, select, [contenteditable]")) return; // They are typing.
  const key = event.key.toLowerCase();
  if (key !== "n" && key !== "p") return;
  event.preventDefault();
  goToUnreviewed(key === "n" ? 1 : -1);
});

// ── time on screen ─────────────────────────────────────────────────────────

// A block counts as on screen when at least half of it is visible, or when it
// fills a good part of the window (for blocks taller than the window).
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const id = entry.target.dataset.block;
      const visible = entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= window.innerHeight * 0.4);
      if (visible) state.onScreen.add(id);
      else state.onScreen.delete(id);
    }
  },
  { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] }
);

for (const event of ["scroll", "mousemove", "keydown", "pointerdown", "wheel", "touchstart"]) {
  window.addEventListener(event, () => (state.lastActivity = Date.now()), { passive: true, capture: true });
}

setInterval(() => {
  if (!state.data || document.visibilityState !== "visible") return;
  if (Date.now() - state.lastActivity > IDLE_AFTER_MS) return; // An open window nobody is using does not count.
  let changed = false;
  for (const id of state.onScreen) {
    const record = state.data.reviews[id];
    if (!record || record.ticked) continue;
    state.dwell[id] = (state.dwell[id] ?? 0) + TICK_MS / 1000;
    changed = true;
    const label = document.querySelector(`[data-dwell="${CSS.escape(id)}"]`);
    if (label) label.textContent = `On screen ${seconds(state.dwell[id])}`;
  }
  if (changed) saveDwell();
}, TICK_MS);

// ── reviewer name ──────────────────────────────────────────────────────────
//
// When the page's server knows the reviewer's GitHub login, that login is the
// name on every sign-off and the name box is replaced by it. The typed name is
// only the fallback for when the GitHub command-line tool is missing.

let signedInAs = null; // the GitHub login, once the server has said it

function showIdentity(identity) {
  signedInAs = identity?.login ?? null;
  const who = document.querySelector(".who");
  if (!signedInAs || !who) return;
  who.title = "Your GitHub login, from the GitHub command-line tool (gh) on this computer.";
  who.replaceChildren(h("span", { text: "Signed in as" }), h("strong", { text: `@${signedInAs}` }), " (GitHub)");
}

/** How a reviewer is shown on a block. Typed names are marked as unverified. */
function nameOf(entry) {
  return entry.verified === true && entry.login ? `@${entry.login}` : `${entry.reviewer} (unverified)`;
}

const reviewerInput = document.getElementById("reviewer");
reviewerInput.value = state.reviewer;
reviewerInput.addEventListener("input", () => {
  state.reviewer = reviewerInput.value;
  localStorage.setItem("review-light.reviewer", state.reviewer);
  reviewerInput.classList.toggle("needed", !state.reviewer.trim() && reviewerInput.classList.contains("needed"));
});

load();
