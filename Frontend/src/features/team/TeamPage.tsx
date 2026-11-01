import { Copy, UserPlus } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Alert, Badge, Button, Field, Input, Modal, Select, Spinner, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, titleCase } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

type Member = { user_id: string; email: string; full_name: string; role: string; joined_at: string };
type Invite = { id: string; email: string; role: string; expires_at: string; token?: string };
const ROLES = ["owner", "admin", "agronomist", "operator", "viewer"];
const ROLE_DESC: Record<string, string> = {
  owner: "Everything incl. billing and owners", admin: "Manage members, billing and all data", agronomist: "Fields, analyses, prescriptions, sampling, trials",
  operator: "Field work: operations, notes, sample collection", viewer: "Read-only access",
};

export default function TeamPage() {
  const { can, me, org, reload } = useAuth();
  const toast = useToast();
  const members = useApi<Member[]>("/orgs/current/members");
  const invites = useApi<Invite[]>(can("members:manage") ? "/orgs/current/invitations" : null);
  const [inviting, setInviting] = useState(false);
  const [created, setCreated] = useState<Invite | null>(null);
  const [params] = useSearchParams();
  const [accept, setAccept] = useState(params.get("invite") ?? "");

  const setRole = async (m: Member, role: string) => {
    try { await api(`/orgs/current/members/${m.user_id}`, { method: "PATCH", body: { role } }); members.reload(); } catch (e) { toast(errorMessage(e), true); }
  };
  const remove = async (m: Member) => {
    if (!confirm(`Remove ${m.email} from ${org?.org_name}?`)) return;
    try { await api(`/orgs/current/members/${m.user_id}`, { method: "DELETE" }); members.reload(); if (m.user_id === me?.user.id) reload(); } catch (e) { toast(errorMessage(e), true); }
  };
  const join = async () => {
    try { await api("/invitations/accept", { body: { token: accept.trim() } }); toast("Joined organization"); setAccept(""); reload(); } catch (e) { toast(errorMessage(e), true); }
  };

  const link = created?.token ? `${location.origin}/team?invite=${created.token}` : "";
  return (
    <div className="page">
      <div className="row between wrap">
        <div><h1>Team</h1><p className="muted">Members of {org?.org_name} and their roles.</p></div>
        {can("members:manage") && <Button variant="primary" icon={<UserPlus size={16} />} onClick={() => setInviting(true)}>Invite</Button>}
      </div>
      {members.loading ? <Spinner /> : (
        <div className="card">
          <div className="card-head"><h3>Members</h3><span className="subtle">{members.data?.length ?? 0} total</span></div>
          <div className="table-wrap" style={{ marginTop: 16 }}><table className="table">
          <thead><tr><th>Member</th><th>Role</th><th>Joined</th><th></th></tr></thead>
          <tbody>{members.data?.map((m) => (
            <tr key={m.user_id}>
              <td><b>{m.full_name || m.email}</b><div className="subtle">{m.email}</div></td>
              <td>{can("members:manage") && m.user_id !== me?.user.id
                ? <Select style={{ width: 160 }} value={m.role} onChange={(e) => setRole(m, e.target.value)} options={ROLES.map((r) => ({ value: r, label: titleCase(r) }))} />
                : <Badge tone="navy">{titleCase(m.role)}</Badge>}</td>
              <td>{date(m.joined_at)}</td>
              <td>{(can("members:manage") || m.user_id === me?.user.id) && <Button size="sm" variant="ghost" onClick={() => remove(m)}>{m.user_id === me?.user.id ? "Leave" : "Remove"}</Button>}</td>
            </tr>))}</tbody>
        </table></div>
        </div>
      )}
      {!!invites.data?.length && (
        <div className="card col gap-3">
          <div className="card-head"><h3>Pending invitations</h3></div>
          {invites.data.map((i) => <div key={i.id} className="row between"><span>{i.email} · {titleCase(i.role)}</span><span className="row"><span className="subtle">expires {date(i.expires_at)}</span><Button size="sm" variant="ghost" onClick={async () => { try { await api(`/orgs/current/invitations/${i.id}`, { method: "DELETE" }); invites.reload(); } catch (e) { toast(errorMessage(e), true); } }}>Revoke</Button></span></div>)}
        </div>
      )}
      <div className="card col gap-3">
        <div className="card-head"><h3>Join another organization</h3></div>
        <p className="subtle">Paste the invitation code you received. It must have been issued to {me?.user.email}.</p>
        <div className="row"><Input value={accept} onChange={(e) => setAccept(e.target.value)} placeholder="Invitation code" /><Button disabled={!accept} onClick={join}>Join</Button></div>
      </div>
      <div className="card col gap-2">
        <div className="card-head"><h3>Roles</h3></div>
        {ROLES.map((r) => <div key={r} className="row"><Badge tone="navy">{titleCase(r)}</Badge><span className="subtle">{ROLE_DESC[r]}</span></div>)}
      </div>

      {inviting && <InviteModal onClose={() => setInviting(false)} onCreated={(i) => { setInviting(false); setCreated(i); invites.reload(); }} />}
      {created && (
        <Modal title="Invitation created" onClose={() => setCreated(null)}>
          <Alert tone="info">Share this code with {created.email} — it is shown only once and expires in 7 days. They sign up or sign in with that email, then paste it on the Team page.</Alert>
          <div className="row"><Input readOnly value={created.token} /><Button icon={<Copy size={14} />} onClick={() => { navigator.clipboard.writeText(created.token!); toast("Copied"); }}>Copy</Button></div>
          <p className="subtle mono" style={{ wordBreak: "break-all" }}>{link}</p>
        </Modal>
      )}
    </div>
  );
}

function InviteModal({ onClose, onCreated }: { onClose: () => void; onCreated: (i: Invite) => void }) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("agronomist");
  const save = async () => {
    try { onCreated(await api<Invite>("/orgs/current/invitations", { body: { email, role } })); } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title="Invite member" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!email} onClick={save}>Create invitation</Button></>}>
      <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Role" hint={ROLE_DESC[role]}><Select value={role} onChange={(e) => setRole(e.target.value)} options={ROLES.map((r) => ({ value: r, label: titleCase(r) }))} /></Field>
    </Modal>
  );
}
