import type { SprintRef } from "./api.ts";

export const placeName = (place: SprintRef | null) => place?.name ?? "Backlog";

type PlaceSelectProps = {
  id: string;
  label: string;
  /** id ของสปรินต์ หรือค่าว่างคือ Backlog */
  value: string;
  places: SprintRef[];
  /** ที่อยู่ปัจจุบัน ซึ่งอาจเพิ่งสร้างหรือจบไปแล้วจึงยังไม่อยู่ในรายการ */
  current?: SprintRef | null;
  isDisabled?: boolean;
  onChange: (sprintId: string) => void;
};

/** เลือกว่าการ์ดอยู่ในสปรินต์ไหนหรือ Backlog */
export function PlaceSelect(props: PlaceSelectProps) {
  const { id, label, value, places, current, isDisabled = false, onChange } = props;
  const isListed = !current || places.some((place) => place.id === current.id);
  const options = isListed ? places : [current, ...places];
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.value)}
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
