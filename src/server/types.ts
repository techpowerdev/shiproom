import type { SessionUser } from "../db/accounts.ts";

export type Session = { hash: Buffer; user: SessionUser };
export type AppEnv = { Variables: { requestId: string; clientIp: string; session: Session } };
