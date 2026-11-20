"use client";

import { useRef, useState } from "react";
import { createFlag } from "../../../../actions";
import { ActionForm, SubmitButton } from "../../../../_ui/client";
import { Button, Field, Input, Select, Textarea } from "../../../../_ui/ui";

const EXAMPLES = {
  boolean: "",
  string: "control = control\nblue = blue-button",
  number: "small = 10\nlarge = 50",
  json: 'default = {"theme": "light"}\ndark = {"theme": "dark"}',
} as const;

/** The New flag button and its dialog. */
export function NewFlagForm({ org, project }: { org: string; project: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [type, setType] = useState<keyof typeof EXAMPLES>("boolean");
  return (
    <>
      <Button variant="primary" onClick={() => dialog.current?.showModal()}>
        New flag
      </Button>
      <dialog ref={dialog} className="m-auto w-full max-w-lg rounded-lg border border-zinc-200 p-0 shadow-xl backdrop:bg-zinc-900/40">
        <ActionForm action={createFlag} className="space-y-4 p-6">
          <div className="flex items-start justify-between">
            <h2 className="text-lg font-semibold">New flag</h2>
            <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="text-zinc-400 hover:text-zinc-700">
              ✕
            </button>
          </div>
          <input type="hidden" name="org" value={org} />
          <input type="hidden" name="project" value={project} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="flag_name">
              <Input id="flag_name" name="name" required maxLength={100} placeholder="New checkout" />
            </Field>
            <Field label="Key" htmlFor="flag_key" hint="Your code uses this. It can't change later.">
              <Input id="flag_key" name="key" required pattern="[a-z][a-z0-9\-]{0,63}" placeholder="new-checkout" className="font-mono" />
            </Field>
          </div>
          <Field label="Type" htmlFor="flag_type">
            <Select id="flag_type" name="type" value={type} onChange={(e) => setType(e.target.value as keyof typeof EXAMPLES)}>
              <option value="boolean">Boolean (on or off)</option>
              <option value="string">String</option>
              <option value="number">Number</option>
              <option value="json">JSON</option>
            </Select>
          </Field>
          {type === "boolean" ? (
            <p className="text-sm text-zinc-500">
              Boolean flags get two variations, <code>on</code> (true) and <code>off</code> (false).
            </p>
          ) : (
            <Field label="Variations" htmlFor="flag_variations" hint="One per line, as key = value. You need at least two.">
              <Textarea key={type} id="flag_variations" name="variations" rows={4} required defaultValue={EXAMPLES[type]} />
            </Field>
          )}
          <Field label="Description (optional)" htmlFor="flag_description">
            <Input id="flag_description" name="description" maxLength={1000} />
          </Field>
          <Field label="Tags (optional)" htmlFor="flag_tags" hint="Separate tags with commas.">
            <Input id="flag_tags" name="tags" placeholder="checkout, experiment" />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => dialog.current?.close()}>Cancel</Button>
            <SubmitButton>Create flag</SubmitButton>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}
