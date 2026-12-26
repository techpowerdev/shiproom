import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CARD_STATUSES } from "../../../domain/cards.ts";
import { parseProjectKey } from "../../../domain/projects.ts";
import { getOrg, type Org } from "../../api.ts";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { NotFound } from "../../components/status.tsx";
import { Link, navigate } from "../../router.tsx";
import { AddCardDialog } from "./add-card-dialog.tsx";
import { type Board, type Card, getBoard, STATUS_NAMES, TYPE_NAMES } from "./api.ts";
import { CardPanel } from "./card-panel.tsx";
import { useMemberLabels } from "./member-names.ts";
import { ProjectSwitcher } from "./project-switcher.tsx";
import { RenameDialog } from "./rename-dialog.tsx";
import "./board.css";

/** board เป็น null เมื่อองค์กรนี้ไม่มีโปรเจกต์ที่ใช้รหัสนั้น */
type OpenBoard = { org: Org; board: Board | null };

async function openBoard(orgId: string, rawKey: string, donePages: number): Promise<OpenBoard> {
  const org = await getOrg(orgId);
  const key = parseProjectKey(rawKey);
  const project = org.projects.find((candidate) => candidate.key === key);
  if (!project) return { org, board: null };
  return { org, board: await getBoard(orgId, project.id, donePages) };
}

export function BoardPage(props: OrgPageProps) {
  const { key = "", no } = props.params;
  const donePages = useRef(1);
  const load = useCallback((orgId: string) => openBoard(orgId, key, donePages.current), [key]);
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
            openCard={no}
            refresh={refresh}
            showMoreDone={() => {
              donePages.current++;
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
  /** เลขของการ์ดที่เปิดแผงอยู่ จาก URL */
  openCard: string | undefined;
  refresh: Refresh;
  showMoreDone: () => Promise<void>;
  onSignedOut: () => void;
};

function BoardView(props: BoardViewProps) {
  const { org, userId, project, members, cards, done, openCard } = props;
  const { refresh, showMoreDone, onSignedOut } = props;
  const labels = useMemberLabels(org.id, members);
  const panel = useCardPanelUrl(`/o/${org.id}/p/${project.key}`, openCard);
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
            <Link className="button" href={`/o/${org.id}/p/${project.key}/deleted`}>
              การ์ดที่ลบ
            </Link>
          </div>
        </div>
        <p role="status">{message}</p>
        <Columns
          projectKey={project.key}
          cards={cards}
          done={done}
          labels={labels}
          cardHref={(number) => `${panel.boardUrl}/c/${number}`}
          onOpen={() => {
            setMessage("");
            panel.markOpenedHere();
          }}
          showMoreDone={showMoreDone}
        />
      </div>
      {openCard && (
        <CardPanel
          key={openCard}
          orgId={org.id}
          userId={userId}
          project={project}
          labels={labels}
          cards={cards}
          no={openCard}
          refreshBoard={() => void refresh()}
          onClose={() => panel.close()}
          onDeleted={(code) => {
            setMessage(`ลบ ${code} แล้ว`);
            void refresh();
            panel.close({ isDeleted: true });
          }}
          onDenied={handleDenied}
        />
      )}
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

/** เปิดและปิดแผงด้วย URL ปิดแล้ว focus กลับไปที่การ์ดเดิม หรือหัวข้อบอร์ดถ้าการ์ดไม่อยู่แล้ว */
function useCardPanelUrl(boardUrl: string, openCard: string | undefined) {
  const pathOfThisRender = location.pathname;
  const isOpenedHere = useRef(false);
  const isClosing = useRef(false);
  const isDeleted = useRef(false);
  const lastOpen = useRef(openCard);

  useEffect(() => {
    isClosing.current = false;
    const closed = lastOpen.current;
    lastOpen.current = openCard;
    if (openCard || !closed) return;
    // การ์ดที่เพิ่งลบยังอยู่บนจอจนกว่าบอร์ดจะอ่านใหม่เสร็จ
    const card = isDeleted.current ? null : document.getElementById(`card-${closed}`);
    isDeleted.current = false;
    // คงตำแหน่งเลื่อนเดิมไว้ แม้การ์ดย้ายไปช่องอื่นแล้ว
    (card ?? document.querySelector("h1"))?.focus({ preventScroll: true });
  }, [openCard]);

  return {
    boardUrl,
    markOpenedHere: () => {
      isOpenedHere.current = true;
    },
    close: (options?: { isDeleted: boolean }) => {
      // คำสั่งของแผงที่ปิดไปแล้วอาจเพิ่งเสร็จ และการย้อนกลับมีผลช้ากว่าคำสั่ง จึงต้องไม่ย้อนซ้ำ
      if (isClosing.current || location.pathname !== pathOfThisRender) return;
      isClosing.current = true;
      isDeleted.current = options?.isDeleted ?? false;
      // เปิดจากบอร์ดนี้ ให้ย้อนกลับ ปุ่มย้อนของเบราว์เซอร์จึงไม่เปิดแผงเดิมอีก
      if (isOpenedHere.current) history.back();
      else navigate(boardUrl, { replace: true });
    },
  };
}

type ColumnsProps = {
  projectKey: string;
  cards: Card[];
  done: Board["done"];
  labels: Map<string, string>;
  cardHref: (number: number) => string;
  onOpen: () => void;
  showMoreDone: () => Promise<void>;
};

function Columns(props: ColumnsProps) {
  const { projectKey, cards, done, labels, cardHref, onOpen, showMoreDone } = props;
  const container = useRef<HTMLElement>(null);
  const columns = CARD_STATUSES.map((status) => ({
    status,
    name: STATUS_NAMES[status],
    cards: cards.filter((card) => card.status === status),
  })).map((column) => ({
    ...column,
    // ช่องเสร็จแสดงไม่ครบได้ จำนวนจึงมาจากเซิร์ฟเวอร์
    total: column.status === "done" ? done.total : column.cards.length,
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
            {column.name} <strong>{column.total}</strong>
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
              {column.name} <span>{column.total}</span>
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
                    <p>
                      <Link
                        id={`card-${card.number}`}
                        href={cardHref(card.number)}
                        onClick={onOpen}
                      >
                        <bdi>{card.title}</bdi>
                      </Link>
                    </p>
                    <CardMeta card={card} labels={labels} />
                  </li>
                ))}
              </ul>
            )}
            {column.status === "done" && done.next_cursor && (
              <MoreDone shown={column.cards.length} total={done.total} showMore={showMoreDone} />
            )}
          </section>
        ))}
      </section>
    </>
  );
}

