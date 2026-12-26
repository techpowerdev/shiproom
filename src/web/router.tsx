import { type AnchorHTMLAttributes, type MouseEvent, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let hasNavigated = false;

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

export function navigate(path: string, { replace = false } = {}) {
  history[replace ? "replaceState" : "pushState"](null, "", path);
  hasNavigated = true;
  for (const listener of listeners) listener();
}

/** path, query และ hash ปัจจุบัน */
export function useLocation(): URL {
  return new URL(useSyncExternalStore(subscribe, () => location.href));
}

/** true เมื่อเปลี่ยนหน้าในแอปแล้ว ซึ่งเบราว์เซอร์จะไม่ย้าย focus ให้เอง */
export const shouldMoveFocus = () => hasNavigated;

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

export function Link({ href, onClick, ...rest }: LinkProps) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    // ปล่อยให้เบราว์เซอร์จัดการเอง เมื่อผู้ใช้ตั้งใจเปิดแท็บใหม่
    const isPlainClick = event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey);
    if (event.defaultPrevented || !isPlainClick) return;
    event.preventDefault();
    navigate(href);
  };
  return <a {...rest} href={href} onClick={open} />;
}
