# Ex Libris

A personal library + book-lending app. Catalog what you own, track what friends have borrowed, and (soon) get an email digest when a loan is due back.

**Hebrew UI (RTL), mobile-first, fully serverless on AWS.**

Runs for **effectively $0/month on the AWS free tier**, ~$0.30–$1/month after.

---

## Table of contents

- [Screens](#screens)
- [Architecture](#architecture)
- [AWS service choices](#aws-service-choices)
- [Repo layout](#repo-layout)
- [Design decisions](#design-decisions)
- [Data model](#data-model)
- [API](#api)
- [Security](#security)
- [Cost & abuse mitigation](#cost--abuse-mitigation)
- [Observability](#observability)
- [Local development](#local-development)
- [Cloud deployment](#cloud-deployment)
- [Reminders](#reminders)
- [Operations](#operations)
- [Roadmap](#roadmap)

---

## Screens

- **Header** — stats (in collection, on loan, overdue) and the amber "+ הוספת ספר" button.
- **Out with friends** — a card per active loan, sorted by urgency, with a tilted "return by" stamp that goes sage → amber → oxblood as the due date approaches.
- **The shelves** — filterable grid of book covers (spine colors hashed from title+author for visual variety).
- **Modals** — add book, lend to a friend (borrower + optional email + loan length), extend loan (+7/+14/+30 days).
- **Login** — Cognito Hosted UI redirect flow, themed splash before/after.

Mobile layout collapses to a single column at 640px; kebab menu targets are enlarged for touch.

---

## Architecture

```mermaid
flowchart LR
    U[Browser<br/>React SPA<br/>Hebrew RTL]
    CF[CloudFront<br/>PRICE_CLASS_100]
    S3[(S3<br/>site bucket<br/>index.html<br/>config.json)]
    COG[Cognito<br/>User Pool +<br/>Hosted UI]
    API[API Gateway<br/>HTTP API<br/>JWT authorizer<br/>10 req/s throttle]
    L[7 Lambdas<br/>Node 20 TS]
    DDB[(DynamoDB<br/>single-table<br/>+ GSI1)]
    B[[EventBridge<br/>daily scheduler]]
    LR[Reminder Lambda]
    SES[SES<br/>verified sender]

    U -- HTTPS --> CF
    CF -- OAC --> S3
    U -. PKCE OAuth code .-> COG
    COG -. id_token .-> U
    U -- Bearer JWT --> API
    API -- verify --> COG
    API --> L
    L --> DDB
    B --> LR
    LR --> DDB
    LR --> SES
    SES -. digest email .-> U
```

### Request lifecycle — "add a book"

1. Browser loads `index.html` from CloudFront (cached at the edge).
2. `main.tsx` fetches `/config.json` (uncached), gets Cognito + API values.
3. User clicks login → Cognito Hosted UI → PKCE code exchange → `id_token` in localStorage.
4. User submits "add book" → `fetch(POST /books, Authorization: Bearer <id_token>)`.
5. API Gateway's JWT authorizer verifies the token against the Cognito JWKS, extracts `sub`, allows the request.
6. `createBook` Lambda receives event with `event.requestContext.authorizer.jwt.claims.sub` — uses it as `PK=USER#<sub>` on the DDB `PutItem`.
7. DDB stores the item at `(USER#<sub>, BOOK#<uuid>)`, returns.
8. Lambda returns 201 + the created book. Frontend prepends to state.

### Request lifecycle — "lend a book"

Same auth flow, but the Lambda:
- Sets `book.loan = { borrower, dueAt, extensions: 0, ... }`.
- **Also writes `GSI1PK="REMINDER", GSI1SK=<dueAt>`** to the same item.
- Uses `ConditionExpression: attribute_not_exists(GSI1PK)` — can't lend a book that's already lent (409 if it is).

The GSI is sparse: it only indexes items that carry those attributes. When the book is returned, we `REMOVE GSI1PK, GSI1SK` and the item vanishes from the index. The daily reminder scan queries the index by due-date range and sees only currently outstanding loans — no table scan.

---

## AWS service choices

Why each service instead of the obvious alternatives. Everything below is "as configured for this app" — not a general take on the service.

### Compute — Lambda over Fargate / EC2

| Option | Idle cost | Notes |
|---|---|---|
| **Lambda** | **$0** | 1M invocations + 400K GB-sec/mo free forever. Personal-app traffic doesn't come close. |
| Fargate 0.25 vCPU + 0.5 GB | ~$8/mo 24×7 | Below the free tier ceiling only briefly. |
| EC2 t4g.nano | ~$3/mo | Free for 12 mo, then not. Also needs an OS to maintain. |

Trade-off: 200–400 ms cold start on the first request per idle Lambda. Acceptable for interactive use; unacceptable for latency-critical APIs.

### Storage — DynamoDB over Aurora / RDS

| Option | Idle cost | Notes |
|---|---|---|
| **DynamoDB on-demand** | **$0** | 25 GB free forever. Pay per request. |
| Aurora Serverless v2 | ~$85/mo min | 0.5 ACU floor × $0.12/hr × 730 hr. |
| RDS db.t4g.micro | ~$12/mo | Free tier ends after year 1. |
| DocumentDB | ~$200/mo | No serverless option below `t3.medium`. |

Trade-off: no relational joins, no schema, no ad-hoc analytical queries. Single-table design forces access-pattern-first thinking, which is the point.

### API — HTTP API over REST API

- **HTTP API: $1.00 / M requests.** REST API: $3.50 / M — 70% more.
- HTTP API has a **native JWT authorizer** (validates against Cognito's JWKS at the edge). REST API needs a custom Lambda authorizer, which adds a per-request Lambda invocation.
- REST API's edge over HTTP: usage plans + API keys, request/response transformations. None of which we need.

### Auth — Cognito over Auth0 / Firebase Auth / Clerk

| Option | Free tier | First paid tier |
|---|---|---|
| **Cognito** | **50,000 MAUs forever** | $0.0055/MAU beyond |
| Auth0 | 7,500 MAUs | $23/mo starting |
| Firebase Auth | 10K verifications/mo | $0.0055/verification |
| Clerk | 10,000 MAUs | $25/mo starting |

Cognito is unglamorous — the Hosted UI looks like 2015 and customization is limited. But at this price the aesthetic loss is acceptable, and PKCE + JWT + hosted UI + admin-create-user cover every flow this app needs.

### Static hosting — S3 + CloudFront over Amplify Hosting / Vercel / Netlify

- **S3 + CloudFront:** $0.023/GB storage + $0.085/GB egress after 1 TB free tier (year 1). Full control over cache behaviors (crucial for `config.json`).
- **Amplify Hosting:** convenient (git-push deploys) but adds a management console outside the CDK stack, and bandwidth pricing is quirky.
- **Vercel / Netlify:** great DX but hard caps then $20+/mo per project. Also introduces a cross-cloud dependency.

### Reminders — EventBridge Scheduler over EventBridge Rules / cron

- **Scheduler** (newer): timezone-aware crons, per-schedule IAM role, one-time schedules, `flexibleTimeWindow`. 14M invocations/mo free.
- EventBridge Rules with `schedule()`: works but is UTC-only and uses the shared bus (harder IAM scoping).

### Email — SES over SendGrid / Mailgun / Postmark

- **SES from Lambda:** 200 emails/day free forever. $0.10 per 1,000 after.
- SendGrid: 100/day free, then $19.95/mo starting tier.
- Mailgun: 5,000/mo for 3 months, then $35/mo.

Trade-off: SES starts in sandbox mode — sends only to verified addresses. Since this app emails the account holder (same person who's the verified sender), sandbox is sufficient. Moving to production access is a support ticket.

### IaC — CDK over Terraform / Serverless Framework

- **CDK:** TypeScript types for every resource, drift detection via CloudFormation, one language shared with the Lambda code, native support for L2 constructs (`NodejsFunction` bundles with esbuild, `Distribution` with sane defaults).
- Terraform: multi-cloud but doubles the toolchain for a single-cloud project. HCL types are weaker than TS. State management is your problem.
- Serverless Framework: works, but adds an abstraction layer over CloudFormation that leaks in weird places, and its plugin ecosystem introduces upgrade churn.

Trade-off: CDK is a leaky abstraction over CloudFormation — some CFN quirks bleed through (like the `AWS::Budgets::Budget` update-vs-replace collision we hit and worked around by manually deleting the budget before re-deploying).

---

## Repo layout

```
ex-libris/
├── frontend/                  Vite + React + TypeScript
│   ├── src/
│   │   ├── Library.tsx        Migrated prototype component (Hebrew RTL)
│   │   ├── App.tsx            Wraps Library in AuthGate
│   │   ├── AuthGate.tsx       Splash → login → app; adds logout FAB
│   │   ├── main.tsx           Loads /config.json before render
│   │   ├── types.ts           Book, Loan, Shelf, DTOs
│   │   ├── api/
│   │   │   ├── client.ts      ApiClient interface + MockClient (localStorage)
│   │   │   ├── http.ts        HttpClient (Bearer JWT, fetch)
│   │   │   └── index.ts       Auto-selects mock vs http based on config
│   │   └── auth/
│   │       ├── config.ts      Reads window.__EXLIBRIS_CONFIG__ or VITE_* env
│   │       └── pkce.ts        ~100-line PKCE OAuth client (no amplify)
│   └── vite.config.ts, tsconfig.*, index.html, .env.example
│
├── backend/                   Lambda handlers (Node 20 / TypeScript)
│   └── src/
│       ├── shared/
│       │   ├── types.ts       Domain types (mirror frontend)
│       │   ├── ddb.ts         DocumentClient + key builders
│       │   └── http.ts        withAuth wrapper, JSON responses, HttpError
│       └── handlers/
│           ├── listBooks.ts
│           ├── createBook.ts
│           ├── updateBook.ts
│           ├── deleteBook.ts
│           ├── lend.ts
│           ├── extend.ts
│           ├── returnBook.ts  (transactional: history + clear loan)
│           └── reminder.ts    Daily digest (invoked by EventBridge Scheduler)
│
└── infra/                     AWS CDK (TypeScript, single stack)
    ├── bin/exlibris.ts        App entry — reads context from cdk.json
    ├── lib/exlibris-stack.ts  All resources
    └── cdk.json               Context (hostedUiPrefix, callbacks, budget email)
```

---

## Design decisions

The nine choices that make the difference between "works" and "cheap, safe, and simple."

### 1. Serverless-first, no always-on compute

Compared to ECS Fargate + RDS (~$30/mo minimum idle), Lambda + DynamoDB + Cognito idle at $0. The trade-off is a 200–400 ms cold-start on the first request per Lambda per ~15 minutes. Acceptable for a personal app.

### 2. Single-table DynamoDB

Everything a user has lives in one table under `PK=USER#<sub>`:
- Books: `SK=BOOK#<bookId>`
- Loan history (once we return a book): `SK=LOAN#<lentAt>#<bookId>`

One `Query` returns all a user's data. No joins. No schema migrations. Free-tier friendly at any realistic scale.

**Downside** — cross-tenant queries (e.g. "everyone who borrowed a book from Dana") are impossible with this layout. For a personal library, fine. For a real multi-user SaaS, you'd add more access patterns via more GSIs.

### 3. Sparse GSI1 for reminders

`GSI1PK="REMINDER", GSI1SK=<dueAt>` — set only when a loan is active. The reminder Lambda (Phase 3) will `Query GSI1PK=REMINDER AND GSI1SK BETWEEN today AND today+3d` to get exactly the loans it needs. Not a table scan; not even a filtered scan. This is the DynamoDB trick you don't learn from intro tutorials.

### 4. Multi-tenant via JWT partition key, not middleware

Every handler is a two-liner:
```ts
export const handler = withAuth(async (event, userId) => {
  // userId is jwt.sub; use it as PK. Cross-tenant reads not representable.
});
```
No `WHERE userId=?` to forget. The DDB partition key IS the tenant boundary.

### 5. PKCE OAuth by hand, no aws-amplify

`aws-amplify` is ~200 KB gzipped and does a lot of things we don't need. Three flows (login/callback/logout) fit in ~100 lines of browser-native code using `crypto.subtle.digest('SHA-256')` for the code challenge. Zero dependencies, tiny bundle.

### 6. Lambdas bundled with `@aws-sdk/*` external

Node 20 runtime ships AWS SDK v3. Bundling it in adds ~5 MB per Lambda and slows cold starts. `externalModules: ["@aws-sdk/*"]` in `NodejsFunction`'s bundling config gives us **1.5–2.5 KB** bundles and ~150 ms faster cold starts.

### 7. Return is a `TransactWriteItems`

Returning a book writes a loan-history row *and* clears the active loan on the book, atomically. No possibility of a half-committed state if the Lambda dies mid-op.

### 8. One CDK stack, not four

Textbook advice says split by lifecycle (DataStack / ApiStack / WebStack / SchedulerStack). For this size, splitting adds cross-stack imports that make iteration and `cdk destroy` awkward. One stack is easier to reason about; we split when the codebase demands it.

### 9. Hebrew-first, not i18n

No `i18next`, no string tables. Rewrote UI strings in Hebrew directly and switched `padding-left` → `padding-inline-start` throughout. Same CSS renders correctly in both directions via logical properties. Fonts: Frank Ruhl Libre (serif) + Heebo (sans) replacing Fraunces + Courier Prime, which have no Hebrew glyphs. Latin fallbacks preserved for the "Ex Libris" wordmark.

### Runtime config injection

The frontend gets its Cognito + API URLs from `/config.json`, which CDK writes to the S3 bucket at deploy time using `Source.jsonData`. Tokens are resolved by CloudFormation. This means:
- The React bundle is environment-agnostic — one build, any deploy target.
- Config changes don't require a rebuild.
- CloudFront caches `/config.json` with `CACHING_DISABLED` so a redeploy is picked up immediately.

Local dev falls through to `import.meta.env.VITE_*` from `.env.local` when `/config.json` isn't present.

---

## Data model

```ts
// One item per book, plus separate items per returned loan.

interface Book {
  id: string;             // uuid
  userId: string;         // jwt.sub
  title: string;
  author: string;
  shelf: 'to-read' | 'reading' | 'read';
  addedAt: string;        // ISO
  loan: Loan | null;      // null if not currently lent
}

interface Loan {
  borrower: string;
  borrowerEmail?: string | null;
  lentAt: string;
  dueAt: string;
  extensions: number;
  lastRemindedAt?: string | null;   // Phase 3 dedupe
  lastReminderKind?: 'due_soon' | 'due_today' | 'overdue' | null;
}
```

**In DynamoDB** each book item carries composite keys and optional GSI keys:

```
{
  PK: "USER#<sub>",
  SK: "BOOK#<uuid>",
  id, userId, title, author, shelf, addedAt, loan,
  // Present only while loan is active — sparse GSI:
  GSI1PK: "REMINDER",
  GSI1SK: "<dueAt ISO>"
}
```

Returned loans are copied to `SK: "LOAN#<lentAt>#<bookId>"` items via a `TransactWriteItems` in the return handler.

---

## API

All routes require a valid Cognito `id_token` in `Authorization: Bearer …`.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/books` | — | `Book[]` (sorted newest first) |
| POST | `/books` | `{title, author, shelf}` | `Book` (201) |
| PATCH | `/books/{id}` | `{title?, author?, shelf?}` | `Book` |
| DELETE | `/books/{id}` | — | 204 |
| POST | `/books/{id}/lend` | `{borrower, borrowerEmail?, dueAt}` | `Book` (409 if already on loan) |
| POST | `/books/{id}/extend` | `{days}` | `Book` (resets reminder dedupe) |
| POST | `/books/{id}/return` | — | `Book` (writes loan-history row atomically) |

All handlers scope every DDB call to `PK=USER#<jwt.sub>`.

---

## Security

Four layers of defense against cost-abuse:

```
1. Cognito self-signup DISABLED       → attackers can't obtain a JWT
2. HTTP API throttle 10 req/s (20 burst) → API rejects excess at edge
3. Budget alerts $2/mo (50/80/100% + forecast) → early warning
4. Data isolation via JWT partition key → no cross-tenant reads possible
```

### Data isolation guarantees

The partition-key-as-tenant-boundary pattern is the strongest tenancy story I know for a personal-scale multi-tenant app. There's no policy to configure and no query to write incorrectly:

```ts
// Every handler starts with this — sub comes from a Cognito-validated JWT.
export const handler = withAuth(async (event, userId) => {
  const list = await ddb.send(new QueryCommand({
    TableName: TABLE,
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
    ExpressionAttributeValues: { ":pk": pkUser(userId), ":sk": "BOOK#" },
  }));
});
```
Every DDB call keys off `userId`. To read another user's data you'd need to fabricate a wrong PK — but there's nowhere in the code that constructs a `USER#` key from anything but the JWT `sub`.

### JWT verification

API Gateway's HTTP API JWT authorizer does the verification, not our code:
- Fetches the Cognito user pool's public keys from `https://cognito-idp.<region>.amazonaws.com/<pool>/.well-known/jwks.json` (cached).
- Verifies the token signature, `iss` (issuer), `aud` (client ID), and `exp` (expiration).
- Rejects anything invalid with a 401 *before* Lambda is invoked.
- Passes `claims.sub` through to the Lambda in `event.requestContext.authorizer.jwt.claims`.

The Lambda code never touches the raw token or validates it directly — that's a common source of auth bugs and we don't have that surface.

### IAM — least privilege per Lambda

Each Lambda gets exactly what it needs, and nothing more. CDK does the wiring:

| Lambda | DynamoDB | Cognito | SES |
|---|---|---|---|
| listBooks / createBook / … | `Query` + `PutItem` + `UpdateItem` + `DeleteItem` + `TransactWriteItems` on the table only | — | — |
| reminder | `Query` on the table and its GSI | `ListUsers` on the pool only | `SendEmail` on the verified sender identity only |

Nothing has `dynamodb:*` or wildcard resource ARNs. Nothing has permission to touch other tables, other pools, or send from other identities.

### Attacker's-eye view

If I were trying to burn this account's card, my options in order of likely damage:

1. **Try to sign up** — blocked. Self-signup is off. No way to obtain a JWT.
2. **Try to guess an existing password** — Cognito rate-limits per-source-IP and Advanced Security features are available (not enabled here). Password policy is 12+ chars mixed. Blocked at Cognito level, wouldn't reach us.
3. **DDoS the auth endpoint** with fake OAuth code requests — Cognito rate-limits, and even a successful flood only wastes their bandwidth. Costs us ~$0.
4. **Steal a valid JWT** somehow (social engineering) — best-case scenario for the attacker. They can hit our API. But layer 2 caps them at 10 req/s → 864K/day. Layer 3 emails us within 12 h. Layer 4 confines damage to the compromised user's data — no lateral movement across tenants. Total possible damage: ~$1–3 before we notice and delete the user.
5. **Find a bug in our JWT validation** — we don't do JWT validation; AWS does. Not zero risk but not on our surface.

### Bootstrap flow

Since self-signup is off, you provision your first account (and any additional friends) via one CLI command:
```powershell
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username you@example.com --user-attributes Name=email,Value=you@example.com Name=email_verified,Value=true --desired-delivery-mediums EMAIL
```
Cognito emails a temporary password. First login prompts to set a permanent one (12+ chars, upper/lower/digit/symbol).

### Things left un-mitigated (and why)

- **AWS WAF** — would add ~$5/mo baseline. That alone breaks the "under $1/mo" story. Skipped; if this ever gets popular, WAF's Rate-Based Rules become worth it.
- **Cognito Advanced Security** — $0.05/MAU for anomaly detection, adaptive auth. Overkill with signup disabled.
- **Budget Actions (automatic IAM deny)** — extra IAM plumbing; alerts + a manual kill switch (`cdk destroy` or console) are enough at personal scale.
- **CloudTrail data events on the S3 bucket** — data event logging costs $0.10/100K events. Not worth it for a public static site.

---

## Cost & abuse mitigation

### Baseline

| Service | Free tier | Steady state after |
|---|---|---|
| Cognito | 50,000 MAUs, forever | $0 |
| DynamoDB on-demand | 25 GB + generous R/W, forever | $0 for <100 books |
| Lambda | 1M invocations/mo, forever | $0 for personal API traffic |
| API Gateway HTTP | 1M reqs/mo, first 12 mo | ~$0/mo (well under 1M) |
| EventBridge Scheduler | 14M/mo, forever | $0 (daily cron = 30/mo) |
| SES | 200 emails/day from Lambda | $0 (~1 digest/day) |
| CloudWatch Logs | 5 GB/mo | $0 with 7-day retention |
| S3 | 5 GB, first 12 mo | ~$0.01/mo |
| CloudFront | 1 TB out + 10M reqs, first 12 mo | ~$0.30–$1.00/mo |

### Cost knobs baked into CDK

- `PAY_PER_REQUEST` on DynamoDB — no provisioned floor.
- No VPC on Lambdas — no NAT Gateway ($32/mo trap avoided).
- `PriceClass_100` on CloudFront — US/CA/EU edges only.
- 7-day CloudWatch log retention on every Lambda log group.
- No PITR, no X-Ray, no WAF, no Cognito Advanced Security.
- `@aws-sdk/*` external in Lambda bundles — smaller, faster cold starts.
- SES kept in sandbox — no cost, sufficient for owner-only reminders.
- Every resource tagged `project=ex-libris` — enables the tag-scoped budget and per-project cost attribution in Cost Explorer.

### Attack math — worst case

Assume every defense has fallen except the API Gateway throttle. Attacker has a valid JWT and hammers `POST /books` at max allowed rate:

| Line item | Calculation | Daily |
|---|---|---|
| Requests | 10 req/s × 86,400 s | 864,000 |
| DynamoDB writes | 864K × $1.25 / 1M | **$1.08** |
| Lambda invocations | 864K × $0.20 / 1M | $0.17 |
| API Gateway | 864K × $1.00 / 1M | $0.86 |
| **Sustained daily cost** | | **~$2.11** |

Budget alerts:
- **`ex-libris-project`** ($2/mo) — filtered to resources tagged `project=ex-libris`, so only this app's spend counts. Actual @ 50/80/100% + forecast @ 100%.

An account-wide safety-net budget (catching everything, including other projects) is a good companion to this, but it's an account concern rather than an app concern — this stack used to own one and it was moved to a dedicated account-infrastructure repo.

For the attack scenario above: the project budget's 50% tripwire ($1) emails you ~12 h in.

**One-time setup for the tag filter** — the `project` tag must be activated as a cost-allocation tag before AWS billing attributes costs to it:
```powershell
aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=project,Status=Active
```
The tag only appears in the Cost Explorer console/API up to 24 h *after* a tagged resource has accrued cost, so run this the day after your first tagged deploy if it errors with "tag not found". Costs are attributed from activation forward — not retroactively.

Realistic worst-case exposure before human intervention: **$1–$3**. Then `cdk destroy` or Cognito user deletion cuts the loop.

### What to do if a budget alert fires

1. Check CloudWatch Metrics → API Gateway → `Count` — is this legitimate traffic?
2. If not: `aws cognito-idp list-users --user-pool-id <pool>` — spot the compromised user.
3. `aws cognito-idp admin-disable-user --user-pool-id <pool> --username <sub>` — kills all their sessions immediately.
4. `aws cognito-idp admin-user-global-sign-out --user-pool-id <pool> --username <sub>` — invalidates all existing tokens.
5. Optional nuclear option: `cd infra && npx cdk destroy && npx cdk deploy` — fresh Cognito pool, everyone's tokens are dead.

---

## Observability

Every Lambda writes to its own CloudWatch log group with 7-day retention (free-tier-friendly). Key signals:

### Logs

```powershell
# Tail live logs for a handler
aws logs tail /aws/lambda/ExLibrisStack-CreateBookFn... --follow

# Search for errors across the reminder Lambda
aws logs filter-log-events --log-group-name /aws/lambda/ExLibrisStack-ReminderFn... --filter-pattern ERROR
```

### Metrics worth watching

| Service | Metric | Alarm-worthy at |
|---|---|---|
| Lambda | `Invocations` | > 5,000/day baseline (personal usage is < 100) |
| Lambda | `Errors` | any sustained > 0 |
| Lambda | `Throttles` | > 0 (means API is over-throttled or Lambda quota hit) |
| API Gateway | `4XX` | spike could indicate probing |
| API Gateway | `5XX` | any sustained > 0 = handler bug |
| DynamoDB | `ConsumedReadCapacityUnits` / `WriteCapacityUnits` | > 1M/day |
| SES | `Send` / `Bounce` / `Complaint` | any Complaint = bad news |

No alarms are wired into CloudWatch by default (would add ~$0.10/alarm/mo). The budget alarm is the tripwire; add specific CloudWatch alarms if this ever gets serious usage.

### Manual reminder-Lambda invoke

Handy for verifying the whole reminder path without waiting for tomorrow morning:

```powershell
$name = aws cloudformation describe-stacks --stack-name ExLibrisStack --query "Stacks[0].Outputs[?OutputKey=='ReminderFnName'].OutputValue" --output text
aws lambda invoke --function-name $name reminder-out.json
Get-Content reminder-out.json
# → { "checked": N, "sent": M, "skipped": K }
```

`checked` = candidates from the GSI query. `sent` = SES accepted. `skipped` = SES rejected (unverified recipient, etc.) or lookup failed.

---

## Local development

```powershell
cd frontend
npm install
npm run dev            # http://localhost:5173
```

Runs against an in-memory mock backed by localStorage. No AWS, no login. Seeded with three Hebrew books on first load.

To point at your deployed AWS backend from local dev instead, copy `.env.example` → `.env.local` and fill in the values from `cdk deploy` outputs. Restart `npm run dev` — the login screen replaces the mock.

Wipe local mock data: browser devtools → Application → Local Storage → delete `exlibris:mock:v2`.

---

## Cloud deployment

Prerequisites: AWS CLI installed, an IAM user configured (`aws configure --profile exlibris`), Node.js 20+.

### 1. Configure your personal values

Copy the example config and fill in your own values — this file is git-ignored so your email and prefix never leak:

```powershell
cd infra
cp local-config.example.json local-config.json
# Edit local-config.json with your values
```

Contents:
```json
{
  "hostedUiPrefix": "exlibris-yourname",
  "billingAlarmEmail": "you@example.com",
  "senderEmail": "you@example.com"
}
```

- `hostedUiPrefix` — globally unique. Becomes `<prefix>.auth.us-east-1.amazoncognito.com`.
- `billingAlarmEmail` — where the $2/mo budget alert lands.
- `senderEmail` — SES sender for reminder digests. Must match a real inbox you can verify.

### 2. Bootstrap CDK (once per account+region)

```powershell
$env:AWS_PROFILE = "exlibris"
$env:AWS_REGION = "us-east-1"
cd infra
npm install
npx cdk bootstrap
```

### 3. Build the frontend and deploy

```powershell
cd ..\frontend
npm install
npm run build

cd ..\infra
npx cdk deploy
```

First deploy takes ~15–20 minutes — CloudFront needs to propagate to global edges. Subsequent deploys are ~2–3 min.

Outputs include:
```
ExLibrisStack.SiteUrl           = https://<hash>.cloudfront.net/
ExLibrisStack.ApiUrl            = https://<hash>.execute-api.us-east-1.amazonaws.com
ExLibrisStack.UserPoolId        = us-east-1_xxxxxxxxx
ExLibrisStack.UserPoolClientId  = xxxxxxxxxxxxxxx
ExLibrisStack.HostedUiDomain    = <prefix>.auth.us-east-1.amazoncognito.com
ExLibrisStack.Region            = us-east-1
```

### 4. Create your first user

```powershell
aws cognito-idp admin-create-user `
  --user-pool-id <UserPoolId output> `
  --username you@example.com `
  --user-attributes Name=email,Value=you@example.com Name=email_verified,Value=true `
  --desired-delivery-mediums EMAIL
```

Cognito emails you a temporary password (check spam). Open `SiteUrl`, click login, enter the temp password, set a permanent one, and you're in.

---

## Reminders

Daily digest email listing loans due within 3 days or overdue.

**Flow:**
1. EventBridge Scheduler fires the reminder Lambda once per day at the configured local time (`Asia/Jerusalem` 09:00 by default).
2. Lambda queries GSI1 (`Query GSI1PK=REMINDER AND GSI1SK <= today+3d`) — touches only currently-outstanding loans thanks to the sparse index.
3. Filters each with `shouldRemind()` — dedupes via `lastRemindedAt` + `lastReminderKind` on the loan itself so a `due_soon` reminder isn't resent every morning.
4. Groups per owner into one HTML+text digest email.
5. Looks up owner email via `cognito-idp:ListUsers` filtered by `sub`.
6. Sends via SES from a verified sender identity. In sandbox mode SES only sends to verified addresses; since we email the account holder (same address as sender), sandbox is sufficient — no production-access request needed.

**Reminder kinds and cadence** (all env-configurable):

| Kind | Fires when | Repeat |
|---|---|---|
| `due_soon` | `0 < daysLeft ≤ REMIND_DAYS_BEFORE` | Once |
| `due_today` | `daysLeft === 0` | Once |
| `overdue` | `daysLeft < 0` | Every `OVERDUE_CADENCE_DAYS` days |

Extending a loan resets `lastRemindedAt` and `lastReminderKind` so the new due date gets a fresh cycle.

**SES sender verification** — after the initial deploy, AWS sends a verification email to `senderEmail`. Click the link to activate. Until verified, the daily Lambda runs but logs "MessageRejected: Email address is not verified" and no email goes out.

**Testing manually** — see the [Observability](#observability) section for the invoke command.

---

## Operations

**Add another user (invite a friend):**
```powershell
aws cognito-idp admin-create-user --user-pool-id <pool> --username friend@example.com --user-attributes Name=email,Value=friend@example.com Name=email_verified,Value=true --desired-delivery-mediums EMAIL
```

**Delete a user:**
```powershell
aws cognito-idp admin-delete-user --user-pool-id <pool> --username user@example.com
```

**List all users:**
```powershell
aws cognito-idp list-users --user-pool-id <pool>
```

**Push a frontend-only change:**
```powershell
cd frontend; npm run build; cd ..\infra; npx cdk deploy
```
`cdk deploy` sees only `SiteDeployment` changed, uploads the new bundle, and invalidates CloudFront (`/*`). Takes ~1 min end-to-end.

**Tear it all down:**
```powershell
cd infra; npx cdk destroy
```
DynamoDB and Cognito are `RemovalPolicy.RETAIN` (safety net) — delete them manually in the console if you truly want them gone. Everything else is removed.

**Request a Lambda concurrency quota increase** (to add back `reservedConcurrentExecutions` as a defense layer):
AWS Console → Service Quotas → Lambda → "Concurrent executions" → Request increase to 1000.

---

## Roadmap

- Phase 3+ — email the borrower too (needs SES production-access request, or verify each borrower's address individually).
- Optional — custom domain via Route 53 + ACM (~$0.50/mo for the hosted zone).

---

## Stack summary

| Concern | Choice |
|---|---|
| Frontend | Vite + React 18 + TypeScript |
| Auth | Cognito Hosted UI + custom PKCE client (no amplify) |
| API | API Gateway HTTP API + JWT authorizer |
| Compute | Lambda (Node 20, TypeScript, `@aws-sdk/*` external) |
| Storage | DynamoDB single-table (`PAY_PER_REQUEST`) with sparse GSI1 |
| CDN | S3 + CloudFront (OAC, PRICE_CLASS_100) |
| IaC | AWS CDK (TypeScript, one stack) |
| Reminders | EventBridge Scheduler + SES |
| i18n | Hebrew UI, RTL via CSS logical properties |

Everything reproducible via `cdk deploy`. No click-ops.
