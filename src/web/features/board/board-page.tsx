import { useCallback, useEffect, useRef, useState } from "react";
import { CARD_STATUSES } from "../../../domain/cards.ts";
import { parseProjectKey } from "../../../domain/projects.ts";
import { getOrg, type Org } from "../../api.ts";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { NotFound } from "../../components/status.tsx";
import { AddCardDialog } from "./add-card-dialog.tsx";
import { type Board, type Card, getBoard, STATUS_NAMES, TYPE_NAMES } from "./api.ts";
import { ProjectSwitcher } from "./project-switcher.tsx";
import { RenameDialog } from "./rename-dialog.tsx";
import "./board.css";

/** board เป็น null เมื่อองค์กรนี้ไม่มีโปรเจกต์ที่ใช้รหัสนั้น */
type OpenBoard = { org: Org; board: Board | null };

async function openBoard(orgId: string, rawKey: string): Promise<OpenBoard> {
  const org = await getOrg(orgId);
  const key = parseProjectKey(rawKey);
  const project = org.projects.find((candidate) => candidate.key === key);
  if (!project) return { org, board: null };
  return { org, board: await getBoard(orgId, project.id) };
}

export function BoardPage(props: OrgPageProps) {
  const { key = "" } = props.params;
  const load = useCallback((orgId: string) => openBoard(orgId, key), [key]);
  return (
    <OrgScreen
      {...props}
      load={load}
      loading={<BoardSkeleton />}
      notFoundTitle="ไม่พบโปรเจกต์นี้"
      subBar={(data) => <ProjectSwitcher org={data?.org} current={data?.board?.project} />}
    >
      {({ org, board }, refresh) =>
        board ? (
          <BoardView
            org={org}
            userId={props.me.user.id}
            {...board}
            refresh={refresh}
            onSignedOut={props.onSignedOut}
          />
        ) : (
          <NotFound title="ไม่พบโปรเจกต์นี้" href={`/o/${org.id}`} linkText={`กลับไป ${org.name}`} />
        )
      }
    </OrgScreen>
  );
}

function BoardSkeleton() {
  return (
    <div className="board">
      <p role="status">กำลังโหลด</p>
      <div className="board-columns" aria-hidden="true">
        {CARD_STATUSES.map((status) => (
          <div key={status} className="board-column board-skeleton" />
        ))}
      </div>
    </div>
  );
}

type BoardViewProps = Board & {
  org: Org;
  userId: string;
  refresh: Refresh;
  onSignedOut: () => void;
};

function BoardView({ org, userId, project, cards, refresh, onSignedOut }: BoardViewProps) {
  const [openDialog, setOpenDialog] = useState<"add" | "rename">();
  const [message, setMessage] = useState("");
  const isOwner = org.role === "owner";

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => document.removeEventListener("visibilitychange", refreshIfVisible);
  }, [refresh]);

  const open = (dialog: "add" | "rename") => {
    setMessage("");
    setOpenDialog(dialog);
  };
  const finish = (result: string) => {
    setOpenDialog(undefined);
    setMessage(result);
    void refresh();
  };
  const close = (isUnsure: boolean) => {
    setOpenDialog(undefined);
    // คำสั่งก่อนหน้าอาจสำเร็จไปแล้ว ให้เห็นของจริงแทนการเดา
    if (isUnsure) void refresh();
  };
  const handleDenied = (status: number) => {
    if (status === 401) return onSignedOut();
    if (status === 404) return void refresh({ clear: true });
    finish("เฉพาะเจ้าขององค์กรเปลี่ยนชื่อโปรเจกต์ได้");
  };

  return (
    <>
      <div className="board">
        <div className="board-header">
          <PageHeading title={project.name} />
          <div className="actions">
            <button type="button" className="button primary" onClick={() => open("add")}>
              เพิ่มการ์ด
            </button>
            {isOwner && (
              <button type="button" className="button" onClick={() => open("rename")}>
                เปลี่ยนชื่อ
              </button>
            )}
          </div>
        </div>
        <p role="status">{message}</p>
        <Columns projectKey={project.key} cards={cards} />
      </div>
      {openDialog === "add" && (
        <AddCardDialog
          orgId={org.id}
          userId={userId}
          project={project}
          onAdded={({ number }) => finish(`เพิ่ม ${project.key}-${number} ในช่องรอทำแล้ว`)}
          onClose={close}
          onDenied={handleDenied}
        />
      )}
      {openDialog === "rename" && (
        <RenameDialog
          orgId={org.id}
          userId={userId}
          project={project}
          onRenamed={(name) => finish(`เปลี่ยนชื่อเป็น ${name} แล้ว`)}
          onClose={close}
          onDenied={handleDenied}
        />
      )}
    </>
  );
}

function Columns({ projectKey, cards }: { projectKey: string; cards: Card[] }) {
  const container = useRef<HTMLElement>(null);
  const columns = CARD_STATUSES.map((status) => ({
    status,
    name: STATUS_NAMES[status],
    cards: cards.filter((card) => card.status === status),
  }));

  const jumpTo = (index: number) => {
    const [first, target] = [0, index].map((at) => container.current?.children[at]);
    if (!first || !target) return;
    const left = target.getBoundingClientRect().left - first.getBoundingClientRect().left;
    container.current?.scrollTo({ left });
  };

  return (
    <>
      <nav className="board-jumps" aria-label="ไปที่ช่อง">
        {columns.map((column, index) => (
          <button key={column.status} type="button" onClick={() => jumpTo(index)}>
            {column.name} <strong>{column.cards.length}</strong>
          </button>
        ))}
      </nav>
      <section
        ref={container}
        className="board-columns"
        aria-label="ช่องของบอร์ด"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: บนมือถือส่วนนี้เลื่อนแนวนอน คีย์บอร์ดต้องเลื่อนได้
        tabIndex={0}
      >
        {columns.map((column) => (
          <section
            key={column.status}
            className="board-column"
            aria-labelledby={`column-${column.status}`}
          >
            <h2 id={`column-${column.status}`}>
              {column.name} <span>{column.cards.length}</span>
            </h2>
            {column.cards.length === 0 ? (
              <p>ยังไม่มีการ์ด</p>
            ) : (
              <ul>
                {column.cards.map((card) => (
                  <li key={card.number} className="board-card">
                    <span className="code">
                      {projectKey}-{card.number}
                    </span>{" "}
                    <span className={`board-type board-type-${card.type}`}>
                      {TYPE_NAMES[card.type]}
                    </span>
                    <p>{card.title}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </section>
    </>
  );
}
