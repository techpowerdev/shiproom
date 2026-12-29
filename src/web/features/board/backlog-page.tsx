import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseProjectKey } from "../../../domain/projects.ts";
import { getOrg, isStillSignedInAs, type Org } from "../../api.ts";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { ProjectBar } from "../../components/project-bar.tsx";
import { NotFound } from "../../components/status.tsx";
import { AddCardDialog } from "./add-card-dialog.tsx";
import { readDenied, readFailure } from "./api.ts";
import { BacklogSection } from "./backlog-section.tsx";
import { useBoardCommand } from "./board-command.ts";
import { type CardFilter, filterCards, isFiltering, NO_FILTER } from "./card-filter.ts";
import { CardPanel } from "./card-panel.tsx";
import { useCardPanelUrl } from "./card-panel-url.ts";
import { FilterBar } from "./filter-bar.tsx";
import { useMemberLabels } from "./member-names.ts";
import { placeName } from "./place-select.tsx";
import { useRefreshOnReturn } from "./refresh-on-return.ts";
import { SelectButton, useSelection } from "./selection.tsx";
import { SelectionBar } from "./selection-bar.tsx";
import {
  BACKLOG,
  type Backlog,
  type BacklogCard,
  getBacklog,
  type SectionKey,
  type Sprint,
  sprintCommands,
} from "./sprint-api.ts";
import { SprintDialog } from "./sprint-dialog.tsx";
import { StartSprintDialog } from "./start-sprint-dialog.tsx";
import "./board.css";
import "./backlog.css";

/** backlog เป็น null เมื่อองค์กรนี้ไม่มีโปรเจกต์ที่ใช้รหัสนั้น */
type OpenBacklog = { org: Org; backlog: Backlog | null };

