import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, pkUser, skBook, stripKeys, type BookItem } from "../shared/ddb.js";
import { HttpError, json, parseBody, pathParam, withAuth } from "../shared/http.js";

const DAY = 24 * 60 * 60 * 1000;

interface ExtendBody {
  days: number;
}

export const handler = withAuth(async (event, userId) => {
  const id = pathParam(event, "id");
  const body = parseBody<ExtendBody>(event);
  const days = Number(body.days);
  if (!Number.isFinite(days) || days <= 0 || days > 365) {
    throw new HttpError(400, "days must be between 1 and 365");
  }

  // Read current loan to compute the new dueAt (UpdateItem alone can't do
  // date arithmetic on a string attribute).
  const current = await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: pkUser(userId), SK: skBook(id) },
      // No-op update just to fetch current attributes atomically with the guard.
      UpdateExpression: "SET #loan.extensions = if_not_exists(#loan.extensions, :zero)",
      ConditionExpression: "attribute_exists(PK) AND attribute_exists(#loan)",
      ExpressionAttributeNames: { "#loan": "loan" },
      ExpressionAttributeValues: { ":zero": 0 },
      ReturnValues: "ALL_NEW",
    }),
  ).catch((err: { name?: string }) => {
    if (err.name === "ConditionalCheckFailedException") {
      throw new HttpError(404, "book not on loan");
    }
    throw err;
  });

  const book = current.Attributes as BookItem;
  if (!book.loan) throw new HttpError(404, "book not on loan");
  const newDue = new Date(new Date(book.loan.dueAt).getTime() + days * DAY).toISOString();

  const res = await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: pkUser(userId), SK: skBook(id) },
      UpdateExpression:
        "SET #loan.dueAt = :due, #loan.extensions = #loan.extensions + :one, " +
        "GSI1SK = :due, " +
        // Reset reminder state so the new due date can trigger a fresh due_soon nudge.
        "#loan.lastRemindedAt = :null, #loan.lastReminderKind = :null",
      ConditionExpression: "attribute_exists(PK) AND attribute_exists(#loan)",
      ExpressionAttributeNames: { "#loan": "loan" },
      ExpressionAttributeValues: { ":due": newDue, ":one": 1, ":null": null },
      ReturnValues: "ALL_NEW",
    }),
  );

  return json(200, stripKeys(res.Attributes as BookItem));
});
