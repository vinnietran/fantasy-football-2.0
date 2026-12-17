import { actualCents, mappedKicker, positionCode, teamCode } from "./import.mjs";
import { clubs } from "./roster.mjs";

const teams = new Set(clubs.map((club) => club.id));
const containers = ["data", "results", "players", "rows"];
// Only explicitly actual fantasy scores qualify. A projection, ownership,
// contest total or an unqualified "points" column cannot stand in for FPTS.
const actualKeys = [
  "actual",
  "actualfpts",
  "actualfp",
  "actualpoints",
  "actualpts",
  "actualscore",
  "actualfantasypoints",
  "actualfantasypts",
  "actualdkpoints",
  "actualdkfpts",
  "dkactual",
];

function invalid(reason) {
  throw new Error(`BankrollSZN results: ${reason}.`);
}

function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("expected an object");
  // Accept both snake_case and camelCase, without letting duplicate fields
  // quietly overwrite each other.
  const result = Object.create(null);
  for (const [key, v] of Object.entries(value)) {
    const field = key.toLowerCase().replace(/[_ ]/g, "");
    if (field in result) invalid("duplicate field");
    result[field] = v;
  }
  return result;
}

function text(value) {
  if (typeof value !== "string" || !value.trim()) invalid("missing player or slate information");
  return value.trim();
}

function field(row, keys, normalize = text) {
  const found = keys.filter((key) => key in row);
  if (!found.length) invalid(`missing ${keys[0]} field`);
  const values = new Set(found.map((key) => normalize(row[key])));
  if (values.size !== 1) invalid(`conflicting ${keys[0]} fields`);
  return values.values().next().value;
}

function score(value) {
  if (value === null) return "";
  if (typeof value !== "string" && typeof value !== "number") invalid("invalid actual points");
  const actual = String(value).trim();
  if (Number.isNaN(actualCents(actual))) invalid("invalid actual points");
  return actual;
}

function day(value) {
  const date = text(value);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  const iso = us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : date;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(iso) ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso).toISOString().slice(0, 10) !== iso
  )
    invalid("invalid date");
  return iso;
}

// Input is the decoded players-view payload. Check both envelope and row
// metadata because a provider default might otherwise score the latest slate.
export function readPlayerTable(payload, { date, team, slateId } = {}) {
  let expectedDate = date && day(date);
  let expectedSlate = slateId == null || slateId === "" ? null : String(slateId);
  let expectedTeam = team && teamCode(text(team));

  function check(meta, isRow = false) {
    if (meta.error || meta.iserror || meta.success === false) invalid("the request failed");
    if ("sport" in meta && text(meta.sport).toLowerCase() !== "nfl") invalid("wrong sport");
    if ("view" in meta && text(meta.view).toLowerCase() !== "players") invalid("wrong view");
    for (const key of ["date", "slatedate"]) {
      if (!(key in meta)) continue;
      const actual = day(meta[key]);
      expectedDate ??= actual;
      if (actual !== expectedDate) invalid("wrong date");
    }
    if ("slateid" in meta || "draftgroupid" in meta) {
      const id = field(meta, ["slateid", "draftgroupid"], (x) =>
        Number.isSafeInteger(x) ? String(x) : text(x),
      );
      if (!/^\d{1,16}$/.test(id)) invalid("invalid slate ID");
      expectedSlate ??= id;
      if (id !== expectedSlate) invalid("wrong slate");
    }
    if (!isRow && "team" in meta) {
      const club = teamCode(text(meta.team));
      expectedTeam ??= club;
      if (club !== expectedTeam) invalid("wrong team");
    }
    if ("slate" in meta) {
      // Providers may use a label ("Main"), a numeric ID or a slate record.
      const slate = meta.slate;
      if (typeof slate === "number" || (typeof slate === "string" && /^\d+$/.test(slate))) {
        check({ slateid: slate });
      } else if (typeof slate !== "string") {
        const details = record(slate);
        if ("slate" in details) invalid("unexpected slate nesting");
        if ("id" in details) check({ slateid: details.id });
        check(details);
      }
    }
  }

  let rows = payload;
  for (let depth = 0; !Array.isArray(rows); depth++) {
    if (depth >= 5) invalid("unexpected nesting");
    const envelope = record(rows);
    check(envelope);
    for (const key of ["meta", "metadata", "filters"]) {
      if (key in envelope) check(record(envelope[key]));
    }
    const fields = containers.filter((key) => key in envelope);
    if (fields.length !== 1) invalid("expected one player table");
    rows = envelope[fields[0]];
  }

  const players = rows.map((raw) => {
    const row = record(raw);
    check(row, true);
    const club = field(row, ["team", "teamabbr", "teamcode"], (value) => teamCode(text(value)));
    if (!teams.has(club) || (expectedTeam && expectedTeam !== club)) invalid("wrong team");
    const name = field(row, ["player", "name", "playername", "fullname"]);
    // January and February playoff slates belong to the previous NFL season.
    // Only a same-team roster match can supply an absent position.
    const noPosition = [row.pos, row.position].every(
      (value) => value == null || (typeof value === "string" && !value.trim()),
    );
    if (expectedDate && noPosition) {
      const [year, month] = expectedDate.split("-").map(Number);
      if (mappedKicker(club, name, month <= 2 ? year - 1 : year)) {
        row.pos = "K";
        delete row.position;
      }
    }
    const pos = field(row, ["pos", "position"], (value) => {
      if (!/^[a-z\s./-]+$/i.test(text(value))) invalid("invalid position");
      return positionCode(value);
    });
    if (!["QB", "RB", "WR", "TE", "K", "DST"].includes(pos)) invalid("invalid position");
    return {
      name,
      team: club,
      pos,
      actual: field(row, actualKeys, score),
      ...(pos === "K" && row.dnp === true && { dnp: true }),
    };
  });
  return { rows: players, slateId: expectedSlate };
}

export function readPlayerRows(payload, query) {
  return readPlayerTable(payload, query).rows;
}
