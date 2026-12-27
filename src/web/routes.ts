import type { ComponentType } from "react";
import type { OrgPageProps } from "./components/org-screen.tsx";
import { routes as agentRoutes } from "./features/agents/routes.ts";
import { routes as boardRoutes } from "./features/board/routes.ts";
import { MembersPage } from "./pages/members-page.tsx";
import { OrgPage } from "./pages/org-page.tsx";

/** หน้าในองค์กร path คือส่วนที่ต่อจาก /o/:org ใช้ named group เป็นพารามิเตอร์ของหน้า */
export type OrgRoute = {
  path: RegExp;
  Page: ComponentType<OrgPageProps>;
  /** พารามิเตอร์ของแผงที่เปิดทับ เปลี่ยนแล้วยังเป็นหน้าเดิม ข้อมูลและตำแหน่งเลื่อนจึงคงอยู่ */
  panelParams?: string[];
};

// ฟีเจอร์ใหม่ส่งออก routes จาก features/<feature>/routes.ts แล้วเพิ่มที่นี่หนึ่งบรรทัด
const orgRoutes: OrgRoute[] = [
  { path: /^$/, Page: OrgPage },
  { path: /^\/members$/, Page: MembersPage },
  ...boardRoutes,
  ...agentRoutes,
];

export function matchOrgRoute(pathname: string) {
  const [, orgId, rest = ""] = pathname.match(/^\/o\/([^/]+)(\/.+?)?\/?$/) ?? [];
  if (!orgId) return null;
  for (const { path, Page, panelParams = [] } of orgRoutes) {
    const match = rest.match(path);
    if (!match) continue;
    const params = Object.fromEntries(
      Object.entries(match.groups ?? {}).filter(([, value]) => value !== undefined),
    );
    const pageParams = Object.entries(params).filter(([name]) => !panelParams.includes(name));
    // ค่าที่ต่างกันคือคนละหน้า ข้อมูลเดิมจึงไม่ค้าง
    return { Page, orgId, params, pageKey: JSON.stringify([orgId, pageParams]) };
  }
  return null;
}
