"use client";

import { useMemo, useState, useTransition } from "react";
import { saveSegment, type SegmentInput } from "../../../../../actions";
import { CONDITION_OPERATORS, type Condition, type ConditionOperator, type Segment } from "@/dashboard/types";
import { Button, Input, Notice, Select, Textarea } from "../../../../../_ui/ui";

type ValueType = "string" | "number" | "boolean";
type DraftCondition = { uid: string; attribute: string; operator: ConditionOperator; values: string; valueType: ValueType };
type Draft = { name: string; description: string; included: string; excluded: string; match: "all" | "any"; conditions: DraftCondition[] };

const LABELS: Record<ConditionOperator, string> = {
  in: "is one of",
  not_in: "is not one of",
  contains: "contains",
  starts_with: "starts with",
  ends_with: "ends with",
  lt: "is less than",
  lte: "is at most",
  gt: "is greater than",
  gte: "is at least",
};
const NUMERIC: ConditionOperator[] = ["lt", "lte", "gt", "gte"];
const TEXT_ONLY: ConditionOperator[] = ["contains", "starts_with", "ends_with"];

let counter = 0;
const uid = () => `c${++counter}`;

/** Context keys typed one per line or separated by commas. */
const keysOf = (text: string) => [...new Set(text.split(/[\n,]/).map((k) => k.trim()).filter(Boolean))];

function toDraft(s: Segment): Draft {
  return {
    name: s.name,
    description: s.description ?? "",
    included: s.included.join("\n"),
    excluded: s.excluded.join("\n"),
    match: s.match,
    conditions: s.conditions.map((c) => ({
      uid: uid(),
      attribute: c.attribute,
      operator: c.operator,
      values: c.values.map(String).join(", "),
      valueType: (c.values.length ? typeof c.values[0] : "string") as ValueType,
    })),
  };
}

/** The draft in the API's shape, or what's wrong with it. */
function toInput(d: Draft): SegmentInput | string {
  if (!d.name.trim()) return "The segment needs a name.";
  const conditions: Condition[] = [];
  for (const [i, c] of d.conditions.entries()) {
    const n = i + 1;
    if (!c.attribute.trim()) return `Condition ${n} needs an attribute to check, such as email, country, or plan.`;
    const raw = c.values.split(",").map((v) => v.trim()).filter(Boolean);
    if (!raw.length) return `Condition ${n} needs at least one value.`;
    let values: (string | number | boolean)[] = raw;
    if (c.valueType === "number") {
      values = raw.map(Number);
      if (values.some((v) => Number.isNaN(v))) return `Condition ${n}'s values must be numbers.`;
    } else if (c.valueType === "boolean") {
      if (raw.some((v) => v !== "true" && v !== "false")) return `Condition ${n}'s values must be true or false.`;
      values = raw.map((v) => v === "true");
    }
    conditions.push({ attribute: c.attribute.trim(), operator: c.operator, values });
  }
  return {
    name: d.name.trim(),
    description: d.description.trim() || null,
    included: keysOf(d.included),
    excluded: keysOf(d.excluded),
    match: d.match,
    conditions,
  };
}

