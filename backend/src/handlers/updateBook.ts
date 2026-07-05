import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, pkUser, skBook, stripKeys, type BookItem } from "../shared/ddb.js";
import { HttpError, json, parseBody, pathParam, withAuth } from "../shared/http.js";
import type { Shelf, UpdateBookInput } from "../shared/types.js";

const SHELVES: Shelf[] = ["to-read", "reading", "read"];

export const handler = withAuth(async (event, userId) => {
  const id = pathParam(event, "id");
  const patch = parseBody<UpdateBookInput>(event);

  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets: string[] = [];

  if (patch.title !== undefined) {
    const t = patch.title.trim();
    if (!t) throw new HttpError(400, "title cannot be empty");
    names["#title"] = "title";
    values[":title"] = t;
    sets.push("#title = :title");
  }
  if (patch.author !== undefined) {
    names["#author"] = "author";
    values[":author"] = patch.author.trim();
    sets.push("#author = :author");
  }
  if (patch.shelf !== undefined) {
    if (!SHELVES.includes(patch.shelf)) throw new HttpError(400, "invalid shelf");
    names["#shelf"] = "shelf";
    values[":shelf"] = patch.shelf;
    sets.push("#shelf = :shelf");
  }
  if (sets.length === 0) throw new HttpError(400, "no fields to update");

  const res = await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: pkUser(userId), SK: skBook(id) },
      UpdateExpression: "SET " + sets.join(", "),
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ConditionExpression: "attribute_exists(PK)",
      ReturnValues: "ALL_NEW",
    }),
  ).catch((err: { name?: string }) => {
    if (err.name === "ConditionalCheckFailedException") {
      throw new HttpError(404, "book not found");
    }
    throw err;
  });

  return json(200, stripKeys(res.Attributes as BookItem));
});
