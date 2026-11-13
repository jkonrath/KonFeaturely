import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // libSQL ships native bindings, so keep it out of the server bundle.
  serverExternalPackages: ["@libsql/client"],
};

export default nextConfig;
