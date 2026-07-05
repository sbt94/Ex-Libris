import type {
  Book,
  CreateBookInput,
  LendInput,
  UpdateBookInput,
} from "../types";

export interface ApiClient {
  listBooks(): Promise<Book[]>;
  createBook(input: CreateBookInput): Promise<Book>;
  updateBook(id: string, patch: UpdateBookInput): Promise<Book>;
  deleteBook(id: string): Promise<void>;
  lendBook(id: string, input: LendInput): Promise<Book>;
  extendLoan(id: string, days: number): Promise<Book>;
  returnBook(id: string): Promise<Book>;
}

// ---- mock client (Phase 1) ---------------------------------------------------
// Backed by localStorage so data survives reload — mirrors the prototype's
// window.storage behavior. Phase 2 swaps this for a fetch-based client.

const STORE_KEY = "exlibris:mock:v2";
const DAY = 24 * 60 * 60 * 1000;

function loadAll(): Book[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw) as Book[];
  } catch {
    /* first run */
  }
  const seed = seedBooks();
  saveAll(seed);
  return seed;
}

function saveAll(books: Book[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(books));
  } catch {
    /* storage unavailable */
  }
}

function seedBooks(): Book[] {
  const now = Date.now();
  const id = () => Math.random().toString(36).slice(2, 10);
  return [
    {
      id: id(),
      title: "שם הרוח",
      author: "פטריק רות'פוס",
      shelf: "reading",
      addedAt: new Date(now - 5 * DAY).toISOString(),
      loan: null,
    },
    {
      id: id(),
      title: "פיראנסי",
      author: "סוזנה קלארק",
      shelf: "read",
      addedAt: new Date(now - 30 * DAY).toISOString(),
      loan: {
        borrower: "דנה",
        lentAt: new Date(now - 55 * DAY).toISOString(),
        dueAt: new Date(now + 2 * DAY).toISOString(),
        extensions: 1,
      },
    },
    {
      id: id(),
      title: "עומק בשמיים",
      author: "ורנור וינג'",
      shelf: "to-read",
      addedAt: new Date(now - 2 * DAY).toISOString(),
      loan: null,
    },
  ];
}

function delay<T>(value: T, ms = 20): Promise<T> {
  return new Promise((r) => setTimeout(() => r(value), ms));
}

function newId(): string {
  const g = globalThis as { crypto?: Crypto };
  if (g.crypto && "randomUUID" in g.crypto) return g.crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

class MockClient implements ApiClient {
  async listBooks(): Promise<Book[]> {
    return delay(loadAll());
  }
  async createBook(input: CreateBookInput): Promise<Book> {
    const books = loadAll();
    const book: Book = {
      id: newId(),
      title: input.title.trim(),
      author: input.author.trim(),
      shelf: input.shelf,
      addedAt: new Date().toISOString(),
      loan: null,
    };
    saveAll([book, ...books]);
    return delay(book);
  }
  async updateBook(id: string, patch: UpdateBookInput): Promise<Book> {
    const books = loadAll();
    let updated: Book | undefined;
    const next = books.map((b) => {
      if (b.id !== id) return b;
      updated = { ...b, ...patch };
      return updated;
    });
    if (!updated) throw new Error("Book not found");
    saveAll(next);
    return delay(updated);
  }
  async deleteBook(id: string): Promise<void> {
    const books = loadAll();
    saveAll(books.filter((b) => b.id !== id));
    return delay(undefined);
  }
  async lendBook(id: string, input: LendInput): Promise<Book> {
    const books = loadAll();
    let updated: Book | undefined;
    const next = books.map((b) => {
      if (b.id !== id) return b;
      updated = {
        ...b,
        loan: {
          borrower: input.borrower.trim() || "A friend",
          borrowerEmail: input.borrowerEmail ?? null,
          lentAt: new Date().toISOString(),
          dueAt: input.dueAt,
          extensions: 0,
        },
      };
      return updated;
    });
    if (!updated) throw new Error("Book not found");
    saveAll(next);
    return delay(updated);
  }
  async extendLoan(id: string, days: number): Promise<Book> {
    const books = loadAll();
    let updated: Book | undefined;
    const next = books.map((b) => {
      if (b.id !== id || !b.loan) return b;
      const dueAt = new Date(
        new Date(b.loan.dueAt).getTime() + days * DAY,
      ).toISOString();
      updated = {
        ...b,
        loan: { ...b.loan, dueAt, extensions: b.loan.extensions + 1 },
      };
      return updated;
    });
    if (!updated) throw new Error("Book not found or not on loan");
    saveAll(next);
    return delay(updated);
  }
  async returnBook(id: string): Promise<Book> {
    const books = loadAll();
    let updated: Book | undefined;
    const next = books.map((b) => {
      if (b.id !== id) return b;
      updated = { ...b, loan: null };
      return updated;
    });
    if (!updated) throw new Error("Book not found");
    saveAll(next);
    return delay(updated);
  }
}

export const api: ApiClient = new MockClient();
