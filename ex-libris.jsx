import React, { useState, useEffect, useRef } from "react";

const STORE_KEY = "exlibris:v1";
const DAY = 24 * 60 * 60 * 1000;

// ---- bookish spine colors (harmonize with the library theme) ----
const SPINES = [
  "#2C4A3B", "#7A2E24", "#324B6E", "#7A5A1E",
  "#4A2F52", "#1E5C5A", "#6E3B2E", "#3A4A2C",
];
function coverColor(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return SPINES[h % SPINES.length];
}

const SHELVES = [
  { id: "to-read", label: "To read" },
  { id: "reading", label: "Reading" },
  { id: "read", label: "Read" },
];
const shelfLabel = (id) => (SHELVES.find((s) => s.id === id) || {}).label || id;

function daysLeft(dueAt) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const due = new Date(dueAt); due.setHours(0, 0, 0, 0);
  return Math.round((due - start) / DAY);
}
function fmtDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function ExLibris() {
  const [books, setBooks] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState("all");
  const [showAdd, setShowAdd] = useState(false);
  const [lendFor, setLendFor] = useState(null); // book id
  const [extendFor, setExtendFor] = useState(null);
  const firstSave = useRef(true);

  // ---- load ----
  useEffect(() => {
    (async () => {
      try {
        const r = await window.storage.get(STORE_KEY);
        if (r && r.value) setBooks(JSON.parse(r.value));
      } catch (e) { /* first run or storage unavailable */ }
      setLoaded(true);
    })();
  }, []);

  // ---- save ----
  useEffect(() => {
    if (!loaded) return;
    if (firstSave.current) { firstSave.current = false; return; }
    (async () => {
      try { await window.storage.set(STORE_KEY, JSON.stringify(books)); } catch (e) {}
    })();
  }, [books, loaded]);

  // ---- ops ----
  const addBook = (title, author, shelf) => {
    if (!title.trim()) return;
    setBooks((b) => [
      { id: Date.now() + "" + Math.random().toString(36).slice(2, 6),
        title: title.trim(), author: author.trim(), shelf, addedAt: new Date().toISOString(), loan: null },
      ...b,
    ]);
  };
  const setShelf = (id, shelf) => setBooks((b) => b.map((x) => x.id === id ? { ...x, shelf } : x));
  const removeBook = (id) => setBooks((b) => b.filter((x) => x.id !== id));
  const lend = (id, borrower, dueAt) => setBooks((b) => b.map((x) => x.id === id
    ? { ...x, loan: { borrower: borrower.trim() || "A friend", lentAt: new Date().toISOString(), dueAt, extensions: 0 } } : x));
  const extend = (id, days) => setBooks((b) => b.map((x) => x.id === id && x.loan
    ? { ...x, loan: { ...x.loan, dueAt: new Date(new Date(x.loan.dueAt).getTime() + days * DAY).toISOString(), extensions: x.loan.extensions + 1 } } : x));
  const returnBook = (id) => setBooks((b) => b.map((x) => x.id === id ? { ...x, loan: null } : x));

  const onLoan = books.filter((b) => b.loan)
    .sort((a, z) => daysLeft(a.loan.dueAt) - daysLeft(z.loan.dueAt));
  const overdue = onLoan.filter((b) => daysLeft(b.loan.dueAt) < 0).length;
  const shelfBooks = books.filter((b) => filter === "all" || b.shelf === filter);

  return (
    <div className="xl-root">
      <style>{CSS}</style>

      <header className="xl-head">
        <div className="xl-head-inner">
          <div className="xl-brand">
            <span className="xl-brand-mark">Ex Libris</span>
            <span className="xl-brand-sub">Your books, and where they wander</span>
          </div>
          <div className="xl-stats">
            <Stat n={books.length} label="in the collection" />
            <Stat n={onLoan.length} label="out with friends" />
            <Stat n={overdue} label="overdue" tone={overdue ? "bad" : ""} />
          </div>
          <button className="xl-add" onClick={() => setShowAdd(true)}>+ Add a book</button>
        </div>
      </header>

      <main className="xl-main">
        {/* -------- OUT WITH FRIENDS -------- */}
        <section>
          <h2 className="xl-section-title">Out with friends</h2>
          {onLoan.length === 0 ? (
            <p className="xl-empty">Every book is on the shelf. When you lend one, its due-date card appears here.</p>
          ) : (
            <div className="xl-cards">
              {onLoan.map((b) => (
                <DueCard key={b.id} book={b}
                  onExtend={() => setExtendFor(b.id)}
                  onReturn={() => returnBook(b.id)} />
              ))}
            </div>
          )}
        </section>

        {/* -------- SHELVES -------- */}
        <section>
          <div className="xl-shelf-head">
            <h2 className="xl-section-title">The shelves</h2>
            <div className="xl-pills">
              <Pill active={filter === "all"} onClick={() => setFilter("all")}>All</Pill>
              {SHELVES.map((s) => (
                <Pill key={s.id} active={filter === s.id} onClick={() => setFilter(s.id)}>{s.label}</Pill>
              ))}
            </div>
          </div>

          {shelfBooks.length === 0 ? (
            <p className="xl-empty">
              {books.length === 0 ? "No books yet. Add your first one to start the collection." : "Nothing on this shelf."}
            </p>
          ) : (
            <div className="xl-grid">
              {shelfBooks.map((b) => (
                <BookTile key={b.id} book={b}
                  onShelf={(s) => setShelf(b.id, s)}
                  onLend={() => setLendFor(b.id)}
                  onReturn={() => returnBook(b.id)}
                  onRemove={() => removeBook(b.id)} />
              ))}
            </div>
          )}
        </section>
      </main>

      {showAdd && <AddModal onClose={() => setShowAdd(false)} onAdd={addBook} />}
      {lendFor && <LendModal book={books.find((b) => b.id === lendFor)}
        onClose={() => setLendFor(null)}
        onLend={(borrower, dueAt) => { lend(lendFor, borrower, dueAt); setLendFor(null); }} />}
      {extendFor && <ExtendModal book={books.find((b) => b.id === extendFor)}
        onClose={() => setExtendFor(null)}
        onExtend={(days) => { extend(extendFor, days); setExtendFor(null); }} />}
    </div>
  );
}

