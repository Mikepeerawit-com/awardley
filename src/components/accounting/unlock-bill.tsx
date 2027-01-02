"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { readBillFileAction } from "@/app/actions/bills";
import { Field } from "@/components/papers/form-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The password of a bill's file, used once and in this browser (`open-locked-bill.ts`). */
export function UnlockBill({ id, address }: { id: string; address: string }) {
  const t = useTranslations("accounting.bill.password");
  const [password, setPassword] = useState("");
  const [refused, setRefused] = useState<"wrong" | "failed" | null>(null);
  const [isOpening, startOpening] = useTransition();

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        setRefused(null);
        startOpening(async () => {
          try {
            const [answer, { openLockedBill }] = await Promise.all([
              fetch(address),
              import("@/lib/accounting/open-locked-bill"),
            ]);
            if (!answer.ok) throw new Error("The file was not answered.");

            const opened = await openLockedBill(
              new Uint8Array(await answer.arrayBuffer()),
              password,
            );

            if (opened === null) return setRefused("wrong");

            setPassword("");

            // The page is drawn again with what was read.
            if ((await readBillFileAction({ id, opened })).error) setRefused("failed");
          } catch {
            setRefused("failed");
          }
        });
      }}
    >
      <Field id="bill-password" label={t("label")}>
        <div className="flex gap-2">
          <Input
            id="bill-password"
            type="password"
            value={password}
            required
            autoComplete="off"
            aria-describedby="bill-password-help"
            className="lg:max-w-64"
            onChange={(event) => setPassword(event.target.value)}
          />
          <Button type="submit" variant="outline" focusableWhenDisabled disabled={isOpening}>
            {t(isOpening ? "opening" : "open")}
          </Button>
        </div>
      </Field>
      <p id="bill-password-help" className="text-muted-foreground text-sm">
        {t("help")}
      </p>
      {refused === null ? null : (
        <p role="alert" className="text-destructive text-sm">
          {t(refused)}
        </p>
      )}
    </form>
  );
}
