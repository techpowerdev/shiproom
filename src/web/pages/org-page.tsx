import { getOrg, type Org, ROLE_NAMES } from "../api.ts";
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
          <Projects org={org} />
        </>
      )}
    </OrgScreen>
  );
}

function Projects({ org }: { org: Org }) {
  const isOwner = org.role === "owner";
  const isEmpty = org.projects.length === 0;
  return (
    <>
      <h2>โปรเจกต์</h2>
      {isEmpty && <p>{isOwner ? "ยังไม่มีโปรเจกต์" : "ยังไม่มีโปรเจกต์ ให้เจ้าขององค์กรสร้าง"}</p>}
      {!isEmpty && (
        <ul className="rows" aria-label="โปรเจกต์">
          {org.projects.map(({ id, key, name }) => (
            <li key={id}>
              <Link href={`/o/${org.id}/p/${key}`} className="row-link">
                <span className="code">{key}</span> <bdi>{name}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {isOwner && (
        <Link href={`/o/${org.id}/new-project`} className="button">
          {isEmpty ? "สร้างโปรเจกต์แรก" : "สร้างโปรเจกต์"}
        </Link>
      )}
    </>
  );
}
