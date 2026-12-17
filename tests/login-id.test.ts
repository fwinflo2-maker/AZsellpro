import { loginError, normalizeLogin, usernameError } from "@/lib/login-id";
import { validateUserDraft } from "@/lib/permissions";

let failures = 0;
function check(name: string, condition: boolean) {
  if (condition) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

console.log("Identifiants de connexion");
check("un pseudo simple est accepté", usernameError("jean.mbemba") === null);
check("un pseudo avec espaces est normalisé", normalizeLogin("  Jean   Mbemba ") === "jean mbemba" && usernameError("Jean Mbemba") === null);
check("une adresse e-mail est refusée comme nouveau pseudo", usernameError("jean@example.com") !== null);
check("un identifiant e-mail existant reste valide", loginError("jean@example.com") === null);
check("un pseudo reste valide comme identifiant historique", loginError("caisse1") === null);
check("un pseudo trop court est refusé", usernameError("ab") !== null);
const accountDraft = { name: "Jean Mbemba", email: "jean@example.com", password: "temporary-password", roleId: "role", agencyIds: [] };
check("un nouveau compte refuse une adresse e-mail", validateUserDraft(accountDraft, { requirePassword: true, requireUsername: true }).some((error) => error.field === "email"));
check("un compte existant peut conserver son e-mail", validateUserDraft({ ...accountDraft, password: "" }, { requirePassword: false }).length === 0);

console.log(failures === 0 ? "\nTous les tests identifiant passent ✔" : `\n${failures} test(s) en échec ✘`);
process.exit(failures === 0 ? 0 : 1);
