import { useCallback, useEffect, useRef, useState } from "react";
import { type CardStatus, RESTORE_DAYS } from "../../../domain/cards.ts";
import { describeError, isStillSignedInAs, type Project } from "../../api.ts";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { Dialog } from "../../components/dialog.tsx";
import {
  type Card,
  type CardCommands,
  cardCommands,
  describeCardFailure,
  type FullCard,
  getCard,
  readDenied,
  readFailure,
  readStaleCard,
  type SprintRef,
  STATUS_NAMES,
  TYPE_NAMES,
} from "./api.ts";
import { type CardDraft, CardEditor } from "./card-editor.tsx";
import { CardHistory } from "./card-history.tsx";
import { LinkedText } from "./linked-text.tsx";
import { MoveMenu, type MoveTarget, placeBefore } from "./move-menu.tsx";
import { PlaceSelect, placeName } from "./place-select.tsx";
import { SubtaskList } from "./subtask-list.tsx";

type CardPanelProps = {
  orgId: string;
  userId: string;
  project: Project;
  /** เขตเวลาขององค์กร */
  timeZone: string;
  /** ชื่อของสมาชิกแต่ละคนตาม id */
  labels: Map<string, string>;
  /** สปรินต์ที่ย้ายไปได้ */
  places: SprintRef[];
  /** การ์ดส่วนที่ใบนี้อยู่ตามลำดับที่แสดง ต้องเป็นชุดใหม่ทุกครั้งที่หน้าอ่านใหม่ */
  cards: Card[];
  /** อ่านส่วนที่การ์ดอยู่จากเซิร์ฟเวอร์ ใช้หาจุดแทรกตอนเลื่อนลำดับ */
  readSection: (number: number) => Promise<Card[]>;
  /** เลขการ์ดจาก URL ซึ่งอาจไม่มีอยู่จริง */
  no: string;
  refreshBoard: () => void;
  onClose: () => void;
  onDeleted: (code: string) => void;
  /** เซิร์ฟเวอร์ไม่ให้เข้าถึงแล้ว */
  onDenied: (status: number) => void;
};

