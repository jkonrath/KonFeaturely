import type { ReactNode } from "react";

// The landing, sign-in, welcome, and invitation pages: one narrow column.
export default function SiteLayout({ children }: { children: ReactNode }) {
  return <div className="site mx-auto max-w-[640px] px-4 py-12 leading-normal">{children}</div>;
}
