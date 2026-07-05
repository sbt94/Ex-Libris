import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, pkUser, stripKeys, type BookItem } from "../shared/ddb.js";
import { json, withAuth } from "../shared/http.js";

export const handler = withAuth(async (_event, userId) => {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: { ":pk": pkUser(userId), ":sk": "BOOK#" },
    }),
  );
  const books = (res.Items ?? []).map((it) => stripKeys(it as BookItem));
  books.sort((a, z) => z.addedAt.localeCompare(a.addedAt));
  return json(200, books);
});
