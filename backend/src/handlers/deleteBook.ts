import { DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, pkUser, skBook } from "../shared/ddb.js";
import { HttpError, noContent, pathParam, withAuth } from "../shared/http.js";

export const handler = withAuth(async (event, userId) => {
  const id = pathParam(event, "id");
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE,
      Key: { PK: pkUser(userId), SK: skBook(id) },
      ConditionExpression: "attribute_exists(PK)",
    }),
  ).catch((err: { name?: string }) => {
    if (err.name === "ConditionalCheckFailedException") {
      throw new HttpError(404, "book not found");
    }
    throw err;
  });
  return noContent();
});
