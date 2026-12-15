// Practice's key list, shown with ?: the keys as they're bound now (features/shortcuts), and the way to change them.
import { Link } from "react-router";
import { keyFor, keyHelp } from "@/features/shortcuts/shortcuts";
import { useBindings } from "@/features/shortcuts/useShortcuts";

export function KeysHelp({ onClose }: { onClose: () => void }) {
  const mine = useBindings();
  return (
    <section aria-label="Keyboard shortcuts" className="space-y-2 panel p-3 text-sm">
      <div className="flex items-center gap-2">
        <h2 className="font-medium">Keyboard</h2>
        <Link to="/settings#shortcuts" className="ml-auto text-xs underline">
          Change keys
        </Link>
        <button type="button" onClick={onClose} className="text-xs underline">
          Close ({keyFor("help", mine)})
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {keyHelp(mine).map((g) => (
          <div key={g.title}>
            <h3 className="mb-1 text-xs font-medium text-muted">{g.title}</h3>
            <dl className="space-y-0.5">
              {g.rows.map((r) => (
                <div key={r.what} className="flex gap-2">
                  <dt className="w-28 shrink-0">
                    {r.keys.map((k, i) =>
                      k === "–" ? (
                        <span key={i}>–</span>
                      ) : (
                        <kbd key={i} className="mr-1 rounded border border-border px-1 font-mono text-xs">
                          {k}
                        </kbd>
                      ),
                    )}
                  </dt>
                  <dd className="text-muted">{r.what}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
