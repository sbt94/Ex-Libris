import {
  TransactWriteCommand,
  GetCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  ddb, TABLE, pkUser, skBook, skLoanHistory, stripKeys,
  type BookItem, type LoanHistoryItem,
} from "../shared/ddb.js";
import { HttpError, json, pathParam, withAuth } from "../shared/http.js";

export const handler = withAuth(async (event, userId) => {
  const id = pathParam(event, "id");

  const current = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK: pkUser(userId), SK: skBook(id) },
    }),
  );
  const book = current.Item as BookItem | undefined;
  if (!book) throw new HttpError(404, "book not found");
  if (!book.loan) throw new HttpError(409, "book is not on loan");

  const returnedAt = new Date().toISOString();
  const history: LoanHistoryItem = {
    PK: pkUser(userId),
    SK: skLoanHistory(book.loan.lentAt, id),
    bookId: id,
    bookTitle: book.title,
    loan: { ...book.loan, returnedAt },
  };

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: TABLE,
            Item: history,
            ConditionExpression: "attribute_not_exists(PK)",
          },
        },
        {
          Update: {
            TableName: TABLE,
            Key: { PK: pkUser(userId), SK: skBook(id) },
            UpdateExpression:
              "SET #loan = :null REMOVE GSI1PK, GSI1SK",
            ConditionExpression: "attribute_exists(#loan)",
            ExpressionAttributeNames: { "#loan": "loan" },
            ExpressionAttributeValues: { ":null": null },
          },
        },
      ],
    }),
  );

  const updated: BookItem = {
    ...book,
    loan: null,
  };
  delete updated.GSI1PK;
  delete updated.GSI1SK;
  return json(200, stripKeys(updated));
});
