import type { OrgRoute } from "../../routes.ts";
import { BoardPage } from "./board-page.tsx";
import { NewProjectPage } from "./new-project-page.tsx";

export const routes: OrgRoute[] = [
  { path: /^\/new-project$/, Page: NewProjectPage },
  { path: /^\/p\/(?<key>[^/]+)$/, Page: BoardPage },
];
