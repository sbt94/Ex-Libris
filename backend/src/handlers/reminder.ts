import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { ddb, TABLE, REMINDER_PK, type BookItem } from "../shared/ddb.js";
import { readConfig, shouldRemind, daysLeft, type ReminderKind } from "../shared/reminder.js";
import { buildDigest, type DueBook } from "../shared/email.js";

const ses = new SESClient({});
const cognito = new CognitoIdentityProviderClient({});

const SENDER = process.env.SENDER_EMAIL;
const POOL_ID = process.env.USER_POOL_ID;
const SITE_URL = process.env.SITE_URL;

interface Pending {
  item: BookItem;
  kind: ReminderKind;
  due: DueBook;
}

// EventBridge Scheduler invokes this daily. Also safe to invoke manually via
// `aws lambda invoke` for testing without waiting for the cron.
export const handler = async () => {
  if (!SENDER || !POOL_ID) {
    throw new Error("SENDER_EMAIL and USER_POOL_ID env vars are required");
  }

  const cfg = readConfig();
  const nowMs = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const cutoff = new Date(nowMs + (cfg.remindDaysBefore + 1) * DAY).toISOString();

  // Sparse GSI1 means this touches only currently-active loans due within
  // the reminder window (or already overdue). Everything else is invisible.
  const scan = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: "GSI1",
      KeyConditionExpression: "GSI1PK = :pk AND GSI1SK <= :cutoff",
      ExpressionAttributeValues: { ":pk": REMINDER_PK, ":cutoff": cutoff },
    }),
  );

  const byOwner = new Map<string, Pending[]>();
  for (const raw of scan.Items ?? []) {
    const item = raw as BookItem;
    if (!item.loan) continue;
    const kind = shouldRemind(item.loan, nowMs, cfg);
    if (!kind) continue;
    const pending: Pending = {
      item,
      kind,
      due: {
        title: item.title,
        author: item.author,
        borrower: item.loan.borrower,
        dueAt: item.loan.dueAt,
        daysLeft: daysLeft(item.loan.dueAt, nowMs),
        extensions: item.loan.extensions,
      },
    };
    const list = byOwner.get(item.userId) ?? [];
    list.push(pending);
    byOwner.set(item.userId, list);
  }

  let sent = 0;
  let skipped = 0;
  for (const [userId, pendings] of byOwner) {
    const email = await lookupEmail(userId);
    if (!email) {
      console.warn("no email found for owner", userId);
      skipped += pendings.length;
      continue;
    }
    const digest = buildDigest(pendings.map((p) => p.due), SITE_URL);
    try {
      await ses.send(
        new SendEmailCommand({
          Source: SENDER,
          Destination: { ToAddresses: [email] },
          Message: {
            Subject: { Data: digest.subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: digest.text, Charset: "UTF-8" },
              Html: { Data: digest.html, Charset: "UTF-8" },
            },
          },
        }),
      );
    } catch (err) {
      // SES sandbox rejects unverified recipients. Log and skip so one bad
      // address doesn't break reminders for everyone else.
      const name = (err as { name?: string }).name;
      console.warn(`SES send failed for ${email} (${name ?? "unknown"}):`, err);
      skipped += pendings.length;
      continue;
    }
    sent += pendings.length;
    await Promise.all(pendings.map((p) => markReminded(p)));
  }

  const result = { checked: scan.Items?.length ?? 0, sent, skipped };
  console.log("reminder run", result);
  return result;
};

async function lookupEmail(userId: string): Promise<string | null> {
  // Cognito 'sub' isn't the Username in most pools; ListUsers with a sub filter
  // is the canonical lookup. 1 API call per owner per day — well under limits.
  try {
    const res = await cognito.send(
      new ListUsersCommand({
        UserPoolId: POOL_ID!,
        Filter: `sub = "${userId}"`,
        Limit: 1,
      }),
    );
    const user = res.Users?.[0];
    return user?.Attributes?.find((a) => a.Name === "email")?.Value ?? null;
  } catch (err) {
    console.warn("lookupEmail failed for", userId, err);
    return null;
  }
}

async function markReminded(p: Pending): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: p.item.PK, SK: p.item.SK },
      UpdateExpression:
        "SET #loan.lastRemindedAt = :now, #loan.lastReminderKind = :kind",
      ConditionExpression: "attribute_exists(#loan)",
      ExpressionAttributeNames: { "#loan": "loan" },
      ExpressionAttributeValues: {
        ":now": new Date().toISOString(),
        ":kind": p.kind,
      },
    }),
  );
}
