import { useEffect, useRef, useState } from "react";
import { X, Search, ChevronDown, Shield, CircleDot, UserRound } from "lucide-react";
import { teamById, initial, rounds, posName } from "./model";

export function Modal({ title, children, close, wide = false }) {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current.scrollTop = 0;
  }, [title]);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    document.body.classList.add("open");
    return () => {
      node.close();
      document.body.classList.remove("open");
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={wide ? "wide" : ""}
      aria-labelledby="modal-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="sheet">
        <div className="sheet-top">
          <h2 id="modal-heading">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (work) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    run,
    setError,
    alert: error ? (
      <p className="error" role="alert">
        {error}
      </p>
    ) : null,
  };
}
export function Avatar({ name }) {
  const hash = Array.from(name).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 0);
  return (
    <span className={"avatar tint-" + (Math.abs(hash) % 8)} aria-hidden="true">
      {initial(name)}
    </span>
  );
}
export function Face({ player: p }) {
  const [failed, fail] = useState(false);
  const Icon = p.pos === "DST" ? Shield : p.pos === "K" ? CircleDot : UserRound;
  return (
    <span aria-hidden="true" className="face" style={{ "--club": teamById[p.team]?.color }}>
      {p.espn && !failed ? (
        <img
          src={"https://a.espncdn.com/i/headshots/nfl/players/full/" + p.espn + ".png"}
          loading="lazy"
          alt=""
          onError={() => fail(true)}
        />
      ) : (
        <Icon size={22} />
      )}
    </span>
  );
}
export function Player({ p, detail }) {
  return (
    <>
      <Face key={p.id} player={p} />
      <span className="grow identity">
        <strong>{p.name}</strong>
        <small>
          {p.team} <span>·</span> {posName(p.pos)}
          {detail}
        </small>
      </span>
    </>
  );
}
export function RoundSelect({ value, onChange, all = true }) {
  return (
    <div className="dropdown">
      <select aria-label="Round" value={value} onChange={(e) => onChange(e.target.value)}>
        {all && <option value="overall">Overall</option>}
        {rounds.map(([k, label]) => (
          <option value={k} key={k}>
            {label}
          </option>
        ))}
      </select>
      <ChevronDown size={16} />
    </div>
  );
}
export function SearchBox({ value, change, placeholder, focus = false }) {
  return (
    <label className="search">
      <Search size={19} />
      <input
        autoFocus={focus}
        type="search"
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
export function TeamGrid({ teams, select, disabled = () => false }) {
  return (
    <div className="team-grid">
      {teams.map((t) => (
        <button
          className="club"
          type="button"
          key={t.id}
          aria-label={t.name}
          disabled={disabled(t.id)}
          aria-pressed={select.selected.includes(t.id)}
          onClick={() => select.toggle(t.id)}
        >
          <b style={{ color: t.color }}>{t.id}</b>
          <span>{t.name.split(" ").at(-1)}</span>
        </button>
      ))}
    </div>
  );
}
