import { getOrg, ROLE_NAMES } from "../api.ts";
import { type OrgPageProps, OrgScreen } from "../components/org-screen.tsx";
import { PageHeading } from "../components/page-heading.tsx";
import { Link } from "../router.tsx";

export function OrgPage(props: OrgPageProps) {
  return (
    <OrgScreen {...props} load={getOrg}>
      {(org) => (
        <>
          <PageHeading title={org.name} />
          <p>บทบาทของคุณ: {ROLE_NAMES[org.role]}</p>
          <p>
            <Link href={`/o/${org.id}/members`}>สมาชิก</Link>
          </p>
        </>
      )}
    </OrgScreen>
  );
}
