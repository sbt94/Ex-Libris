#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import { ExLibrisStack } from "../lib/exlibris-stack";

const app = new cdk.App();

const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION ?? "us-east-1";

// Optional local overrides. Personal values (email, hosted-UI prefix) live here
// instead of cdk.json so they're never committed. Copy local-config.example.json
// to local-config.json and fill it in before `cdk deploy`.
let local: Record<string, unknown> = {};
const localPath = path.join(__dirname, "..", "local-config.json");
if (fs.existsSync(localPath)) {
  local = JSON.parse(fs.readFileSync(localPath, "utf-8"));
}
const ctx = <T>(key: string): T | undefined =>
  (local[key] as T | undefined) ?? (app.node.tryGetContext(key) as T | undefined);

const hostedUiPrefix = ctx<string>("hostedUiPrefix") as string;
const callbackUrls = ctx<string[]>("callbackUrls");
const logoutUrls = ctx<string[]>("logoutUrls");
const billingAlarmEmail = ctx<string>("billingAlarmEmail");
const senderEmail = ctx<string>("senderEmail");
const remindDaysBefore = ctx<number>("remindDaysBefore");
const overdueCadenceDays = ctx<number>("overdueCadenceDays");
const scheduleCron = ctx<string>("scheduleCron");
const scheduleTimezone = ctx<string>("scheduleTimezone");
const accountBudgetLimit = ctx<number>("accountBudgetLimit");

// Tag every resource in the app. This flows to all taggable resources (Lambda,
// DDB, S3, CloudFront, Cognito, log groups, ...) and is the basis for the
// tag-scoped project budget. Costs are attributed to the tag only from the
// moment the resource carries it — history is not retroactive.
cdk.Tags.of(app).add("project", "ex-libris");

if (!hostedUiPrefix) {
  throw new Error(
    "cdk.json context 'hostedUiPrefix' is required (Cognito hosted UI needs a globally-unique prefix, e.g. \"exlibris-<yourname>\").",
  );
}

new ExLibrisStack(app, "ExLibrisStack", {
  env: { account, region },
  hostedUiPrefix,
  callbackUrls: callbackUrls ?? ["http://localhost:5173/"],
  logoutUrls: logoutUrls ?? ["http://localhost:5173/"],
  billingAlarmEmail: billingAlarmEmail || undefined,
  senderEmail: senderEmail || undefined,
  remindDaysBefore,
  overdueCadenceDays,
  scheduleCron,
  scheduleTimezone,
  accountBudgetLimit,
});
