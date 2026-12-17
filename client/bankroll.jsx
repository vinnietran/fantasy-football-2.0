import { useEffect, useRef, useState } from "react";
import { CircleCheck, Download, Link2, RefreshCw } from "lucide-react";
import { beginAuthorization } from "./bankroll-auth";
import { fetchScores, reviewScores, scorePlan } from "./bankroll-scores";
import { labels } from "./model";
import { rosteredKickers } from "../shared/import.mjs";
import "./bankroll.css";

const cost = (n) => n + (n === 1 ? " request" : " requests");

export function KickerDetail({ pick, season, scorers }) {
  if (pick.pos !== "K") return null;
  const text = scorers
    ? scorers.map((p) => p.name + " (" + p.points + ")").join(" + ")
    : rosteredKickers(pick.team, season).join(", ");
  if (!text) return null;
  return (
    <span className="kicker-detail">
      {scorers ? "" : "Roster · "}
      {text}
    </span>
  );
}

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
  const query = { date, slateId: slate.trim(), players, access, season: t.season };
  const plan = scorePlan(query);
  const overBudget = plan.requests > plan.remaining;
  const saved = plan.total > 0 && plan.requests === 0;
  async function fetchSlate(mode) {
    if (busy || !access) return;
    reset();
    setBusy("Connecting…");
    const current = (controller.current = new AbortController());
    try {
      const data = await fetchScores({
        ...query,
        mode,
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
  const missingKickers =
    preview &&
    players.filter(
      (p) =>
        p.pos === "K" &&
        !Object.hasOwn(preview.scores, p.id) &&
        !preview.conflicts.includes(p.name) &&
        !preview.capped.includes(p.team),
    );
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
        <form
          onSubmit={(event) => {
            event.preventDefault();
            fetchSlate("teams");
          }}
        >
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
          <div className="bankroll-usage">
            {!busy && !preview && <b>{cost(plan.requests)}</b>}
            <span>
              {plan.reported
                ? plan.remaining + " of " + plan.limit + " requests left today"
                : "Free plan · " + cost(plan.limit) + " per day"}
            </span>
          </div>
          {!busy && overBudget && (
            <small>
              Too few requests left to check all teams. Use a results CSV or wait for the daily
              reset.
            </small>
          )}
          {!preview && (
            <div className="row">
              <button className="secondary grow" disabled={!!busy || !players.length || overBudget}>
                {busy ? <RefreshCw /> : <Download />}
                {busy || (saved ? "Use saved results" : "Fetch scores")}
              </button>
              {busy && (
                <button type="button" className="text" onClick={() => controller.current?.abort()}>
                  Cancel
                </button>
              )}
            </div>
          )}
          {saved && !busy && plan.total <= plan.remaining && (
            <button type="button" className="text" onClick={() => fetchSlate("refresh")}>
              Refresh from BankrollSZN · {cost(plan.total)}
            </button>
          )}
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
          {preview.empty.length > 0 && (
            <small>No results on this slate for {preview.empty.join(", ")}.</small>
          )}
          {missingKickers.length > 0 && (
            <div className="kicker-notice">
              <strong>Kicker scores unavailable</strong>
              <small>
                BankrollSZN has no complete kicking total for these teams. Their scores will stay
                unchanged.
              </small>
              {missingKickers.map((pick) => (
                <div key={pick.id}>
                  <b>{pick.name}</b>
                  <KickerDetail pick={pick} season={t.season} />
                </div>
              ))}
            </div>
          )}
          {preview.capped.length > 0 && (
            <small>BankrollSZN limited the team results for {preview.capped.join(", ")}.</small>
          )}
          {preview.followUps > 0 && (
            <>
              <button
                type="button"
                className="secondary full"
                disabled={preview.followUps > plan.remaining}
                onClick={() => fetchSlate("positions")}
              >
                Check missing positions · {cost(preview.followUps)}
              </button>
              {preview.followUps > plan.remaining && (
                <small>Too few requests left to check those positions today.</small>
              )}
            </>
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
                        {preview.kickers?.[p.id] && (
                          <KickerDetail pick={p} scorers={preview.kickers[p.id]} />
                        )}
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
                    apply(toApply, preview.kickers);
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
