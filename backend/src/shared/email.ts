// Builds the Hebrew RTL digest email. HTML matches the app's warm-paper +
// green-spine aesthetic. Plain-text fallback for accessibility.

export interface DueBook {
  title: string;
  author: string;
  borrower: string;
  dueAt: string;
  daysLeft: number;
  extensions: number;
}

export interface Digest {
  subject: string;
  text: string;
  html: string;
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

function toneColor(d: number): string {
  if (d < 0) return "#9a2b22";  // oxblood
  if (d <= 7) return "#96741e"; // brass
  return "#5f7d5a";              // sage
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildDigest(books: DueBook[], siteUrl?: string): Digest {
  const overdue = books.filter((b) => b.daysLeft < 0).length;
  const subject = overdue > 0
    ? `Ex Libris — ${overdue === 1 ? "ספר אחד באיחור" : `${overdue} ספרים באיחור`}`
    : `Ex Libris — תזכורת השאלה`;

  const textLines = books.map((b) => {
    const s = statusLabel(b.daysLeft);
    const ext = b.extensions > 0 ? ` (הוארך ×${b.extensions})` : "";
    return `• "${b.title}" מאת ${b.author} — אצל ${b.borrower} — ${s}${ext}`;
  });
  const text = [
    "תזכורת מהספרייה שלך:",
    "",
    ...textLines,
    "",
    siteUrl ? `לניהול ההשאלות: ${siteUrl}` : "",
  ].filter(Boolean).join("\n");

  const rows = books.map((b) => {
    const color = toneColor(b.daysLeft);
    const label = b.daysLeft < 0 ? "באיחור" : "להחזיר עד";
    const ext = b.extensions > 0
      ? `<span style="color:#c39a3e; font-family:sans-serif; font-size:12px; margin-inline-start:8px;">הוארך ×${b.extensions}</span>`
      : "";
    return `
      <tr>
        <td style="padding:14px 20px; border-bottom:1px dashed #d8cfb8; font-family:'Frank Ruhl Libre',Georgia,serif;">
          <div style="font-weight:700; font-size:18px; color:#23281f; line-height:1.25;">${esc(b.title)}</div>
          <div style="color:#6f6653; font-size:14px; font-style:italic; margin-top:2px;">${esc(b.author)}</div>
          <div style="color:#6f6653; font-size:13px; margin-top:8px; font-family:sans-serif;">
            בהשאלה אצל <b style="color:#23281f;">${esc(b.borrower)}</b>${ext}
          </div>
        </td>
        <td style="padding:14px 20px; border-bottom:1px dashed #d8cfb8; text-align:end; vertical-align:top; white-space:nowrap;">
          <div style="display:inline-block; border:2px solid ${color}; color:${color}; border-radius:4px; padding:8px 12px; font-family:sans-serif;">
            <div style="font-size:9px; letter-spacing:2px; text-transform:uppercase;">${label}</div>
            <div style="font-size:14px; font-weight:700; margin-top:2px;">${fmtDate(b.dueAt)}</div>
            <div style="font-size:11px; margin-top:2px;">${statusLabel(b.daysLeft)}</div>
          </div>
        </td>
      </tr>`;
  }).join("");

  const cta = siteUrl
    ? `<div style="text-align:center; padding:18px;"><a href="${esc(siteUrl)}" style="background:#c39a3e; color:#2a2410; text-decoration:none; padding:11px 18px; border-radius:2px; font-family:sans-serif; font-weight:700; font-size:14px;">פתיחת הספרייה</a></div>`
    : "";

  const html = `<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"><title>${esc(subject)}</title></head>
<body style="background:#ece5d4; margin:0; padding:20px; -webkit-font-smoothing:antialiased;">
  <table role="presentation" style="max-width:560px; margin:0 auto; background:#fbf8ef; border:1px solid #d8cfb8; border-radius:5px; border-collapse:collapse; width:100%; box-shadow:0 8px 20px rgba(60,50,20,.08);">
    <tr>
      <td colspan="2" style="background:#2c4a3b; color:#efe9da; padding:18px 20px; border-radius:5px 5px 0 0; border-bottom:3px solid #c39a3e;">
        <div style="font-family:'Fraunces',Georgia,serif; font-weight:900; font-size:26px; letter-spacing:.5px;">Ex Libris</div>
        <div style="font-family:sans-serif; font-size:11px; letter-spacing:.5px; color:#b9c9b3; margin-top:5px;">תזכורת ספרים</div>
      </td>
    </tr>
    ${rows}
    <tr><td colspan="2">${cta}</td></tr>
  </table>
</body></html>`;

  return { subject, text, html };
}
