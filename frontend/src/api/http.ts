import type {
  Book,
  CreateBookInput,
  LendInput,
  UpdateBookInput,
} from "../types";
import type { ApiClient } from "./client";
import type { AuthConfig } from "../auth/config";
import { getIdToken } from "../auth/pkce";

export class HttpClient implements ApiClient {
  constructor(private cfg: AuthConfig) {}

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const token = await getIdToken(this.cfg);
    if (!token) throw new Error("not authenticated");
    const res = await fetch(this.cfg.apiBaseUrl + path, {
      ...init,
      headers: {
        ...(init?.headers ?? {}),
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
    });
    if (res.status === 204) return undefined as T;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`API ${res.status}: ${body || res.statusText}`);
    }
    return (await res.json()) as T;
  }

  listBooks(): Promise<Book[]> {
    return this.req("/books");
  }
  createBook(input: CreateBookInput): Promise<Book> {
    return this.req("/books", { method: "POST", body: JSON.stringify(input) });
  }
  updateBook(id: string, patch: UpdateBookInput): Promise<Book> {
    return this.req(`/books/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }
  async deleteBook(id: string): Promise<void> {
    await this.req(`/books/${id}`, { method: "DELETE" });
  }
  lendBook(id: string, input: LendInput): Promise<Book> {
    return this.req(`/books/${id}/lend`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }
  extendLoan(id: string, days: number): Promise<Book> {
    return this.req(`/books/${id}/extend`, {
      method: "POST",
      body: JSON.stringify({ days }),
    });
  }
  returnBook(id: string): Promise<Book> {
    return this.req(`/books/${id}/return`, { method: "POST" });
  }
}
