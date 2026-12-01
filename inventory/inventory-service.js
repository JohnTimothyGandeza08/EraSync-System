import { preorderApi } from "./api-client.js";

export function listUniforms() {
    return preorderApi("listCatalog");
}

export function submitPreorder(uniformId, quantity) {
    return preorderApi("submitOrder", { uniformId, quantity });
}

export function listMyPreorders() {
    return preorderApi("myOrders");
}

export function getAdminDashboard() {
    return preorderApi("adminDashboard");
}

export function approveOrder(orderId, pickupDateTime, adminNote = "") {
    return preorderApi("approveOrder", { orderId, pickupDateTime, adminNote });
}

export function rejectOrder(orderId, adminNote = "") {
    return preorderApi("rejectOrder", { orderId, adminNote });
}

export function completeOrder(orderId) {
    return preorderApi("completeOrder", { orderId });
}

export function saveUniform(uniform) {
    return preorderApi("saveUniform", uniform);
}

export function deactivateUniform(uniformId) {
    return preorderApi("deactivateUniform", { uniformId });
}