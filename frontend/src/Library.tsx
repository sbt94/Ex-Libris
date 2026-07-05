import { useEffect, useState } from "react";
import { api } from "./api";
import type { Book, Shelf } from "./types";

const DAY = 24 * 60 * 60 * 1000;

const SPINES = [
  "#2C4A3B", "#7A2E24", "#324B6E", "#7A5A1E",
  "#4A2F52", "#1E5C5A", "#6E3B2E", "#3A4A2C",
];
function coverColor(str: string): string {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return SPINES[h % SPINES.length];
}

const SHELVES: { id: Shelf; label: string }[] = [
  { id: "to-read", label: "לקריאה" },
  { id: "reading", label: "בקריאה" },
  { id: "read", label: "נקראו" },
];
const shelfLabel = (id: Shelf): string =>
  SHELVES.find((s) => s.id === id)?.label ?? id;

function daysLeft(dueAt: string): number {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const due = new Date(dueAt); due.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - start.getTime()) / DAY);
}
function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("he-IL", {
    day: "numeric", month: "long", year: "numeric",
  });
}
function statusLabel(d: number): string {
  if (d < 0) {
    const n = Math.abs(d);
    return n === 1 ? "יום אחד באיחור" : `${n} ימי איחור`;
  }
  if (d === 0) return "יש להחזיר היום";
  if (d === 1) return "יום אחד נותר";
  return `${d} ימים נותרו`;
}

type FilterKind = "all" | Shelf;

