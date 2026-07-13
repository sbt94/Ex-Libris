import * as path from "node:path";
import * as fs from "node:fs";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import * as integ from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as authz from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as ses from "aws-cdk-lib/aws-ses";
import * as scheduler from "aws-cdk-lib/aws-scheduler";
import * as iam from "aws-cdk-lib/aws-iam";

export interface ExLibrisStackProps extends cdk.StackProps {
  hostedUiPrefix: string;
  callbackUrls: string[];
  logoutUrls: string[];
  billingAlarmEmail?: string;
  // Account-wide safety-net budget ceiling in USD (default 10).
  accountBudgetLimit?: number;
  // Phase 3 — SES sender for reminder digests. Skipped entirely if unset.
  senderEmail?: string;
  remindDaysBefore?: number;
  overdueCadenceDays?: number;
  remindOnDueDate?: boolean;
  scheduleCron?: string;         // default "cron(0 9 * * ? *)" — 9am
  scheduleTimezone?: string;     // default "Asia/Jerusalem"
}

export class ExLibrisStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: ExLibrisStackProps) {
    super(scope, id, props);

    // ---------- DynamoDB (single-table, on-demand) ----------
    const table = new dynamodb.Table(this, "Table", {
      partitionKey: { name: "PK", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "SK", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      // RETAIN so a stray `cdk destroy` doesn't wipe user data. Manual delete is
      // possible via the console when actually decommissioning.
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: false },
    });
    // GSI1 is sparse — only active loans carry GSI1PK/GSI1SK, so the reminder
    // query touches just the loans currently outstanding.
    table.addGlobalSecondaryIndex({
      indexName: "GSI1",
      partitionKey: { name: "GSI1PK", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "GSI1SK", type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ---------- Cognito user pool (hosted UI) ----------
    // Self-signup is OFF. Only accounts created via `aws cognito-idp admin-create-user`
    // can log in. This is the single largest cost-abuse mitigation: without a way
    // to obtain a valid JWT, an attacker can't invoke any Lambda.
    const userPool = new cognito.UserPool(this, "UserPool", {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: false } },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireDigits: true,
        requireSymbols: true,
        requireUppercase: true,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const userPoolDomain = userPool.addDomain("HostedDomain", {
      cognitoDomain: { domainPrefix: props.hostedUiPrefix },
    });

    // ---------- Static site (S3 + CloudFront) ----------
    // Bucket is private; CloudFront reads via Origin Access Control. No public
    // bucket policy, no bucket-website endpoint.
    const siteBucket = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      // DESTROY so `cdk destroy` cleanly removes the site; the actual site is
      // rebuilt from git anyway.
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const distribution = new cloudfront.Distribution(this, "SiteDistribution", {
      defaultRootObject: "index.html",
      // PRICE_CLASS_100 = only US/Canada/Europe edges. Cheapest option; adequate
      // for a personal app used from Israel/EU.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
      additionalBehaviors: {
        // config.json is the one file that must be fresh — if Cognito config
        // changes, we don't want CloudFront serving 24-hour-stale JSON.
        "/config.json": {
          origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        },
      },
      // SPA fallback: any unknown path returns index.html so client-side
      // routing works (currently unused but harmless and future-proof).
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: "/index.html", ttl: cdk.Duration.minutes(5) },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: "/index.html", ttl: cdk.Duration.minutes(5) },
      ],
    });

    const siteUrl = `https://${distribution.distributionDomainName}/`;

    // Public client (PKCE, no secret). Hosted UI OAuth code flow.
    // Callbacks include BOTH the CloudFront URL (production) and any URLs
    // passed via context (local dev at http://localhost:5173/).
    const userPoolClient = userPool.addClient("WebClient", {
      generateSecret: false,
      authFlows: { userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [
          cognito.OAuthScope.OPENID,
          cognito.OAuthScope.EMAIL,
          cognito.OAuthScope.PROFILE,
        ],
        callbackUrls: [...props.callbackUrls, siteUrl],
        logoutUrls: [...props.logoutUrls, siteUrl],
      },
      preventUserExistenceErrors: true,
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
    });

