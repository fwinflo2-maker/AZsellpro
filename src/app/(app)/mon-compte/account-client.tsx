"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, KeyRound, Lock, ShieldCheck, Trash2 } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { Spinner } from "@/components/spinner";
import { UserAvatar } from "@/components/user-avatar";
import { fileToResizedDataUri } from "@/lib/image-resize";
import { changeOwnPasswordAction } from "@/app/changer-mot-de-passe/actions";
import { saveMyAvatarAction, saveMyProfileAction } from "./actions";
import { IdentityForm } from "./identity-form";

interface AccountUser {
  name: string; email: string; phone: string; role: string; agencies: string;
  lastLoginAt: string; passwordChangedAt: string; totpEnabled: boolean;
}

type Msg = { tone: "ok" | "err"; text: string } | null;

function Flash({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return <p className={msg.tone === "ok" ? "form-success" : "form-error"} role={msg.tone === "ok" ? "status" : "alert"}>{msg.text}</p>;
}

export function AccountClient({ user, avatar, policyHint, canEditIdentity }: { user: AccountUser; avatar: string | null; policyHint: string; canEditIdentity: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState(avatar);
  const [phone, setPhone] = useState(user.phone);
  const [pwd, setPwd] = useState({ current: "", password: "", confirm: "" });
  const [photoMsg, setPhotoMsg] = useState<Msg>(null);
  const [infoMsg, setInfoMsg] = useState<Msg>(null);
  const [pwdMsg, setPwdMsg] = useState<Msg>(null);
  const [pending, startTransition] = useTransition();

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPhotoMsg(null);
    try {
      const uri = await fileToResizedDataUri(file, { maxW: 256, maxH: 256, square: true, type: "image/jpeg", quality: 0.85 });
      startTransition(async () => {
        const res = await saveMyAvatarAction(uri);
        if (!res.ok) { setPhotoMsg({ tone: "err", text: res.error ?? "Erreur." }); return; }
        setPhoto(uri);
        setPhotoMsg({ tone: "ok", text: res.message ?? "Photo enregistrée." });
        router.refresh();
      });
    } catch (err) {
      setPhotoMsg({ tone: "err", text: err instanceof Error ? err.message : "Image illisible." });
    }
  }

  function removePhoto() {
    startTransition(async () => {
      const res = await saveMyAvatarAction(null);
      if (res.ok) { setPhoto(null); setPhotoMsg({ tone: "ok", text: "Photo retirée." }); router.refresh(); }
      else setPhotoMsg({ tone: "err", text: res.error ?? "Erreur." });
    });
  }

  function saveInfo(e: React.FormEvent) {
    e.preventDefault();
    setInfoMsg(null);
    startTransition(async () => {
      const res = await saveMyProfileAction({ phone });
      setInfoMsg(res.ok ? { tone: "ok", text: res.message ?? "Enregistré." } : { tone: "err", text: res.error ?? "Erreur." });
    });
  }

  function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdMsg(null);
    startTransition(async () => {
      const res = await changeOwnPasswordAction(pwd);
      if (!res.ok) { setPwdMsg({ tone: "err", text: res.error ?? "Erreur." }); return; }
      setPwd({ current: "", password: "", confirm: "" });
      setPwdMsg({ tone: "ok", text: "Mot de passe modifié. Vos autres sessions ont été fermées." });
    });
  }

  return (
    <div className="account-grid">
      {canEditIdentity && <IdentityForm name={user.name} login={user.email} />}
      <section className="card account-id">
        <div className="account-photo">
          <UserAvatar name={user.name} src={photo} size={112} />
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onPhoto} />
          <button type="button" className="account-photo-btn" onClick={() => fileRef.current?.click()} disabled={pending} aria-label="Changer la photo" title="Changer la photo">
            {pending ? <Spinner size={14} /> : <Camera size={15} />}
          </button>
        </div>
        <h2>{user.name}</h2>
        <p className="cell-muted">{user.role}</p>
        <div className="brand-actions" style={{ justifyContent: "center" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()} disabled={pending}><Camera size={13} /> {photo ? "Changer la photo" : "Ajouter une photo"}</button>
          {photo && <button type="button" className="btn btn-secondary btn-sm" style={{ color: "var(--red)" }} onClick={removePhoto} disabled={pending}><Trash2 size={13} /> Retirer</button>}
        </div>
        <Flash msg={photoMsg} />
        <dl className="account-facts">
          <div><dt>Agence(s)</dt><dd>{user.agencies}</dd></div>
          <div><dt>Dernière connexion</dt><dd>{user.lastLoginAt}</dd></div>
          <div><dt>Mot de passe modifié le</dt><dd>{user.passwordChangedAt}</dd></div>
          <div><dt>Double authentification</dt><dd>{user.totpEnabled ? "Activée" : "Non activée"}</dd></div>
        </dl>
      </section>

      <div className="page-stack" style={{ gap: 16 }}>
        <section className="card">
          <header className="card-head"><div><h2>Mes informations</h2><p>Le nom et l&apos;identifiant de connexion ne peuvent être modifiés que par l&apos;administrateur.</p></div></header>
          <form className="card-body form-grid-2" onSubmit={saveInfo}>
            <label className="field"><span><Lock size={11} /> Nom affiché</span><input value={user.name} readOnly disabled /></label>
            <label className="field"><span><Lock size={11} /> Identifiant de connexion</span><input value={user.email} readOnly disabled /></label>
            <label className="field"><span>Téléphone</span><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+242 06 000 00 00" inputMode="tel" /></label>
            <div className="field" style={{ justifyContent: "flex-end" }}>
              <button className="btn btn-primary btn-sm" disabled={pending}>Enregistrer</button>
            </div>
            <div style={{ gridColumn: "1 / -1" }}><Flash msg={infoMsg} /></div>
          </form>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Changer mon mot de passe</h2><p>{policyHint}</p></div></header>
          <form className="card-body form-grid-2" onSubmit={savePassword}>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Mot de passe actuel</span>
              <PasswordInput required autoComplete="current-password" value={pwd.current} onChange={(e) => setPwd({ ...pwd, current: e.target.value })} /></label>
            <label className="field"><span>Nouveau mot de passe</span>
              <PasswordInput required autoComplete="new-password" value={pwd.password} onChange={(e) => setPwd({ ...pwd, password: e.target.value })} /></label>
            <label className="field"><span>Confirmation</span>
              <PasswordInput required autoComplete="new-password" value={pwd.confirm} onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })} /></label>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button className="btn btn-primary btn-sm" disabled={pending}><KeyRound size={13} /> Modifier le mot de passe</button>
              <Link href="/securite" className="btn btn-secondary btn-sm"><ShieldCheck size={13} /> Double authentification &amp; sessions</Link>
            </div>
            <div style={{ gridColumn: "1 / -1" }}><Flash msg={pwdMsg} /></div>
          </form>
        </section>
      </div>
    </div>
  );
}
