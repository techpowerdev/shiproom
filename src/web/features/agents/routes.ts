import type { OrgRoute } from "../../routes.ts";
import { TeamPage } from "./team-page.tsx";

export const routes: OrgRoute[] = [{ path: /^\/p\/(?<key>[^/]+)\/team$/, Page: TeamPage }];
