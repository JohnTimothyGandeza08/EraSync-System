import { protectPage, logout } from "./auth-common.js";
protectPage(["user"], (user) => {
    const names = (user.displayName || "").trim().split(/\s+/);
    const first = names.shift() || "";
    const last = names.join(" ");
    const values = [first, user.email || "", last, "Not set"];
    document.querySelectorAll(".profile-grid .value").forEach((el, i) => { el.textContent = values[i] || ""; });
    const fields = document.querySelectorAll(".modal-inputs input");
    [first, last, user.email || "", ""].forEach((v,i) => { if(fields[i]) fields[i].value = v; });
    document.querySelectorAll(".user-avatar").forEach(el => { if(user.photoURL) el.src = user.photoURL; else el.src = "logo.png"; });
});
document.getElementById("student-logout")?.addEventListener("click", () => logout().catch(console.error));
