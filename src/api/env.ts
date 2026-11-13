export type Auth = {
  sandboxId: string;
  keyId: string;
  keyType: "server" | "client";
};

export type AppEnv = {
  Variables: {
    requestId: string;
    auth: Auth;
  };
};
