import { useEffect, useRef, useState } from "react";
import { Dialog } from "../../components/dialog.tsx";
import type { IssuedToken } from "./api.ts";
import { connectCommand, disconnectCommand, mcpUrl } from "./connect-command.ts";

type TokenDialogProps = {
  issued: IssuedToken;
  projectKey: string;
  expiresAt: string;
  onClose: () => void;
};

/** คำสั่งต่อที่แสดงได้ครั้งเดียว ปิดแล้วผู้เรียกต้องทิ้ง token */
export function TokenDialog({ issued, projectKey, expiresAt, onClose }: TokenDialogProps) {
  const [copied, setCopied] = useState<"done" | "failed">();
  const field = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const command = connectCommand(location.origin, projectKey, issued.token);
  useEffect(() => button.current?.focus(), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied("done");
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopied("failed");
    }
  };

  return (
    <Dialog
      className="token-dialog"
      title={
        <>
          ต่อ <bdi>{issued.agent.name}</bdi>
        </>
      }
      isBusy={false}
      onClose={onClose}
    >
      <p>
        <strong>แสดงครั้งเดียว</strong> ใช้ได้ถึง {expiresAt} หลังจากนั้นต้องออก token ใหม่
      </p>
      <label htmlFor="connect-command">รันคำสั่งนี้ในโฟลเดอร์ของโปรเจกต์</label>
      <textarea
        ref={field}
        id="connect-command"
        className="connect-command"
        readOnly
        rows={8}
        autoComplete="off"
        spellCheck={false}
        value={command}
        onFocus={(event) => event.target.select()}
      />
      <button ref={button} type="button" className="button primary" onClick={() => void copy()}>
        คัดลอกคำสั่ง
      </button>
      <p role="status">
        {copied === "done" && "คัดลอกแล้ว"}
        {copied === "failed" && "คัดลอกให้ไม่ได้ เลือกคำสั่งไว้ให้แล้ว คัดลอกเองได้เลย"}
      </p>
      <p>
        ถ้าเคยต่อ ShipRoom ในโฟลเดอร์นี้ ให้รัน <code>{disconnectCommand(projectKey)}</code> ก่อน
      </p>
      <ul className="token-warnings">
        <li>ใครมี token นี้ใช้แทน agent ได้ ห้ามใส่ใน repo</li>
        <li>คำสั่งนี้เก็บ token ไว้ในเครื่องที่รัน และอาจค้างในประวัติของ shell</li>
        <li>ShipRoom คุมสิ่งที่ agent ทำนอกระบบไม่ได้</li>
      </ul>
      <details>
        <summary>ใช้ agent อื่น</summary>
        <label htmlFor="mcp-url">ที่อยู่ MCP</label>
        <input id="mcp-url" readOnly value={mcpUrl(location.origin)} onFocus={selectAll} />
        <label htmlFor="agent-token">Token</label>
        <input
          id="agent-token"
          readOnly
          autoComplete="off"
          value={issued.token}
          onFocus={selectAll}
        />
      </details>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          เสร็จแล้ว
        </button>
      </div>
    </Dialog>
  );
}

const selectAll = (event: { target: HTMLInputElement }) => event.target.select();
