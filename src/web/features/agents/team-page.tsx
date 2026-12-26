import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_AGENT_NAME_LENGTH,
  MAX_AGENTS_PER_PROJECT,
  parseAgentName,
} from "../../../domain/agents.ts";
import { parseProjectKey } from "../../../domain/projects.ts";
import { isBlank } from "../../../domain/text.ts";
import {
  describeError,
  getOrg,
  isStillSignedInAs,
  type Org,
  type Project,
  RequestError,
} from "../../api.ts";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { ProjectBar } from "../../components/project-bar.tsx";
import { ResultMessage } from "../../components/result-message.tsx";
import { NotFound } from "../../components/status.tsx";
import { Link } from "../../router.tsx";
import {
  type Agent,
  createAgent,
  getAgents,
  type IssuedToken,
  removeAgent,
  replaceToken,
} from "./api.ts";
import { TokenDialog } from "./token-dialog.tsx";
import "./agents.css";

type OpenTeam = { org: Org; project?: Project; agents?: Agent[] };

export function TeamPage(props: OrgPageProps) {
  const { key = "" } = props.params;
  const load = useCallback(
    async (orgId: string): Promise<OpenTeam> => {
      const org = await getOrg(orgId);
      const project = org.projects.find((candidate) => candidate.key === parseProjectKey(key));
      if (!project) return { org };
      return { org, project, agents: await getAgents(orgId, project.id) };
    },
    [key],
  );
  return (
    <OrgScreen
      {...props}
      load={load}
      notFoundTitle="ไม่พบโปรเจกต์นี้"
      subBar={(data) => <ProjectBar org={data?.org} current={data?.project} page="team" />}
    >
      {({ org, project, agents }, refresh) =>
        project && agents ? (
          <TeamView
            org={org}
            userId={props.me.user.id}
            project={project}
            agents={agents}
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

const LIST_CHANGED = "รายการเปลี่ยนไปแล้ว";
const NAME_TAKEN = "มี agent ชื่อนี้แล้ว ถ้าไม่ได้คัดลอก token ไว้ ให้กดออก token ใหม่";
const LIMIT_REACHED = `มี agent ครบ ${MAX_AGENTS_PER_PROJECT} ตัวแล้ว เอาตัวที่ไม่ใช้ออกก่อน`;

type TeamViewProps = {
  org: Org;
  userId: string;
  project: Project;
  agents: Agent[];
  refresh: Refresh;
  onSignedOut: () => void;
};
type Asking = { action: "replace" | "remove"; agent: Agent };

function TeamView({ org, userId, project, agents, refresh, onSignedOut }: TeamViewProps) {
  const [issued, setIssued] = useState<IssuedToken>();
  const [asking, setAsking] = useState<Asking>();
  const [message, setMessage] = useState<string>();
  const [isAdding, setIsAdding] = useState(false);
  const isOwner = org.role === "owner";

  // กลับมาจากการรันคำสั่งต่อ แล้วเห็นว่า token ถูกใช้แล้วหรือยัง
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => document.removeEventListener("visibilitychange", refreshIfVisible);
  }, [refresh]);

  const formatTime = (iso: string) =>
    new Intl.DateTimeFormat("th-TH", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: org.time_zone,
    }).format(new Date(iso));

  /** คืนเหตุผลถ้าเพิ่มไม่ได้ */
  const add = async (name: string): Promise<string | undefined> => {
    setMessage(undefined);
    setIsAdding(true);
    try {
      if (!(await isStillSignedInAs(userId))) {
        location.reload();
        return;
      }
      setIssued(await createAgent(org.id, project.id, name));
      await refresh();
    } catch (failure) {
      const { status, reason } = readFailure(failure);
      if (status === 401) {
        onSignedOut();
        return;
      }
      // คำตอบอาจหายทั้งที่เพิ่มไปแล้ว ให้เห็นรายการจริง
      await refresh();
      if (reason === "name_taken") return NAME_TAKEN;
      if (reason === "limit") return LIMIT_REACHED;
      return explain(failure);
    } finally {
      setIsAdding(false);
    }
  };

  const confirm = async ({ action, agent }: Asking) => {
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      if (action === "replace") {
        const replaced = await replaceToken(org.id, project.id, agent.id);
        setAsking(undefined);
        setIssued(replaced);
        await refresh();
        return;
      }
      await removeAgent(org.id, project.id, agent.id);
      await refresh();
      setAsking(undefined);
      setMessage(`เอา ${agent.name} ออกแล้ว`);
    } catch (failure) {
      const { status } = readFailure(failure);
      if (status === 401) return onSignedOut();
      await refresh();
      if (status !== 404 && status !== 403) throw failure;
      setAsking(undefined);
      setMessage(status === 404 ? LIST_CHANGED : explain(failure));
    }
  };

  // ปุ่มในรายการปิดระหว่างเพิ่ม เพื่อไม่ให้ token สองตัวทับกันบนจอ
  const ask = (next: Asking) => {
    setMessage(undefined);
    setAsking(next);
  };

  return (
    <>
      <PageHeading title={`ทีมของ ${project.name}`} />
      <p>ตอนนี้ agent ต่อได้ แต่ยังรับงานไม่ได้</p>
      {message && <ResultMessage key={message} text={message} />}
      {isOwner && <AddAgentForm onAdd={add} />}
      <h2>Agent</h2>
      {agents.length === 0 ? (
        <p>{isOwner ? "ยังไม่มี agent ตั้งชื่อแล้วกดเพิ่มเพื่อรับคำสั่งต่อ" : "ยังไม่มี agent ให้เจ้าขององค์กรเพิ่ม"}</p>
      ) : (
        <ul className="rows" aria-label="รายชื่อ agent">
          {agents.map((agent) => (
            <li key={agent.id}>
              <div>
                <span className="agent-mark">AI</span>
                <strong>
                  <bdi>{agent.name}</bdi>
                </strong>
                <TokenStatus agent={agent} formatTime={formatTime} />
              </div>
              {isOwner && (
                <div className="actions">
                  <button
                    type="button"
                    className="button"
                    aria-label={`ออก token ใหม่ ${agent.name}`}
                    disabled={isAdding}
                    onClick={() => ask({ action: "replace", agent })}
                  >
                    ออก token ใหม่
                  </button>
                  <button
                    type="button"
                    className="button"
                    aria-label={`เอาออก ${agent.name}`}
                    disabled={isAdding}
                    onClick={() => ask({ action: "remove", agent })}
                  >
                    เอาออก
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {isOwner && agents.length > 0 && <p>เมื่อมีคนออกจากองค์กร ให้ออก token ใหม่ของ agent ที่คนนั้นเคยต่อ</p>}
      <Link className="button" href={`/o/${org.id}/members`}>
        สมาชิกขององค์กร
      </Link>
      {asking && (
        <ConfirmDialog
          {...describeQuestion(asking, project)}
          onConfirm={() => confirm(asking)}
          onClose={() => setAsking(undefined)}
        />
      )}
      {issued && (
        <TokenDialog
          key={issued.token}
          issued={issued}
          projectKey={project.key}
          expiresAt={formatTime(issued.expires_at)}
          onClose={() => setIssued(undefined)}
        />
      )}
    </>
  );
}

type TokenStatusProps = { agent: Agent; formatTime: (iso: string) => string };

function TokenStatus({ agent, formatTime }: TokenStatusProps) {
  const { token_created_at, token_expires_at, last_used_at } = agent;
  if (!token_created_at || !token_expires_at) return <p className="error">ต้องออก token ใหม่</p>;
  // นาฬิกาของเครื่องอาจคลาด แต่ใช้แค่แสดงผล เซิร์ฟเวอร์เป็นผู้ปฏิเสธ token
  const isExpired = new Date(token_expires_at).getTime() <= Date.now();
  return (
    <>
      <p>ออก token {formatTime(token_created_at)}</p>
      {isExpired ? (
        <p className="error">token หมดอายุแล้ว ต้องออก token ใหม่</p>
      ) : (
        <p>หมดอายุ {formatTime(token_expires_at)}</p>
      )}
      <p>{last_used_at ? `ใช้ล่าสุด ${formatTime(last_used_at)}` : "ยังไม่ได้ใช้ token นี้"}</p>
    </>
  );
}

function describeQuestion({ action, agent }: Asking, project: Project) {
  const name = <bdi>{agent.name}</bdi>;
  if (action === "replace") {
    return {
      title: <>ออก token ใหม่ให้ {name} ใช่ไหม</>,
      children: <p>token เดิมของ {name} จะใช้ไม่ได้ทันที ต้องรันคำสั่งต่อใหม่ทุกเครื่องที่ใช้</p>,
      confirmLabel: "ออก token ใหม่",
      busyLabel: "กำลังออก token",
    };
  }
  return {
    title: (
      <>
        เอา {name} ออกจาก <bdi>{project.name}</bdi> ใช่ไหม
      </>
    ),
    children: <p>token จะใช้ไม่ได้ทันที</p>,
    confirmLabel: "เอาออก",
    busyLabel: "กำลังเอาออก",
  };
}

function readFailure(failure: unknown): { status?: number; reason?: string } {
  if (!(failure instanceof RequestError)) return {};
  const [detail] = failure.details as { reason?: string }[];
  return { status: failure.status, reason: detail?.reason };
}

const explain = (failure: unknown) =>
  failure instanceof RequestError && failure.status === 403 && failure.explanation
    ? failure.explanation
    : describeError(failure);

function AddAgentForm({ onAdd }: { onAdd: (name: string) => Promise<string | undefined> }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) return;
    const name = parseAgentName(text);
    setIsBusy(true);
    const problem = name ? await onAdd(name) : describeName(text);
    setIsBusy(false);
    setError(problem);
    if (problem) input.current?.focus();
    else setText("");
  };

  return (
    <form className="inline-form agent-add" onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor="agent-name">ชื่อ agent</label>
      <div>
        <input
          ref={input}
          id="agent-name"
          value={text}
          autoComplete="off"
          readOnly={isBusy}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "agent-name-error" : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
        />
        <button type="submit" className="button primary" aria-disabled={isBusy}>
          เพิ่ม
        </button>
      </div>
      {error && (
        <p id="agent-name-error" role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

const describeName = (text: string) =>
  isBlank(text) ? "ใส่ชื่อ agent" : `ชื่อต้องไม่เกิน ${MAX_AGENT_NAME_LENGTH} ตัวอักษร และไม่มีอักขระพิเศษ`;