function Stat({ n, label, tone }) {
  return (
    <div className={"xl-stat " + (tone || "")}>
      <span className="xl-stat-n">{n}</span>
      <span className="xl-stat-l">{label}</span>
    </div>
  );
}
function Pill({ active, onClick, children }) {
  return <button className={"xl-pill " + (active ? "on" : "")} onClick={onClick}>{children}</button>;
}

// -------- due-date card (the signature element) --------
function DueCard({ book, onExtend, onReturn }) {
  const d = daysLeft(book.loan.dueAt);
  const late = d < 0, soon = d >= 0 && d <= 7;
  const tone = late ? "late" : soon ? "soon" : "ok";
  const status = late ? `${Math.abs(d)} day${Math.abs(d) === 1 ? "" : "s"} overdue`
    : d === 0 ? "Due today" : `${d} day${d === 1 ? "" : "s"} left`;
  return (
    <article className={"xl-due " + tone}>
      <div className="xl-due-head">Date&nbsp;Due</div>
      <div className="xl-due-body">
        <div className="xl-due-book">
          <span className="xl-due-title">{book.title}</span>
          {book.author && <span className="xl-due-author">{book.author}</span>}
        </div>
        <div className="xl-due-meta">
          <span className="xl-due-borrower">borrowed by <b>{book.loan.borrower}</b></span>
          <span className="xl-due-since">since {fmtDate(book.loan.lentAt)}</span>
          {book.loan.extensions > 0 && <span className="xl-due-ext">extended ×{book.loan.extensions}</span>}
        </div>
        <div className={"xl-stamp " + tone}>
          <span className="xl-stamp-top">{late ? "Overdue" : "Return by"}</span>
          <span className="xl-stamp-date">{fmtDate(book.loan.dueAt)}</span>
          <span className="xl-stamp-status">{status}</span>
        </div>
      </div>
      <div className="xl-due-actions">
        <button className="xl-btn ghost" onClick={onExtend}>Give more time</button>
        <button className="xl-btn solid" onClick={onReturn}>Mark returned</button>
      </div>
    </article>
  );
}

