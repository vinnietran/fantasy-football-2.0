import { players, rosterSeason, validateConfig } from "./roster.mjs";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function label(value, field, limit = 40) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > limit || /[\x00-\x1f\x7f]/.test(text)) {
    throw new ApiError(400, field + " must be between 1 and " + limit + " characters.");
  }
  return text;
}

const rounds = ["wildcard", "divisional", "conference", "superbowl"];
export const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function newTournament(user, body, id) {
  const { slots, teams } = body;
  const error = validateConfig({ slots, teams });
  if (error) throw new ApiError(400, error);
  if (body.season !== rosterSeason && body.season !== String(rosterSeason)) {
    throw new ApiError(400, "Use the season of the current NFL roster.");
  }
  return {
    id,
    name: label(body.name, "Tournament name", 64),
    hostId: user.id,
    hostName: user.name,
    locked: false,
    fee: parseFee(body.fee ?? null),
    slots,
    teams,
    season: rosterSeason,
    members: [],
    eliminations: {},
    // Freeze eligibility, club and display names before any weekly roster refresh.
    players: players.filter((p) => teams.includes(p.team)),
    scores: Object.fromEntries(rounds.map((round) => [round, {}])),
  };
}

export function addMember(t, user, body) {
  if (t.locked) throw new ApiError(409, "This tournament is locked.");
  const teamName = label(body.teamName, "Team name");
  if (t.members.some((m) => m.teamName.toLowerCase() === teamName.toLowerCase())) {
    throw new ApiError(409, "That team name is taken. Try a different one.");
  }
  const member = { id: user.id, name: user.name, teamName, picks: [], paidAt: null };
  t.members.push(member);
  return member;
}

export function setLock(t, locked) {
  if (typeof locked !== "boolean") throw new ApiError(400, "Choose whether to lock rosters.");
  if (!locked && t.started) throw new ApiError(409, "Rosters stay locked once scoring starts.");
  t.locked = locked;
}

export function saveRound(t, { round, scores, eliminated }) {
  if (!t.locked) throw new ApiError(409, "Lock rosters before entering scores.");
  const index = rounds.indexOf(round);
  if (index < 0 || !isObject(scores) || !Array.isArray(eliminated)) {
    throw new ApiError(400, "Choose a playoff round and provide its scores and eliminated teams.");
  }
  const selected = new Set(t.members.flatMap((m) => m.picks));
  const byId = new Map(t.players.map((player) => [player.id, player]));
  for (const [id, points] of Object.entries(scores)) {
    if (!selected.has(id) || !byId.has(id))
      throw new ApiError(400, "Only rostered picks can score.");
    if (
      !Number.isFinite(points) ||
      !Number.isSafeInteger(Math.round(points * 100)) ||
      Number(points.toFixed(2)) !== points
    ) {
      throw new ApiError(400, "Use numeric scores with at most two decimal places.");
    }
    const team = byId.get(id).team;
    const loss = t.eliminations[team];
    if (loss && rounds.indexOf(loss) < index) {
      throw new ApiError(409, team + " was eliminated in an earlier round.");
    }
  }
  if (eliminated.length > [6, 4, 2, 1][index] || new Set(eliminated).size !== eliminated.length) {
    throw new ApiError(400, "Check the number of eliminated teams for this round.");
  }
  // A correction can change this round's losses without dropping other rounds
  // or silently discarding points already saved in later games.
  const losses = Object.fromEntries(Object.entries(t.eliminations).filter(([, r]) => r !== round));
  for (const team of eliminated) {
    if (!t.teams.includes(team)) throw new ApiError(400, "Invalid playoff team.");
    if (losses[team]) throw new ApiError(409, team + " is already eliminated in another round.");
    const hasLaterPoints = rounds
      .slice(index + 1)
      .some((r) => Object.keys(t.scores[r]).some((id) => byId.get(id)?.team === team));
    if (hasLaterPoints)
      throw new ApiError(409, team + " has scores in a later round. Correct those first.");
    losses[team] = round;
  }
  t.eliminations = losses;
  t.scores[round] = scores;
  if (eliminated.length || Object.keys(scores).length) t.started = true;
}

function validAmount(cents) {
  return Number.isInteger(cents) && cents >= 1 && cents <= 99_999_999;
}

function validDate(date) {
  if (date === "") return true;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000"))
    return false;
  // Require an actual calendar date. JavaScript normalizes February 30 into March.
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export function parseFee(fee) {
  if (fee === null) return null;
  if (!validAmount(fee?.amountCents)) {
    throw new ApiError(400, "Enter a fee between $0.01 and $999,999.99.");
  }
  if (!validDate(fee.dueDate)) {
    throw new ApiError(400, "Enter a valid due date or leave it blank.");
  }
  if (typeof fee.instructions !== "string" || fee.instructions.trim().length > 300) {
    throw new ApiError(400, "Use up to 300 characters for payment instructions.");
  }
  return {
    amountCents: fee.amountCents,
    dueDate: fee.dueDate,
    instructions: fee.instructions.trim(),
  };
}

export function setFee(t, body) {
  const fee = parseFee(body.fee);
  if (fee?.amountCents !== t.fee?.amountCents && t.members.some((m) => m.paidAt)) {
    throw new ApiError(409, "The fee cannot change or be removed while anyone is marked paid.");
  }
  t.fee = fee;
}

export function setPayment(t, { memberId, paid, amountCents }) {
  if (!t.fee) throw new ApiError(409, "Set an entry fee before recording payments.");
  if (
    typeof memberId !== "string" ||
    !memberId ||
    typeof paid !== "boolean" ||
    !validAmount(amountCents)
  ) {
    throw new ApiError(400, "Provide a member, payment status and current fee amount.");
  }
  if (amountCents !== t.fee.amountCents) {
    throw new ApiError(409, "The fee has changed. Refresh before updating payments.");
  }
  const member = t.members.find((m) => m.id === memberId);
  if (!member) throw new ApiError(404, "Member not found in this tournament.");
  member.paidAt = paid ? (member.paidAt ?? new Date().toISOString()) : null;
}
