import { useState, useRef } from "react";
import {
  BadgeCheck,
  Check,
  ChevronDown,
  Copy,
  MessageSquareText,
  Pencil,
  Wallet,
  WalletCards,
} from "lucide-react";
import { Avatar, Modal, SearchBox, useAction } from "./ui";
import { includes } from "./model";
import {
  displayDate,
  dueLabel,
  feeDraft,
  feeLine,
  money,
  paymentSummary,
  readFee,
  reminder,
} from "./fees";
import "./payments.css";

export function FeeFields({ draft, setDraft, fixed = false }) {
  const bind = (field) => ({
    value: draft[field],
    onChange: (e) => setDraft({ ...draft, [field]: e.target.value }),
  });
  return (
    <div className="fee-fields">
      <label>
        Entry fee (USD)
        <input
          required
          inputMode="decimal"
          placeholder="25.00"
          maxLength={12}
          readOnly={fixed}
          {...bind("amount")}
        />
      </label>
      <label>
        Due date
        <input type="date" min="1900-01-01" max="9999-12-31" {...bind("dueDate")} />
      </label>
      {fixed && (
        <small>To change the amount or remove this fee, first undo all recorded payments.</small>
      )}
      <label>
        Payment instructions
        <textarea
          rows={fixed || draft.instructions.length > 72 ? 4 : 2}
          placeholder="Optional · How should players pay you?"
          maxLength={300}
          {...bind("instructions")}
        />
      </label>
      <small>
        The fee applies to every entry, including yours. The date is optional. Only members see
        instructions.
      </small>
    </div>
  );
}

