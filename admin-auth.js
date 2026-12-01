import { protectPage, logout } from "./auth-common.js";
protectPage(["admin"], (user) => {
    const names = (user.displayName || "").trim().split(/\s+/);
    const first = names.shift() || "";
    const values = [first, user.email || "", names.join(" "), "Not set"];
    document.querySelectorAll(".profile-grid .value").forEach((el, i) => { el.textContent = values[i] || ""; });
    document.querySelectorAll(".user-avatar").forEach(el => { el.src = user.photoURL || "logo.png"; });
});
document.getElementById("admin-logout")?.addEventListener("click", () => logout().catch(console.error));
