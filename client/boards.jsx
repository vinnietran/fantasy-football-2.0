import { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Flame,
  LockKeyhole,
  Search,
  Shirt,
  Trophy,
  UsersRound,
} from "lucide-react";
import { format, rounds, labels, includes, eliminated, posName, teamById } from "./model";
import { Avatar, Modal, RoundSelect, SearchBox, Player } from "./ui";

function Medal({ n }) {
  if (!n || n > 3) return <span className="number">{n ?? "–"}</span>;
  return (
    <span className={"medal medal" + n}>
      <span>{n}</span>
    </span>
  );
}
export function Board({ teams, t, me, round, setRound, openTeam }) {
  const [filter, search] = useState(null);
  const rows = teams.filter((m) => !filter || includes(m.teamName + " " + m.name, filter));
  return (
    <section className="card">
      <div className="card-title">
        <div className="section-title">
          <Trophy />
          <h2>Leaderboard</h2>
        </div>
        <div className="row tools">
          <button
            className="icon-btn"
            aria-pressed={filter !== null}
            aria-label="Find a team"
            onClick={() => search(filter === null ? "" : null)}
          >
            <Search size={19} />
          </button>
          {t.locked && <RoundSelect value={round} onChange={setRound} />}
        </div>
      </div>
      {filter !== null && (
        <div className="pad-search">
          <SearchBox value={filter} change={search} focus placeholder="Search teams" />
        </div>
      )}
      <div className={"table " + (round === "overall" && t.locked ? "" : "single-round")}>
        <div className="board-row headings">
          <span>Rank</span>
          <span>Team</span>
          {rounds.map(([k, label, abbr]) => (
            <span key={k} title={label} className="round-col">
              {abbr}
            </span>
          ))}
          <span>{!t.locked ? "Status" : round === "overall" ? "Total" : "Points"}</span>
        </div>
        {rows.map((m) => (
          <button
            key={m.id}
            className={"board-row" + (me?.id === m.id ? " mine" : "")}
            onClick={() => openTeam(m.id)}
          >
            <Medal n={m.rank} />
            <span className="team-cell">
              <Avatar name={m.teamName} />
              <span className="identity">
                <strong>
                  {m.teamName} {me?.id === m.id && <em>You</em>}
                </strong>
                {m.name && m.name !== m.teamName && <small>{m.name}</small>}
              </span>
            </span>
            {rounds.map(([k]) => (
              <span key={k} className="round-col">
                {format(m.points[k])}
              </span>
            ))}
            <b>
              {!t.locked ? (
                <small className={m.ready ? "ready" : ""}>{m.ready ? "Ready" : "Drafting"}</small>
              ) : (
                format(m.points[round])
              )}
            </b>
            <ChevronRight size={17} />
          </button>
        ))}
        {!rows.length && <p className="muted pad">No team matches that search.</p>}
      </div>
    </section>
  );
}

export function Leaders({ athletes, round, view, select }) {
  const leaders = athletes.filter((p) => p.points[round] != null).slice(0, 5);
  return (
    <section className="card leaders">
      <div className="card-title">
        <div className="section-title">
          <Flame />
          <h2>Top performers</h2>
        </div>
      </div>
      {leaders.map((p) => (
        <button className="athlete" key={p.id} onClick={() => select(p.id)}>
          <Player p={p} />
          <b>{format(p.points[round])}</b>
        </button>
      ))}
      {!leaders.length && (
        <p className="pad">
          Player rankings will appear when the host publishes scores for{" "}
          {labels[round] || "the tournament"}.
        </p>
      )}
      <button className="all-link" onClick={view}>
        View all players <ArrowRight size={17} />
      </button>
    </section>
  );
}

export function Players({ athletes, t, round, setRound, select }) {
  const [term, search] = useState("");
  const [pos, setPos] = useState("");
  const rows = athletes.filter(
    (p) =>
      (!pos || p.pos === pos) &&
      includes(p.name + " " + p.team + " " + teamById[p.team]?.name, term),
  );
  return (
    <section className="card">
      <div className="card-title">
        <div className="section-title">
          <Shirt />
          <h2>Players</h2>
        </div>
        <RoundSelect value={round} onChange={setRound} />
      </div>
      <div className="pad-search">
        <SearchBox value={term} change={search} placeholder="Search players or NFL teams" />
        <div className="filters">
          {["", "QB", "RB", "WR", "TE", "K", "DST"].map((v) => (
            <button key={v} aria-pressed={pos === v} onClick={() => setPos(v)}>
              {v || "All"}
            </button>
          ))}
        </div>
      </div>
      {rows.map((p) => (
        <button className="athlete" key={p.id} onClick={() => select(p.id)}>
          <Player p={p} detail={!t.archive && t.eliminations[p.team] && " · Eliminated"} />
          <b>{format(p.points[round])}</b>
          <ChevronRight size={16} />
        </button>
      ))}
      {!rows.length && (
        <p className="pad">
          {athletes.length
            ? "No players found. Try a different position or name."
            : "There are no rostered players yet."}
        </p>
      )}
    </section>
  );
}

