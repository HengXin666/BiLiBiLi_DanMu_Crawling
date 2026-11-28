import { useEffect, useState } from "react";
export function useHashRoute(): string[] {
  const get = () => (location.hash.replace(/^#\/?/, "") || "").split("/").filter(Boolean);
  const [r, setR] = useState(get);
  useEffect(() => {
    const on = () => setR(get());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return r;
}
export const go = (path: string) => {
  location.hash = `#/${path.replace(/^\//, "")}`;
};
