export type Shelf = "to-read" | "reading" | "read";

export interface Loan {
  borrower: string;
  borrowerEmail?: string | null;
  lentAt: string;
  dueAt: string;
  extensions: number;
}

export interface Book {
  id: string;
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
