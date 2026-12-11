import { useState } from "react";
import { formatDay, formatTime } from "../api";
import type { SlotGroup } from "../types";

interface Props {
  groups: SlotGroup[];
  disabled: boolean;
  onSubmit: (slotId: number) => void;
}

function byDay(slots: SlotGroup["slots"]) {
  const days = new Map<string, SlotGroup["slots"]>();
  for (const s of slots) {
    const key = s.start.slice(0, 10);
    days.set(key, [...(days.get(key) ?? []), s]);
  }
  return [...days.values()];
}

export default function SlotPicker({ groups, disabled, onSubmit }: Props) {
  const [selected, setSelected] = useState<number | null>(null);

  return (
    <div className="widget">
      {groups.map((g) => (
        <div key={g.doctor_id} className="slot-group">
          <div className="option-title">
            {g.doctor_name} <span className="option-sub">· {g.specialty}</span>
          </div>
          {byDay(g.slots).map((daySlots) => (
            <div key={daySlots[0].start} className="slot-day">
              <span className="day-label">{formatDay(daySlots[0].start)}</span>
              <div className="chips">
                {daySlots.map((s) => (
                  <label key={s.id} className={`chip ${selected === s.id ? "checked" : ""}`}>
                    <input
                      type="radio"
                      name="slot"
                      checked={selected === s.id}
                      onChange={() => setSelected(s.id)}
                      disabled={disabled}
                    />
                    {formatTime(s.start)}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}
      <button className="primary" disabled={disabled || selected === null} onClick={() => onSubmit(selected!)}>
        Submit
      </button>
    </div>
  );
}