    // ---------- Lambdas ----------
    const backendDir = path.resolve(__dirname, "..", "..", "backend");
    const handlersDir = path.join(backendDir, "src", "handlers");
    const depsLockFilePath = path.join(backendDir, "package-lock.json");
    const makeFn = (name: string, file: string) => {
      // Explicit log group with 7-day retention — replaces deprecated logRetention
      // prop. Free-tier friendly and automatically cleaned up with the stack.
      const logGroup = new logs.LogGroup(this, `${name}Logs`, {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });
      return new NodejsFunction(this, name, {
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(handlersDir, file),
        handler: "handler",
        // Points NodejsFunction at the backend package so bundling resolves types +
        // package.json correctly (entry lives outside the CDK project root).
        depsLockFilePath,
        projectRoot: backendDir,
        logGroup,
        memorySize: 256,
        timeout: cdk.Duration.seconds(10),
        // NOTE: reservedConcurrentExecutions removed because this account's
        // Lambda concurrency quota is too small to reserve 5 per function while
        // keeping AWS's required 10 unreserved. The API Gateway stage throttle
        // (10 req/s, burst 20) is the primary DOS defense; the reservation
        // would be belt-and-suspenders. Request a Service Quotas increase for
        // "Concurrent executions" if you want to add this back later.
        environment: { TABLE_NAME: table.tableName },
        bundling: {
          minify: true,
          sourceMap: false,
          target: "node20",
          format: cdk.aws_lambda_nodejs.OutputFormat.ESM,
          // Node 20 runtime already ships AWS SDK v3; keeping it external shrinks
          // the bundle and drops cold-start time noticeably.
          externalModules: ["@aws-sdk/*"],
        },
      });
    };

    const listBooksFn = makeFn("ListBooksFn", "listBooks.ts");
    const createBookFn = makeFn("CreateBookFn", "createBook.ts");
    const updateBookFn = makeFn("UpdateBookFn", "updateBook.ts");
    const deleteBookFn = makeFn("DeleteBookFn", "deleteBook.ts");
    const lendFn = makeFn("LendFn", "lend.ts");
    const extendFn = makeFn("ExtendFn", "extend.ts");
    const returnFn = makeFn("ReturnFn", "returnBook.ts");
    for (const fn of [listBooksFn, createBookFn, updateBookFn, deleteBookFn, lendFn, extendFn, returnFn]) {
      table.grantReadWriteData(fn);
    }

