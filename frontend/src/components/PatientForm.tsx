import { useState, type FormEvent } from "react";

interface Props {
  disabled: boolean;
  onSubmit: (details: { name: string; phone: string }) => void;
}

export default function PatientForm({ disabled, onSubmit }: Props) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit({ name: name.trim(), phone: phone.trim() });
  };

  return (
    <form className="widget form" onSubmit={submit}>
      <label>
        Full name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ravi Kumar" required disabled={disabled} />
      </label>
      <label>
        Phone number
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="e.g. +91 98765 43210"
          inputMode="tel"
          required
          disabled={disabled}
        />
      </label>
      <button className="primary" type="submit" disabled={disabled || !name.trim() || !phone.trim()}>
        Book appointment
      </button>
    </form>
  );
}
