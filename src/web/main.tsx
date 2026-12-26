import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import "@fontsource-variable/anuphan";
import "./styles.css";

// กดย้อนกลับแล้วเบราว์เซอร์อาจคืนหน้าที่แช่ไว้ ซึ่งอาจเป็นของคนที่ออกจากระบบไปแล้ว
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

const root = document.getElementById("root");
if (!root) throw new Error("ไม่พบ #root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
