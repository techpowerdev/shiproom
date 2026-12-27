import { useCallback, useEffect, useRef, useState } from "react";
import { CARD_STATUSES } from "../../../domain/cards.ts";
import { parseProjectKey } from "../../../domain/projects.ts";
import { getOrg, type Org } from "../../api.ts";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { ProjectBar } from "../../components/project-bar.tsx";
import { NotFound } from "../../components/status.tsx";
import { Link, navigate } from "../../router.tsx";
import { AddCardDialog } from "./add-card-dialog.tsx";
import { type Board, type Card, getBoard } from "./api.ts";
import { useBoardCommand } from "./board-command.ts";
import { type CardFilter, filterCards, isFiltering, NO_FILTER } from "./card-filter.ts";
import { CardPanel } from "./card-panel.tsx";
import { Columns } from "./columns.tsx";
import { FilterBar } from "./filter-bar.tsx";
import { useMemberLabels } from "./member-names.ts";
import { RenameDialog } from "./rename-dialog.tsx";
import { SelectionBar } from "./selection-bar.tsx";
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
      subBar={(data) => <ProjectBar org={data?.org} current={data?.board?.project} page="board" />}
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

const countDone = (cards: Card[]) => cards.filter(({ status }) => status === "done").length;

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
  const [filter, setFilter] = useState<CardFilter>(NO_FILTER);
  const [selected, setSelected] = useState<ReadonlySet<number>>();
  const selectionBar = useRef<HTMLElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const isOwner = org.role === "owner";

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => document.removeEventListener("visibilitychange", refreshIfVisible);
  }, [refresh]);

  const handleDenied = (status: number) => {
    if (status === 401) return onSignedOut();
    if (status === 404) return void refresh({ clear: true });
    finish("เฉพาะเจ้าขององค์กรเปลี่ยนชื่อโปรเจกต์ได้");
  };
  const command = useBoardCommand({
    orgId: org.id,
    userId,
    projectId: project.id,
    cards,
    refresh,
    onDenied: handleDenied,
  });
  const { message, setMessage } = command;
  const loadedDoneCount = countDone(command.cards);
  const shownCards = filterCards(command.cards, filter, project.key);
  // ใบที่ถูกกรองออกหรือถูกลบไปแล้วต้องไม่โดนสั่งโดยไม่เห็น
  const chosen = shownCards.filter(({ number }) => selected?.has(number));

  const toggle = (number: number) =>
    setSelected((shown) => {
      const next = new Set(shown);
      if (!next.delete(number)) next.add(number);
      return next;
    });
  const stopSelecting = () => {
    // ระหว่างรอผล ผู้ใช้อาจไปพิมพ์ค้นหาแล้ว
    const isFocusFree =
      document.activeElement === document.body ||
      selectionBar.current?.contains(document.activeElement);
    setSelected(undefined);
    if (isFocusFree) selectButton.current?.focus();
  };
  /** สำเร็จแล้วออกจากโหมดเลือก ไม่สำเร็จให้เลือกค้างไว้เพื่อแก้แล้วสั่งใหม่ */
  const finishSelection = (isDone: boolean) => {
    if (isDone) return stopSelecting();
    // เมนูที่กดหายไประหว่างรอผล
    if (document.activeElement === document.body) selectionBar.current?.focus();
  };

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
  return (
    <>
      <div className="board">
        <div className="board-header">
          <PageHeading title={project.name} />
          <div className="actions">
            <button type="button" className="button primary" onClick={() => open("add")}>
              เพิ่มการ์ด
            </button>
            <button
              ref={selectButton}
              type="button"
              className="button"
              aria-pressed={selected !== undefined}
              aria-disabled={command.isBusy}
              onClick={() => {
                if (command.isBusy) return;
                setMessage("");
                if (selected) stopSelecting();
                else setSelected(new Set());
              }}
            >
              เลือก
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
        <FilterBar filter={filter} labels={labels} onChange={setFilter} />
        <p role="status">{message}</p>
        {command.error && (
          <p role="alert" className="notice board-error">
            {command.error}
          </p>
        )}
        {isFiltering(filter) && shownCards.length === 0 && (
          <div className="notice board-error">
            <p>ไม่พบการ์ดที่ตรงกับที่ค้นหา</p>
            <button type="button" className="button" onClick={() => setFilter(NO_FILTER)}>
              ล้างตัวกรอง
            </button>
          </div>
        )}
        <Columns
          projectKey={project.key}
          cards={shownCards}
          // รวมใบที่เพิ่งวางแต่เซิร์ฟเวอร์ยังไม่ตอบ
          done={{ ...done, total: done.total + loadedDoneCount - countDone(cards) }}
          loadedDoneCount={loadedDoneCount}
          isFiltered={isFiltering(filter)}
          selected={selected}
          onToggle={command.isBusy ? undefined : toggle}
          canDrag={!selected}
          onDrop={(card, target) => void command.drop(card, target)}
          labels={labels}
          cardHref={(number) => `${panel.boardUrl}/c/${number}`}
          onOpen={() => {
            setMessage("");
            panel.markOpenedHere();
          }}
          showMoreDone={showMoreDone}
        />
        {selected && (
          <SelectionBar
            ref={selectionBar}
            count={chosen.length}
            labels={labels}
            isBusy={command.isBusy}
            onMove={async (status) => {
              finishSelection(await command.move(chosen, status));
            }}
            onAssign={async (user) => {
              const name = user && (labels.get(user) ?? "สมาชิก");
              finishSelection(await command.assign(chosen, user, name));
            }}
            onCancel={stopSelecting}
          />
        )}
      </div>
      {openCard && (
        <CardPanel
          key={openCard}
          orgId={org.id}
          userId={userId}
          project={project}
          timeZone={org.time_zone}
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
