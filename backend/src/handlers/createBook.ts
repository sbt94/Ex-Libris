import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import { ddb, TABLE, pkUser, skBook, stripKeys, type BookItem } from "../shared/ddb.js";
import { HttpError, json, parseBody, withAuth } from "../shared/http.js";
import type { CreateBookInput, Shelf } from "../shared/types.js";

const SHELVES: Shelf[] = ["to-read", "reading", "read"];

export const handler = withAuth(async (event, userId) => {
  const body = parseBody<CreateBookInput>(event);
  const title = (body.title ?? "").trim();
  const author = (body.author ?? "").trim();
  const shelf = body.shelf;
  if (!title) throw new HttpError(400, "title is required");
  if (!SHELVES.includes(shelf)) throw new HttpError(400, "invalid shelf");

  const id = randomUUID();
  const item: BookItem = {
    PK: pkUser(userId),
    SK: skBook(id),
    id,
    userId,
    title,
    author,
    shelf,
    addedAt: new Date().toISOString(),
    loan: null,
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return json(201, stripKeys(item));
});