export function FeeNotice({ t, me }) {
  const [open, expand] = useState(false);
  const { amountCents, dueDate, instructions } = t.fee;
  const paid = Boolean(me.paidAt);
  const host = me.id === t.hostId;
  const amount = money(amountCents);
  const due = dueLabel(dueDate);
  const Icon = paid ? BadgeCheck : Wallet;
  return (
    <section className={"fee-notice card " + (paid ? "settled" : "owing")}>
      <button aria-expanded={open} onClick={() => expand(!open)}>
        <span className="wallet">
          <Icon size={21} />
        </span>
        <span className="identity grow">
          <strong>{paid ? "Entry fee paid" : "Entry fee due"}</strong>
          <small>
            {paid
              ? "Recorded " + displayDate(me.paidAt)
              : due || (host ? "View payment details" : "Pay " + t.hostName)}
          </small>
        </span>
        <b>{amount}</b>
        <ChevronDown size={17} />
      </button>
      {open && (
        <div className="fee-more">
          {paid ? (
            <p>
              {host ? "You marked your entry as paid." : t.hostName + " marked your entry as paid."}
            </p>
          ) : (
            <>
              {instructions && <p className="instructions">{instructions}</p>}
              <p>
                {host
                  ? "Record your own payment in Host → Manage payments."
                  : (instructions ? "" : "Pay " + t.hostName + " directly. ") +
                    "Your status will update when " +
                    t.hostName +
                    " confirms receipt."}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function EditFee({ t, save, close }) {
  const [draft, change] = useState(() => feeDraft(t.fee));
  const [removing, remove] = useState(false);
  const fixed = t.members.some((m) => m.paidAt);
  const a = useAction();
  function submit(e) {
    e.preventDefault();
    a.run(async () => {
      const fee = removing ? null : readFee(draft);
      await save("fee", { fee }, fee ? "Entry fee saved" : "Entry fee removed");
      close();
    });
  }
  return (
    <Modal
      title={removing ? "Remove entry fee?" : t.fee ? "Edit entry fee" : "Set entry fee"}
      close={close}
    >
      <form className="stack" onSubmit={submit}>
        {removing ? (
          <p>Everyone in this tournament will stop seeing the fee and payment instructions.</p>
        ) : (
          <>
            <p>Record payments you receive outside Endzone. Players see only their own status.</p>
            <FeeFields draft={draft} setDraft={change} fixed={fixed} />
          </>
        )}
        {a.alert}
        <button className="primary full" disabled={a.busy}>
          {removing ? "Confirm removal" : "Save entry fee"}
        </button>
        {t.fee && !fixed && (
          <button
            type="button"
            className="text"
            onClick={() => remove(!removing)}
            disabled={a.busy}
          >
            {removing ? "Cancel" : "Remove entry fee"}
          </button>
        )}
      </form>
    </Modal>
  );
}

function Summary({ t }) {
  const { paid, collected, outstanding } = paymentSummary(t);
  return (
    <div className="payment-summary">
      <div className="between">
        <small>{feeLine(t.fee)}</small>
        <strong>
          {paid} of {t.members.length} paid
        </strong>
      </div>
      <progress aria-label="Paid entries" max={t.members.length} value={paid} />
      <div className="fee-totals">
        <div>
          <small>Collected</small>
          <b>{money(collected)}</b>
        </div>
        <div>
          <small>Outstanding</small>
          <b>{money(outstanding)}</b>
        </div>
      </div>
    </div>
  );
}

function Reminder({ t, member, back }) {
  const message = reminder(t, member, location.origin);
  const ref = useRef();
  const [status, inform] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      inform("Reminder copied");
    } catch {
      ref.current.focus();
      ref.current.select();
      inform("Text selected. Use Copy to share it.");
    }
  }
  return (
    <div className="stack pad">
      <p>Copy this message to send privately to {member.name}.</p>
      <textarea readOnly rows={12} value={message} ref={ref} aria-label="Payment reminder" />
      {status && (
        <strong className="copy-success" role="status">
          {status}
        </strong>
      )}
      <button className="primary" onClick={copy}>
        <Copy />
        Copy reminder
      </button>
      <button className="secondary" onClick={back}>
        Back to payments
      </button>
    </div>
  );
}

function Payments({ t, save, close }) {
  const [term, search] = useState("");
  const [filter, show] = useState("All");
  const [selected, select] = useState(null);
  const [notice, say] = useState("");
  const a = useAction();
  const { paid, unpaid } = paymentSummary(t);
  const member = t.members.find((m) => m.id === selected);
  const list = t.members.filter(
    (m) =>
      (filter === "All" || Boolean(m.paidAt) === (filter === "Paid")) &&
      includes(m.name + " " + m.teamName, term),
  );
  const back = () => {
    select(null);
    a.setError("");
  };
  function toggle(m) {
    const paid = !m.paidAt;
    a.run(async () => {
      await save("payment", { memberId: m.id, paid, amountCents: t.fee.amountCents });
      say(m.name + (paid ? " marked paid" : " marked unpaid"));
      back();
    });
  }
  return (
    <Modal
      wide
      title={!member ? "Payments" : member.paidAt ? "Undo payment?" : "Payment reminder"}
      close={close}
    >
      {member ? (
        member.paidAt ? (
          <div className="stack pad">
            <p>
              Mark <strong>{member.name}</strong> ({member.teamName}) unpaid? The{" "}
              {money(t.fee.amountCents)} reminder will appear again. This changes the record only.
            </p>
            {a.alert}
            <button className="primary" disabled={a.busy} onClick={() => toggle(member)}>
              Confirm unpaid
            </button>
            <button className="secondary" onClick={back} disabled={a.busy}>
              Cancel
            </button>
          </div>
        ) : (
          <Reminder t={t} member={member} back={back} />
        )
      ) : (
        <>
          <div className="pad stack payment-controls">
            <Summary t={t} />
            {t.members.length > 5 && (
              <SearchBox value={term} change={search} placeholder="Search players or teams" />
            )}
            <div className="segmented">
              {Object.entries({ All: t.members.length, Unpaid: unpaid, Paid: paid }).map(
                ([name, count]) => (
                  <button key={name} aria-pressed={filter === name} onClick={() => show(name)}>
                    {name} {count}
                  </button>
                ),
              )}
            </div>
            <small role="status">{notice || "Only you can see the full list."}</small>
            {a.alert}
          </div>
          {list.map((m) => (
            <div className="payment-row" key={m.id}>
              <Avatar name={m.name} />
              <div className="identity grow">
                <strong>
                  {m.name}
                  {m.id === t.hostId && <em> You</em>}
                </strong>
                <small>{m.teamName}</small>
                <small className={m.paidAt ? "ready" : "due-text"}>
                  {m.paidAt ? "Paid " + displayDate(m.paidAt) : "Unpaid"}
                </small>
              </div>
              {!m.paidAt && m.id !== t.hostId && (
                <button
                  className="icon-btn"
                  aria-label={"Reminder for " + m.name}
                  title="Copy a payment reminder"
                  disabled={a.busy}
                  onClick={() => select(m.id)}
                >
                  <MessageSquareText size={19} />
                </button>
              )}
              <button
                className={"payment-toggle " + (m.paidAt ? "received" : "")}
                aria-label={"Mark " + m.name + (m.paidAt ? " unpaid" : " paid")}
                disabled={a.busy}
                onClick={() => (m.paidAt ? select(m.id) : toggle(m))}
              >
                {m.paidAt ? (
                  <>
                    <Check size={16} /> Paid
                  </>
                ) : (
                  "Mark paid"
                )}
              </button>
            </div>
          ))}
          {!list.length && (
            <p className="pad">
              {term
                ? "No matches."
                : filter === "Unpaid"
                  ? "Everyone has paid."
                  : "No payments recorded yet."}
            </p>
          )}
        </>
      )}
    </Modal>
  );
}

export function HostPayments({ t, save }) {
  const [panel, setPanel] = useState(null);
  const close = () => setPanel(null);
  return (
    <section className="card pad stack host-payments">
      <div className="between">
        <div className="section-title">
          <WalletCards />
          <h2>Entry fees</h2>
        </div>
        {t.fee && (
          <button className="text" aria-label="Edit entry fee" onClick={() => setPanel("edit")}>
            <Pencil size={15} />
            Edit fee
          </button>
        )}
      </div>
      {t.fee ? (
        <>
          <Summary t={t} />
          <button className="secondary full" onClick={() => setPanel("list")}>
            Manage payments
          </button>
        </>
      ) : (
        <>
          <p>Track who has paid and show each player a private reminder.</p>
          <button className="secondary full" onClick={() => setPanel("edit")}>
            Set entry fee
          </button>
        </>
      )}
      {panel === "edit" && <EditFee t={t} save={save} close={close} />}
      {panel === "list" && t.fee && <Payments t={t} save={save} close={close} />}
    </section>
  );
}
