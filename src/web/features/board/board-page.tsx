import { useCallback, useRef, useState } from "react";
import { CARD_STATUSES } from "../../../domain/cards.ts";
import { parseProjectKey } from "../../../domain/projects.ts";
import { getOrg, type Org } from "../../api.ts";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { ProjectBar } from "../../components/project-bar.tsx";
import { NotFound } from "../../components/status.tsx";
import { Link } from "../../router.tsx";
import { AddCardDialog } from "./add-card-dialog.tsx";
import { type Board, type Card, getBoard } from "./api.ts";
import { useBoardCommand } from "./board-command.ts";
import { type CardFilter, filterCards, isFiltering, NO_FILTER } from "./card-filter.ts";
import { CardPanel } from "./card-panel.tsx";
import { useCardPanelUrl } from "./card-panel-url.ts";
import { Columns } from "./columns.tsx";
import { FilterBar } from "./filter-bar.tsx";
import { useMemberLabels } from "./member-names.ts";
import { placeName } from "./place-select.tsx";
import { useRefreshOnReturn } from "./refresh-on-return.ts";
import { RenameDialog } from "./rename-dialog.tsx";
import { SelectButton, useSelection } from "./selection.tsx";
import { SelectionBar } from "./selection-bar.tsx";
import { SprintHeader } from "./sprint-header.tsx";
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
  const { org, userId, project, members, today, cards, done, sprints, sprint, openCard } = props;
  const { refresh, showMoreDone, onSignedOut } = props;
  const labels = useMemberLabels(org.id, members);
  const panel = useCardPanelUrl(`/o/${org.id}/p/${project.key}`, openCard);
  const [openDialog, setOpenDialog] = useState<"add" | "rename">();
  const [filter, setFilter] = useState<CardFilter>(NO_FILTER);
  const selection = useSelection();
  const { selected } = selection;
  const isOwner = org.role === "owner";

  useRefreshOnReturn(refresh);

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
  // รวมใบที่เพิ่งวางแต่เซิร์ฟเวอร์ยังไม่ตอบ
  const doneTotal = done.total + loadedDoneCount - countDone(cards);
  const shownCards = filterCards(command.cards, filter, project.key);
  // ใบที่ถูกกรองออกหรือถูกลบไปแล้วต้องไม่โดนสั่งโดยไม่เห็น
  const chosen = shownCards.filter(({ number }) => selected?.has(number));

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
            {sprint && (
              <SelectButton
                selection={selection}
                isBusy={command.isBusy}
                onPress={() => setMessage("")}
              />
            )}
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
        {sprint && <SprintHeader sprint={{ ...sprint, done: doneTotal }} today={today} />}
        {sprint && <FilterBar filter={filter} labels={labels} onChange={setFilter} />}
        <p role="status">{message}</p>
        {command.error && (
          <p role="alert" className="notice board-error">
            {command.error}
          </p>
        )}
        {!sprint && (
          <div className="notice board-error">
            <p>ยังไม่มีสปรินต์ที่กำลังรัน การ์ดทั้งหมดอยู่ในหน้า Backlog</p>
            <Link className="button primary" href={`/o/${org.id}/p/${project.key}/backlog`}>
              ไปหน้า Backlog
            </Link>
          </div>
        )}
        {sprint && isFiltering(filter) && shownCards.length === 0 && (
          <div className="notice board-error">
            <p>ไม่พบการ์ดที่ตรงกับที่ค้นหา</p>
            <button type="button" className="button" onClick={() => setFilter(NO_FILTER)}>
              ล้างตัวกรอง
            </button>
          </div>
        )}
        {sprint && (
          <Columns
            projectKey={project.key}
            cards={shownCards}
            done={{ ...done, total: doneTotal }}
            loadedDoneCount={loadedDoneCount}
            isFiltered={isFiltering(filter)}
            selected={selected}
            onToggle={command.isBusy ? undefined : selection.toggle}
            canDrag={!selected}
            onDrop={(card, target) => void command.drop(card, target)}
            labels={labels}
            cardHref={panel.cardHref}
            onOpen={() => {
              setMessage("");
              panel.markOpenedHere();
            }}
            showMoreDone={showMoreDone}
          />
        )}
        {sprint && selected && (
          <SelectionBar
            ref={selection.bar}
            count={chosen.length}
            labels={labels}
            places={sprints}
            isBusy={command.isBusy}
            onMove={async (status) => {
              selection.finish(await command.move(chosen, status));
            }}
            onAssign={async (user) => {
              const name = user && (labels.get(user) ?? "สมาชิก");
              selection.finish(await command.assign(chosen, user, name));
            }}
            onSchedule={async (place) => {
              selection.finish(await command.schedule(chosen, place));
            }}
            onCancel={selection.stop}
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
          places={sprints}
          cards={cards}
          readSection={async () => (await getBoard(org.id, project.id, 1)).cards}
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
          places={sprints}
          initialPlace={sprint}
          onPlaceGone={() => void refresh()}
          onAdded={({ number }, place) =>
            finish(`เพิ่ม ${project.key}-${number} ใน ${placeName(place)} แล้ว`)
          }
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
