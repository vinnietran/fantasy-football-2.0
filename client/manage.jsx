import { useEffect, useState } from "react";
import { FileUp, Link2, LockKeyhole, LockKeyholeOpen, Settings2 } from "lucide-react";
import { clubs } from "../shared/roster.mjs";
import { parseResults, rosteredKickers } from "../shared/import.mjs";
import { eliminated, labels } from "./model";
import { Player, RoundSelect, TeamGrid, useAction } from "./ui";
import { HostPayments } from "./payments";
import { Bankroll } from "./bankroll";

export function Manage({ t, save, invite, athletes, returning, access, disconnect }) {
  const [confirm, setConfirm] = useState(false);
  const [restored, restore] = useState(() => {
    const draft = returning.current;
    if (draft?.poolId !== t.id || !t.locked || !Object.hasOwn(labels, draft.round)) return null;
    // Another host tab may have published a correction during sign-in.
    if (
      JSON.stringify(t.scores[draft.round]) !== JSON.stringify(draft.originalScores) ||
      JSON.stringify(t.eliminations) !== JSON.stringify(draft.originalLosses)
    ) {
      return {
        round: draft.round,
        date: draft.date,
        slateId: draft.slateId,
        error: "Scores changed while you were away. Review the latest round before editing.",
      };
    }
    return draft;
  });
  useEffect(() => {
    returning.current = null;
  }, []);
  const [round, change] = useState(restored?.round ?? "wildcard");
  const a = useAction();
  const complete = t.members.filter((m) => m.ready).length;
  const started = t.started;
  function lock() {
    a.run(async () => {
      await save(
        "settings",
        { locked: !t.locked },
        t.locked ? "Registration reopened" : "Rosters locked",
      );
      setConfirm(false);
    });
  }
  return (
    <div className="stack tight">
      <section className="card pad stack">
        <div className="section-title">
          <Settings2 />
          <h2>Host tools</h2>
        </div>
        <div>
          <strong>
            {complete} of {t.memberCount} rosters submitted
          </strong>
          <p>
            {t.locked
              ? "Registration is closed. Rosters are visible to everyone in this tournament."
              : "Lock before kickoff to close registration, reveal all rosters and start scoring."}
          </p>
        </div>
        {!t.locked && (
          <button className="primary full" onClick={invite}>
            <Link2 />
            Invite players
          </button>
        )}
        {a.alert}
        {!started &&
          (confirm ? (
            <>
              <p className="callout">
                Lock all rosters? {t.memberCount - complete} unfinished{" "}
                {t.memberCount - complete === 1 ? "entry" : "entries"} will stay empty. You can
                reopen registration until scoring starts.
              </p>
              <div className="row">
                <button className="secondary" onClick={() => setConfirm(false)}>
                  Cancel
                </button>
                <button className="primary grow" disabled={a.busy} onClick={lock}>
                  Confirm lock
                </button>
              </div>
            </>
          ) : (
            <button
              className="secondary full"
              disabled={a.busy}
              onClick={() => (t.locked ? lock() : setConfirm(true))}
            >
              {t.locked ? (
                <>
                  <LockKeyholeOpen />
                  Reopen registration
                </>
              ) : (
                <>
                  <LockKeyhole />
                  Lock rosters
                </>
              )}
            </button>
          ))}
      </section>
      <HostPayments t={t} save={save} />
      {t.locked && (
        <section className="card">
          <div className="card-title">
            <h2>Scoring</h2>
            <RoundSelect
              all={false}
              value={round}
              onChange={(next) => {
                restore(null);
                change(next);
              }}
            />
          </div>
          <Scoring
            key={round}
            t={t}
            round={round}
            save={save}
            athletes={athletes}
            restored={restored}
            access={access}
            disconnect={disconnect}
          />
        </section>
      )}
    </div>
  );
}
function ManualKicking({ team, season }) {
  const names = rosteredKickers(team, season);
  return (
    <>
      {" · "}
      <em>Manual entry</em>
      {names.length > 0 && <span className="kicker-detail">Roster · {names.join(", ")}</span>}
    </>
  );
}

