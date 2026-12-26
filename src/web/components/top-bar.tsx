import type { Me } from "../api.ts";
import { Link } from "../router.tsx";
import { Menu } from "./menu.tsx";
import { SignOutButton } from "./sign-out-button.tsx";

export function TopBar({ me, currentOrgId }: { me: Me; currentOrgId?: string }) {
  const current = me.orgs.find(({ id }) => id === currentOrgId);
  const canCreate = me.create_org_blocked_by === null;
  return (
    <header className="top-bar">
      <Link href="/" className="brand">
        ShipRoom
      </Link>
      {me.orgs.length > 0 && (
        <Menu
          name={current ? `องค์กร ${current.name} สลับองค์กร` : "เลือกองค์กร"}
          label={<span className="truncate">{current?.name ?? "เลือกองค์กร"}</span>}
          className="org-menu"
        >
          <ul>
            {me.orgs.map((org) => (
              <li key={org.id}>
                <Link
                  href={`/o/${org.id}`}
                  aria-current={org.id === currentOrgId ? "page" : undefined}
                >
                  <span className="truncate">{org.name}</span>
                  {org.id === currentOrgId && <span aria-hidden="true">✓</span>}
                </Link>
              </li>
            ))}
            {canCreate && (
              <li>
                <Link href="/welcome">+ สร้างองค์กร</Link>
              </li>
            )}
          </ul>
        </Menu>
      )}
      <Menu
        name={`บัญชี ${me.user.name}`}
        label={
          <span className="avatar" aria-hidden="true">
            {[...me.user.name][0]}
          </span>
        }
        className="account-menu"
      >
        <p className="account">
          <strong>{me.user.name}</strong>
          <br />
          {me.user.email}
        </p>
        <SignOutButton />
      </Menu>
    </header>
  );
}
