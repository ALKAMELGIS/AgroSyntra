import { Lock } from "lucide-react";
import { Link } from "react-router-dom";
import { inStoreApp } from "@/lib/storeApp";

/** Shown instead of an action the organisation's plan does not include: what it is part of, and where to upgrade —
 *  rather than a button that only answers "not included in your plan" after it is pressed. */
export function PlanGate({ plan }: { plan: string }) {
  return (
    <div className="plan-gate">
      <span className="plan-gate-t"><Lock size={14} aria-hidden /> <span>{`Included in the ${plan} plan`}</span></span>
      {!inStoreApp() && <Link className="btn btn-primary" to="/billing">See plans</Link>}
    </div>
  );
}
