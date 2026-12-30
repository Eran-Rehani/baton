// What a piece of work takes, wherever Baton suggests it: the same line everywhere, and in the sheets that start something the model and effort
// that stand for it, already chosen. The owner can choose others there; it only is where the choice begins.
import { chooseFor, hardest, readTakes, type Takes } from "../core/takes.ts";
import { Icon } from "./icons.tsx";
import { acc, caps } from "./store.ts";

/** "SOTA · xhigh", and why. What the owner has written in other words stands as it is. */
export const TakesLine = ({ v }: { v?: string }) => {
  const t = readTakes(v);
  if (!v) return null;
  return t ? (
    <span class="tk">
      <b title="Class of model and effort">
        {t.cls === "SOTA" ? t.cls : t.cls[0].toUpperCase() + t.cls.slice(1)} · {t.effort}
      </b>{" "}
      <span dir="auto">{t.why}</span>
    </span>
  ) : (
    <span class="pre" dir="auto">
      {v}
    </span>
  );
};
export interface Want {
  model?: string;
  effort?: string;
}
/** What these lines mean on this account, for the hardest of them. Nothing where the account has no model of that class. */
export function wanted(lines: (string | undefined)[] | undefined, account: string): Want {
  const t: Takes | undefined = hardest((lines || []).map((l) => readTakes(l))),
    a = acc(account);
  return t && a ? chooseFor(t, a, caps.value[account]?.models || []) : {};
}
/** In a sheet, above the choice of the agent. "now": what is chosen there; "use" goes back to what was suggested. */
export function TakesHint({
  lines,
  account,
  want,
  now,
  use,
}: {
  lines: (string | undefined)[];
  account: string;
  want: Want;
  now?: Want;
  use: () => void;
}) {
  const l = lines.flatMap((v, n) => (v ? [{ v, n }] : []));
  if (!l.length) return null;
  const name = caps.value[account]?.models.find((m) => m.id === want.model)?.name || want.model,
    kept = !!want.model && now?.model === want.model && (!want.effort || now?.effort === want.effort);
  return (
    <div class="id-hint">
      <Icon n="ideas" s={14} />
      <div class="tks">
        {l.map(({ v, n }) => (
          <p key={n}>
            {lines.length > 1 && <span class="quiet">{n + 1}. </span>}
            <TakesLine v={v} />
          </p>
        ))}
        {want.model &&
          (kept ? (
            <small class="quiet">
              Chosen below: {name}
              {want.effort ? `, ${want.effort}` : ""}. You can change it
            </small>
          ) : (
            <button type="button" class="tl" onClick={use}>
              Choose what is suggested
            </button>
          ))}
      </div>
    </div>
  );
}