function Scoring({ t, round, save, athletes, restored, access, disconnect }) {
  const [points, set] = useState(restored?.points ?? t.scores[round]);
  const [lost, lose] = useState(
    restored?.lost ?? t.teams.filter((id) => t.eliminations[id] === round),
  );
  const [report, show] = useState("");
  const a = useAction();
  const available = athletes
    .filter((p) => !eliminated(t, p.team, round))
    .sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name));
  // Both import paths share the same selection list. Manual team totals stay
  // in the draft and standings without using a connector request.
  const importable = available.filter((p) => p.pos !== "K");
  const field = clubs.filter(
    (c) => t.teams.includes(c.id) && (!t.eliminations[c.id] || t.eliminations[c.id] === round),
  );
  function upload(e) {
    const file = e.currentTarget.files[0];
    e.currentTarget.value = "";
    if (!file) return;
    a.run(async () => {
      show("");
      if (file.size > 5e6) throw new Error("Choose a results CSV smaller than 5 MB.");
      const { scores, unmatched, missing, conflicts } = parseResults(
        await file.text(),
        importable,
        t.season,
      );
      set((p) => ({ ...p, ...scores }));
      show(
        Object.keys(scores).length +
          " scores loaded for review · " +
          unmatched.length +
          " unmatched · " +
          missing.length +
          " blank" +
          (conflicts.length ? " · Check " + conflicts.join(", ") : "") +
          ". Only matched values changed.",
      );
    });
  }
  const scores = Object.fromEntries(
    Object.entries(points)
      .filter(([, v]) => v !== "")
      .map(([k, v]) => [k, Number(v)]),
  );
  return (
    <>
      {importable.length > 0 && (
        <Bankroll
          t={t}
          round={round}
          access={access}
          disconnect={disconnect}
          players={importable}
          points={points}
          lost={lost}
          restored={restored}
          apply={(scores) => {
            set((p) => ({ ...p, ...scores }));
            show("BankrollSZN scores applied to the draft. Review and publish when ready.");
          }}
        />
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          a.run(async () => {
            await save("round", { round, scores, eliminated: lost }, labels[round] + " saved");
            show("");
          });
        }}
      >
        <div className="stack pad-search">
          {importable.length > 0 && (
            <>
              <p>
                You can also import a{" "}
                <a
                  href="https://bankrollszn.com/dfs-results?sport=NFL"
                  target="_blank"
                  rel="noreferrer"
                >
                  BankrollSZN
                </a>{" "}
                results CSV for {labels[round]}. Leave unavailable scores blank.
              </p>
              <label className="secondary file">
                <FileUp />
                Import BankrollSZN CSV
                <input type="file" accept=".csv,text/csv" onChange={upload} disabled={a.busy} />
              </label>
            </>
          )}
          {report && (
            <p role="status" className="callout">
              {report}
            </p>
          )}
          <details>
            <summary>Eliminated teams ({lost.length})</summary>
            <p>
              Select teams knocked out this round. They retain their points through {labels[round]}.
            </p>
            <TeamGrid
              teams={field}
              select={{
                selected: lost,
                toggle: (id) =>
                  lose(lost.includes(id) ? lost.filter((c) => c !== id) : [...lost, id]),
              }}
            />
          </details>
          <strong>
            {Object.keys(scores).length} / {available.length} selections scored
          </strong>
        </div>
        {available.map((p) => (
          <label className="athlete" key={p.id}>
            <Player
              p={p}
              detail={p.pos === "K" && <ManualKicking team={p.team} season={t.season} />}
            />
            <input
              aria-label={p.name + " points"}
              className="points"
              type="number"
              step="0.01"
              placeholder="—"
              value={points[p.id] ?? ""}
              onChange={(e) => set({ ...points, [p.id]: e.target.value })}
            />
          </label>
        ))}
        <div className="submit-bar">
          {a.alert}
          <button className="primary full" disabled={a.busy}>
            Publish {labels[round]} scores
          </button>
        </div>
      </form>
    </>
  );
}
