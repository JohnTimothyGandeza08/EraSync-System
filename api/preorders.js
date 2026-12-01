import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import {
    getFirestore,
    FieldValue,
    Timestamp
} from "firebase-admin/firestore";
import { randomUUID } from "node:crypto";

const REQUEST_CAPACITY = 75;
const SCHOOL_EMAIL = /^[^@]+@neu\.edu\.ph$/i;
const ACTIVE_ORDER_STATUSES = ["Pending", "Approved"];

function getAdminApp() {
    if (!getApps().length) {
        const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
        if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured.");
        initializeApp({ credential: cert(JSON.parse(raw)) });
    }
    return getApps()[0];
}

function send(res, status, payload) {
    return res.status(status).json(payload);
}

function asMillis(value) {
    return value && typeof value.toMillis === "function" ? value.toMillis() : null;
}

function getStockStatus(availableQuantity, reservedQuantity) {
    const requestableQuantity = Math.max(0, availableQuantity - reservedQuantity);
    if (requestableQuantity === 0) return "Out of Stock";
    if (requestableQuantity <= 5) return "Low Stock";
    return "Available";
}

function getActiveOrdersQuery(ordersRef) {
    return ordersRef.where("status", "in", ACTIVE_ORDER_STATUSES);
}

function serializeOrder(snapshot) {
    const d = snapshot.data();
    return {
        id: snapshot.id,
        orderID: d.orderID || snapshot.id,
        studentUID: d.studentUID,
        studentName: d.studentName || "",
        studentEmail: d.studentEmail || "",
        uniformId: d.uniformId || "",
        itemName: d.itemName || "",
        size: d.size || "",
        quantity: d.quantity || 0,
        price: d.price || 0,
        status: d.status || "Pending",
        reserved: d.reserved === true,
        timestampMs: asMillis(d.timestamp),
        pickupDateTimeMs: asMillis(d.pickupDateTime),
        reviewedAtMs: asMillis(d.reviewedAt),
        completedAtMs: asMillis(d.completedAt),
        adminNote: d.adminNote || ""
    };
}

function serializeUniform(snapshot) {
    const d = snapshot.data();
    const availableQuantity = Number(d.availableQuantity || 0);
    const reservedQuantity = Number(d.reservedQuantity || 0);
    return {
        id: snapshot.id,
        itemName: d.itemName || "",
        category: d.category || "",
        size: d.size || "",
        price: Number(d.price || 0),
        availableQuantity,
        reservedQuantity,
        requestableQuantity: Math.max(0, availableQuantity - reservedQuantity),
        imagePath: d.imagePath || "",
        stockStatus: getStockStatus(availableQuantity, reservedQuantity),
        active: d.active !== false,
        updatedAtMs: asMillis(d.updatedAt)
    };
}

async function authenticate(req, db) {
    const header = req.headers.authorization || "";
    const bearer = header.match(/^Bearer\s+(.+)$/i);
    if (!bearer) {
        const error = new Error("Please sign in again.");
        error.status = 401;
        throw error;
    }

    let token;
    try {
        token = await getAuth().verifyIdToken(bearer[1], true);
    } catch {
        const error = new Error("Your login session is invalid. Please sign in again.");
        error.status = 401;
        throw error;
    }

    if (
        !token.email_verified ||
        !SCHOOL_EMAIL.test(token.email || "") ||
        token.firebase?.sign_in_provider !== "google.com"
    ) {
        const error = new Error("A verified NEU Google account is required.");
        error.status = 403;
        throw error;
    }

    const profileRef = db.doc(`users/${token.uid}`);
    const otpRef = db.doc(`otpSessions/${token.uid}`);
    const [profileSnap, otpSnap] = await Promise.all([
        profileRef.get(),
        otpRef.get()
    ]);

    const profile = profileSnap.data();
    const otp = otpSnap.data();

    if (
        !profileSnap.exists ||
        profile?.approved !== true ||
        !["user", "admin"].includes(profile?.role)
    ) {
        const error = new Error("Your ERASync account is not approved.");
        error.status = 403;
        throw error;
    }

    if (
        !otpSnap.exists ||
        otp?.authTime !== token.auth_time ||
        !otp?.verifiedUntil ||
        typeof otp.verifiedUntil.toMillis !== "function" ||
        otp.verifiedUntil.toMillis() <= Date.now()
    ) {
        const error = new Error("OTP verification is required. Please verify your account again.");
        error.status = 403;
        throw error;
    }

    return {
        uid: token.uid,
        email: token.email,
        displayName: profile.displayName || token.name || token.email,
        role: profile.role
    };
}

