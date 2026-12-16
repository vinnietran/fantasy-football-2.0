const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const fractional = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export function money(cents) {
  return (cents % 100 ? fractional : dollars).format(cents / 100);
}

const calendar = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
export function displayDate(value) {
  // A due date is a calendar day. A paid timestamp is an instant shown in local time.
  return calendar.format(new Date(value.length === 10 ? value + "T12:00:00" : value));
}
export function dueLabel(day, now = new Date()) {
  if (!day) return "";
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  if (day === today) return "Due today";
  return day < today ? "Overdue since " + displayDate(day) : "Due " + displayDate(day);
}
export function feeLine(fee) {
  return (
    money(fee.amountCents) +
    " entry fee" +
    (fee.dueDate ? " · Due " + displayDate(fee.dueDate) : "")
  );
}
export function feeDraft(fee) {
  return {
    amount: fee ? String(fee.amountCents / 100) : "",
    dueDate: fee?.dueDate ?? "",
    instructions: fee?.instructions ?? "",
  };
}
export function readFee(draft) {
  if (!draft) return null;
  const value = draft.amount.trim();
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value))
    throw new Error("Enter a dollar amount with up to two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const amountCents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (amountCents < 1 || amountCents > 99999999)
    throw new Error("Enter an entry fee from $0.01 to $999,999.99.");
  return { amountCents, dueDate: draft.dueDate, instructions: draft.instructions.trim() };
}
export function paymentSummary(t) {
  const paid = t.members.filter((m) => m.paidAt).length;
  const unpaid = t.members.length - paid;
  return {
    paid,
    unpaid,
    collected: paid * t.fee.amountCents,
    outstanding: unpaid * t.fee.amountCents,
  };
}
export function reminder(t, member, origin) {
  const { amountCents, dueDate, instructions } = t.fee;
  const deadline = dueDate ? " (due " + displayDate(dueDate) + ")" : "";
  const url = new URL("/t/" + t.id, origin).href;
  return [
    "Hi " +
      member.name +
      "! A reminder about the " +
      money(amountCents) +
      " entry fee for “" +
      t.name +
      "”" +
      deadline +
      ".",
    instructions,
    "If you’ve already paid, let me know so I can update your entry.",
    url,
  ]
    .filter(Boolean)
    .join("\n\n");
}
