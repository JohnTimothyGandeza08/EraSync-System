import { auth } from "../auth-common.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { escapeHtml, money, formatDateTime } from "./api-client.js";
import { listMyPreorders, listUniforms, submitPreorder } from "./pre-order.js";

const list = document.querySelector(".preorder-list");
const proceedButton = document.querySelector(".proceed-btn");
const main = document.querySelector(".preorder-container");

let catalog = [];

function showMessage(message, type = "info") {
    let box = document.getElementById("preorder-message");
    if (!box) {
        box = document.createElement("div");
        box.id = "preorder-message";
        box.style.cssText = "padding:12px 16px;border-radius:10px;margin:14px 0;font-weight:600;";
        main?.prepend(box);
    }
    box.textContent = message;
    box.style.background = type === "error" ? "#fee2e2" : "#dcfce7";
    box.style.color = type === "error" ? "#991b1b" : "#166534";
}

function renderCatalog() {
    if (!list) return;
    if (!catalog.length) {
        list.innerHTML = "<p>No uniforms are currently available for pre-order.</p>";
        return;
    }

    list.innerHTML = catalog.map(item => `
        <article class="preorder-card" data-uniform-id="${escapeHtml(item.id)}">
            <div class="preorder-image">
                <img src="${escapeHtml(item.imagePath || "assets/male-uniform.svg")}" alt="${escapeHtml(item.itemName)}">
            </div>
            <div class="preorder-info">
                <h3>${escapeHtml(item.itemName)}</h3>
                <p class="category">Category: ${escapeHtml(item.category)}</p>
                <div class="preorder-details">
                    <div class="detail-row"><span class="label">Price:</span><span class="price">${money(item.price)}</span></div>
                    <div class="detail-row"><span class="label">Size:</span><strong>${escapeHtml(item.size)}</strong></div>
                    <div class="detail-row"><span class="label">Available to request:</span><strong>${item.requestableQuantity}</strong></div>
                    <div class="detail-row">
                        <span class="label">Quantity:</span>
                        <input type="number" value="1" min="1" max="${Math.max(1, item.requestableQuantity)}"
                               class="small-input" aria-label="Quantity for ${escapeHtml(item.itemName)}"
                               ${item.requestableQuantity < 1 ? "disabled" : ""}>
                    </div>
                </div>
                <button class="confirm-preorder-btn" data-submit-order ${item.requestableQuantity < 1 ? "disabled" : ""}>
                    ${item.requestableQuantity < 1 ? "Currently unavailable" : "Submit Pre-Order"}
                </button>
            </div>
        </article>
    `).join("");

    list.querySelectorAll("[data-submit-order]").forEach(button => {
        button.addEventListener("click", async () => {
            const card = button.closest("[data-uniform-id]");
            const quantityInput = card.querySelector("input[type=number]");
            const quantity = Number(quantityInput.value);
            const uniformId = card.dataset.uniformId;

            if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
                showMessage("Enter a whole-number quantity from 1 to 20.", "error");
                return;
            }

            button.disabled = true;
            button.textContent = "Submitting...";
            try {
                const result = await submitPreorder(uniformId, quantity);
                showMessage(result.message || "Waiting for approval of your request.");
                await loadMyOrders();
            } catch (error) {
                showMessage(error.message, "error");
            } finally {
                button.disabled = false;
                button.textContent = "Submit Pre-Order";
            }
        });
    });
}

async function loadCatalog() {
    const result = await listUniforms();
    catalog = result.uniforms || [];
    renderCatalog();
}

async function loadMyOrders() {
    let section = document.getElementById("my-preorders");
    if (!section) {
        section = document.createElement("section");
        section.id = "my-preorders";
        section.className = "my-preorders-section";
        section.innerHTML = `
            <header class="my-preorders-header">
                <div>
                    <p class="my-preorders-eyebrow">ORDER TRACKER</p>
                    <h2>My Pre-Orders</h2>
                    <p class="my-preorders-description">Review your requests and their latest status.</p>
                </div>
                <span class="my-preorders-count" id="my-orders-count">0 orders</span>
            </header>
            <p class="my-orders-empty" id="my-orders-empty">Your submitted requests will appear here.</p>
            <div class="my-orders-list" id="my-orders-list"></div>`;
        main?.append(section);
    }

    const result = await listMyPreorders();
    const orders = result.orders || [];
    const target = section.querySelector("#my-orders-list");
    const empty = section.querySelector("#my-orders-empty");
    const count = section.querySelector("#my-orders-count");

    count.textContent = `${orders.length} ${orders.length === 1 ? "order" : "orders"}`;

    if (!orders.length) {
        empty.hidden = false;
        target.innerHTML = "";
        return;
    }

    empty.hidden = true;
    target.innerHTML = orders.map(order => {
        const statusText = order.status === "Pending"
            ? "Waiting for approval of your request."
            : order.status === "Approved"
                ? `Approved. Pickup schedule: ${formatDateTime(order.pickupDateTimeMs)}`
                : order.status === "Rejected"
                    ? `Request rejected.${order.adminNote ? " Note: " + escapeHtml(order.adminNote) : ""}`
                    : "Collected onsite. Your order is completed.";
        const statusClass = order.status === "Pending"
            ? "pending"
            : order.status === "Approved"
                ? "approved"
                : order.status === "Rejected"
                    ? "rejected"
                    : "collected";

        return `<article class="my-order-card">
            <div class="my-order-top">
                <div class="my-order-heading">
                    <h3>${escapeHtml(order.itemName)} <span>— ${escapeHtml(order.size)}</span></h3>
                    <p class="my-order-number">Order <strong>${escapeHtml(order.orderID)}</strong></p>
                </div>
                <span class="my-order-status ${statusClass}">${escapeHtml(order.status)}</span>
            </div>
            <div class="my-order-details">
                <div class="my-order-detail">
                    <span>Quantity</span>
                    <strong>${order.quantity}</strong>
                </div>
                <div class="my-order-detail">
                    <span>Price per item</span>
                    <strong>${money(order.price)}</strong>
                </div>
            </div>
            <p class="my-order-message ${statusClass}">${statusText}</p>
            <p class="my-order-submitted">Submitted <time>${formatDateTime(order.timestampMs)}</time></p>
        </article>`;
    }).join("");
}

onAuthStateChanged(auth, async user => {
    if (!user) return;
    try {
        await loadCatalog();
        await loadMyOrders();
    } catch (error) {
        showMessage(error.message, "error");
    }
});

if (proceedButton) {
    proceedButton.addEventListener("click", () => {
        document.getElementById("my-preorders")?.scrollIntoView({ behavior: "smooth" });
    });
}
