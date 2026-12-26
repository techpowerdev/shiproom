// มาก่อน App เพื่อให้ CSS ของฟีเจอร์ทับสไตล์กลางได้
import "@fontsource-variable/anuphan";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { captureInviteToken } from "./invite-token.ts";

// กดย้อนกลับแล้วเบราว์เซอร์อาจคืนหน้าที่แช่ไว้ ซึ่งอาจเป็นของคนที่ออกจากระบบไปแล้ว
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

captureInviteToken();
// วางลิงก์ใหม่ในแท็บที่เปิดหน้าคำเชิญอยู่ เบราว์เซอร์ไม่โหลดหน้าใหม่ให้
window.addEventListener("hashchange", captureInviteToken);

const root = document.getElementById("root");
if (!root) throw new Error("ไม่พบ #root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
