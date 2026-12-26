import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { describeError, type Me, RequestError } from "../api.ts";
import { saveLastOrg } from "../local-state.ts";
import { ErrorPanel, Loading, NotFound } from "./status.tsx";
import { TopBar } from "./top-bar.tsx";

export type OrgPageProps = {
  me: Me;
  orgId: string;
  /** ค่าจาก path ของหน้านี้ */
  params: Record<string, string>;
  /** อ่านข้อมูลตัวเองใหม่ เมื่อรายชื่อองค์กรที่มีไม่ตรงกับเซิร์ฟเวอร์แล้ว */
  reload: () => Promise<void>;
  onSignedOut: () => void;
};

/**
 * อ่านข้อมูลใหม่โดยคงหน้าที่แสดงอยู่
 * ใช้ clear เมื่อเซิร์ฟเวอร์บอกว่าเข้าไม่ได้แล้ว ข้อมูลเดิมจึงไม่ค้างแม้อ่านใหม่ไม่สำเร็จ
 */
export type Refresh = (options?: { clear?: boolean }) => Promise<void>;

type OrgScreenProps<Data> = OrgPageProps & {
  /** ต้องเป็นฟังก์ชันตัวเดิมทุกครั้งที่ render */
  load: (orgId: string) => Promise<Data>;
  children: (data: Data, refresh: Refresh) => ReactNode;
  /** แถวที่สองของแถบบน data ว่างระหว่างโหลด */
  subBar?: (data: Data | undefined) => ReactNode;
  loading?: ReactNode;
  notFoundTitle?: string;
};
type State<Data> = { data?: Data; error?: unknown };

/** โครงของทุกหน้าในองค์กร ใช้ key ที่ต่างกันต่อองค์กรเสมอ เพื่อไม่ให้ข้อมูลเดิมค้างตอนสลับ */
export function OrgScreen<Data>(props: OrgScreenProps<Data>) {
  const { me, orgId, reload, onSignedOut, load, children, subBar } = props;
  const { loading = <Loading />, notFoundTitle = "ไม่พบองค์กรนี้" } = props;
  const [{ data, error }, setState] = useState<State<Data>>({});
  const latestRequest = useRef(0);
  const isLeft = useRef(false);
  const userId = me.user.id;
  const isListed = me.orgs.some(({ id }) => id === orgId);

  const refresh = useCallback<Refresh>(
    async ({ clear = false } = {}) => {
      // คำสั่งที่เพิ่งเสร็จหลังออกจากหน้าไปแล้ว
      if (isLeft.current) return;
      const request = ++latestRequest.current;
      if (clear) setState({});
      const isCurrent = () => request === latestRequest.current;
      try {
        const loaded = await load(orgId);
        if (!isCurrent()) return;
        saveLastOrg(userId, orgId);
        setState({ data: loaded });
      } catch (failure) {
        if (!isCurrent()) return;
        const status = failure instanceof RequestError ? failure.status : undefined;
        if (status === 401) return onSignedOut();
        // เข้าไม่ได้แล้วต้องไม่เหลือข้อมูลเดิมบนจอ นอกนั้นเก็บไว้ให้ใช้ต่อ
        const hasLostAccess = status === 404 || !isListed;
        setState((shown) => ({ data: hasLostAccess ? undefined : shown.data, error: failure }));
        if (status === 404 && isListed) void reload();
      }
    },
    [orgId, userId, isListed, load, reload, onSignedOut],
  );

  useEffect(() => {
    isLeft.current = false;
    void refresh();
    return () => {
      isLeft.current = true;
      latestRequest.current++;
    };
  }, [refresh]);

  const retry = () => {
    setState(({ data: shown }) => ({ data: shown }));
    void refresh();
  };

  return (
    <>
      <TopBar me={me} currentOrgId={orgId} />
      {(data !== undefined || error === undefined) && subBar?.(data)}
      <main>
        {data !== undefined ? (
          <>
            {error !== undefined && (
              <div role="alert" className="notice">
                <p>ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด {describeError(error)}</p>
                <button type="button" className="button" onClick={retry}>
                  อ่านใหม่
                </button>
              </div>
            )}
            {children(data, refresh)}
          </>
        ) : error instanceof RequestError && error.status === 404 ? (
          <NotFound title={notFoundTitle} />
        ) : error ? (
          <ErrorPanel message={describeError(error)} onRetry={retry} />
        ) : (
          loading
        )}
      </main>
    </>
  );
}
