import { SUBSCRIBABLE_EVENTS } from "@/dashboard/types";

const LABELS: Record<(typeof SUBSCRIBABLE_EVENTS)[number], string> = {
  "flag.created": "A flag is created",
  "flag.updated": "A flag's details change, or it's unarchived",
  "flag.archived": "A flag is archived",
  "flag.config.updated": "A flag config changes, including on/off",
};

/** Checkboxes for the events a webhook subscribes to. */
export function EventsField({ selected, disabled }: { selected: string[]; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1 text-sm font-medium text-zinc-700">Events</legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {SUBSCRIBABLE_EVENTS.map((e) => (
          <label key={e} className="flex items-start gap-2 text-sm">
            <input type="checkbox" name={`event_${e}`} defaultChecked={selected.includes(e)} className="mt-0.5 size-4 accent-indigo-600" />
            <span>
              <code className="font-mono text-xs">{e}</code>
              <span className="block text-xs text-zinc-500">{LABELS[e]}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
