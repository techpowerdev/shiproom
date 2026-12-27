import type { InputHTMLAttributes, Ref } from "react";

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  error: string | undefined;
  /** id ของคำอธิบายที่แสดงอยู่แล้ว */
  hintId?: string | undefined;
  ref?: Ref<HTMLInputElement>;
};

/** ช่องกรอกที่มีป้ายชื่อ และบอกวิธีแก้ใต้ช่องเมื่อผิด */
export function TextField({ id, label, error, hintId, ...input }: TextFieldProps) {
  const describedBy = [error && `${id}-error`, hintId].filter(Boolean).join(" ");
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        autoComplete="off"
        {...input}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy || undefined}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
