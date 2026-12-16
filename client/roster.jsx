import { useState } from "react";
import { Check, ChevronRight, CircleAlert, LockKeyhole, Plus, Shirt, X } from "lucide-react";
import { eligible, players, validateRoster } from "../shared/roster.mjs";
import { includes, teamById, posName } from "./model";
import { Modal, Player, SearchBox, useAction } from "./ui";

export function Roster({ t, me, save, view }) {
  const key = "draft:" + t.id + ":" + me.id;
  const catalog = (t.players ?? players).filter((p) => t.teams.includes(p.team));
  const lookup = new Map(catalog.map((p) => [p.id, p]));
  const [picks, setPicks] = useState(() => {
    try {
      const draft = JSON.parse(localStorage.getItem(key));
      if (draft?.length === 14 && draft.every((id) => id === null || lookup.has(id))) return draft;
    } catch {}
    return me.picks.length ? me.picks : Array(14).fill(null);
  });
  const [slot, choose] = useState(null);
  const [query, search] = useState("");
  const [conflict, setConflict] = useState(null);
  const action = useAction();
  const selected = picks.map((id) => lookup.get(id));
  const picked = selected.filter(Boolean).length;
  // Editing a slot can replace its pick with another player from the same team.
  const taken = new Map();
  selected.forEach((p, i) => {
    if (p && i !== slot) taken.set(p.team, { player: p, index: i });
  });
  const available = t.teams.length - taken.size;
  const options = catalog.filter(
    (p) =>
      eligible(t.slots[slot], p) &&
      includes(p.name + " " + p.team + " " + teamById[p.team].name, query),
  );
  function updateSearch(value) {
    search(value);
    setConflict(null);
  }
  function change(index, player) {
    const existing = player && taken.get(player.team);
    if (existing) {
      setConflict(existing);
      return;
    }
    const next = [...picks];
    next[index] = player?.id ?? null;
    setPicks(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    choose(null);
  }
  const error = validateRoster(t, picks);
  const hasDraft = me.ready && picks.some((id, i) => id !== me.picks[i]);
  function submit() {
    action.run(async () => {
      await save("roster", { picks }, "Roster submitted");
      try {
        localStorage.removeItem(key);
      } catch {}
    });
  }
  if (t.locked)
    return (
      <section className="card pad stack">
        <div className="section-title">
          <LockKeyhole />
          <h2>My roster</h2>
        </div>
        <p>
          Rosters are locked.{" "}
          {me.ready
            ? "Your submitted picks are final."
            : "You did not submit a roster before the lock."}
        </p>
        {me.ready && (
          <button className="primary" onClick={view}>
            View my roster
          </button>
        )}
      </section>
    );
  return (
    <section className="card builder">
      <div className="card-title">
        <div className="section-title">
          <Shirt />
          <h2>My roster</h2>
        </div>
        <strong>{picked} / 14</strong>
      </div>
      <div className="pad-search">
        <progress max={14} value={picked} />
        <p>One pick per NFL team, including kickers and defenses.</p>
        {hasDraft && (
          <div className="between">
            <small>Unsaved changes</small>
            <button
              className="text"
              onClick={() => {
                setPicks(me.picks);
                try {
                  localStorage.removeItem(key);
                } catch {}
              }}
            >
              Use submitted roster
            </button>
          </div>
        )}
        <div className="chips">
          {[...t.teams].sort().map((team) => (
            <span key={team} className={taken.has(team) ? "used" : ""}>
              {team}
            </span>
          ))}
        </div>
      </div>
      {t.slots.map((pos, i) => {
        const p = selected[i];
        return (
          <div className="slot" key={i}>
            <button
              className="row grow"
              onClick={() => {
                updateSearch("");
                choose(i);
              }}
              aria-label={(p ? "Change " + p.name : "Select " + pos) + " · Slot " + (i + 1)}
            >
              <span className="pos">{pos}</span>
              {p ? (
                <>
                  <Player p={p} />
                  <ChevronRight size={18} />
                </>
              ) : (
                <>
                  <span className="grow">Select {posName(pos)}</span>
                  <Plus size={19} />
                </>
              )}
            </button>
            {p && (
              <button
                className="icon-btn"
                aria-label={"Remove " + p.name}
                onClick={() => change(i, null)}
              >
                <X size={18} />
              </button>
            )}
          </div>
        );
      })}
      <div className="submit-bar">
        {action.alert}
        {picked === 14 && error && <p className="error">{error}</p>}
        <button className="primary full" disabled={action.busy || !!error} onClick={submit}>
          <Check /> {me.ready ? "Save changes" : "Submit roster"} · {picked}/14
        </button>
      </div>
      {slot !== null && (
        <Modal title={"Select " + posName(t.slots[slot])} close={() => choose(null)}>
          <div className="pad-search">
            <SearchBox
              focus
              value={query}
              change={updateSearch}
              placeholder="Search players or teams"
            />
            {conflict ? (
              <div className="callout pick-warning" role="alert">
                <CircleAlert size={19} aria-hidden="true" />
                <div>
                  <strong>{teamById[conflict.player.team].name} already used</strong>
                  {conflict.player.name} is in slot {conflict.index + 1} (
                  {posName(t.slots[conflict.index])}). Choose another team or change that pick.
                </div>
              </div>
            ) : (
              <p>
                {available} {available === 1 ? "team" : "teams"} available
                {t.slots[slot] === "FLEX" ? " · RB, WR and TE" : ""}
              </p>
            )}
          </div>
          <div className="picker">
            {options.map((p) => (
              <button className="athlete" key={p.id} onClick={() => change(slot, p)}>
                <Player p={p} />
                {taken.has(p.team) ? (
                  <span className="team-used">Team used</span>
                ) : p.id === picks[slot] ? (
                  <Check aria-label="Current pick" />
                ) : (
                  <Plus size={18} aria-hidden="true" />
                )}
              </button>
            ))}
            {!options.length && (
              <p className="pad">No matching picks. Try another player or team name.</p>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
