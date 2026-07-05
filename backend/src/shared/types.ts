// Kept in sync with frontend/src/types.ts by convention. When adding a field,
// change both places. Shared code is a Phase 4 nice-to-have; for now, duplication.

export type Shelf = "to-read" | "reading" | "read";

export interface Loan {
  borrower: string;
  borrowerEmail?: string | null;
  lentAt: string;
  dueAt: string;
  extensions: number;
  lastRemindedAt?: string | null;
  lastReminderKind?: "due_soon" | "due_today" | "overdue" | null;
}

export interface Book {
  id: string;
  userId: string;
  title: string;
  author: string;
  shelf: Shelf;
  addedAt: string;
  loan: Loan | null;
}

export interface CreateBookInput {
  title: string;
  author: string;
  shelf: Shelf;
}

export interface UpdateBookInput {
  title?: string;
  author?: string;
  shelf?: Shelf;
}

export interface LendInput {
  borrower: string;
  borrowerEmail?: string | null;
  dueAt: string;
}
