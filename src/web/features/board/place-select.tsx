import type { SprintRef } from "./api.ts";

export const placeName = (place: SprintRef | null) => place?.name ?? "Backlog";

type PlaceSelectProps = {
  id: string;
  label: string;
  /** null คือ Backlog */
  value: SprintRef | null;
  places: SprintRef[];
  isDisabled?: boolean;
  onChange: (place: SprintRef | null) => void;
};

/** เลือกว่าการ์ดอยู่ในสปรินต์ไหนหรือ Backlog */
export function PlaceSelect(props: PlaceSelectProps) {
  const { id, label, value, places, isDisabled = false, onChange } = props;
  // ที่เลือกไว้อาจเพิ่งถูกสร้าง ลบ หรือจบไป ต้องยังแสดงตามจริงแทนการเลื่อนไปตัวเลือกอื่น
  const isListed = !value || places.some((place) => place.id === value.id);
  const options = isListed ? places : [value, ...places];
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value?.id ?? ""}
        disabled={isDisabled}
        onChange={(event) =>
          onChange(options.find((place) => place.id === event.target.value) ?? null)
        }
      >
        {options.map((place) => (
          <option key={place.id} value={place.id}>
            {place.name}
            {place.status === "running" && " (กำลังรัน)"}
          </option>
        ))}
        <option value="">Backlog</option>
      </select>
    </>
  );
}