export function BacklogPage(props: OrgPageProps) {
  const { key = "", no } = props.params;
  const donePages = useRef(new Map<SectionKey, number>());
  const load = useCallback(
    async (orgId: string): Promise<OpenBacklog> => {
      const org = await getOrg(orgId);
      const project = org.projects.find((candidate) => candidate.key === parseProjectKey(key));
      if (!project) return { org, backlog: null };
      return { org, backlog: await getBacklog(orgId, project.id, donePages.current) };
    },
    [key],
  );
  return (
    <OrgScreen
      {...props}
      load={load}
      loading={
        <div className="board">
          <p role="status">กำลังโหลด</p>
          <div className="backlog-section board-skeleton" aria-hidden="true" />
        </div>
      }
      notFoundTitle="ไม่พบโปรเจกต์นี้"
      subBar={(data) => (
        <ProjectBar org={data?.org} current={data?.backlog?.project} page="backlog" />
      )}
    >
      {({ org, backlog }, refresh) =>
        backlog ? (
          <BacklogView
            org={org}
            userId={props.me.user.id}
            backlog={backlog}
            openCard={no}
            refresh={refresh}
            showDonePages={(section, pages) => {
              if (pages === 0) donePages.current.delete(section);
              else donePages.current.set(section, pages);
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

type BacklogViewProps = {
  org: Org;
  userId: string;
  backlog: Backlog;
  /** เลขของการ์ดที่เปิดแผงอยู่ จาก URL */
  openCard: string | undefined;
  refresh: Refresh;
  /** อ่านใหม่โดยแสดงใบที่เสร็จของส่วนนี้ตามจำนวนหน้า 0 คือปิด */
  showDonePages: (section: SectionKey, pages: number) => Promise<void>;
  onSignedOut: () => void;
};
type OpenDialog =
  { kind: "add" | "create" } | { kind: "start" | "edit" | "delete"; sprint: Sprint };

const sectionOf = (number: number | string | undefined, cards: BacklogCard[]): BacklogCard[] => {
  const found = cards.find((card) => String(card.number) === String(number));
  return found ? cards.filter(({ sprint_id }) => sprint_id === found.sprint_id) : [];
};

function BacklogView(props: BacklogViewProps) {
  const { org, userId, backlog, openCard, refresh, showDonePages, onSignedOut } = props;
  const { project, members, today, sprints, cards, doneCursors } = backlog;
  const labels = useMemberLabels(org.id, members);
  const panel = useCardPanelUrl(`/o/${org.id}/p/${project.key}/backlog`, openCard);
  const [dialog, setDialog] = useState<OpenDialog>();
  const [filter, setFilter] = useState<CardFilter>(NO_FILTER);
  // จำนวนหน้าของใบที่เสร็จที่เปิดดูในแต่ละส่วน
  const [openDone, setOpenDone] = useState<ReadonlyMap<SectionKey, number>>(new Map());
  const selection = useSelection();
  const { selected } = selection;
  const result = useRef<HTMLParagraphElement>(null);
  const isOpenerGone = useRef(false);
  useRefreshOnReturn(refresh);

  // ปุ่มที่เปิดกล่องหายไปหลังลบหรือเริ่ม และรับ focus แทนได้หลังกล่องถูกถอดออกแล้วเท่านั้น
  useEffect(() => {
    if (dialog || !isOpenerGone.current) return;
    isOpenerGone.current = false;
    result.current?.focus();
  }, [dialog]);

  const handleDenied = (status: number) => {
    if (status === 401) return onSignedOut();
    void refresh({ clear: true });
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
  const isFiltered = isFiltering(filter);
  const sections = [
    ...sprints.map((sprint) => ({ key: sprint.id, sprint, doneTotal: sprint.done_total })),
    { key: BACKLOG, sprint: undefined, doneTotal: backlog.done_total },
  ].map((section) => {
    const inside = cards.filter(({ sprint_id }) => (sprint_id ?? BACKLOG) === section.key);
    const isDoneOpen = openDone.has(section.key);
    const shown = filterCards(inside, filter, project.key);
    return {
      ...section,
      isDoneOpen,
      openCards: shown.filter(({ status }) => status !== "done"),
      doneCards: isDoneOpen ? shown.filter(({ status }) => status === "done") : [],
      loadedDone: doneCursors.has(section.key)
        ? inside.filter(({ status }) => status === "done").length
        : undefined,
      openCount: inside.filter(({ status }) => status !== "done").length,
    };
  });
  // ใบที่ถูกกรองออกหรือซ่อนอยู่ต้องไม่โดนสั่งโดยไม่เห็น
  const shownCards = sections.flatMap(({ openCards, doneCards }) => [...openCards, ...doneCards]);
  const chosen = shownCards.filter(({ number }) => selected?.has(number));
  const hasNoCards = sections.every(({ openCount, doneTotal }) => openCount + doneTotal === 0);
  const panelCards = useMemo(() => sectionOf(openCard, cards), [openCard, cards]);

  const setDonePages = (section: SectionKey, pages: number) => {
    setOpenDone((shown) => {
      const next = new Map(shown);
      if (pages === 0) next.delete(section);
      else next.set(section, pages);
      return next;
    });
    return showDonePages(section, pages);
  };
  const open = (next: OpenDialog) => {
    setMessage("");
    setDialog(next);
  };
  const finish = (text: string) => {
    setDialog(undefined);
    setMessage(text);
    void refresh();
  };
  const close = (isOutdated: boolean) => {
    setDialog(undefined);
    if (isOutdated) void refresh();
  };
  const remove = async (sprint: Sprint) => {
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      await sprintCommands(org.id, project.id).remove(sprint.id);
    } catch (failure) {
      const denied = readDenied(failure);
      if (denied) {
        setDialog(undefined);
        return handleDenied(denied);
      }
      // มีคนลบไปก่อน ได้ผลเดียวกับที่ตั้งใจ
      if (readFailure(failure).reason !== "sprint_not_found") throw failure;
    }
    isOpenerGone.current = true;
    finish(`ลบ ${sprint.name} แล้ว`);
  };

  return (
    <>
      <div className="board">
        <div className="board-header">
          <PageHeading title={`Backlog ${project.name}`} />
          <div className="actions">
            <button type="button" className="button primary" onClick={() => open({ kind: "add" })}>
              เพิ่มการ์ด
            </button>
            <button type="button" className="button" onClick={() => open({ kind: "create" })}>
              สร้างสปรินต์
            </button>
            <SelectButton
              selection={selection}
              isBusy={command.isBusy}
              onPress={() => setMessage("")}
            />
          </div>
        </div>
        <FilterBar filter={filter} labels={labels} onChange={setFilter} />
        <p role="status" ref={result} tabIndex={-1}>
          {message}
        </p>
        {command.error && (
          <p role="alert" className="notice board-error">
            {command.error}
          </p>
        )}
        {isFiltered && shownCards.length === 0 && (
          <div className="notice board-error">
            <p>ไม่พบการ์ดที่ตรงกับที่ค้นหา</p>
            <button type="button" className="button" onClick={() => setFilter(NO_FILTER)}>
              ล้างตัวกรอง
            </button>
          </div>
        )}
        {hasNoCards && (
          <div className="notice board-error">
            <p>ยังไม่มีการ์ด เริ่มจากเพิ่มการ์ด</p>
            <button type="button" className="button" onClick={() => open({ kind: "add" })}>
              เพิ่มการ์ดใบแรก
            </button>
          </div>
        )}
        {sections.map(({ key, sprint, doneTotal, loadedDone, ...section }) => (
          <BacklogSection
            key={key}
            sectionKey={key}
            projectKey={project.key}
            today={today}
            sprint={sprint}
            openCards={section.openCards}
            doneCards={section.doneCards}
            done={{ total: doneTotal, loaded: loadedDone, hasMore: Boolean(doneCursors.get(key)) }}
            isFiltered={isFiltered}
            isDoneOpen={section.isDoneOpen}
            onToggleDone={() => setDonePages(key, section.isDoneOpen ? 0 : 1)}
            showMoreDone={() => setDonePages(key, (openDone.get(key) ?? 0) + 1)}
            labels={labels}
            selected={selected}
            onToggle={command.isBusy ? undefined : selection.toggle}
            cardHref={panel.cardHref}
            onOpen={() => {
              setMessage("");
              panel.markOpenedHere();
            }}
            onStart={() => sprint && open({ kind: "start", sprint })}
            onEdit={() => sprint && open({ kind: "edit", sprint })}
            onDelete={() => sprint && open({ kind: "delete", sprint })}
          />
        ))}
        {selected && (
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
          cards={panelCards}
          readSection={async (number) =>
            sectionOf(number, (await getBacklog(org.id, project.id)).cards)
          }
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
      {dialog?.kind === "add" && (
        <AddCardDialog
          orgId={org.id}
          userId={userId}
          project={project}
          places={sprints}
          onPlaceGone={() => void refresh()}
          onAdded={({ number }, place) =>
            finish(`เพิ่ม ${project.key}-${number} ใน ${placeName(place)} แล้ว`)
          }
          onClose={close}
          onDenied={handleDenied}
        />
      )}
      {(dialog?.kind === "create" || dialog?.kind === "edit") && (
        <SprintDialog
          orgId={org.id}
          userId={userId}
          projectId={project.id}
          today={today}
          {...(dialog.kind === "edit" && { sprint: dialog.sprint })}
          suggestedName={`สปรินต์ ${backlog.sprint_count + 1}`}
          onSaved={({ name }) =>
            finish(dialog.kind === "edit" ? `บันทึก ${name} แล้ว` : `สร้าง ${name} แล้ว`)
          }
          onClose={close}
          onDenied={handleDenied}
        />
      )}
      {dialog?.kind === "start" && (
        <StartSprintDialog
          orgId={org.id}
          userId={userId}
          projectId={project.id}
          today={today}
          sprint={dialog.sprint}
          cardCount={countCards(sections.find(({ key }) => key === dialog.sprint.id))}
          running={sprints.find(({ status }) => status === "running")}
          onStarted={({ name }) => {
            isOpenerGone.current = true;
            finish(`เริ่ม ${name} แล้ว`);
          }}
          onClose={(isOutdated, settled) => {
            if (settled === undefined) return close(isOutdated);
            isOpenerGone.current = true;
            finish(settled);
          }}
          onDenied={handleDenied}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={
            <>
              ลบ <bdi>{dialog.sprint.name}</bdi> ใช่ไหม
            </>
          }
          confirmLabel="ลบสปรินต์"
          busyLabel="กำลังลบสปรินต์"
          onConfirm={() => remove(dialog.sprint)}
          // คำสั่งลบที่คำตอบหายอาจสำเร็จไปแล้ว
          onClose={() => close(true)}
        >
          <p>{describeCards(sections.find(({ key }) => key === dialog.sprint.id))}</p>
          <p>กู้คืนสปรินต์ไม่ได้ และชื่อสปรินต์ยังอยู่ในประวัติของการ์ดที่เคยอยู่</p>
        </ConfirmDialog>
      )}
    </>
  );
}

type Counts = { openCount: number; doneTotal: number } | undefined;

const countCards = (section: Counts) => (section ? section.openCount + section.doneTotal : 0);

function describeCards(section: Counts): string {
  const count = countCards(section);
  return count > 0 ? `การ์ด ${count} ใบจะกลับไป Backlog ไม่ถูกลบ` : "ไม่มีการ์ดในสปรินต์นี้";
}