export function SegmentEditor({ org, project, segment, readOnly }: { org: string; project: string; segment: Segment; readOnly: boolean }) {
  const initial = useMemo(() => toDraft(segment), [segment]);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(toInput(draft)) !== JSON.stringify(toInput(initial));

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setSaved(false);
  };
  const updateCondition = (i: number, patch: Partial<DraftCondition>) =>
    update({ conditions: draft.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const save = () => {
    const input = toInput(draft);
    if (typeof input === "string") return setError(input);
    setError(null);
    start(async () => {
      const result = await saveSegment(org, project, segment.key, input);
      if (!result.ok) return setError(result.error);
      setDraft(toDraft(result.segment));
      setSaved(true);
    });
  };

  const section = "rounded-lg border border-zinc-200 bg-white";
  return (
    <div className="space-y-5">
      <section className={`${section} grid gap-4 p-5 sm:grid-cols-2`}>
        <label className="grid gap-1.5 text-sm font-medium">
          Name
          <Input value={draft.name} maxLength={100} disabled={readOnly} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Description
          <Input value={draft.description} maxLength={500} disabled={readOnly} onChange={(e) => update({ description: e.target.value })} />
        </label>
      </section>

      <section className={section}>
        <div className="border-b border-zinc-200 px-5 py-4">
          <h3 className="font-semibold">Who&apos;s in it</h3>
          <p className="text-sm text-zinc-500">
            A context is in the segment if its key is included. Otherwise, it&apos;s in if its key isn&apos;t excluded and the conditions match.
          </p>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">
            Always include these context keys
            <Textarea
              rows={4}
              className="font-mono"
              placeholder={"user-1042\nuser-2210"}
              value={draft.included}
              disabled={readOnly}
              onChange={(e) => update({ included: e.target.value })}
            />
            <span className="text-xs font-normal text-zinc-500">One per line, or separated by commas. Up to 1,000.</span>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Never include these context keys
            <Textarea
              rows={4}
              className="font-mono"
              placeholder="user-0007"
              value={draft.excluded}
              disabled={readOnly}
              onChange={(e) => update({ excluded: e.target.value })}
            />
            <span className="text-xs font-normal text-zinc-500">Ignored for keys that are also included.</span>
          </label>
        </div>
      </section>

      <section className={section}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <h3 className="font-semibold">Conditions</h3>
            <span className="text-zinc-500">· a context matches when</span>
            <Select aria-label="Match" value={draft.match} disabled={readOnly} onChange={(e) => update({ match: e.target.value as "all" | "any" })} className="w-auto">
              <option value="all">all of them match</option>
              <option value="any">any of them matches</option>
            </Select>
          </div>
          {readOnly ? null : (
            <Button
              size="sm"
              disabled={draft.conditions.length >= 20}
              onClick={() => update({ conditions: [...draft.conditions, { uid: uid(), attribute: "", operator: "in", values: "", valueType: "string" }] })}
            >
              Add condition
            </Button>
          )}
        </div>
        {draft.conditions.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-500">No conditions. Only the included keys are in this segment.</p>
        ) : (
          <ol className="divide-y divide-zinc-200">
            {draft.conditions.map((c, i) => (
              <li key={c.uid} className="grid gap-2 px-5 py-3 sm:grid-cols-[10rem_11rem_1fr_7rem_auto] sm:items-center" aria-label={`Condition ${i + 1}`}>
                <Input
                  aria-label={`Condition ${i + 1} attribute`}
                  placeholder="attribute"
                  className="font-mono"
                  value={c.attribute}
                  disabled={readOnly}
                  onChange={(e) => updateCondition(i, { attribute: e.target.value })}
                />
                <Select
                  aria-label={`Condition ${i + 1} operator`}
                  value={c.operator}
                  disabled={readOnly}
                  onChange={(e) => {
                    const operator = e.target.value as ConditionOperator;
                    const valueType = NUMERIC.includes(operator) ? "number" : TEXT_ONLY.includes(operator) ? "string" : c.valueType;
                    updateCondition(i, { operator, valueType });
                  }}
                >
                  {CONDITION_OPERATORS.map((o) => (
                    <option key={o} value={o}>
                      {LABELS[o]}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label={`Condition ${i + 1} values`}
                  placeholder={c.valueType === "number" ? "100" : "beta, pro"}
                  value={c.values}
                  disabled={readOnly}
                  onChange={(e) => updateCondition(i, { values: e.target.value })}
                />
                <Select
                  aria-label={`Condition ${i + 1} value type`}
                  value={c.valueType}
                  disabled={readOnly || NUMERIC.includes(c.operator) || TEXT_ONLY.includes(c.operator)}
                  onChange={(e) => updateCondition(i, { valueType: e.target.value as ValueType })}
                >
                  <option value="string">text</option>
                  <option value="number">numbers</option>
                  <option value="boolean">true/false</option>
                </Select>
                {readOnly ? (
                  <span />
                ) : (
                  <Button size="sm" variant="ghost" aria-label={`Remove condition ${i + 1}`} onClick={() => update({ conditions: draft.conditions.filter((_, j) => j !== i) })}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      {error ? <Notice tone="red">{error}</Notice> : null}
      {readOnly ? null : (
        <div className="flex items-center justify-end gap-3">
          {saved && !dirty ? <span className="text-sm text-emerald-700">Saved. Every flag that uses this segment sees the change now.</span> : null}
          <Button variant="secondary" disabled={!dirty || pending} onClick={() => (setDraft(initial), setError(null))}>
            Discard changes
          </Button>
          <Button variant="primary" disabled={!dirty || pending} onClick={save}>
            {pending ? "Saving…" : "Save segment"}
          </Button>
        </div>
      )}
    </div>
  );
}
