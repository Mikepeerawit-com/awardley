"use client";

import { useEffect, useState } from "react";

/** A file let go beside the box would otherwise open in place of the app. */
export function useHeldDrops() {
  useEffect(() => {
    function hold(event: DragEvent) {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    }

    window.addEventListener("dragover", hold);
    window.addEventListener("drop", hold);

    return () => {
      window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", hold);
    };
  }, []);
}

/** One file at a time, on its way to Storage. `send` answers what is wrong with it, or null. */
export function useUpload<P extends string>(send: (file: File) => Promise<P | "failed" | null>) {
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<P | "failed" | null>(null);

  useHeldDrops();

  return {
    problem,
    isSending,
    upload(file: File | undefined) {
      if (!file || isSending) return;

      setProblem(null);
      setIsSending(true);
      send(file)
        .catch(() => "failed" as const)
        .then((wrong) => {
          setProblem(wrong);
          setIsSending(false);
        });
    },
  };
}