// -------- book tile --------
function BookTile({ book, onShelf, onLend, onReturn, onRemove }) {
  const [open, setOpen] = useState(false);
  const c = coverColor(book.title + book.author);
  return (
    <article className="xl-tile">
      <div className="xl-cover" style={{ background: c }}>
        <div className="xl-cover-band" />
        <span className="xl-cover-title">{book.title}</span>
        {book.author && <span className="xl-cover-author">{book.author}</span>}
        {book.loan && <span className="xl-cover-out">with {book.loan.borrower}</span>}
      </div>
      <div className="xl-tile-foot">
        <span className={"xl-chip s-" + book.shelf}>{shelfLabel(book.shelf)}</span>
        <button className="xl-kebab" onClick={() => setOpen((o) => !o)} aria-label="Options">⋯</button>
      </div>
      {open && (
        <div className="xl-menu" onMouseLeave={() => setOpen(false)}>
          {!book.loan
            ? <button onClick={() => { onLend(); setOpen(false); }}>Lend to a friend</button>
            : <button onClick={() => { onReturn(); setOpen(false); }}>Mark returned</button>}
          <div className="xl-menu-sep">Move to</div>
          {SHELVES.filter((s) => s.id !== book.shelf).map((s) => (
            <button key={s.id} onClick={() => { onShelf(s.id); setOpen(false); }}>{s.label}</button>
          ))}
          <button className="xl-menu-del" onClick={() => { onRemove(); setOpen(false); }}>Remove book</button>
        </div>
      )}
    </article>
  );
}

// -------- modals --------
function Modal({ title, children, onClose }) {
  return (
    <div className="xl-overlay" onClick={onClose}>
      <div className="xl-modal" onClick={(e) => e.stopPropagation()}>
        <div className="xl-modal-head"><h3>{title}</h3><button className="xl-x" onClick={onClose}>×</button></div>
        {children}
      </div>
    </div>
  );
}

function AddModal({ onClose, onAdd }) {
  const [title, setTitle] = useState(""); const [author, setAuthor] = useState(""); const [shelf, setShelf] = useState("to-read");
  const submit = () => { if (!title.trim()) return; onAdd(title, author, shelf); onClose(); };
  return (
    <Modal title="Add a book" onClose={onClose}>
      <label className="xl-field"><span>Title</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The Name of the Wind" /></label>
      <label className="xl-field"><span>Author</span>
        <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Patrick Rothfuss" /></label>
      <div className="xl-field"><span>Shelf</span>
        <div className="xl-choice">
          {SHELVES.map((s) => (
            <button key={s.id} className={"xl-choice-b " + (shelf === s.id ? "on" : "")} onClick={() => setShelf(s.id)}>{s.label}</button>
          ))}
        </div>
      </div>
      <button className="xl-btn solid wide" onClick={submit}>Add to collection</button>
    </Modal>
  );
}

const PERIODS = [
  { label: "2 weeks", days: 14 }, { label: "1 month", days: 30 },
  { label: "2 months", days: 60 }, { label: "3 months", days: 90 },
];
function LendModal({ book, onClose, onLend }) {
  const [borrower, setBorrower] = useState(""); const [days, setDays] = useState(60);
  const due = new Date(Date.now() + days * DAY).toISOString();
  return (
    <Modal title={`Lend "${book.title}"`} onClose={onClose}>
      <label className="xl-field"><span>Who's borrowing it?</span>
        <input autoFocus value={borrower} onChange={(e) => setBorrower(e.target.value)} placeholder="Dana" /></label>
      <div className="xl-field"><span>Loan length</span>
        <div className="xl-choice">
          {PERIODS.map((p) => (
            <button key={p.days} className={"xl-choice-b " + (days === p.days ? "on" : "")} onClick={() => setDays(p.days)}>{p.label}</button>
          ))}
        </div>
      </div>
      <p className="xl-note">Due back <b>{fmtDate(due)}</b>. You'll see a reminder card here as it approaches.</p>
      <button className="xl-btn solid wide" onClick={() => onLend(borrower, due)}>Lend the book</button>
    </Modal>
  );
}

