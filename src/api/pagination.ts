import { and, asc, desc, eq, gt, lt, or, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "@hono/zod-openapi";
import { ApiError } from "./errors";

export const paginationQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
};

type Cursor = { t: number; id: string };

function encodeCursor(c: Cursor) {
  return Buffer.from(`${c.t}|${c.id}`).toString("base64url");
}

function decodeCursor(raw: string): Cursor {
  const [t, id] = Buffer.from(raw, "base64url").toString().split("|");
  const time = Number(t);
  if (!id || !Number.isFinite(time)) {
    throw new ApiError("invalid_request_error", "invalid_parameter", "cursor is not valid. Pass the next_cursor from the previous page.", "cursor");
  }
  return { t: time, id };
}

/**
 * Keyset pagination over (created_at, id). Pass the columns, the order, and the
 * page request; get back a WHERE fragment, an ORDER BY, and a function that turns
 * the fetched rows (limit + 1 of them) into the spec's list shape.
 */
export function paginate<Row>(
  cols: { createdAt: SQLiteColumn; id: SQLiteColumn },
  order: "newest" | "oldest",
  page: { limit: number; cursor?: string },
  key: (row: Row) => Cursor,
) {
  let where: SQL | undefined;
  if (page.cursor) {
    const c = decodeCursor(page.cursor);
    const before = order === "newest" ? lt : gt;
    where = or(before(cols.createdAt, new Date(c.t)), and(eq(cols.createdAt, new Date(c.t)), before(cols.id, c.id)));
  }
  const dir = order === "newest" ? desc : asc;
  return {
    where,
    orderBy: [dir(cols.createdAt), dir(cols.id)],
    fetch: page.limit + 1,
    finish<Out>(rows: Row[], format: (row: Row) => Out) {
      const hasMore = rows.length > page.limit;
      const pageRows = hasMore ? rows.slice(0, page.limit) : rows;
      const last = pageRows[pageRows.length - 1];
      return {
        data: pageRows.map(format),
        has_more: hasMore,
        next_cursor: hasMore && last ? encodeCursor(key(last)) : null,
      };
    },
  };
}
