"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { deleteSupplierAction } from "@/app/actions/suppliers";
import { menuRow, MoreTrigger, Pop } from "@/components/request/pop";
import { Question } from "@/components/ui/ask-first";
import { orNoAnswer } from "@/lib/lost-reply";

/** Deleted, it ends on the list: only a refusal comes back. */
const remove = orNoAnswer(deleteSupplierAction);

/**
 * Behind the "···" of a supplier: deleting it. The same for everybody and for every supplier,
 * and the same sentence whatever holds it (ADR-0050).
 */
export function SupplierMenu({ supplier }: { supplier: { id: string; version: number; name: string } }) {
  const t = useTranslations("suppliers.delete");
  const say = useTranslations("tenders.request");
  const [isOpen, setIsOpen] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [answer, formAction, isPending] = useActionState(remove, {});
  // Read and left behind: the question is asked again without it.
  const [left, setLeft] = useState(answer);
  const error = answer === left ? undefined : answer.error;

  function close() {
    setLeft(answer);
    setIsOpen(false);
    setIsAsking(false);
  }

  return (
    <Pop
      open={isOpen}
      onOpenChange={(open) => (open ? setIsOpen(true) : close())}
      label={say("more")}
      trigger={<MoreTrigger label={say("more")} />}
    >
      {isAsking ? (
        <form action={formAction} className="max-w-80 p-3 lg:max-w-70 lg:p-2">
          <input type="hidden" name="supplierId" value={supplier.id} />
          <input type="hidden" name="knownVersion" value={supplier.version} />
          <Question
            ask={t("ask", { name: supplier.name })}
            confirm={t("confirm")}
            pending={t("doing")}
            isPending={isPending}
            keep={t("keep")}
            onKeep={close}
            problem={
              error === undefined || isPending ? null : (
                <p className="text-destructive">
                  {error === "offline" || error === "unanswered"
                    ? say(`notSaved.${error}`)
                    : t(`problem.${error}`, { name: supplier.name })}
                </p>
              )
            }
          />
        </form>
      ) : (
        <button
          type="button"
          className={`${menuRow} text-destructive`}
          onClick={() => setIsAsking(true)}
        >
          {t("do")}
        </button>
      )}
    </Pop>
  );
}