function ExtendModal({ book, onClose, onExtend }) {
  const base = new Date(book.loan.dueAt).getTime();
  const opts = [7, 14, 30];
  return (
    <Modal title="Give more time" onClose={onClose}>
      <p className="xl-note">Currently due <b>{fmtDate(book.loan.dueAt)}</b>. Push it back by:</p>
      <div className="xl-choice col">
        {opts.map((d) => (
          <button key={d} className="xl-choice-b" onClick={() => onExtend(d)}>
            + {d === 7 ? "1 week" : d === 14 ? "2 weeks" : "1 month"}
            <em> → {fmtDate(new Date(base + d * DAY).toISOString())}</em>
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---------------- styles ----------------
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,900&family=Newsreader:opsz,wght@6..72,400;6..72,500&display=swap');

.xl-root{
  --ink:#23281f; --paper:#ece5d4; --card:#fbf8ef; --line:#d8cfb8;
  --spine:#2c4a3b; --spine-d:#1e3329; --brass:#c39a3e; --oxblood:#9a2b22; --sage:#5f7d5a;
  min-height:100vh; background:var(--paper);
  background-image:radial-gradient(rgba(120,100,60,.04) 1px, transparent 1px);
  background-size:4px 4px;
  color:var(--ink); font-family:'Newsreader',Georgia,serif; -webkit-font-smoothing:antialiased;
}
.xl-root *{box-sizing:border-box;}
.xl-root button{font-family:inherit; cursor:pointer;}

/* header */
.xl-head{background:var(--spine); background-image:linear-gradient(180deg,#31513f,#26412f); color:#efe9da; border-bottom:3px solid var(--brass);}
.xl-head-inner{max-width:960px; margin:0 auto; padding:22px 20px; display:flex; flex-wrap:wrap; align-items:flex-end; gap:16px 28px;}
.xl-brand{display:flex; flex-direction:column; margin-right:auto;}
.xl-brand-mark{font-family:'Fraunces',serif; font-weight:900; font-size:30px; letter-spacing:.5px; line-height:1;}
.xl-brand-sub{font-family:'Courier Prime',monospace; font-size:11px; letter-spacing:1px; text-transform:uppercase; color:#b9c9b3; margin-top:6px;}
.xl-stats{display:flex; gap:20px;}
.xl-stat{display:flex; flex-direction:column; align-items:flex-start;}
.xl-stat-n{font-family:'Fraunces',serif; font-size:24px; font-weight:600; line-height:1;}
.xl-stat-l{font-family:'Courier Prime',monospace; font-size:9.5px; letter-spacing:.6px; text-transform:uppercase; color:#b9c9b3; margin-top:3px;}
.xl-stat.bad .xl-stat-n{color:#f0b4ac;}
.xl-add{background:var(--brass); color:#2a2410; border:none; padding:11px 16px; border-radius:2px; font-family:'Courier Prime',monospace; font-weight:700; font-size:12px; letter-spacing:.5px; text-transform:uppercase;}
.xl-add:hover{background:#d3ac4e;}

/* main */
.xl-main{max-width:960px; margin:0 auto; padding:28px 20px 60px;}
.xl-section-title{font-family:'Fraunces',serif; font-weight:600; font-size:20px; margin:30px 0 14px; display:flex; align-items:center; gap:10px;}
.xl-section-title:before{content:""; width:14px; height:14px; background:var(--brass); display:inline-block; transform:rotate(45deg);}
.xl-empty{font-style:italic; color:#7a715c; padding:6px 2px 4px; border-left:2px solid var(--line); padding-left:14px;}

/* due-date cards */
.xl-cards{display:grid; gap:16px;}
.xl-due{background:var(--card); border:1px solid var(--line); border-radius:3px; box-shadow:0 1px 0 rgba(0,0,0,.04), 0 8px 20px rgba(60,50,20,.06); overflow:hidden; position:relative;}
.xl-due:before{content:""; position:absolute; left:0; top:0; bottom:0; width:6px; background:var(--sage);}
.xl-due.soon:before{background:var(--brass);}
.xl-due.late:before{background:var(--oxblood);}
.xl-due-head{font-family:'Courier Prime',monospace; font-size:11px; letter-spacing:3px; text-transform:uppercase; color:#8a7f66; padding:9px 16px 7px 22px; border-bottom:1px dashed var(--line);}
.xl-due-body{display:grid; grid-template-columns:1fr auto; gap:14px; padding:14px 16px 14px 22px;
  background-image:repeating-linear-gradient(transparent, transparent 27px, rgba(140,120,80,.14) 28px);}
.xl-due-book{min-width:0;}
.xl-due-title{font-family:'Fraunces',serif; font-size:19px; font-weight:600; display:block; line-height:1.25;}
.xl-due-author{font-size:14px; color:#6f6653; font-style:italic;}
.xl-due-meta{display:flex; flex-wrap:wrap; gap:4px 14px; margin-top:8px; font-family:'Courier Prime',monospace; font-size:11.5px; color:#6f6653;}
.xl-due-ext{color:var(--brass);}
.xl-stamp{align-self:start; justify-self:end; text-align:center; border:2px solid var(--sage); color:var(--sage); border-radius:4px; padding:8px 12px; transform:rotate(-4deg); font-family:'Courier Prime',monospace; box-shadow:inset 0 0 0 1px rgba(255,255,255,.4); opacity:.92;}
.xl-stamp.soon{border-color:var(--brass); color:#96741e;}
.xl-stamp.late{border-color:var(--oxblood); color:var(--oxblood);}
.xl-stamp-top{display:block; font-size:9px; letter-spacing:2px; text-transform:uppercase;}
.xl-stamp-date{display:block; font-size:14px; font-weight:700; margin:2px 0;}
.xl-stamp-status{display:block; font-size:10px; letter-spacing:.5px;}
.xl-due-actions{display:flex; gap:8px; padding:0 16px 14px 22px;}

.xl-btn{border:1px solid var(--spine); background:transparent; color:var(--spine); padding:9px 14px; border-radius:2px; font-family:'Courier Prime',monospace; font-size:12px; font-weight:700; letter-spacing:.4px; text-transform:uppercase;}
.xl-btn.solid{background:var(--spine); color:#f0ead9; border-color:var(--spine);}
.xl-btn.solid:hover{background:var(--spine-d);}
.xl-btn.ghost:hover{background:rgba(44,74,59,.07);}
.xl-btn.wide{width:100%; padding:12px; margin-top:8px;}

/* shelves */
.xl-shelf-head{display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;}
.xl-pills{display:flex; gap:6px; flex-wrap:wrap;}
.xl-pill{background:transparent; border:1px solid var(--line); color:#6f6653; padding:6px 13px; border-radius:20px; font-family:'Courier Prime',monospace; font-size:11px; letter-spacing:.4px; text-transform:uppercase;}
.xl-pill.on{background:var(--ink); color:var(--paper); border-color:var(--ink);}

.xl-grid{display:grid; grid-template-columns:repeat(auto-fill,minmax(148px,1fr)); gap:16px;}
.xl-tile{position:relative;}
.xl-cover{position:relative; aspect-ratio:2/3; border-radius:2px 5px 5px 2px; padding:16px 14px; display:flex; flex-direction:column; color:#f5efe0; overflow:hidden; box-shadow:2px 3px 10px rgba(40,30,10,.18); border-left:4px solid rgba(0,0,0,.28);}
.xl-cover-band{position:absolute; inset:0; background:linear-gradient(115deg, rgba(255,255,255,.14), transparent 40%);}
.xl-cover-title{font-family:'Fraunces',serif; font-weight:600; font-size:16px; line-height:1.2; position:relative; z-index:1;}
.xl-cover-author{font-size:12px; font-style:italic; opacity:.82; margin-top:5px; position:relative; z-index:1;}
.xl-cover-out{margin-top:auto; font-family:'Courier Prime',monospace; font-size:10px; letter-spacing:.5px; background:rgba(0,0,0,.32); align-self:flex-start; padding:3px 7px; border-radius:2px; position:relative; z-index:1;}
.xl-tile-foot{display:flex; align-items:center; justify-content:space-between; margin-top:8px;}
.xl-chip{font-family:'Courier Prime',monospace; font-size:10px; letter-spacing:.5px; text-transform:uppercase; padding:3px 8px; border-radius:2px; border:1px solid var(--line); color:#6f6653;}
.xl-chip.s-read{background:var(--sage); color:#fff; border-color:var(--sage);}
.xl-chip.s-reading{background:var(--brass); color:#2a2410; border-color:var(--brass);}
.xl-kebab{background:transparent; border:none; font-size:20px; line-height:1; color:#8a7f66; padding:0 6px;}
.xl-menu{position:absolute; right:0; top:calc(100% - 4px); z-index:20; background:var(--card); border:1px solid var(--line); border-radius:4px; box-shadow:0 10px 24px rgba(40,30,10,.18); min-width:170px; padding:5px; display:flex; flex-direction:column;}
.xl-menu button{text-align:left; background:transparent; border:none; padding:9px 11px; border-radius:3px; font-size:14px; color:var(--ink);}
.xl-menu button:hover{background:rgba(44,74,59,.08);}
.xl-menu-sep{font-family:'Courier Prime',monospace; font-size:9px; letter-spacing:1px; text-transform:uppercase; color:#a99e84; padding:8px 11px 3px;}
.xl-menu-del{color:var(--oxblood)!important;}

/* modals */
.xl-overlay{position:fixed; inset:0; background:rgba(30,25,15,.5); display:flex; align-items:center; justify-content:center; padding:18px; z-index:50; backdrop-filter:blur(2px);}
.xl-modal{background:var(--card); border-radius:5px; border:1px solid var(--line); width:100%; max-width:420px; padding:20px; box-shadow:0 20px 50px rgba(30,20,5,.35);}
.xl-modal-head{display:flex; align-items:center; justify-content:space-between; margin-bottom:14px;}
.xl-modal-head h3{font-family:'Fraunces',serif; font-weight:600; font-size:20px; margin:0;}
.xl-x{background:transparent; border:none; font-size:26px; line-height:1; color:#8a7f66;}
.xl-field{display:block; margin-bottom:14px;}
.xl-field>span{display:block; font-family:'Courier Prime',monospace; font-size:11px; letter-spacing:.6px; text-transform:uppercase; color:#7a715c; margin-bottom:6px;}
.xl-field input{width:100%; background:#fff; border:1px solid var(--line); border-radius:3px; padding:11px 12px; font-family:'Newsreader',serif; font-size:16px; color:var(--ink);}
.xl-field input:focus{outline:none; border-color:var(--spine); box-shadow:0 0 0 3px rgba(44,74,59,.12);}
.xl-choice{display:flex; flex-wrap:wrap; gap:8px;}
.xl-choice.col{flex-direction:column;}
.xl-choice-b{background:#fff; border:1px solid var(--line); border-radius:3px; padding:10px 13px; font-family:'Courier Prime',monospace; font-size:13px; color:var(--ink); text-align:left;}
.xl-choice-b em{color:#8a7f66; font-style:italic;}
.xl-choice-b.on{background:var(--spine); color:#f0ead9; border-color:var(--spine);}
.xl-note{font-size:14px; color:#6f6653; margin:4px 0 6px; line-height:1.5;}

@media (max-width:560px){
  .xl-head-inner{align-items:flex-start;}
  .xl-stats{width:100%; justify-content:space-between; gap:10px;}
  .xl-add{width:100%; text-align:center;}
  .xl-due-body{grid-template-columns:1fr;}
  .xl-stamp{justify-self:start;}
  .xl-grid{grid-template-columns:repeat(auto-fill,minmax(132px,1fr)); gap:12px;}
}
@media (prefers-reduced-motion:no-preference){
  .xl-due,.xl-tile{animation:xl-in .35s ease both;}
  @keyframes xl-in{from{opacity:0; transform:translateY(6px);} to{opacity:1; transform:none;}}
}
`;
