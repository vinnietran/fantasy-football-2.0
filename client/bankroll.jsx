import { useEffect, useRef, useState } from "react";
import { CircleCheck, Download, Link2, RefreshCw } from "lucide-react";
import { beginAuthorization } from "./bankroll-auth";
import { fetchScores, reviewScores } from "./bankroll-scores";
import { labels } from "./model";
import "./bankroll.css";

export function Bankroll({ t, round, access, disconnect, players, points, lost, restored, apply }) {
  const [date, pickDate] = useState(restored?.date ?? "");
  const [slate, pickSlate] = useState(restored?.slateId ?? "");
  const [busy, setBusy] = useState("");
  const [error, warn] = useState(restored?.error || "");
  const [preview, show] = useState(null);
  const [replace, allowChanges] = useState(false);
  const controller = useRef(null);
  const panel = useRef(null);
  useEffect(() => {
    if (restored) panel.current.scrollIntoView({ block: "start" });
    return () => controller.current?.abort();
  }, []);
  function reset() {
    warn("");
    show(null);
    allowChanges(false);
  }
  async function connect() {
    setBusy("Connecting…");
    try {
      await beginAuthorization({
        poolId: t.id,
        hostId: t.hostId,
        round,
        date,
        slateId: slate.trim(),
        points,
        lost,
        originalScores: t.scores[round],
        originalLosses: t.eliminations,
      });
    } catch (e) {
      warn(e.message);
    } finally {
      setBusy("");
    }
  }
  async function fetchSlate(event) {
    event.preventDefault();
    if (busy || !access) return;
    reset();
    setBusy("Connecting…");
    const current = (controller.current = new AbortController());
    try {
      const data = await fetchScores({
        date,
        slateId: slate.trim(),
        players,
        access,
        signal: current.signal,
        progress: ({ team, current, total }) =>
          setBusy("Checking " + team + " · " + current + "/" + total),
      });
      if (!current.signal.aborted) show(data);
    } catch (e) {
      if (e.code === "reauth") disconnect();
      if (!current.signal.aborted) warn(e.message);
    } finally {
      setBusy("");
    }
  }
  const { additions, changes } = reviewScores(preview || { scores: {} }, points);
  const changed = Object.keys(changes);
  const toApply = replace ? { ...additions, ...changes } : additions;
  const noResult = preview && [...preview.missing, ...preview.unmatched, ...preview.conflicts];
  return (
    <section className="bankroll" ref={panel} aria-label="BankrollSZN scores">
      <div className="between">
        <strong>BankrollSZN</strong>
        {access && (
          <button
            type="button"
            className="text"
            onClick={() => {
              controller.current?.abort();
              reset();
              disconnect();
            }}
          >
            Disconnect
          </button>
        )}
      </div>
      <p>
        Use actual DraftKings Classic points from a completed NFL slate. Some games and kickers may
        be missing.
      </p>
      {!access ? (
        <button type="button" className="secondary full" onClick={connect} disabled={!!busy}>
          <Link2 />
          {busy || "Connect BankrollSZN"}
        </button>
      ) : (
        <form onSubmit={fetchSlate}>
          <div className="slate-fields">
            <label>
              Slate date
              <input
                type="date"
                required
                disabled={!!busy}
                value={date}
                onChange={(e) => {
                  reset();
                  pickDate(e.target.value);
                }}
              />
            </label>
            <label>
              Slate ID
              <input
                inputMode="numeric"
                placeholder="Optional"
                maxLength={16}
                disabled={!!busy}
                value={slate}
                onChange={(e) => {
                  reset();
                  pickSlate(e.target.value);
                }}
              />
            </label>
          </div>
          <small>
            Use the Sunday for {labels[round]}. Enter a slate ID to select a specific DraftKings
            group.
          </small>
          <div className="row">
            <button className="secondary grow" disabled={!!busy || !players.length}>
              {busy ? <RefreshCw /> : <Download />}
              {busy || "Fetch scores"}
            </button>
            {busy && (
              <button type="button" className="text" onClick={() => controller.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
          {!players.length && <small>No eligible selections for this round.</small>}
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {access && preview && (
        <div className="bankroll-preview">
          <strong role="status">
            {Object.keys(preview.scores).length} of {players.length} scores matched
          </strong>
          {preview.capped.length > 0 && (
            <small>
              Reached the row limit for {preview.capped.join(", ")}. Check for missing picks.
            </small>
          )}
          {noResult.length > 0 && (
            <details>
              <summary>{noResult.length} picks left unchanged</summary>
              {preview.conflicts.length > 0 && (
                <p>Conflicting results for {preview.conflicts.join(", ")}.</p>
              )}
              {[...preview.unmatched, ...preview.missing].length > 0 && (
                <p>Missing results for {[...preview.unmatched, ...preview.missing].join(", ")}.</p>
              )}
            </details>
          )}
          {Object.keys(preview.scores).length > 0 && (
            <details open={!!changed.length}>
              <summary>Review matched scores</summary>
              <div className="bankroll-results">
                {players
                  .filter((p) => Object.hasOwn(preview.scores, p.id))
                  .map((p) => (
                    <div className="between" key={p.id}>
                      <span>
                        {p.name} · {p.team}
                      </span>
                      <b>
                        {Object.hasOwn(changes, p.id) && <>{points[p.id]} → </>}
                        {preview.scores[p.id]}
                      </b>
                    </div>
                  ))}
              </div>
            </details>
          )}
          {!!changed.length && (
            <label className="bankroll-replace">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => allowChanges(e.target.checked)}
              />
              Replace {changed.length} existing {changed.length === 1 ? "score" : "scores"}
            </label>
          )}
          {Object.keys(preview.scores).length > 0 ? (
            Object.keys(additions).length || changed.length ? (
              <>
                <button
                  type="button"
                  className="primary full"
                  disabled={!Object.keys(toApply).length}
                  onClick={() => {
                    apply(toApply);
                    reset();
                  }}
                >
                  <CircleCheck />
                  Apply scores
                </button>
                <small>Review the draft below before publishing {labels[round]}.</small>
              </>
            ) : (
              <small>The matched scores are already in your draft.</small>
            )
          ) : (
            <small>Check the date or use another BankrollSZN slate.</small>
          )}
        </div>
      )}
    </section>
  );
}
