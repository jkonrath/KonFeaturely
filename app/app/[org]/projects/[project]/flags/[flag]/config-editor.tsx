"use client";

import { useMemo, useState, useTransition } from "react";
import { saveConfig, type ConfigInput } from "../../../../../actions";
import { OPERATORS, type FlagConfig, type Operator, type Rollout, type Rule, type Variation } from "@/dashboard/types";
import { Button, Input, Notice, Select, cx, valueText } from "../../../../../_ui/ui";

type ValueType = "string" | "number" | "boolean";

/** A rule as the editor holds it: values as typed text, plus a stable key for React. */
type DraftRule = Omit<Rule, "values" | "attribute"> & { uid: string; attribute: string; values: string; valueType: ValueType };
type Draft = Omit<ConfigInput, "rules"> & { rules: DraftRule[] };

const OPERATOR_LABELS: Record<Operator, string> = {
  in: "is one of",
  not_in: "is not one of",
  contains: "contains",
  starts_with: "starts with",
  ends_with: "ends with",
  lt: "is less than",
  lte: "is at most",
  gt: "is greater than",
  gte: "is at least",
  in_segment: "is in segment",
  not_in_segment: "is not in segment",
};
const NUMERIC: Operator[] = ["lt", "lte", "gt", "gte"];
const SEGMENT: Operator[] = ["in_segment", "not_in_segment"];
// Segment rules take segment keys as text and no attribute.
const TEXT_ONLY: Operator[] = ["contains", "starts_with", "ends_with", ...SEGMENT];

let counter = 0;
const uid = () => `r${++counter}`;

function toDraft(config: FlagConfig): Draft {
  return {
    enabled: config.enabled,
    default_variation: config.default_variation,
    off_variation: config.off_variation,
    rollout: config.rollout,
    rules: config.rules.map((r) => ({
      ...r,
      attribute: r.attribute ?? "",
      uid: uid(),
      valueType: (r.values.length ? typeof r.values[0] : "string") as ValueType,
      values: r.values.map(String).join(", "),
    })),
  };
}

/** Turns the draft back into the API's shape, or returns what's wrong with it. */
function toInput(draft: Draft): ConfigInput | string {
  const rules: Rule[] = [];
  for (const [i, r] of draft.rules.entries()) {
    const n = i + 1;
    const isSegment = SEGMENT.includes(r.operator);
    if (!isSegment && !r.attribute.trim()) return `Rule ${n} needs an attribute to check, such as key, email, or country.`;
    const raw = r.values.split(",").map((v) => v.trim()).filter(Boolean);
    if (!raw.length) return isSegment ? `Rule ${n} needs at least one segment key.` : `Rule ${n} needs at least one value.`;
    let values: (string | number | boolean)[] = raw;
    if (r.valueType === "number") {
      values = raw.map(Number);
      if (values.some((v) => Number.isNaN(v))) return `Rule ${n}'s values must be numbers.`;
    } else if (r.valueType === "boolean") {
      if (raw.some((v) => v !== "true" && v !== "false")) return `Rule ${n}'s values must be true or false.`;
      values = raw.map((v) => v === "true");
    }
    if (r.rollout && sum(r.rollout) !== 100) return `Rule ${n}'s rollout adds up to ${sum(r.rollout)}%. It must add up to 100%.`;
    rules.push({
      ...(r.id ? { id: r.id } : {}),
      description: r.description?.trim() || null,
      attribute: isSegment ? null : r.attribute.trim(),
      operator: r.operator,
      values,
      variation: r.rollout ? null : r.variation,
      rollout: r.rollout,
    });
  }
  if (draft.rollout && sum(draft.rollout) !== 100) return `The rollout for everyone else adds up to ${sum(draft.rollout)}%. It must add up to 100%.`;
  return { enabled: draft.enabled, default_variation: draft.default_variation, off_variation: draft.off_variation, rollout: draft.rollout, rules };
}

const sum = (r: Rollout) => r.weights.reduce((t, w) => t + (Number.isFinite(w.weight) ? w.weight : 0), 0);

/** An even split across every variation, with the remainder on the first. */
function evenRollout(variations: Variation[]): Rollout {
  const share = Math.floor(100 / variations.length);
  return { bucket_by: "key", weights: variations.map((v, i) => ({ variation: v.key, weight: share + (i === 0 ? 100 - share * variations.length : 0) })) };
}

