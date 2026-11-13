import { handle } from "hono/vercel";
import { app } from "@/api/app";

// Every request under /v1 goes to the Hono app, which owns routing,
// validation, and errors from here on.
const handler = handle(app);

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