/** แผงของการ์ดหนึ่งใบ ใช้ key เป็นเลขการ์ด */
export function CardPanel(props: CardPanelProps) {
  const { orgId, userId, project, timeZone, labels, places, cards, no } = props;
  const { readSection, refreshBoard, onClose, onDeleted, onDenied } = props;
  const [card, setCard] = useState<FullCard>();
  const [isGone, setIsGone] = useState(false);
  const [error, setError] = useState<string>();
  const [readError, setReadError] = useState<string>();
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<FullCard>();
  const [isEditDirty, setIsEditDirty] = useState(false);
  const [hasNewSubtasks, setHasNewSubtasks] = useState(false);
  const isDirty = isEditDirty || hasNewSubtasks;
  const [newPlace, setNewPlace] = useState<string>();
  const [newAssignee, setNewAssignee] = useState<string>();
  const [isAskingToDiscard, setIsAskingToDiscard] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // นับคำสั่งที่สำเร็จ ประวัติจึงอ่านใหม่แม้อ่านบอร์ดไม่ได้
  const [doneCommands, setDoneCommands] = useState(0);
  // คำสั่งที่รอคิวต้องต่อจากผลของคำสั่งก่อนหน้า ไม่ใช่ค่าตอนกด
  const latestCard = useRef(card);
  const latestRequest = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const editButton = useRef<HTMLButtonElement>(null);
  const denied = useRef(onDenied);
  denied.current = onDenied;

  const show = useCallback((loaded: FullCard) => {
    latestCard.current = loaded;
    setCard(loaded);
    setReadError(undefined);
    // คนอื่นกู้คืนการ์ดที่เพิ่งลบไปได้
    setIsGone(false);
  }, []);

  const read = useCallback(async () => {
    // เลขมาจาก URL จึงอาจเป็นอะไรก็ได้
    if (!/^[1-9]\d*$/.test(no)) return setIsGone(true);
    const request = ++latestRequest.current;
    try {
      const loaded = await getCard(orgId, project.id, no);
      if (request === latestRequest.current) show(loaded);
    } catch (failure) {
      if (request !== latestRequest.current) return;
      const { status, reason } = readFailure(failure);
      if (reason === "card_not_found") return setIsGone(true);
      if (status === 401 || status === 404) return denied.current(status);
      setReadError(describeError(failure));
    }
  }, [orgId, project.id, no, show]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: บอร์ดอ่านใหม่แล้ว แผงต้องอ่านใหม่ด้วย
  useEffect(() => {
    void read();
    return () => {
      latestRequest.current++;
    };
  }, [read, cards]);

  // บันทึกหรือลบข้อความเองแล้ว คำถามเดิมต้องไม่กลับมาเมื่อพิมพ์ใหม่
  useEffect(() => {
    if (!isDirty) setIsAskingToDiscard(false);
  }, [isDirty]);

  const wasEditing = useRef(false);
  useEffect(() => {
    // ฟอร์มหายไปแล้ว ปุ่มที่เปิดฟอร์มจึงกลับมา
    if (wasEditing.current && !editing) editButton.current?.focus();
    wasEditing.current = Boolean(editing);
  }, [editing]);

  const summary = cards.find(({ number }) => String(number) === no);
  const shown = card ?? summary;
  const code = shown ? `${project.key}-${shown.number}` : "";
  const heading = isGone ? "ไม่พบการ์ดนี้" : (shown?.title ?? "กำลังโหลด");
  useEffect(() => {
    const boardTitle = document.title;
    document.title = `${[code, heading].filter(Boolean).join(" ")} | ShipRoom`;
    return () => {
      document.title = boardTitle;
    };
  }, [code, heading]);

  /** บอกเหตุผลที่คำสั่งไม่สำเร็จ แล้วอ่านของจริงมาแสดง */
  const explain = (failure: unknown) => {
    const denied = readDenied(failure);
    if (denied) return onDenied(denied);
    const { reason } = readFailure(failure);
    if (reason === "card_not_found") {
      setIsGone(true);
      return refreshBoard();
    }
    setError(describeCardFailure(failure));
    refreshBoard();
  };

  /** ทำทีละคำสั่งตามลำดับที่กด คืน true เมื่อสำเร็จ */
  const run = (
    work: (commands: CardCommands) => Promise<FullCard>,
    report?: string | ((from: CardStatus | undefined) => string),
  ) => {
    const task = queue.current.then(async () => {
      setError(undefined);
      setMessage("");
      try {
        if (!(await isStillSignedInAs(userId))) {
          location.reload();
          return false;
        }
        const from = latestCard.current?.status;
        const changed = await work(cardCommands(orgId, project.id));
        // ผลของคำสั่งใหม่กว่าการอ่านที่ค้างอยู่
        latestRequest.current++;
        show(changed);
        setDoneCommands((count) => count + 1);
        const left = changed.subtasks.filter(({ done }) => !done).length;
        setMessage(
          typeof report === "function"
            ? report(from)
            : (report ?? describeMove(from, changed.status, left)),
        );
        refreshBoard();
        return true;
      } catch (failure) {
        explain(failure);
        return false;
      }
    });
    queue.current = task;
    return task;
  };

  if (!card) {
    return (
      <Dialog
        className="card-panel"
        title={heading}
        isBusy={false}
        onClose={onClose}
        lead={<PanelLead code={code} type={shown?.type} onClose={onClose} />}
      >
        {isGone ? (
          <p>การ์ดอาจถูกลบไปแล้ว หรือลิงก์ไม่ถูกต้อง</p>
        ) : readError ? (
          <>
            <p role="alert">{readError}</p>
            <button
              type="button"
              className="button"
              onClick={() => {
                setReadError(undefined);
                void read();
              }}
            >
              ลองใหม่
            </button>
          </>
        ) : (
          <p role="status">กำลังโหลด</p>
        )}
      </Dialog>
    );
  }

  const { number, status, assignee_id } = card;
  /** คำสั่งที่คืนการ์ดแบบย่อ ใช้เฉพาะค่าที่เปลี่ยน */
  const merge = ([changed]: Card[]): FullCard => ({
    ...(latestCard.current ?? card),
    status: changed?.status ?? status,
    assignee_id: changed?.assignee_id ?? null,
  });

  const save = async (draft: CardDraft): Promise<FullCard | undefined> => {
    let latest: FullCard | undefined;
    const isSaved = await run(async (commands) => {
      try {
        return await commands.update(number, draft);
      } catch (failure) {
        latest = readStaleCard(failure);
        if (latest) return latest;
        throw failure;
      }
    }, "");
    if (!isSaved || latest) return latest;
    setMessage("บันทึกแล้ว");
    stopEditing();
    return undefined;
  };
  const stopEditing = () => {
    setEditing(undefined);
    setIsAskingToDiscard(false);
  };

  const move = (target: MoveTarget) => {
    if ("status" in target) {
      let left = 0;
      return void run(
        async (commands) => {
          const moved = await commands.move([number], target.status);
          // คนอื่นอาจเพิ่งแก้งานย่อย จึงนับจากคำตอบ
          for (const { subtasks } of moved) left = subtasks.total - subtasks.done;
          return merge(moved);
        },
        (from) => describeMove(from, target.status, left),
      );
    }
    let isMoved = false;
    void run(
      async (commands) => {
        const section = await readSection(number);
        const placed = section.find((candidate) => candidate.number === number);
        if (!placed) return getCard(orgId, project.id, no);
        const before = placeBefore(target.step, placed, section);
        if (before === undefined) return merge([placed]);
        isMoved = true;
        return merge(await commands.move([number], placed.status, before));
      },
      () => (isMoved ? "เปลี่ยนลำดับแล้ว" : "การ์ดอยู่ตำแหน่งนั้นแล้ว หรือเพิ่งถูกย้ายไปช่องอื่น"),
    );
  };
  const schedule = async (sprintId: string) => {
    const place = places.find(({ id }) => id === sprintId) ?? null;
    setNewPlace(sprintId);
    await run(
      async (commands) => ({
        ...merge(await commands.schedule([number], place?.id ?? null)),
        sprint: place,
      }),
      `ย้ายไป ${placeName(place)} แล้ว`,
    );
    setNewPlace((shown) => (shown === sprintId ? undefined : shown));
  };
  const assign = async (user: string) => {
    setNewAssignee(user);
    await run(
      async (commands) => merge(await commands.assign([number], user || null)),
      user ? `มอบหมายให้ ${labels.get(user) ?? "สมาชิก"} แล้ว` : "เอาผู้รับผิดชอบออกแล้ว",
    );
    setNewAssignee((shown) => (shown === user ? undefined : shown));
  };
  const remove = async () => {
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      await cardCommands(orgId, project.id).remove(number);
    } catch (failure) {
      const { status: failed, reason } = readFailure(failure);
      if (failed !== 401 && failed !== 404) throw failure;
      setIsDeleting(false);
      // มีคนลบไปก่อน ได้ผลเดียวกับที่ตั้งใจ
      if (reason !== "card_not_found") return onDenied(failed);
    }
    onDeleted(code);
  };

  const isBlocked = isDirty && !isGone;
  const keepTyping = () => {
    setIsAskingToDiscard(false);
    document.getElementById(isEditDirty ? "edit-title" : "new-subtasks")?.focus();
  };
  const requestClose = () => (isBlocked ? setIsAskingToDiscard(true) : onClose());
  return (
    <Dialog
      className="card-panel"
      title={isGone ? "ไม่พบการ์ดนี้" : <bdi>{card.title}</bdi>}
      isBusy={isBlocked}
      onClose={onClose}
      onBlockedClose={requestClose}
      lead={<PanelLead code={code} type={card.type} onClose={requestClose} />}
    >
      {isAskingToDiscard && isDirty && (
        <div role="alert" className="notice">
          <p>ยังไม่ได้บันทึกที่พิมพ์ไว้</p>
          <div className="actions">
            <button type="button" className="button" onClick={keepTyping}>
              กลับไปแก้ต่อ
            </button>
            <button type="button" className="button danger" onClick={onClose}>
              ทิ้งแล้วปิด
            </button>
          </div>
        </div>
      )}
      <p role="status">{message}</p>
      {(error ?? readError) && (
        <p role="alert" className="error">
          {error ?? readError}
        </p>
      )}
      {isGone && <p>การ์ดถูกลบไปแล้ว{isDirty && " คัดลอกข้อความที่พิมพ์ไว้ได้ก่อนปิด"}</p>}
      {editing ? (
        <CardEditor
          initial={editing}
          isGone={isGone}
          onDirtyChange={setIsEditDirty}
          onSave={save}
          onClose={stopEditing}
        />
      ) : (
        !isGone && (
          <>
            <div className="card-facts">
              <p>
                สถานะ <strong>{STATUS_NAMES[status]}</strong>
              </p>
              <MoveMenu card={card} cards={cards} onMove={move} />
            </div>
            <PlaceSelect
              id="card-place"
              label="อยู่ใน"
              value={newPlace ?? card.sprint?.id ?? ""}
              places={places}
              current={card.sprint}
              onChange={(sprintId) => void schedule(sprintId)}
            />
            <label htmlFor="card-assignee">ผู้รับผิดชอบ</label>
            <select
              id="card-assignee"
              value={newAssignee ?? assignee_id ?? ""}
              onChange={(event) => void assign(event.target.value)}
            >
              <option value="">ไม่มีผู้รับผิดชอบ</option>
              {[...labels].map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
              {/* เพิ่งเข้าร่วมหรือเพิ่งออก รายชื่อบนบอร์ดจึงยังไม่ตรง */}
              {assignee_id && !labels.has(assignee_id) && (
                <option value={assignee_id}>สมาชิก</option>
              )}
            </select>
            <div className="card-facts">
              <h3>รายละเอียด</h3>
              <button
                ref={editButton}
                type="button"
                className="button"
                onClick={() => {
                  setMessage("");
                  setEditing(card);
                }}
              >
                แก้ชื่อและรายละเอียด
              </button>
            </div>
            {card.detail ? <LinkedText text={card.detail} /> : <p>ยังไม่มีรายละเอียด</p>}
          </>
        )
      )}
      {(!isGone || hasNewSubtasks) && (
        <SubtaskList
          subtasks={card.subtasks}
          isLocked={status === "done"}
          isGone={isGone}
          onDirtyChange={setHasNewSubtasks}
          onTick={(subtask, done) =>
            run((commands) => commands.tickSubtask(number, subtask.id, done))
          }
          onRemove={(subtask) =>
            run((commands) => commands.removeSubtask(number, subtask.id), "ลบงานย่อยแล้ว")
          }
          onAdd={(titles, key) => run((commands) => commands.addSubtasks(number, titles, key))}
        />
      )}
      {!isGone && (
        <CardHistory
          orgId={orgId}
          projectId={project.id}
          projectKey={project.key}
          number={number}
          timeZone={timeZone}
          cards={cards}
          doneCommands={doneCommands}
          onCardGone={() => {
            setIsGone(true);
            refreshBoard();
          }}
          onDenied={onDenied}
        />
      )}
      {!isGone && (
        <button
          type="button"
          className="button danger card-delete"
          onClick={() => setIsDeleting(true)}
        >
          ลบการ์ด
        </button>
      )}
      {isDeleting && (
        <ConfirmDialog
          title={`ลบ ${code} ใช่ไหม`}
          confirmLabel="ลบการ์ด"
          busyLabel="กำลังลบการ์ด"
          onConfirm={remove}
          onClose={() => {
            setIsDeleting(false);
            // คำสั่งลบที่คำตอบหายอาจสำเร็จไปแล้ว
            void read();
          }}
        >
          <p>กู้คืนได้ภายใน {RESTORE_DAYS} วันจากหน้าการ์ดที่ลบ</p>
        </ConfirmDialog>
      )}
    </Dialog>
  );
}

/** การ์ดย้ายช่องแล้วบอกว่าไปไหน และยังเหลืองานย่อยกี่ข้อ */
function describeMove(from: CardStatus | undefined, status: CardStatus, left: number): string {
  if (from === status) return "";
  const isFinishing = status === "review" || status === "done";
  const warning = isFinishing && left > 0 ? ` ยังเหลืองานย่อย ${left} ข้อ` : "";
  return `ย้ายไป${STATUS_NAMES[status]}แล้ว${warning}`;
}

type PanelLeadProps = { code: string; type: Card["type"] | undefined; onClose: () => void };

function PanelLead({ code, type, onClose }: PanelLeadProps) {
  return (
    <div className="card-lead">
      <p>
        <span className="code">{code}</span>
        {type && <span className={`board-type board-type-${type}`}>{TYPE_NAMES[type]}</span>}
      </p>
      <button type="button" className="button" onClick={onClose}>
        ปิด
      </button>
    </div>
  );
}