export function ConfigEditor({
  org,
  project,
  flag,
  environment,
  variations,
  config,
  segments,
  lock,
}: {
  org: string;
  project: string;
  flag: string;
  environment: { key: string; name: string };
  variations: Variation[];
  config: FlagConfig;
  /** The project's segments, for segment rules. */
  segments: { key: string; name: string }[];
  /** Why the member can't edit this config, if they can't. */
  lock: string | null;
}) {
  const initial = useMemo(() => toDraft(config), [config]);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(toInput(draft)) !== JSON.stringify(toInput(initial));
  const readOnly = !!lock;

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setSaved(false);
  };
  const updateRule = (i: number, patch: Partial<DraftRule>) => update({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const moveRule = (i: number, by: -1 | 1) => {
    const rules = [...draft.rules];
    [rules[i], rules[i + by]] = [rules[i + by], rules[i]];
    update({ rules });
  };

  const save = () => {
    const input = toInput(draft);
    if (typeof input === "string") return setError(input);
    setError(null);
    start(async () => {
      const result = await saveConfig(org, project, flag, environment.key, input);
      if (!result.ok) return setError(result.error);
      setDraft(toDraft(result.config));
      setSaved(true);
    });
  };

  const variationOptions = variations.map((v) => (
    <option key={v.key} value={v.key}>
      {v.name || v.key} ({valueText(v.value)})
    </option>
  ));

  return (
    <div className="space-y-5">
      {lock ? <Notice tone="amber">{lock} You can look, but not change anything here.</Notice> : null}

      <section className="flex items-center justify-between gap-4 rounded-lg border border-zinc-200 bg-white p-5">
        <div>
          <h3 className="font-semibold">
            {draft.enabled ? "On" : "Off"} in {environment.name}
          </h3>
          <p className="text-sm text-zinc-500">
            {draft.enabled ? "Rules and the rollout below decide what each context gets." : "Everyone gets the off variation."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label={`Flag on in ${environment.name}`}
          disabled={readOnly}
          onClick={() => update({ enabled: !draft.enabled })}
          className={cx("relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-50", draft.enabled ? "bg-emerald-500" : "bg-zinc-300")}
        >
          <span className={cx("inline-block size-5 rounded-full bg-white shadow transition-transform", draft.enabled ? "translate-x-5.5" : "translate-x-0.5")} />
        </button>
      </section>

      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div>
            <h3 className="font-semibold">Targeting rules</h3>
            <p className="text-sm text-zinc-500">Checked top to bottom. The first rule that matches decides the variation.</p>
          </div>
          {readOnly ? null : (
            <Button
              size="sm"
              onClick={() =>
                update({
                  rules: [...draft.rules, { uid: uid(), description: null, attribute: "", operator: "in", values: "", valueType: "string", variation: variations[0].key, rollout: null }],
                })
              }
            >
              Add rule
            </Button>
          )}
        </div>
        {draft.rules.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-500">No rules. Every context goes straight to the default below.</p>
        ) : (
          <ol className="divide-y divide-zinc-200">
            {draft.rules.map((r, i) => (
              <li key={r.uid} className="space-y-3 px-5 py-4" aria-label={`Rule ${i + 1}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">Rule {i + 1}</span>
                  {readOnly ? null : (
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" aria-label={`Move rule ${i + 1} up`} disabled={i === 0} onClick={() => moveRule(i, -1)}>
                        ↑
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Move rule ${i + 1} down`} disabled={i === draft.rules.length - 1} onClick={() => moveRule(i, 1)}>
                        ↓
                      </Button>
                      <Button size="sm" variant="ghost" className="text-red-700" onClick={() => update({ rules: draft.rules.filter((_, j) => j !== i) })}>
                        Remove
                      </Button>
                    </div>
                  )}
                </div>
                <Input
                  aria-label={`Rule ${i + 1} description`}
                  placeholder="Description (optional), such as Internal testers"
                  value={r.description ?? ""}
                  maxLength={200}
                  disabled={readOnly}
                  onChange={(e) => updateRule(i, { description: e.target.value })}
                />
                <div className="grid gap-2 sm:grid-cols-[auto_10rem_11rem_1fr_7rem] sm:items-center">
                  <span className="text-sm text-zinc-600">If</span>
                  <Input
                    aria-label={`Rule ${i + 1} attribute`}
                    placeholder={SEGMENT.includes(r.operator) ? "the context" : "attribute"}
                    className="font-mono"
                    value={SEGMENT.includes(r.operator) ? "" : r.attribute}
                    disabled={readOnly || SEGMENT.includes(r.operator)}
                    onChange={(e) => updateRule(i, { attribute: e.target.value })}
                  />
                  <Select
                    aria-label={`Rule ${i + 1} operator`}
                    value={r.operator}
                    disabled={readOnly}
                    onChange={(e) => {
                      const operator = e.target.value as Operator;
                      const valueType = NUMERIC.includes(operator) ? "number" : TEXT_ONLY.includes(operator) ? "string" : r.valueType;
                      // Segment keys and attribute values don't carry over between the two kinds of rule.
                      const values = SEGMENT.includes(operator) === SEGMENT.includes(r.operator) ? r.values : "";
                      updateRule(i, { operator, valueType, values });
                    }}
                  >
                    {OPERATORS.map((o) => (
                      <option key={o} value={o}>
                        {OPERATOR_LABELS[o]}
                      </option>
                    ))}
                  </Select>
                  {SEGMENT.includes(r.operator) && !r.values.includes(",") ? (
                    // One segment per rule from the picker. A rule the API gave
                    // several segment keys keeps the text box below.
                    <Select aria-label={`Rule ${i + 1} segment`} value={r.values} disabled={readOnly} onChange={(e) => updateRule(i, { values: e.target.value })}>
                      <option value="" disabled>
                        {segments.length ? "Choose a segment" : "No segments in this project yet"}
                      </option>
                      {r.values && !segments.some((sg) => sg.key === r.values) ? <option value={r.values}>{r.values}</option> : null}
                      {segments.map((sg) => (
                        <option key={sg.key} value={sg.key}>
                          {sg.name} ({sg.key})
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      aria-label={`Rule ${i + 1} values`}
                      placeholder={SEGMENT.includes(r.operator) ? "beta-testers" : r.valueType === "number" ? "100" : "US, CA"}
                      value={r.values}
                      disabled={readOnly}
                      onChange={(e) => updateRule(i, { values: e.target.value })}
                    />
                  )}
                  <Select
                    aria-label={`Rule ${i + 1} value type`}
                    value={r.valueType}
                    disabled={readOnly || NUMERIC.includes(r.operator) || TEXT_ONLY.includes(r.operator)}
                    onChange={(e) => updateRule(i, { valueType: e.target.value as ValueType })}
                  >
                    <option value="string">text</option>
                    <option value="number">numbers</option>
                    <option value="boolean">true/false</option>
                  </Select>
                </div>
                <div className="grid gap-2 sm:grid-cols-[auto_1fr] sm:items-center">
                  <span className="text-sm text-zinc-600">Serve</span>
                  <Select
                    aria-label={`Rule ${i + 1} serves`}
                    value={r.rollout ? "__rollout" : (r.variation ?? "")}
                    disabled={readOnly}
                    onChange={(e) =>
                      e.target.value === "__rollout"
                        ? updateRule(i, { variation: null, rollout: evenRollout(variations) })
                        : updateRule(i, { variation: e.target.value, rollout: null })
                    }
                  >
                    {variationOptions}
                    <option value="__rollout">A percentage rollout</option>
                  </Select>
                </div>
                {r.rollout ? (
                  <RolloutEditor label={`Rule ${i + 1} rollout`} rollout={r.rollout} variations={variations} readOnly={readOnly} onChange={(rollout) => updateRule(i, { rollout })} />
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-zinc-200 bg-white p-5">
        <div>
          <h3 className="font-semibold">Everyone else</h3>
          <p className="text-sm text-zinc-500">Contexts that no rule matches.</p>
        </div>
        <Select
          aria-label="Everyone else gets"
          value={draft.rollout ? "__rollout" : draft.default_variation}
          disabled={readOnly}
          onChange={(e) => (e.target.value === "__rollout" ? update({ rollout: evenRollout(variations) }) : update({ rollout: null, default_variation: e.target.value }))}
        >
          {variationOptions}
          <option value="__rollout">A percentage rollout</option>
        </Select>
        {draft.rollout ? (
          <>
            <RolloutEditor label="Rollout for everyone else" rollout={draft.rollout} variations={variations} readOnly={readOnly} onChange={(rollout) => update({ rollout })} />
            <label className="block text-sm">
              <span className="text-zinc-600">Default variation, for when the rollout is removed:</span>
              <Select aria-label="Default variation" className="mt-1" value={draft.default_variation} disabled={readOnly} onChange={(e) => update({ default_variation: e.target.value })}>
                {variationOptions}
              </Select>
            </label>
          </>
        ) : null}
      </section>

      <section className="space-y-3 rounded-lg border border-zinc-200 bg-white p-5">
        <div>
          <h3 className="font-semibold">When the flag is off</h3>
          <p className="text-sm text-zinc-500">The variation everyone gets while the flag is off in {environment.name}.</p>
        </div>
        <Select aria-label="Off variation" value={draft.off_variation} disabled={readOnly} onChange={(e) => update({ off_variation: e.target.value })}>
          {variationOptions}
        </Select>
      </section>

      {readOnly ? null : (
        <div className={cx("-mx-1 flex items-center justify-end gap-3 px-1 py-3", dirty && "sticky bottom-0 border-t border-zinc-200 bg-zinc-50/95 backdrop-blur")}>
          {error ? (
            <p role="alert" className="mr-auto text-sm text-red-700">
              {error}
            </p>
          ) : saved ? (
            <p role="status" className="mr-auto text-sm text-emerald-700">
              Saved.
            </p>
          ) : dirty ? (
            <p className="mr-auto text-sm text-zinc-500">You have unsaved changes.</p>
          ) : null}
          <Button
            disabled={!dirty || pending}
            onClick={() => {
              setDraft(initial);
              setError(null);
            }}
          >
            Discard
          </Button>
          <Button variant="primary" disabled={!dirty || pending} onClick={save}>
            {pending ? "Saving…" : `Save ${environment.name}`}
          </Button>
        </div>
      )}
    </div>
  );
}

function RolloutEditor({
  label,
  rollout,
  variations,
  readOnly,
  onChange,
}: {
  label: string;
  rollout: Rollout;
  variations: Variation[];
  readOnly: boolean;
  onChange: (rollout: Rollout) => void;
}) {
  const weightOf = (key: string) => rollout.weights.find((w) => w.variation === key)?.weight ?? 0;
  const total = sum(rollout);
  const setWeight = (key: string, weight: number) =>
    onChange({ ...rollout, weights: variations.map((v) => ({ variation: v.key, weight: v.key === key ? weight : weightOf(v.key) })) });
  return (
    <fieldset className="space-y-3 rounded-md border border-zinc-200 bg-zinc-50 p-4">
      <legend className="sr-only">{label}</legend>
      <div className="flex h-2 overflow-hidden rounded-full bg-zinc-200" aria-hidden>
        {variations.map((v, i) => (
          <div key={v.key} style={{ width: `${Math.min(100, weightOf(v.key))}%` }} className={["bg-indigo-500", "bg-emerald-500", "bg-amber-500", "bg-sky-500", "bg-rose-500"][i % 5]} />
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {variations.map((v) => (
          <label key={v.key} className="flex items-center gap-2 text-sm">
            <div className="w-20 shrink-0">
              <Input
                type="number"
                min={0}
                max={100}
                step={1}
                aria-label={`${label}: ${v.key} percent`}
                className="text-right"
                value={weightOf(v.key)}
                disabled={readOnly}
                onChange={(e) => setWeight(v.key, e.target.value === "" ? 0 : Math.round(Number(e.target.value)))}
              />
            </div>
            <span className="whitespace-nowrap">
              % get <strong>{v.name || v.key}</strong>
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="whitespace-nowrap text-zinc-600">Bucket by</span>
          <Input
            aria-label={`${label}: bucket by`}
            className="w-40 font-mono"
            value={rollout.bucket_by ?? "key"}
            disabled={readOnly}
            onChange={(e) => onChange({ ...rollout, bucket_by: e.target.value })}
          />
        </label>
        <span className={total === 100 ? "text-zinc-500" : "font-medium text-red-700"}>Total: {total}%</span>
      </div>
    </fieldset>
  );
}
