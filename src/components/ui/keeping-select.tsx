"use client";

import { useState, type ChangeEvent, type ComponentProps, type ComponentType } from "react";

import { useHandsOnFocus } from "@/components/ui/keeps-focus";

/**
 * **A `<select>` that saves itself and is rebuilt by its answer**, with a `key` of what is
 * saved. The rebuilt one takes the keyboard over from the one it replaces, so somebody going
 * down a list of them with the keyboard goes on from where they were.
 */
export function KeepingSelect({
  as: Select = "select",
  ...props
}: ComponentProps<"select"> & { as?: "select" | ComponentType<ComponentProps<"select">> }) {
  const ref = useHandsOnFocus<HTMLSelectElement>((gone) => {
    const { form } = gone;

    return () => form?.querySelector("select");
  });

  return <Select ref={ref} {...props} />;
}

/**
 * **What such a `<select>` shows**: what is saved, or after a refusal what was picked, so that
 * the next save sends it. `value` is both its `key` and its `defaultValue`, because React puts
 * a form back to what it was built with after every answer.
 */
export function useKeptChoice(saved: string, { error }: { error?: unknown }) {
  const [picked, setPicked] = useState(saved);

  return {
    value: error === undefined ? saved : picked,
    /** Remembers what was picked, and saves nothing. */
    note: setPicked,
    pick(event: ChangeEvent<HTMLSelectElement>) {
      setPicked(event.currentTarget.value);
      event.currentTarget.form?.requestSubmit();
    },
  };
}