export default function Library() {
  const [books, setBooks] = useState<Book[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [showAdd, setShowAdd] = useState(false);
  const [lendFor, setLendFor] = useState<string | null>(null);
  const [extendFor, setExtendFor] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const list = await api.listBooks();
        setBooks(list);
      } catch {
        /* first run or api unavailable */
      }
      setLoaded(true);
    })();
  }, []);

  const addBook = async (title: string, author: string, shelf: Shelf) => {
    if (!title.trim()) return;
    const book = await api.createBook({ title, author, shelf });
    setBooks((prev) => [book, ...prev]);
  };
  const setShelf = async (id: string, shelf: Shelf) => {
    const book = await api.updateBook(id, { shelf });
    setBooks((prev) => prev.map((x) => (x.id === id ? book : x)));
  };
  const removeBook = async (id: string) => {
    await api.deleteBook(id);
    setBooks((prev) => prev.filter((x) => x.id !== id));
  };
  const lend = async (
    id: string,
    borrower: string,
    borrowerEmail: string | null,
    dueAt: string,
  ) => {
    const book = await api.lendBook(id, { borrower, borrowerEmail, dueAt });
    setBooks((prev) => prev.map((x) => (x.id === id ? book : x)));
  };
  const extend = async (id: string, days: number) => {
    const book = await api.extendLoan(id, days);
    setBooks((prev) => prev.map((x) => (x.id === id ? book : x)));
  };
  const returnBook = async (id: string) => {
    const book = await api.returnBook(id);
    setBooks((prev) => prev.map((x) => (x.id === id ? book : x)));
  };

  const onLoan = books
    .filter((b): b is Book & { loan: NonNullable<Book["loan"]> } => !!b.loan)
    .sort((a, z) => daysLeft(a.loan.dueAt) - daysLeft(z.loan.dueAt));
  const overdue = onLoan.filter((b) => daysLeft(b.loan.dueAt) < 0).length;
  const shelfBooks = books.filter(
    (b) => filter === "all" || b.shelf === filter,
  );

  if (!loaded) {
    return (
      <div className="xl-root">
        <style>{CSS}</style>
        <main className="xl-main">
          <p className="xl-empty">פותח את הספרייה…</p>
        </main>
      </div>
    );
  }

  const lendBook = lendFor ? books.find((b) => b.id === lendFor) : null;
  const extendBook = extendFor ? books.find((b) => b.id === extendFor) : null;

  return (
    <div className="xl-root">
      <style>{CSS}</style>

      <header className="xl-head">
        <div className="xl-head-inner">
          <div className="xl-brand">
            <span className="xl-brand-mark">Ex Libris</span>
            <span className="xl-brand-sub">הספרים שלך, ולאן הם נודדים</span>
          </div>
          <div className="xl-stats">
            <Stat n={books.length} label="באוסף" />
            <Stat n={onLoan.length} label="בהשאלה" />
            <Stat n={overdue} label="באיחור" tone={overdue ? "bad" : ""} />
          </div>
          <button className="xl-add" onClick={() => setShowAdd(true)}>+ הוספת ספר</button>
        </div>
      </header>

      <main className="xl-main">
        <section>
          <h2 className="xl-section-title">בהשאלה אצל חברים</h2>
          {onLoan.length === 0 ? (
            <p className="xl-empty">כל הספרים על המדף. כשתשאיל ספר, כרטיס תאריך ההחזרה יופיע כאן.</p>
          ) : (
            <div className="xl-cards">
              {onLoan.map((b) => (
                <DueCard
                  key={b.id}
                  book={b}
                  onExtend={() => setExtendFor(b.id)}
                  onReturn={() => returnBook(b.id)}
                />
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="xl-shelf-head">
            <h2 className="xl-section-title">המדפים</h2>
            <div className="xl-pills">
              <Pill active={filter === "all"} onClick={() => setFilter("all")}>הכל</Pill>
              {SHELVES.map((s) => (
                <Pill key={s.id} active={filter === s.id} onClick={() => setFilter(s.id)}>{s.label}</Pill>
              ))}
            </div>
          </div>

          {shelfBooks.length === 0 ? (
            <p className="xl-empty">
              {books.length === 0
                ? "אין ספרים עדיין. הוסף את הראשון כדי להתחיל את האוסף."
                : "המדף הזה ריק."}
            </p>
          ) : (
            <div className="xl-grid">
              {shelfBooks.map((b) => (
                <BookTile
                  key={b.id}
                  book={b}
                  onShelf={(s) => setShelf(b.id, s)}
                  onLend={() => setLendFor(b.id)}
                  onReturn={() => returnBook(b.id)}
                  onRemove={() => removeBook(b.id)}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      {showAdd && <AddModal onClose={() => setShowAdd(false)} onAdd={addBook} />}
      {lendBook && (
        <LendModal
          book={lendBook}
          onClose={() => setLendFor(null)}
          onLend={(borrower, borrowerEmail, dueAt) => {
            void lend(lendBook.id, borrower, borrowerEmail, dueAt);
            setLendFor(null);
          }}
        />
      )}
      {extendBook && extendBook.loan && (
        <ExtendModal
          book={{ ...extendBook, loan: extendBook.loan }}
          onClose={() => setExtendFor(null)}
          onExtend={(days) => {
            void extend(extendBook.id, days);
            setExtendFor(null);
          }}
        />
      )}
    </div>
  );
}

function Stat({ n, label, tone }: { n: number; label: string; tone?: string }) {
  return (
    <div className={"xl-stat " + (tone || "")}>
      <span className="xl-stat-n">{n}</span>
      <span className="xl-stat-l">{label}</span>
    </div>
  );
}
function Pill({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={"xl-pill " + (active ? "on" : "")} onClick={onClick}>
      {children}
    </button>
  );
}

// -------- due-date card (the signature element) --------
function DueCard({
  book, onExtend, onReturn,
}: {
  book: Book & { loan: NonNullable<Book["loan"]> };
  onExtend: () => void;
  onReturn: () => void;
}) {
  const d = daysLeft(book.loan.dueAt);
  const late = d < 0;
  const soon = d >= 0 && d <= 7;
  const tone = late ? "late" : soon ? "soon" : "ok";
  return (
    <article className={"xl-due " + tone}>
      <div className="xl-due-head">תאריך&nbsp;החזרה</div>
      <div className="xl-due-body">
        <div className="xl-due-book">
          <span className="xl-due-title">{book.title}</span>
          {book.author && <span className="xl-due-author">{book.author}</span>}
        </div>
        <div className="xl-due-meta">
          <span className="xl-due-borrower">בהשאלה אצל <b>{book.loan.borrower}</b></span>
          <span className="xl-due-since">מאז {fmtDate(book.loan.lentAt)}</span>
          {book.loan.extensions > 0 && (
            <span className="xl-due-ext">הוארך ×{book.loan.extensions}</span>
          )}
        </div>
        <div className={"xl-stamp " + tone}>
          <span className="xl-stamp-top">{late ? "באיחור" : "להחזיר עד"}</span>
          <span className="xl-stamp-date">{fmtDate(book.loan.dueAt)}</span>
          <span className="xl-stamp-status">{statusLabel(d)}</span>
        </div>
      </div>
      <div className="xl-due-actions">
        <button className="xl-btn ghost" onClick={onExtend}>הארכת השאלה</button>
        <button className="xl-btn solid" onClick={onReturn}>סמן שהוחזר</button>
      </div>
    </article>
  );
}

// -------- book tile --------
function BookTile({
  book, onShelf, onLend, onReturn, onRemove,
}: {
  book: Book;
  onShelf: (s: Shelf) => void;
  onLend: () => void;
  onReturn: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const c = coverColor(book.title + book.author);
  return (
    <article className="xl-tile">
      <div className="xl-cover" style={{ background: c }}>
        <div className="xl-cover-band" />
        <span className="xl-cover-title">{book.title}</span>
        {book.author && <span className="xl-cover-author">{book.author}</span>}
        {book.loan && <span className="xl-cover-out">אצל {book.loan.borrower}</span>}
      </div>
      <div className="xl-tile-foot">
        <span className={"xl-chip s-" + book.shelf}>{shelfLabel(book.shelf)}</span>
        <button className="xl-kebab" onClick={() => setOpen((o) => !o)} aria-label="אפשרויות">⋯</button>
      </div>
      {open && (
        <div className="xl-menu" onMouseLeave={() => setOpen(false)}>
          {!book.loan ? (
            <button onClick={() => { onLend(); setOpen(false); }}>השאלה לחבר</button>
          ) : (
            <button onClick={() => { onReturn(); setOpen(false); }}>סמן שהוחזר</button>
          )}
          <div className="xl-menu-sep">העבר למדף</div>
          {SHELVES.filter((s) => s.id !== book.shelf).map((s) => (
            <button key={s.id} onClick={() => { onShelf(s.id); setOpen(false); }}>
              {s.label}
            </button>
          ))}
          <button className="xl-menu-del" onClick={() => { onRemove(); setOpen(false); }}>
            הסרת הספר
          </button>
        </div>
      )}
    </article>
  );
}

// -------- modals --------
function Modal({
  title, children, onClose,
}: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="xl-overlay" onClick={onClose}>
      <div className="xl-modal" onClick={(e) => e.stopPropagation()}>
        <div className="xl-modal-head">
          <h3>{title}</h3>
          <button className="xl-x" onClick={onClose} aria-label="סגור">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function AddModal({
  onClose, onAdd,
}: { onClose: () => void; onAdd: (title: string, author: string, shelf: Shelf) => void }) {
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [shelf, setShelf] = useState<Shelf>("to-read");
  const submit = () => {
    if (!title.trim()) return;
    onAdd(title, author, shelf);
    onClose();
  };
  return (
    <Modal title="הוספת ספר" onClose={onClose}>
      <label className="xl-field">
        <span>כותרת</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="שם הרוח" />
      </label>
      <label className="xl-field">
        <span>מחבר</span>
        <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="פטריק רות'פוס" />
      </label>
      <div className="xl-field">
        <span>מדף</span>
        <div className="xl-choice">
          {SHELVES.map((s) => (
            <button
              key={s.id}
              className={"xl-choice-b " + (shelf === s.id ? "on" : "")}
              onClick={() => setShelf(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <button className="xl-btn solid wide" onClick={submit}>הוספה לאוסף</button>
    </Modal>
  );
}

const PERIODS: { label: string; days: number }[] = [
  { label: "שבועיים", days: 14 },
  { label: "חודש", days: 30 },
  { label: "חודשיים", days: 60 },
  { label: "3 חודשים", days: 90 },
];

function LendModal({
  book, onClose, onLend,
}: {
  book: Book;
  onClose: () => void;
  onLend: (borrower: string, borrowerEmail: string | null, dueAt: string) => void;
}) {
  const [borrower, setBorrower] = useState("");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState(60);
  const due = new Date(Date.now() + days * DAY).toISOString();
  return (
    <Modal title={`השאלת "${book.title}"`} onClose={onClose}>
      <label className="xl-field">
        <span>מי לוקח את הספר?</span>
        <input autoFocus value={borrower} onChange={(e) => setBorrower(e.target.value)} placeholder="דנה" />
      </label>
      <label className="xl-field">
        <span>אימייל (רשות)</span>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="dana@example.com"
          dir="ltr"
        />
      </label>
      <div className="xl-field">
        <span>משך ההשאלה</span>
        <div className="xl-choice">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              className={"xl-choice-b " + (days === p.days ? "on" : "")}
              onClick={() => setDays(p.days)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <p className="xl-note">
        להחזיר עד <b>{fmtDate(due)}</b>. כרטיס תזכורת יופיע כאן ככל שהמועד יתקרב.
      </p>
      <button
        className="xl-btn solid wide"
        onClick={() => onLend(borrower, email.trim() ? email.trim() : null, due)}
      >
        השאלת הספר
      </button>
    </Modal>
  );
}

function ExtendModal({
  book, onClose, onExtend,
}: {
  book: Book & { loan: NonNullable<Book["loan"]> };
  onClose: () => void;
  onExtend: (days: number) => void;
}) {
  const base = new Date(book.loan.dueAt).getTime();
  const opts: { days: number; label: string }[] = [
    { days: 7, label: "שבוע" },
    { days: 14, label: "שבועיים" },
    { days: 30, label: "חודש" },
  ];
  return (
    <Modal title="הארכת השאלה" onClose={onClose}>
      <p className="xl-note">
        כרגע יש להחזיר עד <b>{fmtDate(book.loan.dueAt)}</b>. דחיית ההחזרה ב:
      </p>
      <div className="xl-choice col">
        {opts.map((o) => (
          <button key={o.days} className="xl-choice-b" onClick={() => onExtend(o.days)}>
            + {o.label}
            <em> ← {fmtDate(new Date(base + o.days * DAY).toISOString())}</em>
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---------------- styles ----------------
// RTL-safe: uses CSS logical properties (padding-inline-*, border-inline-*, inset-inline-*)
// so the same rules work in LTR too. Fonts: Frank Ruhl Libre (serif display + body,
// Hebrew) with Fraunces/Newsreader as Latin fallback; Heebo replaces Courier Prime for
// the small-caps chrome since Courier Prime has no Hebrew glyphs.
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Frank+Ruhl+Libre:wght@400;500;700;900&family=Heebo:wght@400;500;700;800&family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,900&family=Newsreader:opsz,wght@6..72,400;6..72,500&display=swap');

.xl-root{
  --ink:#23281f; --paper:#ece5d4; --card:#fbf8ef; --line:#d8cfb8;
  --spine:#2c4a3b; --spine-d:#1e3329; --brass:#c39a3e; --oxblood:#9a2b22; --sage:#5f7d5a;
  --serif:'Frank Ruhl Libre','Newsreader',Georgia,serif;
  --display:'Frank Ruhl Libre','Fraunces',serif;
  --chrome:'Heebo','Courier Prime',system-ui,sans-serif;
  min-height:100vh; background:var(--paper);
  background-image:radial-gradient(rgba(120,100,60,.04) 1px, transparent 1px);
  background-size:4px 4px;
  color:var(--ink); font-family:var(--serif); -webkit-font-smoothing:antialiased;
}
.xl-root *{box-sizing:border-box;}
.xl-root button{font-family:inherit; cursor:pointer;}

/* header */
.xl-head{background:var(--spine); background-image:linear-gradient(180deg,#31513f,#26412f); color:#efe9da; border-bottom:3px solid var(--brass);}
.xl-head-inner{max-width:960px; margin:0 auto; padding:22px 20px; display:flex; flex-wrap:wrap; align-items:flex-end; gap:16px 28px;}
.xl-brand{display:flex; flex-direction:column; margin-inline-end:auto;}
.xl-brand-mark{font-family:'Fraunces',var(--display); font-weight:900; font-size:30px; letter-spacing:.5px; line-height:1;}
.xl-brand-sub{font-family:var(--chrome); font-size:12px; letter-spacing:.5px; color:#b9c9b3; margin-top:6px;}
.xl-stats{display:flex; gap:20px;}
.xl-stat{display:flex; flex-direction:column; align-items:flex-start;}
.xl-stat-n{font-family:var(--display); font-size:26px; font-weight:700; line-height:1;}
.xl-stat-l{font-family:var(--chrome); font-size:11px; letter-spacing:.3px; color:#b9c9b3; margin-top:4px;}
.xl-stat.bad .xl-stat-n{color:#f0b4ac;}
.xl-add{background:var(--brass); color:#2a2410; border:none; padding:11px 16px; border-radius:2px; font-family:var(--chrome); font-weight:700; font-size:13px; letter-spacing:.3px;}
.xl-add:hover{background:#d3ac4e;}

/* main */
.xl-main{max-width:960px; margin:0 auto; padding:28px 20px 60px;}
.xl-section-title{font-family:var(--display); font-weight:700; font-size:22px; margin:30px 0 14px; display:flex; align-items:center; gap:10px;}
.xl-section-title:before{content:""; width:14px; height:14px; background:var(--brass); display:inline-block; transform:rotate(45deg); flex:0 0 auto;}
.xl-empty{font-style:italic; color:#7a715c; padding:6px 2px 4px; border-inline-start:2px solid var(--line); padding-inline-start:14px;}

/* due-date cards */
.xl-cards{display:grid; gap:16px;}
.xl-due{background:var(--card); border:1px solid var(--line); border-radius:3px; box-shadow:0 1px 0 rgba(0,0,0,.04), 0 8px 20px rgba(60,50,20,.06); overflow:hidden; position:relative;}
.xl-due:before{content:""; position:absolute; inset-inline-start:0; top:0; bottom:0; width:6px; background:var(--sage);}
.xl-due.soon:before{background:var(--brass);}
.xl-due.late:before{background:var(--oxblood);}
.xl-due-head{font-family:var(--chrome); font-size:12px; letter-spacing:.4px; color:#8a7f66; padding-block:9px 7px; padding-inline:22px 16px; border-bottom:1px dashed var(--line);}
.xl-due-body{display:grid; grid-template-columns:1fr auto; gap:14px; padding-block:14px; padding-inline:22px 16px;
  background-image:repeating-linear-gradient(transparent, transparent 27px, rgba(140,120,80,.14) 28px);}
.xl-due-book{min-width:0;}
.xl-due-title{font-family:var(--display); font-size:20px; font-weight:700; display:block; line-height:1.25;}
.xl-due-author{font-size:15px; color:#6f6653; font-style:italic;}
.xl-due-meta{display:flex; flex-wrap:wrap; gap:4px 14px; margin-top:8px; font-family:var(--chrome); font-size:12.5px; color:#6f6653;}
.xl-due-ext{color:var(--brass);}
.xl-stamp{align-self:start; justify-self:end; text-align:center; border:2px solid var(--sage); color:var(--sage); border-radius:4px; padding:8px 12px; transform:rotate(-4deg); font-family:var(--chrome); box-shadow:inset 0 0 0 1px rgba(255,255,255,.4); opacity:.92;}
.xl-stamp.soon{border-color:var(--brass); color:#96741e;}
.xl-stamp.late{border-color:var(--oxblood); color:var(--oxblood);}
.xl-stamp-top{display:block; font-size:10px; letter-spacing:.4px;}
.xl-stamp-date{display:block; font-size:15px; font-weight:800; margin:2px 0;}
.xl-stamp-status{display:block; font-size:11px;}
.xl-due-actions{display:flex; gap:8px; padding-block:0 14px; padding-inline:22px 16px;}

.xl-btn{border:1px solid var(--spine); background:transparent; color:var(--spine); padding:10px 14px; border-radius:2px; font-family:var(--chrome); font-size:13px; font-weight:700; letter-spacing:.2px;}
.xl-btn.solid{background:var(--spine); color:#f0ead9; border-color:var(--spine);}
.xl-btn.solid:hover{background:var(--spine-d);}
.xl-btn.ghost:hover{background:rgba(44,74,59,.07);}
.xl-btn.wide{width:100%; padding:12px; margin-top:8px;}

/* shelves */
.xl-shelf-head{display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;}
.xl-pills{display:flex; gap:6px; flex-wrap:wrap;}
.xl-pill{background:transparent; border:1px solid var(--line); color:#6f6653; padding:6px 13px; border-radius:20px; font-family:var(--chrome); font-size:12.5px;}
.xl-pill.on{background:var(--ink); color:var(--paper); border-color:var(--ink);}

.xl-grid{display:grid; grid-template-columns:repeat(auto-fill,minmax(148px,1fr)); gap:16px;}
.xl-tile{position:relative;}
.xl-cover{position:relative; aspect-ratio:2/3; padding:16px 14px; display:flex; flex-direction:column; color:#f5efe0; overflow:hidden; box-shadow:2px 3px 10px rgba(40,30,10,.18);
  border-start-start-radius:5px; border-start-end-radius:2px; border-end-end-radius:2px; border-end-start-radius:5px;
  border-inline-end:4px solid rgba(0,0,0,.28);
}
.xl-cover-band{position:absolute; inset:0; background:linear-gradient(-115deg, rgba(255,255,255,.14), transparent 40%);}
.xl-cover-title{font-family:var(--display); font-weight:700; font-size:17px; line-height:1.2; position:relative; z-index:1; word-break:break-word;}
.xl-cover-author{font-size:13px; font-style:italic; opacity:.82; margin-top:5px; position:relative; z-index:1;}
.xl-cover-out{margin-top:auto; font-family:var(--chrome); font-size:11px; background:rgba(0,0,0,.32); align-self:flex-start; padding:3px 7px; border-radius:2px; position:relative; z-index:1;}
.xl-tile-foot{display:flex; align-items:center; justify-content:space-between; margin-top:8px; gap:8px;}
.xl-chip{font-family:var(--chrome); font-size:11px; padding:3px 8px; border-radius:2px; border:1px solid var(--line); color:#6f6653;}
.xl-chip.s-read{background:var(--sage); color:#fff; border-color:var(--sage);}
.xl-chip.s-reading{background:var(--brass); color:#2a2410; border-color:var(--brass);}
.xl-kebab{background:transparent; border:none; font-size:22px; line-height:1; color:#8a7f66; padding:4px 8px; min-width:36px; min-height:36px;}
.xl-menu{position:absolute; inset-inline-end:0; top:calc(100% - 4px); z-index:20; background:var(--card); border:1px solid var(--line); border-radius:4px; box-shadow:0 10px 24px rgba(40,30,10,.18); min-width:180px; padding:5px; display:flex; flex-direction:column;}
.xl-menu button{text-align:start; background:transparent; border:none; padding:10px 12px; border-radius:3px; font-size:15px; color:var(--ink); font-family:var(--serif);}
.xl-menu button:hover{background:rgba(44,74,59,.08);}
.xl-menu-sep{font-family:var(--chrome); font-size:11px; color:#a99e84; padding:8px 12px 3px;}
.xl-menu-del{color:var(--oxblood)!important;}

/* modals */
.xl-overlay{position:fixed; inset:0; background:rgba(30,25,15,.5); display:flex; align-items:center; justify-content:center; padding:18px; z-index:50; backdrop-filter:blur(2px);}
.xl-modal{background:var(--card); border-radius:5px; border:1px solid var(--line); width:100%; max-width:420px; padding:20px; box-shadow:0 20px 50px rgba(30,20,5,.35);}
.xl-modal-head{display:flex; align-items:center; justify-content:space-between; margin-bottom:14px;}
.xl-modal-head h3{font-family:var(--display); font-weight:700; font-size:22px; margin:0;}
.xl-x{background:transparent; border:none; font-size:26px; line-height:1; color:#8a7f66; padding:4px 8px;}
.xl-field{display:block; margin-bottom:14px;}
.xl-field>span{display:block; font-family:var(--chrome); font-size:12px; letter-spacing:.2px; color:#7a715c; margin-bottom:6px;}
.xl-field input{width:100%; background:#fff; border:1px solid var(--line); border-radius:3px; padding:12px 12px; font-family:var(--serif); font-size:17px; color:var(--ink);}
.xl-field input:focus{outline:none; border-color:var(--spine); box-shadow:0 0 0 3px rgba(44,74,59,.12);}
.xl-choice{display:flex; flex-wrap:wrap; gap:8px;}
.xl-choice.col{flex-direction:column;}
.xl-choice-b{background:#fff; border:1px solid var(--line); border-radius:3px; padding:11px 13px; font-family:var(--chrome); font-size:14px; color:var(--ink); text-align:start;}
.xl-choice-b em{color:#8a7f66; font-style:italic;}
.xl-choice-b.on{background:var(--spine); color:#f0ead9; border-color:var(--spine);}
.xl-note{font-size:15px; color:#6f6653; margin:4px 0 6px; line-height:1.55;}

@media (max-width:640px){
  .xl-head-inner{align-items:flex-start; padding:18px 16px;}
  .xl-brand{margin-inline-end:0; width:100%;}
  .xl-brand-mark{font-size:26px;}
  .xl-stats{width:100%; justify-content:space-between; gap:8px;}
  .xl-stat-n{font-size:22px;}
  .xl-add{width:100%; text-align:center; padding:13px;}
  .xl-main{padding:20px 14px 60px;}
  .xl-section-title{font-size:20px; margin:22px 0 12px;}
  .xl-due-body{grid-template-columns:1fr;}
  .xl-stamp{justify-self:start;}
  .xl-due-head, .xl-due-body, .xl-due-actions{padding-inline:18px 14px;}
  .xl-grid{grid-template-columns:repeat(auto-fill,minmax(128px,1fr)); gap:12px;}
  .xl-cover-title{font-size:15px;}
  .xl-cover-author{font-size:12px;}
  .xl-modal{padding:18px; max-width:100%;}
  .xl-menu{min-width:200px;}
  .xl-btn{padding:11px 14px;}
}
@media (prefers-reduced-motion:no-preference){
  .xl-due,.xl-tile{animation:xl-in .35s ease both;}
  @keyframes xl-in{from{opacity:0; transform:translateY(6px);} to{opacity:1; transform:none;}}
}
`;
