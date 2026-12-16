import { useState, useEffect, useRef, useMemo } from "react";
import { createRoot } from "react-dom/client";
import {
  Trophy,
  UsersRound,
  Shirt,
  Plus,
  UserRound,
  Layers3,
  UserRoundPlus,
  ListChecks,
  Settings2,
  ArrowRight,
  LayoutGrid,
  CircleCheck,
} from "lucide-react";
import "@fontsource-variable/dm-sans";
import "@fontsource/barlow-condensed/latin-800-italic.css";
import "./styles.css";
import { request, standings, initial } from "./model";
import { Account, Auth, Create, Invite, Join } from "./account";
import { Board, Leaders, Players, Teams, TournamentInfo, Details } from "./boards";
import { Roster } from "./roster";
import { Manage } from "./manage";
import { FeeNotice } from "./payments";
import { Modal } from "./ui";
import { takeCallback, completeAuthorization } from "./bankroll-auth";

const initialTab = () =>
  location.pathname === "/teams.html"
    ? "teams"
    : location.pathname === "/scores.html"
      ? "players"
      : "standings";
const currentId = () => location.pathname.match(/^\/(?:join|t)\/([^/]+)/)?.[1] || "archive";
function App() {
  const [account, session] = useState({ user: null, tournaments: [] });
  const { user } = account;
  const [t, update] = useState(null);
  const [failure, fail] = useState("");
  const [tab, setTab] = useState(initialTab);
  const [round, filter] = useState("overall");
  const [modal, show] = useState(null);
  const [teamId, setTeam] = useState(() => new URLSearchParams(location.search).get("teamId"));
  const [athleteId, setAthlete] = useState(null);
  const [message, say] = useState("");
  const [access, setAccess] = useState(null);
  const returning = useRef(null);
  const timer = useRef();
  const seq = useRef(0);
  function toast(value) {
    say(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => say(""), 3000);
  }
  function close() {
    show(null);
    setTeam(null);
    setAthlete(null);
  }
  function go(page) {
    setTab(page);
    close();
    window.scrollTo(0, 0);
  }
  function adopt(data) {
    update(data);
    fail("");
    document.title = data.name + " · Endzone";
  }
  async function load(id = currentId(), silent = false) {
    const ticket = ++seq.current;
    try {
      const { tournament } = await request(
        id === "archive" ? "/archive" : "/tournaments/" + encodeURIComponent(id),
      );
      if (seq.current === ticket) {
        if (silent && !tournament.members) {
          await refreshUser();
          if (seq.current !== ticket) return;
          go("standings");
        }
        adopt(tournament);
      }
    } catch (err) {
      if (!silent && seq.current === ticket) fail(err.message);
    }
  }
  function open(id, data, section = "standings") {
    ++seq.current;
    const path = id === "archive" ? "/" : "/t/" + id;
    if (location.pathname !== path) history.pushState(null, "", path);
    go(section);
    filter("overall");
    fail("");
    if (data) adopt(data);
    else {
      update(null);
      load(id);
    }
  }
  async function refreshUser() {
    const data = await request("/me");
    session(data);
    return data;
  }
  function finish(data, created = false) {
    open(data.id, data, created ? "standings" : "roster");
    if (created) show("invite");
    else toast("You joined " + data.name);
    refreshUser().catch(() => toast("Refresh to see all tournaments."));
  }
  useEffect(() => {
    let disposed = false;
    const callback = takeCallback();
    refreshUser()
      .then(async (data) => {
        if (disposed) return;
        const context = callback?.context;
        if (
          context &&
          data.user?.id === context.hostId &&
          data.tournaments.some(
            (pool) => pool.id === context.poolId && pool.hostId === data.user.id,
          )
        ) {
          let error;
          try {
            setAccess(await completeAuthorization(callback, data.user.id));
          } catch (err) {
            error = err.message;
          }
          if (disposed) return;
          history.replaceState(null, "", "/t/" + context.poolId);
          returning.current = { ...context, error };
          setTab("manage");
        } else if (location.pathname === "/" && !teamId && data.tournaments.length) {
          const id = data.tournaments[0].id;
          history.replaceState(null, "", "/t/" + id);
        }
        if (callback && !returning.current)
          toast(callback.error || "Reconnect BankrollSZN from the host account.");
        load();
      })
      .catch((err) => fail(err.message));
    function back() {
      go(initialTab());
      filter("overall");
      update(null);
      fail("");
      load();
    }
    window.addEventListener("popstate", back);
    return () => {
      disposed = true;
      window.removeEventListener("popstate", back);
    };
  }, []);
  useEffect(() => {
    if (!t || t.archive || !t.members) return;
    if (import.meta.env.VITE_FIREBASE_HOSTING === "1" && user) {
      let active = true;
      let stop;
      import("./firebase.js").then(({ watchPool }) => {
        if (active)
          stop = watchPool(
            t,
            user.id,
            (next) => {
              if (currentId() === t.id) adopt(next);
            },
            () => {
              if (currentId() === t.id) load(t.id, true);
            },
          );
      });
      return () => {
        active = false;
        stop?.();
      };
    }
    if (modal) return;
    function poll() {
      if (document.visibilityState === "visible") load(t.id, true);
    }
    const timer = setInterval(poll, 25000);
    window.addEventListener("focus", poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [
    t?.id,
    t?.locked,
    user?.id,
    import.meta.env.VITE_FIREBASE_HOSTING === "1" ? null : modal,
    !!t?.members,
  ]);
  async function save(action, body, notice) {
    const { tournament } = await request("/tournaments/" + t.id + "/" + action, body, "PUT");
    if (currentId() !== t.id) return;
    // The Node API returns the updated tournament. Hosted edits arrive
    // through watchPool, including any necessary reload after a lock change.
    if (tournament) {
      ++seq.current;
      adopt(tournament);
    }
    if (action === "roster") go("standings");
    if (notice) toast(notice);
  }
  const host = !!user && user.id === t?.hostId;
  const me = t?.members?.find((m) => m.id === user?.id);
  const { teams, athletes } = useMemo(
    () => (t?.members ? standings(t, round) : { teams: [], athletes: [] }),
    [t, round],
  );
  const team = teamId && teams.find((m) => m.id === teamId);
  const athlete = athleteId && athletes.find((p) => p.id === athleteId);
  const pages = [
    ["standings", "Standings", Trophy],
    ...(me ? [["roster", "My roster", ListChecks]] : []),
    ["teams", "Teams", UsersRound],
    ["players", "Players", Shirt],
    ...(host
      ? [["manage", "Host", Settings2]]
      : !me
        ? [["account", "Tournaments", LayoutGrid]]
        : []),
  ];
  const nav = t?.members && (
    <nav aria-label="Tournament">
      {pages.map(([id, label, Icon]) => (
        <button
          key={id}
          aria-current={tab === id ? "page" : undefined}
          onClick={() => (id === "account" ? show("account") : go(id))}
        >
          <Icon />
          {label}
        </button>
      ))}
    </nav>
  );
  const trigger = host && !t.locked;
  const signIn = (data) => {
    session(data);
    close();
    if (currentId() === "archive" && data.tournaments.length) open(data.tournaments[0].id);
    else load();
  };
  const logout = async () => {
    try {
      setAccess(null);
      returning.current = null;
      session(await request("/logout", {}));
      open("archive");
      toast("Signed out");
    } catch (e) {
      toast(e.message);
    }
  };
  const roundSelect = { round, setRound: filter };
  const teamProps = { t, teams, openTeam: setTeam };
  const rightInfo = <TournamentInfo t={t} />;
  const leaders = (
    <Leaders round={round} athletes={athletes} view={() => go("players")} select={setAthlete} />
  );
  return (
    <>
      <header>
        <div className="shell top">
          <button
            aria-label="Endzone home"
            className="brand"
            onClick={() => (t?.members ? go("standings") : open("archive"))}
          >
            <img src="/mark.svg" width="43" alt="" />
            ENDZONE
          </button>
          {nav}
          <div className="account-tools">
            <button
              className={"user-btn" + (user ? " avatar-on" : "")}
              aria-label={user ? "My tournaments" : "Sign in"}
              onClick={() => show(user ? "account" : "signin")}
            >
              {user ? (
                initial(user.name)
              ) : (
                <>
                  <UserRound size={18} />
                  <span>Sign in</span>
                </>
              )}
            </button>
            {(t?.members || currentId() === "archive" || failure) && (
              <button
                className="primary new-pool"
                aria-label={trigger ? "Invite players" : "Create tournament"}
                onClick={() => show(trigger ? "invite" : "create")}
              >
                {trigger ? <UserRoundPlus /> : <Plus />}
                <span>
                  {trigger ? "Invite" : "Create"}
                  <span className="long">{trigger ? " players" : " tournament"}</span>
                </span>
              </button>
            )}
          </div>
        </div>
      </header>
      <main className={"shell" + (t?.members ? " with-nav" : "")}>
        {failure ? (
          <div className="stack card pad">
            <p role="alert">{failure}</p>
            <button className="secondary" onClick={() => location.reload()}>
              Try again
            </button>
            {currentId() !== "archive" && (
              <button className="text" onClick={() => open("archive")}>
                Back to standings
              </button>
            )}
          </div>
        ) : !t ? (
          <div className="skeleton" role="status">
            Loading tournament…
          </div>
        ) : (
          <>
            <section className={"banner" + (tab !== "standings" ? " compact" : "")}>
              <div className="eyebrow">
                <i />
                {t.season}–{String(t.season + 1).slice(-2)} season
              </div>
              <h1 className={t.name.length > 26 ? "long-title" : ""}>{t.name}</h1>
              <div className="meta">
                {t.memberCount != null && (
                  <span>
                    <UsersRound />
                    {t.memberCount} {t.memberCount === 1 ? "team" : "teams"}
                  </span>
                )}
                <span>
                  <Layers3 />4 rounds
                </span>
                <span className="state">
                  <i />
                  {t.archive ||
                  (t.eliminations && Object.values(t.eliminations).includes("superbowl"))
                    ? "Completed"
                    : t.locked
                      ? "Locked"
                      : "Open"}
                </span>
              </div>
            </section>
            {me && t.fee && (tab === "standings" || tab === "roster") && (
              <FeeNotice key={t.id} t={t} me={me} />
            )}
            {!t.members ? (
              <Join t={t} user={user} session={session} joined={finish} load={() => load()} />
            ) : (
              <>
                {tab === "standings" && (
                  <>
                    {me && !t.locked && (
                      <div className="card task">
                        <div className="identity grow">
                          <strong>{me.ready ? "Roster submitted" : "Build your lineup"}</strong>
                          <small>
                            {me.ready
                              ? "You can edit your picks until the host locks rosters."
                              : "Fill 14 slots before rosters lock."}
                          </small>
                        </div>
                        <button className="secondary" onClick={() => go("roster")}>
                          My roster <ArrowRight size={17} />
                        </button>
                      </div>
                    )}
                    <div className="columns">
                      <Board {...teamProps} me={me} {...roundSelect} />
                      <aside>
                        {t.locked && leaders}
                        {rightInfo}
                      </aside>
                    </div>
                  </>
                )}
                {tab === "teams" && (
                  <div className="columns">
                    <Teams {...teamProps} />
                    <aside>
                      {t.locked && leaders}
                      {rightInfo}
                    </aside>
                  </div>
                )}
                {tab === "players" && (
                  <div className="columns">
                    <Players t={t} athletes={athletes} {...roundSelect} select={setAthlete} />
                    <aside>{rightInfo}</aside>
                  </div>
                )}
                {tab === "roster" && me && (
                  <div className="columns">
                    <Roster
                      key={t.id + user.id}
                      t={t}
                      me={me}
                      save={save}
                      view={() => setTeam(user.id)}
                    />
                    <aside>{rightInfo}</aside>
                  </div>
                )}
                {tab === "manage" && host && (
                  <div className="columns">
                    <Manage
                      key={t.id}
                      t={t}
                      save={save}
                      invite={() => show("invite")}
                      athletes={athletes}
                      returning={returning}
                      access={access?.hostId === user.id ? access : null}
                      disconnect={() => setAccess(null)}
                    />
                    <aside>{rightInfo}</aside>
                  </div>
                )}
              </>
            )}
          </>
        )}
        <footer>
          Endzone · V&amp;S Ventures LLC{" "}
          <span>
            Roster data via{" "}
            <a
              href="https://github.com/nflverse/nflverse-data/releases/tag/weekly_rosters"
              target="_blank"
              rel="noreferrer"
            >
              nflverse
            </a>{" "}
            ·{" "}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
              CC BY 4.0
            </a>{" "}
            · Filtered for eligible positions
          </span>
        </footer>
      </main>
      {modal === "signin" && (
        <Modal title="Welcome to Endzone" close={close}>
          <Auth signin done={signIn} />
        </Modal>
      )}
      {modal === "account" && (
        <Account account={account} open={open} show={show} logout={logout} close={close} />
      )}
      {modal === "create" && (
        <Create
          user={user}
          session={session}
          created={(data) => finish(data, true)}
          close={close}
        />
      )}
      {modal === "invite" && trigger && <Invite t={t} close={close} />}
      {(team || athlete) && (
        <Details
          team={team}
          t={t}
          athlete={athlete}
          round={round}
          select={setAthlete}
          back={team ? () => setAthlete(null) : null}
          close={close}
          edit={team && team.id === me?.id && !t.locked ? () => go("roster") : null}
        />
      )}
      {message && (
        <div role="status" className="toast">
          <CircleCheck size={18} />
          {message}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