function CardMeta({ card, labels }: { card: Card; labels: Map<string, string> }) {
  const { assignee_id, subtasks } = card;
  if (!assignee_id && subtasks.total === 0) return null;
  return (
    <p className="board-card-meta">
      {assignee_id && (
        <span>
          ผู้รับผิดชอบ <bdi>{labels.get(assignee_id) ?? "สมาชิก"}</bdi>
        </span>
      )}
      {subtasks.total > 0 && (
        <span>
          งานย่อย {subtasks.done}/{subtasks.total}
        </span>
      )}
    </p>
  );
}

type MoreDoneProps = { shown: number; total: number; showMore: () => Promise<void> };

function MoreDone({ shown, total, showMore }: MoreDoneProps) {
  const [isLoading, setIsLoading] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const lastShown = useRef<HTMLElement>(undefined);

  useLayoutEffect(() => {
    const shownButton = button.current;
    return () => {
      // แสดงครบแล้วปุ่มหายไป ส่ง focus ให้การ์ดก่อนใบใหม่ เพื่ออ่านต่อจากเดิมได้
      if (document.activeElement === shownButton) lastShown.current?.focus({ preventScroll: true });
    };
  }, []);

  const load = async () => {
    if (isLoading) return;
    const links = button.current?.closest("section")?.querySelectorAll<HTMLElement>("li a");
    lastShown.current = links?.[links.length - 1];
    setIsLoading(true);
    await showMore();
    setIsLoading(false);
  };

  return (
    <>
      <p>
        แสดง {shown} จาก {total} ใบ
      </p>
      <button
        ref={button}
        type="button"
        className="button board-more"
        aria-disabled={isLoading}
        onClick={() => void load()}
      >
        {isLoading ? "กำลังโหลด" : "ดูเพิ่ม"}
      </button>
    </>
  );
}
