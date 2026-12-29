import type { OrgRoute } from "../../routes.ts";
import { BacklogPage } from "./backlog-page.tsx";
import { BoardPage } from "./board-page.tsx";
import { DeletedCardsPage } from "./deleted-cards-page.tsx";
import { NewProjectPage } from "./new-project-page.tsx";

export const routes: OrgRoute[] = [
  { path: /^\/new-project$/, Page: NewProjectPage },
  { path: /^\/p\/(?<key>[^/]+)(\/c\/(?<no>[^/]+))?$/, Page: BoardPage, panelParams: ["no"] },
  {
    path: /^\/p\/(?<key>[^/]+)\/backlog(\/c\/(?<no>[^/]+))?$/,
    Page: BacklogPage,
    panelParams: ["no"],
  },
  { path: /^\/p\/(?<key>[^/]+)\/deleted$/, Page: DeletedCardsPage },
];
