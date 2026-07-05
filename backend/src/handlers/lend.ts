import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  ddb, TABLE, pkUser, skBook, stripKeys, REMINDER_PK, type BookItem,
} from "../shared/ddb.js";
import { HttpError, json, parseBody, pathParam, withAuth } from "../shared/http.js";
import type { LendInput } from "../shared/types.js";

export const handler = withAuth(async (event, userId) => {
  const id = pathParam(event, "id");
  const body = parseBody<LendInput>(event);
  const borrower = (body.borrower ?? "").trim() || "A friend";
  const borrowerEmail = body.borrowerEmail?.trim() || null;
  const dueAt = body.dueAt;
  if (!dueAt || Number.isNaN(Date.parse(dueAt))) {
    throw new HttpError(400, "dueAt must be an ISO date string");
  }

  const loan = {
    borrower,
    borrowerEmail,
    lentAt: new Date().toISOString(),
    dueAt,
    extensions: 0,
    lastRemindedAt: null,
    lastReminderKind: null,
  };

  const res = await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: pkUser(userId), SK: skBook(id) },
      // Cannot lend a book that's already on loan — GSI1PK being unset is the guard.
      ConditionExpression: "attribute_exists(PK) AND attribute_not_exists(GSI1PK)",
      UpdateExpression:
        "SET #loan = :loan, GSI1PK = :gpk, GSI1SK = :gsk",
      ExpressionAttributeNames: { "#loan": "loan" },
      ExpressionAttributeValues: {
        ":loan": loan,
        ":gpk": REMINDER_PK,
        ":gsk": dueAt,
      },
      ReturnValues: "ALL_NEW",
    }),
  ).catch((err: { name?: string }) => {
    if (err.name === "ConditionalCheckFailedException") {
      throw new HttpError(409, "book not found or already on loan");
    }
    throw err;
  });

  return json(200, stripKeys(res.Attributes as BookItem));
});
