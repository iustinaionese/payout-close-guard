// Hash routing without a router library: #/overview, #/queue, #/case/<id>, ...

import { useEffect, useState } from "react";

export type Route =
  | { page: "overview" }
  | { page: "queue" }
  | { page: "case"; id: string }
  | { page: "guard" }
  | { page: "tieout" }
  | { page: "scorecard" }
  | { page: "audit" }
  | { page: "about" }
  | { page: "missing"; path: string };

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  const [head = "", ...rest] = path.split("/");
  switch (head) {
    case "":
    case "overview":
      return { page: "overview" };
    case "queue":
      return { page: "queue" };
    case "case": {
      const id = rest.join("/");
      if (!id) return { page: "queue" };
      try {
        return { page: "case", id: decodeURIComponent(id) };
      } catch {
        return { page: "case", id };
      }
    }
    case "guard":
    case "tieout":
    case "scorecard":
    case "audit":
    case "about":
      return { page: head };
    default:
      return { page: "missing", path };
  }
}

export function useRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return parseHash(hash);
}

export const caseHref = (id: string) => `#/case/${encodeURIComponent(id)}`;

export function go(hash: string): void {
  if (window.location.hash !== hash) window.location.hash = hash;
}
