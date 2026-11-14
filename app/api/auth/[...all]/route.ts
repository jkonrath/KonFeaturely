import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/auth/auth";

// Better Auth's own routes: sign-in links, the GitHub callback, sessions, sign-out.
// They serve the dashboard and aren't part of the public API or its spec.
export const dynamic = "force-dynamic";

export const GET = (req: Request) => toNextJsHandler(getAuth()).GET(req);
export const POST = (req: Request) => toNextJsHandler(getAuth()).POST(req);
