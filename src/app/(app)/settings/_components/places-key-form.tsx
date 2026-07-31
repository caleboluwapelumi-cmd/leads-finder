"use client";

import { useActionState, useState, useTransition } from "react";

import { ALERT_CLASS, FIELD_CLASS, SUBMIT_CLASS } from "@/components/form-styles";

import {
  INITIAL_PLACES_KEY_STATE,
  removePlacesKey,
  savePlacesKey,
  type PlacesKeyState,
} from "../actions";

const NOTICE_CLASS =
  "rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 " +
  "dark:bg-emerald-950 dark:text-emerald-300";

/**
 * Write-only API key field.
 *
 * A saved key is never rendered, not even masked with its real length — the
 * server does not send it, so there is nothing here to mask. What the component
 * gets is a boolean, and the two states it produces are "no key yet" and "a key
 * is saved", which is the whole of what the UI needs to know.
 *
 * Replacing a key is therefore a plain overwrite: paste a new one and save. That
 * is also why there is no "reveal" affordance to be missing — for the user's own
 * key, the copy of record is in the Google Cloud console, not here.
 */
export function PlacesKeyForm({ keySet }: { keySet: boolean }) {
  const [saveState, saveAction, saving] = useActionState(
    savePlacesKey,
    INITIAL_PLACES_KEY_STATE,
  );
  const [removeState, setRemoveState] = useState<PlacesKeyState>(
    INITIAL_PLACES_KEY_STATE,
  );
  const [removing, startRemoving] = useTransition();

  function handleRemove() {
    startRemoving(async () => {
      setRemoveState(await removePlacesKey());
    });
  }

  return (
    <div className="space-y-4">
      <form action={saveAction} className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="apiKey" className="block text-sm font-medium">
            {keySet ? "Replace API key" : "Google Places API key"}
          </label>
          <input
            id="apiKey"
            name="apiKey"
            // `password`, so it is not shoulder-surfable and browsers do not
            // offer to autofill it from an unrelated saved credential.
            type="password"
            required
            disabled={saving || removing}
            autoComplete="off"
            spellCheck={false}
            className={`${FIELD_CLASS} font-mono`}
            placeholder="AIza…"
            aria-describedby="api-key-hint"
          />
          <p
            id="api-key-hint"
            className="text-xs text-zinc-500 dark:text-zinc-400"
          >
            Create one in the Google Cloud console with the{" "}
            <span className="font-medium">Places API (New)</span> enabled. The
            key is verified against Google before it is saved, then encrypted —
            it is never shown again or sent back to this page.
          </p>
        </div>

        {saveState.error ? (
          <p role="alert" className={ALERT_CLASS}>
            {saveState.error}
          </p>
        ) : null}

        {saveState.notice ? (
          <p role="status" className={NOTICE_CLASS}>
            {saveState.notice}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={saving || removing}
          className={`${SUBMIT_CLASS} sm:w-auto sm:px-5`}
        >
          {saving
            ? "Verifying with Google…"
            : keySet
              ? "Replace key"
              : "Save key"}
        </button>
      </form>

      {keySet ? (
        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          {removeState.error ? (
            <p role="alert" className={ALERT_CLASS}>
              {removeState.error}
            </p>
          ) : null}

          {removeState.notice ? (
            <p role="status" className={NOTICE_CLASS}>
              {removeState.notice}
            </p>
          ) : null}

          <button
            type="button"
            onClick={handleRemove}
            disabled={saving || removing}
            className="text-sm font-medium text-red-600 underline-offset-2 hover:underline disabled:opacity-60 dark:text-red-400"
          >
            {removing ? "Removing…" : "Remove saved key"}
          </button>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Rating filters and gap enrichment go back to being hidden. Leads
            already enriched keep the data they picked up.
          </p>
        </div>
      ) : null}
    </div>
  );
}
