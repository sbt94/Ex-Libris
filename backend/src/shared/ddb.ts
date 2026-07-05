import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { Book, Loan } from "./types.js";

const raw = new DynamoDBClient({});
export const ddb = DynamoDBDocumentClient.from(raw, {
  marshallOptions: { removeUndefinedValues: true, convertClassInstanceToMap: false },
});

export const TABLE = process.env.TABLE_NAME!;
if (!TABLE) throw new Error("TABLE_NAME env var is required");

// Key builders — a book lives at (USER#userId, BOOK#bookId).
export const pkUser = (userId: string) => `USER#${userId}`;
export const skBook = (bookId: string) => `BOOK#${bookId}`;
export const skLoanHistory = (lentAt: string, bookId: string) =>
  `LOAN#${lentAt}#${bookId}`;

// GSI1 (sparse) surfaces active loans by due date so the reminder scan is cheap.
export const REMINDER_PK = "REMINDER";

// A book item includes the composite keys, the domain fields, and optional
// GSI1 attributes when a loan is active. Type marshalled by DocumentClient.
export interface BookItem extends Book {
  PK: string;
  SK: string;
  GSI1PK?: string;
  GSI1SK?: string;
}

// Convert a book item into the wire Book (drops storage keys).
export function stripKeys(item: BookItem): Book {
  const { PK, SK, GSI1PK, GSI1SK, ...book } = item;
  void PK; void SK; void GSI1PK; void GSI1SK;
  return book;
}

// A loan history item — written on return so lending history survives even after
// the active loan is cleared from the book row.
export interface LoanHistoryItem {
  PK: string;
  SK: string;
  bookId: string;
  bookTitle: string;
  loan: Loan & { returnedAt: string };
}
