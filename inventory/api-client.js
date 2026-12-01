import { auth } from "../auth-common.js";

export async function preorderApi(action, payload = {}) {
    const user = auth?.currentUser;
    if (!user) throw new Error("Please sign in again.");

    const idToken = await user.getIdToken();
    const response = await fetch("/api/preorders", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${idToken}`
        },
        body: JSON.stringify({ action, ...payload })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(result.error || `Request failed (${response.status}).`);
    }
    return result;
}

export function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

export function formatDateTime(milliseconds) {
    if (!milliseconds) return "Not assigned";
    return new Date(milliseconds).toLocaleString([], {
        dateStyle: "medium",
        timeStyle: "short"
    });
}

export function money(value) {
    return new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP"
    }).format(Number(value || 0));
}
