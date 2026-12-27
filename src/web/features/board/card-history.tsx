import { useCallback, useEffect, useRef, useState } from "react";
import { describeError } from "../../api.ts";
import { getCardEvents, type HistoryEvent, type HistoryPage, readFailure } from "./api.ts";
import { addNewest, addOlder } from "./history-pages.ts";
import { describeChange, type Line } from "./history-text.ts";

const TITLES_SHOWN = 5;

type CardHistoryProps = {
  orgId: string;
  projectId: string;
  projectKey: string;
  number: number;
  timeZone: string;
  /** ชุดใหม่ทุกครั้งที่บอร์ดอ่านใหม่ */
  cards: unknown;
  /** จำนวนคำสั่งในแผงที่สำเร็จแล้ว */
  doneCommands: number;
  onCardGone: () => void;
  /** เซิร์ฟเวอร์ไม่ให้เข้าถึงแล้ว */
  onDenied: (status: number) => void;
};

type Failure = { from: "newest" | "older"; message: string; retry: () => void };

/** ประวัติของการ์ด ปิดไว้และไม่อ่านจนกว่าจะกด */
export function CardHistory(props: CardHistoryProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section aria-labelledby="history-heading">
      <h3 id="history-heading">
        <button
          type="button"
          className="button history-toggle"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          ประวัติ
        </button>
      </h3>
      {isOpen && <HistoryList {...props} />}
    </section>
  );
}

function HistoryList(props: CardHistoryProps) {
  const { orgId, projectId, projectKey, number, timeZone, cards, doneCommands } = props;
  const [history, setHistory] = useState<HistoryPage>();
  const [failure, setFailure] = useState<Failure>();
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [focusOn, setFocusOn] = useState<string>();
  const latest = useRef<HistoryPage>(undefined);
  const latestRequest = useRef(0);
  const isLeft = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const handlers = useRef(props);
  handlers.current = props;

  const show = useCallback((next: HistoryPage) => {
    latest.current = next;
    setHistory(next);
  }, []);

  const explain = useCallback((error: unknown, from: Failure["from"], retry: () => void) => {
    const { status, reason } = readFailure(error);
    if (reason === "card_not_found") return handlers.current.onCardGone();
    if (status === 401 || status === 404) return handlers.current.onDenied(status);
    // รายการใหม่ที่ยังไม่ขึ้นสำคัญกว่า จึงต้องไม่ถูกแทนด้วยข้อผิดพลาดของดูเพิ่ม
    setFailure((shown) =>
      from === "older" && shown?.from === "newest"
        ? shown
        : { from, message: describeError(error), retry },
    );
  }, []);

  const readNewest = useCallback(
    async ({ isRetry = false } = {}) => {
      const request = ++latestRequest.current;
      const isCurrent = () => request === latestRequest.current && !isLeft.current;
      try {
        const newest = await getCardEvents(orgId, projectId, number);
        if (!isCurrent()) return;
        show(addNewest(latest.current, newest));
        setFailure(undefined);
        // ปุ่มลองใหม่ที่เพิ่งกดหายไปแล้ว
        if (isRetry) setFocusOn(newest.events[0]?.id);
      } catch (error) {
        if (isCurrent()) explain(error, "newest", () => void readNewest({ isRetry: true }));
      }
    },
    [orgId, projectId, number, show, explain],
  );

  useEffect(() => {
    isLeft.current = false;
    return () => {
      isLeft.current = true;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: อ่านใหม่ทุกครั้งที่อาจมีรายการใหม่
  useEffect(() => void readNewest(), [readNewest, cards, doneCommands]);

  // รายการที่เพิ่งโหลดต้องอยู่บนจอก่อนจึง focus ได้
  useEffect(() => {
    if (!focusOn) return;
    list.current?.querySelector<HTMLElement>(`[data-event="${focusOn}"]`)?.focus();
    setFocusOn(undefined);
  }, [focusOn]);

  const readOlder = async () => {
    const cursor = latest.current?.next_cursor;
    if (!cursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const older = await getCardEvents(orgId, projectId, number, cursor);
      if (isLeft.current || !latest.current) return;
      const next = addOlder(latest.current, cursor, older);
      if (next !== latest.current) {
        show(next);
        setFailure((shown) => (shown?.from === "newest" ? shown : undefined));
        setFocusOn(older.events[0]?.id);
      }
    } catch (error) {
      if (!isLeft.current) explain(error, "older", () => void readOlder());
    } finally {
      setIsLoadingMore(false);
    }
  };

  const time = new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return (
    <>
      {failure && (
        <div role="alert" className="notice">
          <p>อ่านประวัติไม่สำเร็จ {failure.message}</p>
          <button type="button" className="button" onClick={failure.retry}>
            ลองใหม่
          </button>
        </div>
      )}
      {!history && !failure && <p>กำลังโหลดประวัติ</p>}
      {history?.events.length === 0 && <p>ยังไม่มีประวัติ</p>}
      {history && history.events.length > 0 && (
        <ol className="history" ref={list}>
          {history.events.map((event) => (
            <HistoryItem
              key={event.id}
              event={event}
              time={time.format(new Date(event.at))}
              projectKey={projectKey}
            />
          ))}
        </ol>
      )}
      {history?.next_cursor && (
        <button
          type="button"
          className="button"
          aria-disabled={isLoadingMore}
          onClick={() => void readOlder()}
        >
          {isLoadingMore ? "กำลังโหลด" : "ดูเพิ่ม"}
        </button>
      )}
    </>
  );
}

type HistoryItemProps = { event: HistoryEvent; time: string; projectKey: string };

function HistoryItem({ event, time, projectKey }: HistoryItemProps) {
  const { id, at, actor, change } = event;
  return (
    <li data-event={id} tabIndex={-1}>
      <p className="history-actor">
        <bdi>{actor.name}</bdi>
        {actor.kind === "agent" && <span className="history-agent">Agent</span>}
        <time dateTime={at}>{time}</time>
      </p>
      {describeChange(change, projectKey).map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: ข้อความของรายการหนึ่งไม่เปลี่ยน
        <p key={index}>
          <LineText line={line} />
        </p>
      ))}
      {(change?.action === "subtasks_added" || change?.action === "qa_checks_cleared") && (
        <SubtaskTitles titles={change.titles} />
      )}
    </li>
  );
}

const LineText = ({ line }: { line: Line }) =>
  line.map((part, index) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: ข้อความของรายการหนึ่งไม่เปลี่ยน
    typeof part === "string" ? part : <bdi key={index}>{part.text}</bdi>,
  );

function SubtaskTitles({ titles }: { titles: string[] }) {
  const rest = titles.slice(TITLES_SHOWN);
  return (
    <>
      <TitleList titles={titles.slice(0, TITLES_SHOWN)} />
      {rest.length > 0 && (
        <details>
          <summary>ดูอีก {rest.length} ข้อ</summary>
          <TitleList titles={rest} />
        </details>
      )}
    </>
  );
}

const TitleList = ({ titles }: { titles: string[] }) => (
  <ul>
    {titles.map((title, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: ชื่อซ้ำกันได้และลำดับไม่เปลี่ยน
      <li key={index}>
        <bdi>{title}</bdi>
      </li>
    ))}
  </ul>
);
