import { useState, useRef } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  Link2,
  LogOut,
  Minus,
  Plus,
  Share2,
  Trophy,
  UsersRound,
  Wallet,
} from "lucide-react";
import { clubs, defaultSlots, positions, rosterSeason } from "../shared/roster.mjs";
import { request, field2025, posName } from "./model";
import { Avatar, Modal, TeamGrid, useAction } from "./ui";
import { FeeFields } from "./payments";
import { feeDraft, feeLine, readFee } from "./fees";

export function Auth({ signin = false, done, caption }) {
  const [login, setLogin] = useState(signin);
  const a = useAction();
  function submit(e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    a.run(async () => done(await request(login ? "/login" : "/signup", data)));
  }
  return (
    <form className="stack" onSubmit={submit}>
      {caption && <p>{caption}</p>}
      <div className="segmented">
        <button
          type="button"
          aria-pressed={!login}
          onClick={() => {
            setLogin(false);
            a.setError("");
          }}
        >
          Sign up
        </button>
        <button
          type="button"
          aria-pressed={login}
          onClick={() => {
            setLogin(true);
            a.setError("");
          }}
        >
          Sign in
        </button>
      </div>
      {!login && (
        <label>
          Your name
          <input
            name="name"
            autoComplete="name"
            maxLength={40}
            required
            placeholder="First and last name"
          />
        </label>
      )}
      <label>
        Email address
        <input
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          required
        />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          autoComplete={login ? "current-password" : "new-password"}
          minLength={login ? 1 : 8}
          maxLength={128}
          required
          placeholder={login ? "Enter your password" : "At least 8 characters"}
        />
      </label>
      {a.alert}
      <button className="primary full" disabled={a.busy}>
        {login ? "Sign in" : "Create account"}
        <ArrowRight />
      </button>
    </form>
  );
}

