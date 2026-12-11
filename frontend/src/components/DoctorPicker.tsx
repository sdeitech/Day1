import { useState } from "react";
import type { Doctor } from "../types";

interface Props {
  doctors: Doctor[];
  disabled: boolean;
  onSubmit: (doctorIds: number[]) => void;
}

export default function DoctorPicker({ doctors, disabled, onSubmit }: Props) {
  const [selected, setSelected] = useState<number[]>([]);
  const toggle = (id: number) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="widget">
      {doctors.map((d) => (
        <label key={d.id} className={`option ${selected.includes(d.id) ? "checked" : ""}`}>
          <input
            type="checkbox"
            checked={selected.includes(d.id)}
            onChange={() => toggle(d.id)}
            disabled={disabled}
          />
          <div>
            <div className="option-title">{d.name}</div>
            <div className="option-sub">
              {d.specialty} · {d.qualification} · {d.experience_years} yrs · ₹{d.consultation_fee}
            </div>
          </div>
        </label>
      ))}
      <button className="primary" disabled={disabled || selected.length === 0} onClick={() => onSubmit(selected)}>
        Submit ({selected.length} selected)
      </button>
    </div>
  );
}
