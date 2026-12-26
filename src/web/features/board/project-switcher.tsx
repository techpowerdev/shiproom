import type { Org, Project } from "../../api.ts";
import { Menu } from "../../components/menu.tsx";
import { Link } from "../../router.tsx";

/** แถวที่สองของแถบบน org ว่างระหว่างโหลด แต่ยังกันที่ไว้ให้หน้าไม่ขยับ */
export function ProjectSwitcher({ org, current }: { org?: Org; current?: Project }) {
  return (
    <div className="top-bar board-bar">
      {org && (
        <Menu
          name={current ? `โปรเจกต์ ${current.name} สลับโปรเจกต์` : "เลือกโปรเจกต์"}
          label={<span className="truncate">{current?.name ?? "เลือกโปรเจกต์"}</span>}
          className="org-menu"
        >
          <ul>
            {org.projects.map(({ id, key, name }) => (
              <li key={id}>
                <Link
                  href={`/o/${org.id}/p/${key}`}
                  aria-current={id === current?.id ? "page" : undefined}
                >
                  <span className="code">{key}</span>
                  <span className="truncate board-switch-name">{name}</span>
                  {id === current?.id && <span aria-hidden="true">✓</span>}
                </Link>
              </li>
            ))}
            <li>
              <Link href={`/o/${org.id}`}>โปรเจกต์ทั้งหมด</Link>
            </li>
            {org.role === "owner" && (
              <li>
                <Link href={`/o/${org.id}/new-project`}>+ สร้างโปรเจกต์</Link>
              </li>
            )}
          </ul>
        </Menu>
      )}
    </div>
  );
}
