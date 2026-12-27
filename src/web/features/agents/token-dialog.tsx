import { CopyField } from "../../components/copy-field.tsx";
import { Dialog } from "../../components/dialog.tsx";
import type { IssuedToken } from "./api.ts";
import {
  CHECK_COMMAND,
  connectCommand,
  disconnectCommand,
  mcpUrl,
  serverName,
} from "./connect-command.ts";

type TokenDialogProps = {
  issued: IssuedToken;
  projectKey: string;
  expiresAt: string;
  onClose: () => void;
};

/** คำสั่งต่อที่แสดงได้ครั้งเดียว ปิดแล้วผู้เรียกต้องทิ้ง token */
export function TokenDialog({ issued, projectKey, expiresAt, onClose }: TokenDialogProps) {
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
      <CopyField
        label="รันคำสั่งนี้ในโฟลเดอร์ของโปรเจกต์"
        value={connectCommand(location.origin, projectKey, issued.token)}
        action="คัดลอกคำสั่ง"
        rows={8}
        isFirst
      />
      <CopyField
        label="ถ้าเคยต่อ ShipRoom ในโฟลเดอร์นี้ ให้รันคำสั่งนี้ก่อน"
        value={disconnectCommand(projectKey)}
      />
      <CopyField label="ตรวจว่าต่อได้แล้ว ให้รันในโฟลเดอร์เดิม" value={CHECK_COMMAND} />
      <p>
        บรรทัด <code>{serverName(projectKey)}</code> ต้องขึ้นว่า <code>Connected</code> ถ้าไม่ขึ้น ให้รันอีกครั้ง
        เพราะระบบอาจเพิ่งตื่น
      </p>
      <ul className="token-warnings">
        <li>ใครมี token นี้ใช้แทน agent ได้ ห้ามใส่ใน repo</li>
        <li>คำสั่งนี้เก็บ token ไว้ในเครื่องที่รัน และอาจค้างในประวัติของ shell</li>
        <li>ShipRoom คุมสิ่งที่ agent ทำนอกระบบไม่ได้</li>
      </ul>
      <details>
        <summary>ใช้ agent อื่น</summary>
        <CopyField label="ที่อยู่ MCP" value={mcpUrl(location.origin)} />
        <CopyField label="Token" value={issued.token} />
      </details>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          เสร็จแล้ว
        </button>
      </div>
    </Dialog>
  );
}
