/** ข้อความที่เขียนไว้เองและไม่มีค่าจากภายนอก จึงพิมพ์ลง log สาธารณะได้ */
export class SafeError extends Error {}

/**
 * บอกว่าพลาดที่ขั้นไหน โดยไม่ส่งข้อความเดิมออกไป
 * เพราะข้อความจาก Postgres อาจมีค่าในแถว และข้อความจากเครือข่ายมีที่อยู่ฐานข้อมูล
 */
export async function stage<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SafeError) throw error;
    const code = (error as { code?: unknown } | null)?.code;
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "ไม่ทราบ";
    throw new SafeError(`${name}ไม่สำเร็จ (รหัส ${safeCode})`);
  }
}

/** ใช้ครอบคำสั่งทั้งตัว ข้อผิดพลาดที่ไม่ได้เขียนไว้เองจะไม่ถูกพิมพ์ */
export async function runCommand(work: () => Promise<void>): Promise<void> {
  const fail = (error: unknown) => {
    console.error(error instanceof SafeError ? error.message : "ล้มเหลวโดยไม่ทราบสาเหตุ");
    process.exit(1);
  };
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
  await work().catch(fail);
}
