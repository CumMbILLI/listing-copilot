import { useEffect, useState } from "react";

/** Formats a timestamp in the merchant's own time zone (after mount, to avoid SSR mismatches). */
export function LocalTime({ iso }: { iso: string }) {
  const [label, setLabel] = useState(iso.slice(0, 16).replace("T", " "));
  useEffect(() => {
    setLabel(
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)),
    );
  }, [iso]);
  return <time dateTime={iso}>{label}</time>;
}