export function Teams({ teams, openTeam, t }) {
  const [term, search] = useState("");
  const rows = teams.filter((m) => includes(m.teamName + " " + m.name, term));
  return (
    <section className="card">
      <div className="card-title">
        <div className="section-title">
          <UsersRound />
          <h2>Teams</h2>
        </div>
        <span>{t.memberCount} entries</span>
      </div>
      <div className="pad-search">
        <SearchBox value={term} change={search} placeholder="Search teams or managers" />
      </div>
      {rows.map((m) => (
        <button key={m.id} className="athlete" onClick={() => openTeam(m.id)}>
          <Avatar name={m.teamName} />
          <span className="identity grow">
            <strong>{m.teamName}</strong>
            <small>
              {m.name || "Roster"} · {m.ready || t.archive ? "14 picks" : "Drafting"}
              {m.id === t.hostId ? " · Host" : ""}
            </small>
          </span>
          {t.locked ? (
            <b>{format(m.points.overall)}</b>
          ) : m.ready ? (
            <Check className="ready" />
          ) : (
            <span />
          )}
          <ChevronRight size={16} />
        </button>
      ))}
      {!rows.length && <p className="pad">No teams found.</p>}
    </section>
  );
}
export function TournamentInfo({ t }) {
  return (
    <section className="card rules">
      <h3>Tournament rules</h3>
      <p>
        Pick one player, kicker unit or defense from each of the 14 playoff teams. Flex slots accept
        RB, WR or TE.
      </p>
      <p>
        Each pick earns points until its NFL team is eliminated. Highest total across all four
        rounds wins.
      </p>
      <div className="chips">
        {[...new Set(t.slots)].map((p) => (
          <span key={p}>
            {t.slots.filter((v) => v === p).length} {posName(p)}
          </span>
        ))}
      </div>
      {!t.archive && (
        <p>
          Scoring source ·{" "}
          <a href="https://bankrollszn.com/dfs-results?sport=NFL" rel="noreferrer" target="_blank">
            BankrollSZN
          </a>
        </p>
      )}
    </section>
  );
}

function Points({ data }) {
  return (
    <div className="scoreline">
      {rounds.map(([k, label, abbr]) => (
        <span key={k} title={label}>
          {abbr}
          <b>{format(data[k])}</b>
        </span>
      ))}
      <span>
        Total<b>{format(data.overall)}</b>
      </span>
    </div>
  );
}
export function Details({ team, t, athlete, close, round, select, back, edit }) {
  const [filter, setFilter] = useState(round);
  if (athlete) {
    const r = t.eliminations[athlete.team];
    return (
      <Modal title="Player details" close={close}>
        <div className="stack">
          <div className="row hero-player">
            <Player p={athlete} />
          </div>
          {r && (
            <p>
              Eliminated in the {labels[r]} round. All points earned through that round count toward
              the total.
            </p>
          )}
          {rounds.map(([k, label]) => (
            <div className="between line" key={k}>
              <span>{label}</span>
              <strong>{eliminated(t, athlete.team, k) ? "Out" : format(athlete.points[k])}</strong>
            </div>
          ))}
          <div className="between line">
            <strong>Total points</strong>
            <strong>{format(athlete.points.overall)}</strong>
          </div>
          {back && (
            <button className="secondary" onClick={back}>
              Back to roster
            </button>
          )}
        </div>
      </Modal>
    );
  }
  if (!team) return null;
  return (
    <Modal title="Team roster" close={close} wide>
      <div className="pad row">
        <Avatar name={team.teamName} />
        <div className="grow identity">
          <h3>{team.teamName}</h3>
          <small>{team.name || "2025 season"}</small>
        </div>
        {team.rank && <b>#{team.rank}</b>}
      </div>
      {team.roster.length ? (
        <>
          <Points data={team.points} />
          <div className="between roster-title">
            <strong>Roster</strong>
            <RoundSelect value={filter} onChange={setFilter} />
          </div>
          {team.roster.map((p, i) => (
            <button className="athlete" key={p.id} onClick={() => select(p.id)}>
              <span className="pos">{t.slots[i]}</span>
              <Player p={p} detail={!t.archive && t.eliminations[p.team] && " · Out"} />
              <b>{eliminated(t, p.team, filter) ? "Out" : format(p.points[filter])}</b>
              <ChevronRight size={16} />
            </button>
          ))}
        </>
      ) : (
        <p className="pad">
          {team.ready ? (
            <>
              <LockKeyhole size={16} /> Picks will be visible when rosters lock.
            </>
          ) : (
            "No roster submitted."
          )}
        </p>
      )}
      {edit && (
        <div className="pad">
          <button className="primary full" onClick={edit}>
            {team.ready ? "Edit roster" : "Build roster"}
          </button>
        </div>
      )}
    </Modal>
  );
}
