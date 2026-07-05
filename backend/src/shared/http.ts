import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from "aws-lambda";

export type AuthedEvent = APIGatewayProxyEventV2WithJWTAuthorizer;
export type Result = APIGatewayProxyResultV2;

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
};

export const json = (statusCode: number, body: unknown): Result => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(body),
});

export const noContent = (): Result => ({
  statusCode: 204,
  headers: CORS_HEADERS,
  body: "",
});

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Every handler runs the caller's JWT sub as the DDB partition key — no cross-tenant
// query is even representable. Returning HttpError from the handler body is normalized
// into a proper JSON response here.
export function withAuth(
  fn: (event: AuthedEvent, userId: string) => Promise<Result>,
): (event: AuthedEvent) => Promise<Result> {
  return async (event) => {
    try {
      const sub = event.requestContext.authorizer?.jwt?.claims?.sub as string | undefined;
      if (!sub) return json(401, { error: "unauthorized" });
      return await fn(event, sub);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.message });
      console.error("handler error", err);
      return json(500, { error: "internal" });
    }
  };
}

export function parseBody<T>(event: AuthedEvent): T {
  if (!event.body) throw new HttpError(400, "missing body");
  try {
    return JSON.parse(event.body) as T;
  } catch {
    throw new HttpError(400, "invalid json");
  }
}

export function pathParam(event: AuthedEvent, name: string): string {
  const v = event.pathParameters?.[name];
  if (!v) throw new HttpError(400, `missing path param ${name}`);
  return v;
}