function requireAdmin(user) {
    if (user.role !== "admin") {
        const error = new Error("Administrator permission is required.");
        error.status = 403;
        throw error;
    }
}

function cleanText(value, label, max = 120) {
    if (typeof value !== "string") throw new Error(`${label} is required.`);
    const result = value.trim();
    if (!result || result.length > max) throw new Error(`${label} is invalid.`);
    return result;
}

function cleanQuantity(value) {
    const quantity = Number(value);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
        throw new Error("Quantity must be a whole number from 1 to 20.");
    }
    return quantity;
}

function cleanPrice(value) {
    const price = Number(value);
    if (!Number.isFinite(price) || price < 0 || price > 1000000) {
        throw new Error("Price is invalid.");
    }
    return Math.round(price * 100) / 100;
}

export default async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");

    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return send(res, 405, { error: "Use POST." });
    }

    try {
        getAdminApp();
        const db = getFirestore();
        const user = await authenticate(req, db);
        const body = req.body || {};
        const action = body.action;

        const capacityRef = db.doc("systemConfig/preorderCapacity");
        const ordersRef = db.collection("inventory-db");
        const uniformsRef = db.collection("uniforms");

        // Student and admin: read active uniform catalog.
        if (action === "listCatalog") {
            const snap = await uniformsRef.where("active", "==", true).get();
            return send(res, 200, {
                uniforms: snap.docs.map(serializeUniform)
            });
        }

        // Student: submit a Pending request. Capacity is incremented atomically.
        if (action === "submitOrder") {
            if (user.role !== "user") {
                return send(res, 403, { error: "Only student accounts can submit pre-orders." });
            }

            const uniformId = cleanText(body.uniformId, "Uniform");
            const quantity = cleanQuantity(body.quantity);
            const uniformRef = uniformsRef.doc(uniformId);
            const orderRef = ordersRef.doc();
            const orderID = `ERA-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`;

            const result = await db.runTransaction(async tx => {
                const [capacitySnap, uniformSnap, activeOrdersSnap] = await Promise.all([
                    tx.get(capacityRef),
                    tx.get(uniformRef),
                    tx.get(getActiveOrdersQuery(ordersRef))
                ]);

                if (!capacitySnap.exists) {
                    throw new Error("Setup required: create systemConfig/preorderCapacity with capacity 75 and activeCount 0.");
                }
                if (!uniformSnap.exists || uniformSnap.data().active === false) {
                    throw new Error("This uniform is no longer available.");
                }

                const capacity = capacitySnap.data();
                const activeCount = activeOrdersSnap.size;
                if (
                    Number(capacity.capacity) !== REQUEST_CAPACITY ||
                    !Number.isSafeInteger(activeCount) ||
                    activeCount < 0
                ) {
                    throw new Error("The pre-order capacity configuration is invalid. Contact the administrator.");
                }
                if (activeCount >= REQUEST_CAPACITY) {
                    const error = new Error("Pre-order capacity is full. Please try again later.");
                    error.status = 409;
                    throw error;
                }

                const uniform = uniformSnap.data();
                const available = Number(uniform.availableQuantity || 0);
                const reserved = Number(uniform.reservedQuantity || 0);
                const requestable = available - reserved;
                if (requestable < quantity) {
                    throw new Error(`Only ${Math.max(0, requestable)} item(s) are currently available for approval.`);
                }

                const price = cleanPrice(uniform.price);
                tx.create(orderRef, {
                    orderID,
                    studentUID: user.uid,
                    studentName: user.displayName,
                    studentEmail: user.email,
                    uniformId,
                    itemName: cleanText(uniform.itemName, "Uniform name"),
                    size: cleanText(uniform.size, "Size", 40),
                    quantity,
                    price,
                    status: "Pending",
                    timestamp: FieldValue.serverTimestamp(),
                    pickupDateTime: null,
                    reviewedAt: null,
                    completedAt: null,
                    adminNote: "",
                    reserved: false
                });
                tx.update(capacityRef, {
                    activeCount: activeCount + 1,
                    updatedAt: FieldValue.serverTimestamp()
                });

                return { orderID, activeCount: activeCount + 1 };
            });

            return send(res, 201, {
                ok: true,
                message: "Waiting for approval of your request.",
                ...result
            });
        }

        // Student: read only their own requests.
        if (action === "myOrders") {
            const snap = await ordersRef
                .where("studentUID", "==", user.uid)
                .get();

            const orders = snap.docs
                .map(serializeOrder)
                .sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));

            return send(res, 200, { orders });
        }

        // Admin: dashboard data.
        if (action === "adminDashboard") {
            requireAdmin(user);
            const [ordersSnap, uniformsSnap, capacitySnap] = await Promise.all([
                ordersRef.get(),
                uniformsRef.get(),
                capacityRef.get()
            ]);

            const capacity = capacitySnap.exists ? capacitySnap.data() : null;
            const orders = ordersSnap.docs
                .map(serializeOrder)
                .sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
            const activeCount = orders.filter(order =>
                ACTIVE_ORDER_STATUSES.includes(order.status)
            ).length;
            return send(res, 200, {
                orders,
                pendingOrders: orders.filter(order => order.status === "Pending"),
                uniforms: uniformsSnap.docs.map(serializeUniform),
                capacity: capacity ? {
                    capacity: Number(capacity.capacity || REQUEST_CAPACITY),
                    activeCount
                } : null
            });
        }

        // Admin: approve Pending order and reserve stock. No physical stock deduction yet.
        if (action === "approveOrder") {
            requireAdmin(user);
            const orderId = cleanText(body.orderId, "Order ID");
            const pickupDateTime = new Date(body.pickupDateTime);
            if (!body.pickupDateTime || Number.isNaN(pickupDateTime.getTime()) || pickupDateTime.getTime() <= Date.now()) {
                throw new Error("Choose a valid future pickup date and time.");
            }

            const orderRef = ordersRef.doc(orderId);
            await db.runTransaction(async tx => {
                const [orderSnap, capacitySnap, activeOrdersSnap] = await Promise.all([
                    tx.get(orderRef),
                    tx.get(capacityRef),
                    tx.get(getActiveOrdersQuery(ordersRef))
                ]);
                if (!orderSnap.exists) throw new Error("Order not found.");
                if (!capacitySnap.exists) throw new Error("Capacity configuration is missing.");
                const order = orderSnap.data();
                if (order.status !== "Pending") throw new Error("Only Pending orders can be approved.");

                const uniformRef = uniformsRef.doc(order.uniformId);
                const uniformSnap = await tx.get(uniformRef);
                if (!uniformSnap.exists || uniformSnap.data().active === false) {
                    throw new Error("The requested uniform is no longer active.");
                }

                const uniform = uniformSnap.data();
                const available = Number(uniform.availableQuantity || 0);
                const reserved = Number(uniform.reservedQuantity || 0);
                if (available - reserved < Number(order.quantity)) {
                    throw new Error("Insufficient unreserved stock to approve this request.");
                }

                tx.update(uniformRef, {
                    reservedQuantity: reserved + Number(order.quantity),
                    stockStatus: getStockStatus(available, reserved + Number(order.quantity)),
                    updatedAt: FieldValue.serverTimestamp()
                });
                tx.update(orderRef, {
                    status: "Approved",
                    pickupDateTime: Timestamp.fromDate(pickupDateTime),
                    reviewedAt: FieldValue.serverTimestamp(),
                    adminNote: typeof body.adminNote === "string" ? body.adminNote.trim().slice(0, 500) : "",
                    reserved: true,
                    reviewedBy: user.uid
                });
                tx.update(capacityRef, {
                    activeCount: activeOrdersSnap.size,
                    updatedAt: FieldValue.serverTimestamp()
                });
            });

            return send(res, 200, { ok: true, message: "Order approved and stock reserved." });
        }

        // Admin: reject Pending or Approved request. Release reservation if it was approved.
        if (action === "rejectOrder") {
            requireAdmin(user);
            const orderId = cleanText(body.orderId, "Order ID");
            const note = typeof body.adminNote === "string" ? body.adminNote.trim().slice(0, 500) : "";
            const orderRef = ordersRef.doc(orderId);

            await db.runTransaction(async tx => {
                const [orderSnap, capacitySnap, activeOrdersSnap] = await Promise.all([
                    tx.get(orderRef),
                    tx.get(capacityRef),
                    tx.get(getActiveOrdersQuery(ordersRef))
                ]);
                if (!orderSnap.exists) throw new Error("Order not found.");
                if (!capacitySnap.exists) throw new Error("Capacity configuration is missing.");

                const order = orderSnap.data();
                if (!["Pending", "Approved"].includes(order.status)) {
                    throw new Error("Only Pending or Approved orders can be rejected.");
                }

                const activeCount = activeOrdersSnap.size;
                if (activeCount <= 0) throw new Error("Capacity counter is inconsistent.");

                if (order.status === "Approved" && order.reserved === true) {
                    const uniformRef = uniformsRef.doc(order.uniformId);
                    const uniformSnap = await tx.get(uniformRef);
                    if (!uniformSnap.exists) throw new Error("Reserved uniform record is missing.");
                    const reserved = Number(uniformSnap.data().reservedQuantity || 0);
                    if (reserved < Number(order.quantity)) throw new Error("Reserved stock counter is inconsistent.");
                    tx.update(uniformRef, {
                        reservedQuantity: reserved - Number(order.quantity),
                        stockStatus: getStockStatus(
                            Number(uniformSnap.data().availableQuantity || 0),
                            reserved - Number(order.quantity)
                        ),
                        updatedAt: FieldValue.serverTimestamp()
                    });
                }

                tx.update(orderRef, {
                    status: "Rejected",
                    pickupDateTime: null,
                    reviewedAt: FieldValue.serverTimestamp(),
                    adminNote: note,
                    reserved: false,
                    reviewedBy: user.uid
                });
                tx.update(capacityRef, {
                    activeCount: activeCount - 1,
                    updatedAt: FieldValue.serverTimestamp()
                });
            });

            return send(res, 200, { ok: true, message: "Order rejected. Any stock reservation was released." });
        }

        // Admin: mark collection complete. This is when physical stock is deducted.
        if (action === "completeOrder") {
            requireAdmin(user);
            const orderId = cleanText(body.orderId, "Order ID");
            const orderRef = ordersRef.doc(orderId);

            await db.runTransaction(async tx => {
                const [orderSnap, capacitySnap, activeOrdersSnap] = await Promise.all([
                    tx.get(orderRef),
                    tx.get(capacityRef),
                    tx.get(getActiveOrdersQuery(ordersRef))
                ]);
                if (!orderSnap.exists) throw new Error("Order not found.");
                if (!capacitySnap.exists) throw new Error("Capacity configuration is missing.");

                const order = orderSnap.data();
                if (order.status !== "Approved" || order.reserved !== true) {
                    throw new Error("Only approved orders with reserved stock can be completed.");
                }

                const uniformRef = uniformsRef.doc(order.uniformId);
                const uniformSnap = await tx.get(uniformRef);
                if (!uniformSnap.exists) throw new Error("Uniform record not found.");

                const uniform = uniformSnap.data();
                const available = Number(uniform.availableQuantity || 0);
                const reserved = Number(uniform.reservedQuantity || 0);
                const quantity = Number(order.quantity);
                const activeCount = activeOrdersSnap.size;

                if (available < quantity || reserved < quantity || activeCount <= 0) {
                    throw new Error("Inventory or capacity counter is inconsistent. Contact the administrator.");
                }

                tx.update(uniformRef, {
                    availableQuantity: available - quantity,
                    reservedQuantity: reserved - quantity,
                    stockStatus: getStockStatus(available - quantity, reserved - quantity),
                    updatedAt: FieldValue.serverTimestamp()
                });
                tx.update(orderRef, {
                    status: "Completed",
                    completedAt: FieldValue.serverTimestamp(),
                    reserved: false,
                    completedBy: user.uid
                });
                tx.update(capacityRef, {
                    activeCount: activeCount - 1,
                    updatedAt: FieldValue.serverTimestamp()
                });
            });

            return send(res, 200, { ok: true, message: "Collection completed. Physical stock has been deducted." });
        }

        // Admin: create or update a uniform-size inventory record.
        if (action === "saveUniform") {
            requireAdmin(user);
            const itemName = cleanText(body.itemName, "Item name");
            const category = cleanText(body.category, "Category");
            const size = cleanText(body.size, "Size", 40);
            const price = cleanPrice(body.price);
            const availableQuantity = Number(body.availableQuantity);
            if (!Number.isSafeInteger(availableQuantity) || availableQuantity < 0 || availableQuantity > 1000000) {
                throw new Error("Available stock must be a non-negative whole number.");
            }

            const uniformId = typeof body.uniformId === "string" ? body.uniformId.trim() : "";
            const uniformRef = uniformId ? uniformsRef.doc(uniformId) : uniformsRef.doc();

            await db.runTransaction(async tx => {
                if (uniformId) {
                    const existing = await tx.get(uniformRef);
                    if (!existing.exists) throw new Error("Uniform record not found.");
                    const reserved = Number(existing.data().reservedQuantity || 0);
                    if (availableQuantity < reserved) {
                        throw new Error(`Available stock cannot be lower than ${reserved} reserved item(s).`);
                    }
                    tx.update(uniformRef, {
                        itemName, category, size, price, availableQuantity,
                        stockStatus: getStockStatus(availableQuantity, reserved),
                        active: body.active !== false,
                        updatedAt: FieldValue.serverTimestamp()
                    });
                } else {
                    tx.create(uniformRef, {
                        itemName, category, size, price, availableQuantity,
                        reservedQuantity: 0,
                        imagePath: typeof body.imagePath === "string" ? body.imagePath.trim().slice(0, 300) : "",
                        stockStatus: getStockStatus(availableQuantity, 0),
                        active: true,
                        createdAt: FieldValue.serverTimestamp(),
                        updatedAt: FieldValue.serverTimestamp()
                    });
                }
            });

            return send(res, 200, { ok: true, uniformId: uniformRef.id });
        }

        // Admin: deactivate a uniform record; never delete records with reservations.
        if (action === "deactivateUniform") {
            requireAdmin(user);
            const uniformId = cleanText(body.uniformId, "Uniform ID");
            const uniformRef = uniformsRef.doc(uniformId);
            await db.runTransaction(async tx => {
                const snap = await tx.get(uniformRef);
                if (!snap.exists) throw new Error("Uniform not found.");
                if (Number(snap.data().reservedQuantity || 0) > 0) {
                    throw new Error("This uniform has approved orders reserved. It cannot be deactivated yet.");
                }
                tx.update(uniformRef, {
                    active: false,
                    updatedAt: FieldValue.serverTimestamp()
                });
            });
            return send(res, 200, { ok: true });
        }

        return send(res, 400, { error: "Unknown action." });

    } catch (error) {
        console.error("ERASync preorder API:", error);
        return send(res, error.status || 400, {
            error: error.message || "The request could not be completed."
        });
    }
}