    // ---------- HTTP API + JWT authorizer ----------
    const jwtAuthorizer = new authz.HttpJwtAuthorizer(
      "JwtAuthorizer",
      `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
      { jwtAudience: [userPoolClient.userPoolClientId] },
    );

    const api = new apigw.HttpApi(this, "Api", {
      corsPreflight: {
        // Allow the CloudFront origin as well as any dev origins.
        allowOrigins: [
          ...props.callbackUrls.map((u) => new URL(u).origin),
          `https://${distribution.distributionDomainName}`,
        ],
        allowMethods: [
          apigw.CorsHttpMethod.GET,
          apigw.CorsHttpMethod.POST,
          apigw.CorsHttpMethod.PATCH,
          apigw.CorsHttpMethod.DELETE,
          apigw.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ["authorization", "content-type"],
        maxAge: cdk.Duration.days(1),
      },
      defaultAuthorizer: jwtAuthorizer,
    });

    // Stage-level throttle: burst 20 req, sustained 10 req/sec across the whole API.
    // A personal user runs well under this; an attacker can't blow past it.
    const defaultStage = api.defaultStage!.node.defaultChild as apigw.CfnStage;
    defaultStage.defaultRouteSettings = {
      throttlingBurstLimit: 20,
      throttlingRateLimit: 10,
    };

    const route = (method: apigw.HttpMethod, path: string, fn: lambda.IFunction) =>
      api.addRoutes({
        path,
        methods: [method],
        integration: new integ.HttpLambdaIntegration(`Int${fn.node.id}`, fn),
      });

    route(apigw.HttpMethod.GET, "/books", listBooksFn);
    route(apigw.HttpMethod.POST, "/books", createBookFn);
    route(apigw.HttpMethod.PATCH, "/books/{id}", updateBookFn);
    route(apigw.HttpMethod.DELETE, "/books/{id}", deleteBookFn);
    route(apigw.HttpMethod.POST, "/books/{id}/lend", lendFn);
    route(apigw.HttpMethod.POST, "/books/{id}/extend", extendFn);
    route(apigw.HttpMethod.POST, "/books/{id}/return", returnFn);

    // ---------- Layered budget alarms ----------
    // Two budgets with distinct scopes:
    //   1. ex-libris-project — $2/mo, filtered to resources tagged
    //      project=ex-libris. Only THIS app's spend counts. The tag must be
    //      activated as a cost-allocation tag once (see README) before the
    //      filter matches anything.
    //   2. account-monthly — account-wide safety net (default $10/mo). Catches
    //      everything, including other projects in this account.
    // New logical IDs + new budget names on purpose: updating an existing
    // AWS::Budgets::Budget in place trips a CloudFormation "same name,
    // different internalId" bug; create-then-delete sidesteps it.
    if (props.billingAlarmEmail) {
      const subscriber = [
        { subscriptionType: "EMAIL", address: props.billingAlarmEmail },
      ];
      const tiered = (thresholds: { type: "ACTUAL" | "FORECASTED"; pct: number }[]) =>
        thresholds.map((t) => ({
          notification: {
            notificationType: t.type,
            comparisonOperator: "GREATER_THAN",
            threshold: t.pct,
            thresholdType: "PERCENTAGE",
          },
          subscribers: subscriber,
        }));

      new budgets.CfnBudget(this, "ProjectBudget", {
        budget: {
          budgetName: "ex-libris-project",
          budgetType: "COST",
          timeUnit: "MONTHLY",
          budgetLimit: { amount: 2, unit: "USD" },
          // user: prefix = user-defined tag; format is "user:<key>$<value>".
          costFilters: { TagKeyValue: ["user:project$ex-libris"] },
        },
        notificationsWithSubscribers: tiered([
          { type: "ACTUAL", pct: 50 },
          { type: "ACTUAL", pct: 80 },
          { type: "ACTUAL", pct: 100 },
          { type: "FORECASTED", pct: 100 },
        ]),
      });

      const accountBudget = new budgets.CfnBudget(this, "AccountBudget", {
        budget: {
          budgetName: "account-monthly",
          budgetType: "COST",
          timeUnit: "MONTHLY",
          budgetLimit: { amount: props.accountBudgetLimit ?? 10, unit: "USD" },
        },
        notificationsWithSubscribers: tiered([
          { type: "ACTUAL", pct: 80 },
          { type: "ACTUAL", pct: 100 },
          { type: "FORECASTED", pct: 100 },
        ]),
      });
      // Account-wide budget watches ALL projects — the app-wide
      // project=ex-libris tag would mislabel it as owned by this project.
      cdk.Tags.of(accountBudget).remove("project");
    }
    // ---------- Reminders (SES + Scheduler) ----------
    // Only wired up if a senderEmail is provided. Skips silently otherwise so
    // early-phase deploys can happen without SES.
    if (props.senderEmail) {
      const senderEmail = props.senderEmail;

      // Verified sender identity. On first deploy, AWS emails this address a
      // verification link that must be clicked before SES will send from it.
      // In sandbox mode, recipients must also be verified — since we email the
      // account holder (same address here), sender-verification covers it.
      new ses.EmailIdentity(this, "SenderIdentity", {
        identity: ses.Identity.email(senderEmail),
      });

      const reminderLogGroup = new logs.LogGroup(this, "ReminderFnLogs", {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });
      const reminderFn = new NodejsFunction(this, "ReminderFn", {
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(handlersDir, "reminder.ts"),
        handler: "handler",
        depsLockFilePath,
        projectRoot: backendDir,
        logGroup: reminderLogGroup,
        memorySize: 256,
        timeout: cdk.Duration.minutes(1),
        environment: {
          TABLE_NAME: table.tableName,
          USER_POOL_ID: userPool.userPoolId,
          SENDER_EMAIL: senderEmail,
          SITE_URL: siteUrl,
          REMIND_DAYS_BEFORE: String(props.remindDaysBefore ?? 3),
          OVERDUE_CADENCE_DAYS: String(props.overdueCadenceDays ?? 7),
          REMIND_ON_DUE_DATE: String(props.remindOnDueDate ?? true),
        },
        bundling: {
          minify: true,
          sourceMap: false,
          target: "node20",
          format: cdk.aws_lambda_nodejs.OutputFormat.ESM,
          externalModules: ["@aws-sdk/*"],
        },
      });
      table.grantReadWriteData(reminderFn);
      // GSI1 read access — the Lambda queries by GSI1PK="REMINDER".
      reminderFn.addToRolePolicy(new iam.PolicyStatement({
        actions: ["dynamodb:Query"],
        resources: [`${table.tableArn}/index/*`],
      }));
      // Send from the verified SES identity only.
      reminderFn.addToRolePolicy(new iam.PolicyStatement({
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: [
          `arn:aws:ses:${this.region}:${this.account}:identity/${senderEmail}`,
        ],
      }));
      // Look up owner email via ListUsers with `sub` filter.
      reminderFn.addToRolePolicy(new iam.PolicyStatement({
        actions: ["cognito-idp:ListUsers"],
        resources: [userPool.userPoolArn],
      }));

      // EventBridge Scheduler → daily invoke of reminderFn.
      const schedulerRole = new iam.Role(this, "ReminderSchedulerRole", {
        assumedBy: new iam.ServicePrincipal("scheduler.amazonaws.com"),
      });
      reminderFn.grantInvoke(schedulerRole);
      new scheduler.CfnSchedule(this, "ReminderSchedule", {
        flexibleTimeWindow: { mode: "OFF" },
        scheduleExpression: props.scheduleCron ?? "cron(0 9 * * ? *)",
        scheduleExpressionTimezone: props.scheduleTimezone ?? "Asia/Jerusalem",
        target: {
          arn: reminderFn.functionArn,
          roleArn: schedulerRole.roleArn,
          retryPolicy: { maximumRetryAttempts: 2 },
        },
        description: "Ex Libris — daily due-date reminder digest",
      });

      new cdk.CfnOutput(this, "ReminderFnName", { value: reminderFn.functionName });
    }

    void cloudwatch; // reserved for future custom metrics; keeps import intent visible

    // ---------- Deploy the frontend build to S3 ----------
    // Requires `npm --prefix ../frontend run build` to have been run first,
    // so frontend/dist exists. Guarded with a friendly error message so a
    // fresh clone doesn't silently deploy an empty site.
    const hostedUiDomain = `${userPoolDomain.domainName}.auth.${this.region}.amazoncognito.com`;
    const distDir = path.join(__dirname, "..", "..", "frontend", "dist");
    if (!fs.existsSync(distDir) || !fs.existsSync(path.join(distDir, "index.html"))) {
      throw new Error(
        `frontend/dist not found. Run \`npm --prefix ../frontend run build\` before \`cdk deploy\`.`,
      );
    }
    new s3deploy.BucketDeployment(this, "SiteDeployment", {
      sources: [
        s3deploy.Source.asset(distDir),
        // Runtime config — CDK resolves the tokens at deploy time, so the
        // JSON in S3 contains the actual API URL, pool ID, etc.
        s3deploy.Source.jsonData("config.json", {
          apiBaseUrl: api.apiEndpoint,
          userPoolId: userPool.userPoolId,
          clientId: userPoolClient.userPoolClientId,
          domain: hostedUiDomain,
        }),
      ],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ["/*"],
      // Small Lambda that runs BucketDeployment — 128 MB is enough for our tiny
      // frontend bundle and keeps CloudWatch retention footprint minimal.
      memoryLimit: 256,
      logRetention: logs.RetentionDays.ONE_WEEK,
    });

    // ---------- Outputs ----------
    new cdk.CfnOutput(this, "SiteUrl", { value: siteUrl, description: "Public CloudFront URL for the app" });
    new cdk.CfnOutput(this, "ApiUrl", { value: api.apiEndpoint });
    new cdk.CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
    new cdk.CfnOutput(this, "UserPoolClientId", { value: userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, "HostedUiDomain", { value: hostedUiDomain });
    new cdk.CfnOutput(this, "Region", { value: this.region });
    new cdk.CfnOutput(this, "TableName", { value: table.tableName });
  }
}
