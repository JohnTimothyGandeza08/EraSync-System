import { auth } from "../auth-common.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { escapeHtml, money, formatDateTime } from "./api-client.js";
import {
    approveOrder,
    completeOrder,
    deactivateUniform as deactivateUniformRecord,
    getAdminDashboard,
    rejectOrder,
    saveUniform
} from "./inventory.js";
import { normalizeCapacity } from "./capacity-service.js";

const tbody = document.querySelector(".order-table tbody");
const inventoryGrid = document.querySelector(".inventory-grid");
const inventoryPanel = document.querySelector(".inventory-glass-panel");
let dashboardData = { orders: [], uniforms: [], capacity: null };

function message(text, isError = false) {
    let el = document.getElementById("inventory-admin-message");
    if (!el) {
        el = document.createElement("p");
        el.id = "inventory-admin-message";
        el.style.cssText = "padding:10px 14px;border-radius:8px;margin:12px 0;";
        document.querySelector(".admin-dashboard-container")?.prepend(el);
    }
    el.textContent = text;
    el.style.background = isError ? "#fee2e2" : "#dcfce7";
    el.style.color = isError ? "#991b1b" : "#166534";
}

function updateSummary() {
    const pending = dashboardData.orders.filter(o => o.status === "Pending").length;
    const today = new Date().toDateString();
    const todayCount = dashboardData.orders.filter(o =>
        o.timestampMs && new Date(o.timestampMs).toDateString() === today
    ).length;
    const lowStock = dashboardData.uniforms.filter(u =>
        u.active && u.requestableQuantity <= 5
    ).length;

    const values = document.querySelectorAll(".summary-card .summary-value");
    if (values[0]) values[0].textContent = pending;
    if (values[1]) values[1].textContent = lowStock;
    if (values[3]) values[3].textContent = todayCount;

    const capacity = normalizeCapacity(dashboardData.capacity);
    let box = document.getElementById("preorder-capacity-panel");
    if (!box) {
        box = document.createElement("section");
        box.id = "preorder-capacity-panel";
        box.style.cssText = "padding:18px;margin:18px 0;border-radius:12px;background:#fff;";
        document.querySelector(".admin-dashboard-container")?.prepend(box);
    }
    if (!capacity) {
        box.textContent = "Pre-order capacity is not initialized. Create systemConfig/preorderCapacity in Firestore.";
    } else {
        const count = capacity.activeCount;
        box.innerHTML = `<strong>Pre-order capacity: ${count} / ${capacity.capacity} active requests</strong>
            <div style="height:10px;background:#e5e7eb;border-radius:20px;margin-top:10px;overflow:hidden">
              <div style="height:10px;width:${capacity.percentage}%;background:#16a34a"></div>
            </div>
            <small>Pending + Approved requests count toward the limit.</small>`;
    }
}

function renderOrders() {
    if (!tbody) return;
    const filter = document.getElementById("trackerFilter")?.value || "All Item";
    const orders = dashboardData.orders.filter(order =>
        filter === "All Item" || order.itemName === filter
    );

    tbody.innerHTML = orders.map(order => {
        let actions = "";
        if (order.status === "Pending") {
            actions = `<button data-action="approve" data-id="${escapeHtml(order.id)}">Approve & Schedule</button>
                       <button data-action="reject" data-id="${escapeHtml(order.id)}">Reject</button>`;
        } else if (order.status === "Approved") {
            actions = `<button data-action="complete" data-id="${escapeHtml(order.id)}">Mark Collected</button>
                       <button data-action="reject" data-id="${escapeHtml(order.id)}">Cancel / Reject</button>`;
        } else {
            actions = `<span>—</span>`;
        }

        return `<tr>
            <td class="text-cyan">#${escapeHtml(order.orderID)}</td>
            <td class="text-white">${escapeHtml(order.studentName)}</td>
            <td class="text-gray">${escapeHtml(order.itemName)}</td>
            <td class="text-gray">${escapeHtml(order.size)}</td>
            <td class="text-white">${order.quantity}</td>
            <td><span class="status-badge">${escapeHtml(order.status)}</span>
                ${order.pickupDateTimeMs ? `<br><small>${formatDateTime(order.pickupDateTimeMs)}</small>` : ""}
            </td>
            <td><div class="action-buttons">${actions}</div></td>
        </tr>`;
    }).join("") || `<tr><td colspan="7">No pre-order requests found.</td></tr>`;

    tbody.querySelectorAll("button[data-action]").forEach(button => {
        button.addEventListener("click", () => handleOrderAction(button.dataset.action, button.dataset.id));
    });
}