export function Invite({ t, close }) {
  const text = useRef(null);
  const [notice, notify] = useState("");
  const url = new URL("/join/" + t.id, location.origin).href;
  const message =
    "Join “" +
    t.name +
    "” on Endzone! Pick one from each of the 14 playoff teams. Most points through the Super Bowl wins." +
    (t.fee ? "\n\n" + feeLine(t.fee) : "") +
    "\n\nSign up and build your roster\n" +
    url;
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      notify(value === url ? "Link copied" : "Invitation copied");
    } catch {
      text.current.focus();
      text.current.setSelectionRange(value === url ? message.indexOf(url) : 0, message.length);
      notify("Text selected. Use Copy to share it.");
    }
  }
  return (
    <Modal title="Invite players" close={close}>
      <div className="stack">
        <p>
          Everyone can use this same link to join with their own account until you lock rosters.
        </p>
        <textarea ref={text} aria-label="Invitation text" value={message} readOnly rows="8" />
        {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && (
          <small className="callout">Local preview · This link works only on this device.</small>
        )}
        {notice && (
          <strong role="status" className="copy-success">
            <Check size={18} /> {notice}
          </strong>
        )}
        <button className="primary full" onClick={() => copy(message)}>
          <Copy />
          Copy invitation
        </button>
        <div className="row">
          <button className="secondary grow" onClick={() => copy(url)}>
            <Link2 />
            Copy link only
          </button>
          {navigator.share && (
            <button
              className="secondary grow"
              onClick={async () => {
                try {
                  await navigator.share({ text: message });
                } catch (e) {
                  if (e.name !== "AbortError") copy(message);
                }
              }}
            >
              <Share2 />
              Share
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
export function Create({ user, session, created, close }) {
  const [step, go] = useState(1);
  const [name, setName] = useState("");
  const [teamName, setTeam] = useState(user?.name || "");
  const [teams, setTeams] = useState([]);
  const [slots, setSlots] = useState(defaultSlots);
  const [track, setTrack] = useState(false);
  const [fee, setFee] = useState(feeDraft);
  const a = useAction();
  function create() {
    a.run(async () =>
      created(
        (
          await request("/tournaments", {
            name,
            teamName,
            teams,
            slots,
            season: rosterSeason,
            fee: track ? readFee(fee) : null,
          })
        ).tournament,
      ),
    );
  }
  const total = slots.length;
  return (
    <Modal
      title={["", "Create tournament", "Playoff teams", "Roster settings", "Host account"][step]}
      close={close}
    >
      {step < 4 && (
        <div className="steps">
          {[1, 2, 3].map((n) => (
            <i key={n} className={n <= step ? "current" : ""} />
          ))}
        </div>
      )}
      {step === 1 && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (track) {
              try {
                readFee(fee);
              } catch (err) {
                a.setError(err.message);
                return;
              }
            }
            a.setError("");
            go(2);
          }}
        >
          <p>
            Host a pool for the {rosterSeason} season. Everyone picks once and earns points across
            four playoff rounds.
          </p>
          <label>
            Tournament name
            <input
              required
              maxLength={64}
              placeholder="Sunday Crew Playoffs"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Your team name
            <input
              required
              maxLength={40}
              placeholder="Fourth & Long"
              value={teamName}
              onChange={(e) => setTeam(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="fee-switch"
            aria-pressed={track}
            onClick={() => {
              setTrack(!track);
              a.setError("");
            }}
          >
            <Wallet size={19} />
            Track entry fees
            <span aria-hidden="true" />
          </button>
          {track && <FeeFields draft={fee} setDraft={setFee} />}
          {a.alert}
          <div className="form-actions">
            <button className="primary full" disabled={!name.trim() || !teamName.trim()}>
              Choose playoff teams <ArrowRight />
            </button>
          </div>
        </form>
      )}
      {step === 2 && (
        <div className="stack">
          <div className="between">
            <strong>{teams.length} / 14 selected</strong>
            <button className="text" onClick={() => setTeams(teams.length ? [] : field2025)}>
              {teams.length ? "Clear selection" : "Use 2025 field"}
            </button>
          </div>
          <TeamGrid
            teams={clubs}
            select={{
              selected: teams,
              toggle: (id) =>
                setTeams(teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id]),
            }}
            disabled={(id) => teams.length === 14 && !teams.includes(id)}
          />
          <div className="form-actions">
            <button className="secondary" onClick={() => go(1)}>
              Back
            </button>
            <button className="primary grow" disabled={teams.length !== 14} onClick={() => go(3)}>
              Set roster <ArrowRight />
            </button>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="stack">
          <p>
            Set 14 slots, one per playoff team. Flex accepts RB, WR or TE. Kickers and defenses are
            team picks.
          </p>
          <div>
            {positions.map((pos) => {
              const n = slots.filter((p) => p === pos).length;
              function adjust(amount) {
                const next =
                  amount > 0 ? [...slots, pos] : slots.filter((_, i) => i !== slots.indexOf(pos));
                setSlots(next.sort((a, b) => positions.indexOf(a) - positions.indexOf(b)));
              }
              return (
                <div className="between counter" key={pos}>
                  <strong>{posName(pos)}</strong>
                  <div className="row">
                    <button
                      className="stepper"
                      aria-label={"Remove " + pos}
                      disabled={!n}
                      onClick={() => adjust(-1)}
                    >
                      <Minus />
                    </button>
                    <b>{n}</b>
                    <button
                      className="stepper"
                      aria-label={"Add " + pos}
                      disabled={n >= 14}
                      onClick={() => adjust(1)}
                    >
                      <Plus />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="between">
            <strong>{total} / 14 slots</strong>
            <button className="text" onClick={() => setSlots(defaultSlots)}>
              Reset to default
            </button>
          </div>
          {a.alert}
          <div className="form-actions">
            <button className="secondary" onClick={() => go(2)}>
              Back
            </button>
            <button
              className="primary grow"
              disabled={total !== 14 || a.busy}
              onClick={() => (user ? create() : go(4))}
            >
              {user ? "Create tournament" : "Continue"}
              <ArrowRight />
            </button>
          </div>
        </div>
      )}
      {step === 4 && !user && (
        <Auth
          caption={"Save “" + name + "” to your account to host and invite players."}
          done={(data) => {
            session(data);
            create();
          }}
        />
      )}
      {step === 4 && user && (
        <div className="stack">
          <p>
            {name} · {teams.length} teams · {total} slots
          </p>
          {a.alert}
          <button className="primary" disabled={a.busy} onClick={create}>
            {a.busy ? "Creating tournament…" : "Create tournament"}
          </button>
          <button className="text" onClick={() => go(3)}>
            Back to roster
          </button>
        </div>
      )}
    </Modal>
  );
}

export function Join({ t, user, session, joined, load }) {
  const a = useAction();
  return (
    <section className="card join-card">
      <div className="section-title">
        <UsersRound />
        <h2>{t.locked ? "Entries closed" : "Join tournament"}</h2>
      </div>
      <p>
        Hosted by <b>{t.hostName}</b>. Pick one player or team unit from each playoff team. Highest
        total after the Super Bowl wins.
      </p>
      {t.fee && (
        <div className="fee-preview">
          <Wallet size={18} />
          {feeLine(t.fee)}
        </div>
      )}
      <div className="chips">
        {positions.map((pos) => {
          const n = t.slots.filter((s) => s === pos).length;
          return n ? (
            <span key={pos}>
              {n} {posName(pos)}
            </span>
          ) : null;
        })}
      </div>
      {!user ? (
        <Auth
          signin={t.locked}
          caption={t.locked ? "Already a member? Sign in to view your team." : ""}
          done={async (data) => {
            session(data);
            await load();
          }}
        />
      ) : t.locked ? (
        <p>This pool is locked. Only existing members can view the standings.</p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const teamName = e.target.elements.teamName.value;
            a.run(async () =>
              joined((await request("/tournaments/" + t.id + "/join", { teamName })).tournament),
            );
          }}
        >
          <label>
            Your team name
            <input required maxLength={40} name="teamName" defaultValue={user.name} />
          </label>
          {a.alert}
          <button className="primary full" disabled={a.busy}>
            Join tournament
            <ArrowRight />
          </button>
        </form>
      )}
    </section>
  );
}

export function Account({ account, show, logout, open, close }) {
  const { user, tournaments } = account;
  return (
    <Modal title="My tournaments" close={close}>
      <div className="stack">
        {user ? (
          <div className="row">
            <Avatar name={user.name} />
            <div className="identity grow">
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
            <button aria-label="Sign out" className="icon-btn" onClick={logout}>
              <LogOut />
            </button>
          </div>
        ) : (
          <button className="secondary full" onClick={() => show("signin")}>
            Sign in to see your tournaments
          </button>
        )}
        <button className="primary full" onClick={() => show("create")}>
          <Plus />
          Create tournament
        </button>
        {tournaments.map((t) => (
          <button className="menu-item" key={t.id} onClick={() => open(t.id)}>
            <Trophy />
            <span className="identity grow">
              <strong>{t.name}</strong>
              <small>
                {t.hostId === user.id ? "Host" : "Member"} · {t.memberCount}{" "}
                {t.memberCount === 1 ? "entry" : "entries"}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
        <button className="menu-item" onClick={() => open("archive")}>
          <Check />
          <span className="identity grow">
            <strong>Playoff Challenge</strong>
            <small>2025 season · Final standings</small>
          </span>
          <ChevronRight />
        </button>
        <p>To join another tournament, open the shared link from its host.</p>
      </div>
    </Modal>
  );
}
