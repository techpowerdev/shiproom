import type { ComponentType } from "react";
import type { OrgPageProps } from "./components/org-screen.tsx";
import { routes as boardRoutes } from "./features/board/routes.ts";
import { MembersPage } from "./pages/members-page.tsx";
import { OrgPage } from "./pages/org-page.tsx";

/** หน้าในองค์กร path คือส่วนที่ต่อจาก /o/:org ใช้ named group เป็นพารามิเตอร์ของหน้า */
export type OrgRoute = { path: RegExp; Page: ComponentType<OrgPageProps> };

// ฟีเจอร์ใหม่ส่งออก routes จาก features/<feature>/routes.ts แล้วเพิ่มที่นี่หนึ่งบรรทัด
const orgRoutes: OrgRoute[] = [
  { path: /^$/, Page: OrgPage },
  { path: /^\/members$/, Page: MembersPage },
  ...boardRoutes,
];

export function matchOrgRoute(pathname: string) {
  const [, orgId, rest = ""] = pathname.match(/^\/o\/([^/]+)(\/.+?)?\/?$/) ?? [];
  if (!orgId) return null;
  for (const { path, Page } of orgRoutes) {
    const match = rest.match(path);
    if (match) return { Page, orgId, params: { ...match.groups } };
  }
  return null;
}
