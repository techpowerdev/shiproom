import { useCallback, useRef, useState } from "react";
import { RESTORE_DAYS } from "../../../domain/cards.ts";
import { parseProjectKey } from "../../../domain/projects.ts";
import { describeError, getOrg, isStillSignedInAs, type Org, type Project } from "../../api.ts";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { ProjectBar } from "../../components/project-bar.tsx";
import { NotFound } from "../../components/status.tsx";
import { Link } from "../../router.tsx";
import {
  cardCommands,
  type DeletedCard,
  getDeletedCards,
  readFailure,
  STATUS_NAMES,
  TYPE_NAMES,
} from "./api.ts";
import { placeName } from "./place-select.tsx";
import "./board.css";

type DeletedList = { cards: DeletedCard[]; next_cursor: string | null };
type OpenList = { org: Org; project?: Project; list?: DeletedList };

const dayFormat = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" });

export function DeletedCardsPage(props: OrgPageProps) {
  const { key = "" } = props.params;
  const pages = useRef(1);
  const load = useCallback(
    async (orgId: string): Promise<OpenList> => {
      const org = await getOrg(orgId);
      const project = org.projects.find((candidate) => candidate.key === parseProjectKey(key));
      if (!project) return { org };
      return { org, project, list: await getDeletedCards(orgId, project.id, pages.current) };
    },
    [key],
  );
  return (
    <OrgScreen
      {...props}
      load={load}
      notFoundTitle="ไม่พบโปรเจกต์นี้"
      subBar={(data) => <ProjectBar org={data?.org} current={data?.project} />}
    >
      {({ org, project, list }, refresh) =>
        project && list ? (
          <DeletedCards
            orgId={org.id}
            userId={props.me.user.id}
            project={project}
            list={list}
            refresh={refresh}
            showMore={() => {
              pages.current++;
              return refresh();
            }}
            onSignedOut={props.onSignedOut}
          />
        ) : (
          <NotFound title="ไม่พบโปรเจกต์นี้" href={`/o/${org.id}`} linkText={`กลับไป ${org.name}`} />
        )
      }
    </OrgScreen>
  );
}

type DeletedCardsProps = {
  orgId: string;
  userId: string;
  project: Project;
  list: DeletedList;
  refresh: Refresh;
  showMore: () => Promise<void>;
  onSignedOut: () => void;
};

function DeletedCards(props: DeletedCardsProps) {
  const { orgId, userId, project, list, refresh, showMore, onSignedOut } = props;
  const [busyCard, setBusyCard] = useState<number>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const result = useRef<HTMLParagraphElement>(null);

  const restore = async (number: number) => {
    if (busyCard !== undefined) return;
    const code = `${project.key}-${number}`;
    setBusyCard(number);
    setMessage("");
    setError(undefined);
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      const { status, sprint } = await cardCommands(orgId, project.id).restore(number);
      setMessage(`กู้คืน ${code} ไปช่อง${STATUS_NAMES[status]} ใน ${placeName(sprint)} แล้ว`);
      // ปุ่มที่กดกำลังจะหายไปพร้อมแถว
      result.current?.focus();
      await refresh();
    } catch (failure) {
      const { status, reason } = readFailure(failure);
      if (status === 401) return onSignedOut();
      if (status === 404 && reason !== "card_not_found") return void refresh({ clear: true });
      setError(
        status === 404 ? `${code} ถูกกู้คืนไปแล้ว หรือเกิน ${RESTORE_DAYS} วัน` : describeError(failure),
      );
      if (status === 404) await refresh();
    } finally {
      setBusyCard(undefined);
    }
  };

  return (
    <>
      <PageHeading title="การ์ดที่ลบ" />
      <p>กู้คืนได้ภายใน {RESTORE_DAYS} วันหลังลบ</p>
      <Link className="button" href={`/o/${orgId}/p/${project.key}`}>
        กลับไปบอร์ด
      </Link>
      <p role="status" ref={result} tabIndex={-1}>
        {message}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {list.cards.length === 0 ? (
        <p>ไม่มีการ์ดที่กู้คืนได้</p>
      ) : (
        <ul className="rows">
          {list.cards.map(({ number, type, title, deleted_at, sprint }) => (
            <li key={number}>
              <div className="deleted-card">
                <span className="code">
                  {project.key}-{number}
                </span>{" "}
                <span className={`board-type board-type-${type}`}>{TYPE_NAMES[type]}</span>
                <p>
                  <bdi>{title}</bdi>
                </p>
                <p>
                  อยู่ใน <bdi>{placeName(sprint)}</bdi>
                </p>
                <p>ลบเมื่อ {dayFormat.format(new Date(deleted_at))}</p>
              </div>
              <button
                type="button"
                className="button"
                aria-label={`กู้คืน ${project.key}-${number}`}
                aria-disabled={busyCard !== undefined}
                onClick={() => void restore(number)}
              >
                {busyCard === number ? "กำลังกู้คืน" : "กู้คืน"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.next_cursor && (
        <button type="button" className="button" onClick={() => void showMore()}>
          ดูเพิ่ม
        </button>
      )}
    </>
  );
}
