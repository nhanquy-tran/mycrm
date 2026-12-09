import { useEffect, useState } from "react";
import { PRODUCT_NAME } from "@mycrm/shared";

export type Fetcher = (url: string) => Promise<{ ok: boolean }>;

export function App({ fetcher = fetch }: { fetcher?: Fetcher }) {
  const [api, setApi] = useState<"checking" | "up" | "down">("checking");
  useEffect(() => {
    fetcher("/api/readyz")
      .then((r) => setApi(r.ok ? "up" : "down"))
      .catch(() => setApi("down"));
  }, [fetcher]);
  return (
    <main>
      <h1>{PRODUCT_NAME}</h1>
      <p role="status">API: {api}</p>
    </main>
  );
}