function renderInventory() {
    if (!inventoryGrid) return;
    const items = dashboardData.uniforms.filter(u => u.active);
    inventoryGrid.innerHTML = items.map(item => `
        <article class="admin-product-card" style="padding:14px;">
            <div class="admin-prod-image">
                <img src="${escapeHtml(item.imagePath || "assets/male-uniform.svg")}" alt="${escapeHtml(item.itemName)}">
            </div>
            <div class="admin-prod-info">
                <h3>${escapeHtml(item.itemName)}</h3>
                <p class="admin-category">${escapeHtml(item.category)} · Size ${escapeHtml(item.size)}</p>
                <p>Price: ${money(item.price)}</p>
                <p>Physical stock: ${item.availableQuantity}</p>
                <p>Reserved: ${item.reservedQuantity}</p>
                <p>Available to request: ${item.requestableQuantity}</p>
                <button data-edit-uniform="${escapeHtml(item.id)}">Edit</button>
                <button data-deactivate-uniform="${escapeHtml(item.id)}">Deactivate</button>
            </div>
        </article>
    `).join("") || "<p>No active uniforms. Use Add Uniform to create one.</p>";

    inventoryGrid.querySelectorAll("[data-edit-uniform]").forEach(btn => {
        btn.addEventListener("click", () => editUniform(btn.dataset.editUniform));
    });
    inventoryGrid.querySelectorAll("[data-deactivate-uniform]").forEach(btn => {
        btn.addEventListener("click", () => deactivateUniform(btn.dataset.deactivateUniform));
    });

    let addButton = document.getElementById("add-uniform-api-button");
    if (!addButton) {
        addButton = document.createElement("button");
        addButton.id = "add-uniform-api-button";
        addButton.textContent = "Add Uniform";
        addButton.style.cssText = "margin:16px;padding:10px 16px;";
        inventoryPanel?.append(addButton);
        addButton.addEventListener("click", addUniform);
    }
}

async function handleOrderAction(action, orderId) {
    try {
        if (action === "approve") {
            const localValue = prompt("Enter pickup date and time (YYYY-MM-DDTHH:mm), e.g. 2026-12-10T10:30");
            if (!localValue) return;
            const date = new Date(localValue);
            if (Number.isNaN(date.getTime())) throw new Error("Invalid pickup date and time.");
            const note = prompt("Optional admin note:", "") || "";
            await approveOrder(orderId, date.toISOString(), note);
            message("Order approved and stock reserved.");
        } else if (action === "reject") {
            const note = prompt("Reason / admin note (optional):", "") || "";
            if (!confirm("Reject or cancel this request?")) return;
            await rejectOrder(orderId, note);
            message("Request rejected and any reservation released.");
        } else if (action === "complete") {
            if (!confirm("Confirm that the student collected the uniform onsite? This deducts physical stock.")) return;
            await completeOrder(orderId);
            message("Order marked as collected. Physical stock deducted.");
        }
        await refreshDashboard();
    } catch (error) {
        message(error.message, true);
    }
}

async function addUniform() {
    try {
        const itemName = prompt("Uniform/item name:");
        if (!itemName) return;
        const category = prompt("Category (e.g. College):");
        if (!category) return;
        const size = prompt("Size (e.g. Small, Medium, Large):");
        if (!size) return;
        const price = Number(prompt("Price in PHP:", "0"));
        const availableQuantity = Number(prompt("Physical stock quantity:", "0"));
        const imagePath = prompt("Image path (optional, e.g. assets/female-uniform.svg):", "") || "";
        await saveUniform({ itemName, category, size, price, availableQuantity, imagePath });
        message("Uniform added.");
        await refreshDashboard();
    } catch (error) {
        message(error.message, true);
    }
}

async function editUniform(id) {
    const item = dashboardData.uniforms.find(u => u.id === id);
    if (!item) return;
    try {
        const itemName = prompt("Item name:", item.itemName);
        if (!itemName) return;
        const category = prompt("Category:", item.category);
        if (!category) return;
        const size = prompt("Size:", item.size);
        if (!size) return;
        const price = Number(prompt("Price:", String(item.price)));
        const availableQuantity = Number(prompt(`Physical stock (must be at least ${item.reservedQuantity} reserved):`, String(item.availableQuantity)));
        await saveUniform({
            uniformId: id, itemName, category, size, price, availableQuantity
        });
        message("Uniform updated.");
        await refreshDashboard();
    } catch (error) {
        message(error.message, true);
    }
}

async function deactivateUniform(id) {
    if (!confirm("Deactivate this uniform? It will no longer appear to students.")) return;
    try {
        await deactivateUniformRecord(id);
        message("Uniform deactivated.");
        await refreshDashboard();
    } catch (error) {
        message(error.message, true);
    }
}

async function refreshDashboard() {
    const result = await getAdminDashboard();
    dashboardData = result;
    updateSummary();
    renderOrders();
    renderInventory();
    const filter = document.getElementById("trackerFilter");
    if (filter) {
        const current = filter.value;
        const names = [...new Set(dashboardData.orders.map(o => o.itemName))];
        filter.innerHTML = `<option>All Item</option>` + names.map(name =>
            `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`
        ).join("");
        filter.value = names.includes(current) ? current : "All Item";
    }
}

document.querySelector(".create-item-btn")?.addEventListener("click", addUniform);

document.getElementById("trackerFilter")?.addEventListener("change", renderOrders);

onAuthStateChanged(auth, async user => {
    if (!user) return;
    try {
        await refreshDashboard();
    } catch (error) {
        message(error.message, true);
    }
});
